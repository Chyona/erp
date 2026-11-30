package service

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"erp/internal/model"
	"erp/internal/pkg/rbac"
	"gorm.io/datatypes"
)

// TestErpService_ChartAccounts 覆盖科目增删改查与清空。
func TestErpService_ChartAccounts(t *testing.T) {
	svc := NewErpService(newMemoryErpRepo(), nil, nil)
	ctx := context.Background()

	_, err := svc.GetChartAccount(ctx, "missing")
	if err == nil || err.Error() != "科目不存在" {
		t.Fatalf("GetChartAccount missing = %v, want 科目不存在", err)
	}

	_, err = svc.SaveChartAccount(ctx, &model.ChartAccount{Code: "1002", Name: "银行存款"})
	if err == nil {
		t.Fatal("SaveChartAccount empty id should fail")
	}

	saved, err := svc.SaveChartAccount(ctx, &model.ChartAccount{
		ID: "acc1", Code: "1002", Name: "银行存款", Category: "资产", Direction: "debit",
	})
	if err != nil {
		t.Fatalf("SaveChartAccount() error = %v", err)
	}
	if saved.ID != "acc1" {
		t.Fatalf("saved.ID = %q", saved.ID)
	}

	got, err := svc.GetChartAccount(ctx, "acc1")
	if err != nil {
		t.Fatalf("GetChartAccount() error = %v", err)
	}
	if got.Name != "银行存款" {
		t.Fatalf("got.Name = %q", got.Name)
	}

	list, err := svc.ListChartAccounts(ctx)
	if err != nil || len(list) != 1 {
		t.Fatalf("ListChartAccounts() = %v, %v", list, err)
	}

	if err := svc.DeleteChartAccount(ctx, "acc1"); err != nil {
		t.Fatalf("DeleteChartAccount() error = %v", err)
	}
	if err := svc.ClearChartAccounts(ctx); err != nil {
		t.Fatalf("ClearChartAccounts() error = %v", err)
	}
}

// TestErpService_Vouchers 覆盖凭证保存、空分录默认与删除。
func TestErpService_Vouchers(t *testing.T) {
	svc := NewErpService(newMemoryErpRepo(), nil, nil)
	ctx := context.Background()

	_, err := svc.GetVoucher(ctx, "missing")
	if err == nil || err.Error() != "凭证不存在" {
		t.Fatalf("GetVoucher missing = %v", err)
	}

	_, err = svc.SaveVoucher(ctx, &model.Voucher{})
	if err == nil {
		t.Fatal("SaveVoucher empty id should fail")
	}

	saved, err := svc.SaveVoucher(ctx, &model.Voucher{
		ID: "v1", VoucherNo: "记-1", Date: "2026-01-01", Status: "draft",
	})
	if err != nil {
		t.Fatalf("SaveVoucher() error = %v", err)
	}
	if string(saved.Entries) != "[]" {
		t.Fatalf("empty entries should default to [], got %s", saved.Entries)
	}

	got, err := svc.GetVoucher(ctx, "v1")
	if err != nil || got.VoucherNo != "记-1" {
		t.Fatalf("GetVoucher() = %+v, %v", got, err)
	}

	list, err := svc.ListVouchers(ctx)
	if err != nil || len(list) != 1 {
		t.Fatalf("ListVouchers() = %v, %v", list, err)
	}

	if err := svc.DeleteVoucher(ctx, "v1", DeleteVoucherOptions{}); err != nil {
		t.Fatalf("DeleteVoucher() error = %v", err)
	}
	if err := svc.ClearVouchers(ctx); err != nil {
		t.Fatalf("ClearVouchers() error = %v", err)
	}
}

// TestErpService_VoucherBatch 覆盖批量 upsert / 审核 / 反审核。
func TestErpService_VoucherBatch(t *testing.T) {
	svc := NewErpService(newMemoryErpRepo(), nil, nil)
	ctx := context.Background()

	carry := true
	_, err := svc.SaveVouchersBatch(ctx, []model.Voucher{
		{ID: "d1", VoucherNo: "记-1", Date: "2026-01-01", Status: "draft"},
		{ID: "d2", VoucherNo: "记-2", Date: "2026-01-02", Status: "draft"},
		{ID: "a1", VoucherNo: "记-3", Date: "2026-01-03", Status: "approved", ApprovedAt: "2026-01-03T00:00:00Z"},
		{ID: "l1", VoucherNo: "记-4", Date: "2026-01-04", Status: "locked"},
		{ID: "c1", VoucherNo: "记-5", Date: "2026-01-05", Status: "approved", IsProfitLossClosing: &carry},
	})
	if err != nil {
		t.Fatalf("SaveVouchersBatch() error = %v", err)
	}

	approveCtx := rbac.WithActor(ctx, &rbac.Actor{
		AccountID: 1,
		Username:  "lisi",
		Nickname:  "李四",
		Role:      rbac.RoleAdmin,
	})
	approve, err := svc.ApproveVouchersBatch(approveCtx, []string{"d1", "d2", "a1", "missing", "d1"})
	if err != nil {
		t.Fatalf("ApproveVouchersBatch() error = %v", err)
	}
	if approve.Approved != 2 || approve.Skipped != 2 {
		t.Fatalf("ApproveVouchersBatch() = %+v, want approved=2 skipped=2", approve)
	}
	got, _ := svc.GetVoucher(ctx, "d1")
	if got.Status != "approved" || got.ApprovedAt == "" || got.ReviewedBy != "李四" {
		t.Fatalf("d1 after approve = %+v, want reviewedBy=李四", got)
	}

	unapprove, err := svc.UnapproveVouchersBatch(approveCtx, []string{"d1", "l1", "c1", "missing"})
	if err != nil {
		t.Fatalf("UnapproveVouchersBatch() error = %v", err)
	}
	if unapprove.Unapproved != 1 || unapprove.Skipped != 1 || len(unapprove.Failed) != 2 {
		t.Fatalf("UnapproveVouchersBatch() = %+v", unapprove)
	}
	got, _ = svc.GetVoucher(ctx, "d1")
	if got.Status != "draft" || got.ApprovedAt != "" || got.ReviewedBy != "" {
		t.Fatalf("d1 after unapprove = %+v, want reviewedBy cleared", got)
	}

	del, err := svc.DeleteVouchersBatch(ctx, []string{"d2", "l1", "c1", "missing"}, DeleteVoucherOptions{})
	if err != nil {
		t.Fatalf("DeleteVouchersBatch() error = %v", err)
	}
	// d2 was approved then still exists as approved from earlier - wait d2 was approved in approve batch
	// d2 status is approved, not locked/CF -> should delete
	// l1 locked fail, c1 CF fail, missing skipped
	if del.Deleted != 1 || del.Skipped != 1 || len(del.Failed) != 2 {
		t.Fatalf("DeleteVouchersBatch() = %+v, want deleted=1 skipped=1 failed=2", del)
	}

	bypass, err := svc.DeleteVouchersBatch(ctx, []string{"c1"}, DeleteVoucherOptions{
		AllowCarryForwardBypass: true,
	})
	if err != nil {
		t.Fatalf("DeleteVouchersBatch bypass error = %v", err)
	}
	if bypass.Deleted != 1 || len(bypass.Failed) != 0 {
		t.Fatalf("DeleteVouchersBatch bypass = %+v, want deleted=1", bypass)
	}
}

// TestErpService_ApprovalLock 覆盖审核锁：已锁定草稿不可审核，保存时保留锁。
func TestErpService_ApprovalLock(t *testing.T) {
	svc := NewErpService(newMemoryErpRepo(), nil, nil)
	ctx := context.Background()
	adminCtx := rbac.WithActor(ctx, &rbac.Actor{
		AccountID: 1,
		Username:  "admin",
		Role:      rbac.RoleAdmin,
	})

	locked := true
	if _, err := svc.SaveVouchersBatch(ctx, []model.Voucher{
		{ID: "k1", VoucherNo: "记-1", Date: "2026-01-01", Status: "draft", ApprovalLocked: &locked},
	}); err != nil {
		t.Fatalf("SaveVouchersBatch() error = %v", err)
	}

	approve, err := svc.ApproveVouchersBatch(adminCtx, []string{"k1"})
	if err != nil {
		t.Fatalf("ApproveVouchersBatch() error = %v", err)
	}
	if approve.Approved != 0 || len(approve.Failed) != 1 {
		t.Fatalf("ApproveVouchersBatch() = %+v, want approved=0 failed=1", approve)
	}
	got, _ := svc.GetVoucher(ctx, "k1")
	if got.Status != "draft" {
		t.Fatalf("locked voucher status = %q, want draft", got.Status)
	}

	// 保存未携带 approvalLocked 时保留锁定状态，避免编辑草稿意外解锁。
	if _, err := svc.SaveVouchersBatch(adminCtx, []model.Voucher{
		{ID: "k1", VoucherNo: "记-1", Date: "2026-01-01", Status: "draft"},
	}); err != nil {
		t.Fatalf("SaveVouchersBatch() error = %v", err)
	}
	got, _ = svc.GetVoucher(ctx, "k1")
	if !boolPtrTrue(got.ApprovalLocked) {
		t.Fatal("approval lock should be preserved when saving without the field")
	}

	// 单条保存改状态为已审核同样被拦截。
	if _, err := svc.SaveVoucher(adminCtx, &model.Voucher{
		ID: "k1", VoucherNo: "记-1", Date: "2026-01-01", Status: "approved",
	}); err == nil {
		t.Fatal("SaveVoucher approved on locked voucher should fail")
	}

	// 显式解锁后可正常审核。
	unlocked := false
	if _, err := svc.SaveVoucher(adminCtx, &model.Voucher{
		ID: "k1", VoucherNo: "记-1", Date: "2026-01-01", Status: "draft", ApprovalLocked: &unlocked,
	}); err != nil {
		t.Fatalf("SaveVoucher unlock error = %v", err)
	}
	approve, err = svc.ApproveVouchersBatch(adminCtx, []string{"k1"})
	if err != nil || approve.Approved != 1 {
		t.Fatalf("ApproveVouchersBatch() after unlock = %+v, %v", approve, err)
	}
}

// TestErpService_Attachments 覆盖附件 CRUD。
func TestErpService_Attachments(t *testing.T) {
	svc := NewErpService(newMemoryErpRepo(), nil, nil)
	ctx := context.Background()

	_, err := svc.GetAttachment(ctx, "missing")
	if err == nil || err.Error() != "附件不存在" {
		t.Fatalf("GetAttachment missing = %v", err)
	}
	_, err = svc.SaveAttachment(ctx, &model.Attachment{Name: "a.pdf"})
	if err == nil {
		t.Fatal("SaveAttachment empty id should fail")
	}

	saved, err := svc.SaveAttachment(ctx, &model.Attachment{
		ID: "att1", Name: "a.pdf", Type: "application/pdf", Size: 12, URL: "https://example.com/a.pdf", UploadedAt: "2026-01-01T00:00:00Z",
	})
	if err != nil || saved.Name != "a.pdf" {
		t.Fatalf("SaveAttachment() = %+v, %v", saved, err)
	}

	got, err := svc.GetAttachment(ctx, "att1")
	if err != nil || got.Size != 12 {
		t.Fatalf("GetAttachment() = %+v, %v", got, err)
	}
	list, err := svc.ListAttachments(ctx)
	if err != nil || len(list) != 1 {
		t.Fatalf("ListAttachments() = %v, %v", list, err)
	}
	if err := svc.DeleteAttachment(ctx, "att1"); err != nil {
		t.Fatalf("DeleteAttachment() error = %v", err)
	}
	if err := svc.ClearAttachments(ctx); err != nil {
		t.Fatalf("ClearAttachments() error = %v", err)
	}
}

// TestErpService_DeleteAttachment_RBAC 普通用户仅可删自己草稿凭证上的附件。
func TestErpService_DeleteAttachment_RBAC(t *testing.T) {
	repo := newMemoryErpRepo()
	svc := NewErpService(repo, nil, nil)
	ctx := context.Background()

	_ = repo.SaveAttachment(ctx, &model.Attachment{
		ID: "att-own", Name: "a.pdf", URL: "https://example.com/a.pdf", UploadedAt: "2026-01-01T00:00:00Z",
	})
	_ = repo.SaveAttachment(ctx, &model.Attachment{
		ID: "att-other", Name: "b.pdf", URL: "https://example.com/b.pdf", UploadedAt: "2026-01-01T00:00:00Z",
	})
	_ = repo.SaveAttachment(ctx, &model.Attachment{
		ID: "att-orphan", Name: "c.pdf", URL: "https://example.com/c.pdf", UploadedAt: "2026-01-01T00:00:00Z",
	})
	_ = repo.SaveVoucher(ctx, &model.Voucher{
		ID: "v-own", Status: "draft", CreatedByAccountID: 2,
		AttachmentIds: datatypes.JSON(`["att-own"]`), Entries: datatypes.JSON("[]"),
	})
	_ = repo.SaveVoucher(ctx, &model.Voucher{
		ID: "v-other", Status: "draft", CreatedByAccountID: 3,
		AttachmentIds: datatypes.JSON(`["att-other"]`), Entries: datatypes.JSON("[]"),
	})

	userCtx := rbac.WithActor(ctx, &rbac.Actor{AccountID: 2, Username: "u2", Role: rbac.RoleUser})

	if err := svc.DeleteAttachment(userCtx, "att-own"); err != nil {
		t.Fatalf("owner draft attachment should delete: %v", err)
	}
	if err := svc.DeleteAttachment(userCtx, "att-other"); !errors.Is(err, ErrAttachmentForbidden) {
		t.Fatalf("other voucher attachment = %v, want ErrAttachmentForbidden", err)
	}
	if err := svc.DeleteAttachment(userCtx, "att-orphan"); !errors.Is(err, ErrAttachmentForbidden) {
		t.Fatalf("orphan attachment = %v, want ErrAttachmentForbidden", err)
	}

	adminCtx := rbac.WithActor(ctx, &rbac.Actor{AccountID: 1, Username: "admin", Role: rbac.RoleAdmin})
	if err := svc.DeleteAttachment(adminCtx, "att-other"); err != nil {
		t.Fatalf("admin should delete other attachment: %v", err)
	}
	if err := svc.DeleteAttachment(adminCtx, "att-orphan"); err != nil {
		t.Fatalf("admin should delete orphan attachment: %v", err)
	}
}

// TestErpService_AuditLogs 覆盖追加审计日志、截断 UA、查询与清空。
func TestErpService_AuditLogs(t *testing.T) {
	svc := NewErpService(newMemoryErpRepo(), nil, nil)
	ctx := context.Background()

	_, err := svc.GetAuditLog(ctx, "missing")
	if err == nil || err.Error() != "审计日志不存在" {
		t.Fatalf("GetAuditLog missing = %v", err)
	}

	longUA := make([]byte, 120)
	for i := range longUA {
		longUA[i] = 'a'
	}
	log, err := svc.AddAuditLog(ctx, "create", "voucher:1", "创建凭证", string(longUA))
	if err != nil {
		t.Fatalf("AddAuditLog() error = %v", err)
	}
	if log.ID == "" || log.Timestamp == "" {
		t.Fatalf("AddAuditLog should fill id/timestamp: %+v", log)
	}
	if len(log.UserAgent) != 100 {
		t.Fatalf("UserAgent length = %d, want 100", len(log.UserAgent))
	}

	ctxWithActor := rbac.WithActor(ctx, &rbac.Actor{
		AccountID: 9,
		Username:  "hommy",
		Nickname:  "Hommy",
		Role:      rbac.RoleAdmin,
	})
	withOp, err := svc.AddAuditLog(ctxWithActor, "update", "voucher:2", "更新", "ua")
	if err != nil {
		t.Fatalf("AddAuditLog with actor error = %v", err)
	}
	if withOp.OperatorAccountID != 9 || withOp.OperatorUsername != "hommy" || withOp.OperatorNickname != "Hommy" {
		t.Fatalf("operator not filled: %+v", withOp)
	}

	got, err := svc.GetAuditLog(ctx, log.ID)
	if err != nil || got.Action != "create" {
		t.Fatalf("GetAuditLog() = %+v, %v", got, err)
	}
	list, err := svc.ListAuditLogs(ctx, 0)
	if err != nil || len(list) != 2 {
		t.Fatalf("ListAuditLogs() = %v, %v", list, err)
	}
	if err := svc.ClearAuditLogs(ctx); err != nil {
		t.Fatalf("ClearAuditLogs() error = %v", err)
	}
}

// TestErpService_Settings 覆盖设置读写删除与缺失返回 nil。
func TestErpService_Settings(t *testing.T) {
	svc := NewErpService(newMemoryErpRepo(), nil, nil)
	ctx := context.Background()

	val, err := svc.GetSetting(ctx, "companyName")
	if err != nil || val != nil {
		t.Fatalf("GetSetting missing = %v, %v", val, err)
	}

	_, err = svc.SetSetting(ctx, "", json.RawMessage(`"x"`))
	if err == nil {
		t.Fatal("SetSetting empty key should fail")
	}

	saved, err := svc.SetSetting(ctx, "companyName", json.RawMessage(`"测试公司"`))
	if err != nil {
		t.Fatalf("SetSetting() error = %v", err)
	}
	if string(saved.Value) != `"测试公司"` {
		t.Fatalf("saved.Value = %s", saved.Value)
	}

	val, err = svc.GetSetting(ctx, "companyName")
	if err != nil || string(val) != `"测试公司"` {
		t.Fatalf("GetSetting() = %s, %v", val, err)
	}

	list, err := svc.ListSettings(ctx)
	if err != nil || len(list) != 1 {
		t.Fatalf("ListSettings() = %v, %v", list, err)
	}

	if err := svc.DeleteSetting(ctx, "companyName"); err != nil {
		t.Fatalf("DeleteSetting() error = %v", err)
	}
	if err := svc.ClearSettings(ctx); err != nil {
		t.Fatalf("ClearSettings() error = %v", err)
	}
}

// TestErpService_ExportImport 覆盖全量导出与导入替换。
func TestErpService_ExportImport(t *testing.T) {
	repo := newMemoryErpRepo()
	svc := NewErpService(repo, nil, nil)
	ctx := context.Background()

	_, _ = svc.SaveChartAccount(ctx, &model.ChartAccount{ID: "a1", Code: "1002", Name: "银行存款", Category: "资产", Direction: "debit"})
	_, _ = svc.SaveVoucher(ctx, &model.Voucher{ID: "v1", VoucherNo: "记-1", Date: "2026-01-01", Status: "draft", Entries: datatypes.JSON("[]")})
	_, _ = svc.SetSetting(ctx, "companyName", json.RawMessage(`"ACME"`))

	exported, err := svc.ExportAll(ctx)
	if err != nil {
		t.Fatalf("ExportAll() error = %v", err)
	}
	if exported.Version != 1 || len(exported.Accounts) != 1 || len(exported.Vouchers) != 1 {
		t.Fatalf("unexpected export: %+v", exported)
	}

	if err := svc.ImportAll(ctx, nil); err == nil {
		t.Fatal("ImportAll nil should fail")
	}

	payload := &model.ExportData{
		Version: 1,
		Accounts: []model.ChartAccount{
			{ID: "a2", Code: "1122", Name: "应收账款", Category: "资产", Direction: "debit"},
		},
		Vouchers:    []model.Voucher{},
		AuditLogs:   []model.AuditLog{},
		Settings:    []model.Setting{{Key: "companyName", Value: datatypes.JSON(`"NEW"`)}},
		Attachments: []model.Attachment{},
	}
	if err := svc.ImportAll(ctx, payload); err != nil {
		t.Fatalf("ImportAll() error = %v", err)
	}

	accounts, _ := svc.ListChartAccounts(ctx)
	if len(accounts) != 1 || accounts[0].ID != "a2" {
		t.Fatalf("after import accounts = %+v", accounts)
	}
	vouchers, _ := svc.ListVouchers(ctx)
	if len(vouchers) != 0 {
		t.Fatalf("after import vouchers should be empty, got %d", len(vouchers))
	}
}
