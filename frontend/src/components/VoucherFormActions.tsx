import { Button, Space, Tag, Tooltip } from 'antd';
import { LockOutlined, PlusOutlined, UnlockOutlined } from '@ant-design/icons';

export default function VoucherFormActions({
  readOnly,
  canUnapprove = false,
  approvalLocked = false,
  canToggleApprovalLock = false,
  lockToggling = false,
  saving = false,
  unapproving = false,
  onSave,
  onSaveAndNew,
  onCancel,
  onUnapprove,
  onToggleApprovalLock,
  onNew,
  variant = 'toolbar'
}: {
  readOnly: boolean;
  canUnapprove?: boolean;
  /** 审核锁状态：true 时显示「已锁定」标记 */
  approvalLocked?: boolean;
  /** 是否显示锁定/解锁按钮（草稿且本人可改时） */
  canToggleApprovalLock?: boolean;
  lockToggling?: boolean;
  saving?: boolean;
  unapproving?: boolean;
  onSave: () => void | Promise<void>;
  onSaveAndNew: () => void | Promise<void>;
  onCancel?: () => void;
  onUnapprove?: () => void | Promise<void>;
  onToggleApprovalLock?: () => void | Promise<void>;
  onNew?: () => void | Promise<void>;
  variant?: 'toolbar' | 'footer';
}) {
  const lockTag = approvalLocked ? (
    <Tag color="volcano" icon={<LockOutlined />} title="已锁定：发票未到，不可审核">
      已锁定 · 不可审核
    </Tag>
  ) : null;

  const lockButton = canToggleApprovalLock ? (
    <Tooltip
      title={
        approvalLocked
          ? '解锁后凭证可正常审核'
          : '锁定后凭证不可审核，适用于发票未到等场景；草稿仍可编辑'
      }
    >
      <Button
        icon={approvalLocked ? <UnlockOutlined /> : <LockOutlined />}
        loading={lockToggling}
        disabled={saving || unapproving}
        onClick={onToggleApprovalLock}
      >
        {approvalLocked ? '解锁' : '锁定'}
      </Button>
    </Tooltip>
  ) : null;

  if (readOnly) {
    if (variant === 'toolbar') {
      return (
        <Space wrap>
          {lockTag}
          {onNew ? (
            <Button type="primary" disabled={saving || unapproving} onClick={onNew}>
              新增
            </Button>
          ) : null}
          {canUnapprove && (
            <Button danger loading={unapproving} disabled={saving} onClick={onUnapprove}>
              反审核
            </Button>
          )}
          <Button onClick={onCancel} disabled={saving || unapproving}>
            返回
          </Button>
        </Space>
      );
    }
    return null;
  }

  if (variant === 'footer') {
    return (
      <Space wrap>
        <Button type="primary" disabled={saving || unapproving} onClick={() => onSaveAndNew()}>
          保存并新增
        </Button>
        <Button disabled={saving || unapproving} onClick={() => onSave()}>
          保存
        </Button>
      </Space>
    );
  }

  // 工具栏仅放主操作；「模板」放在右侧辅助工具区，避免打断保存流程
  return (
    <Space wrap>
      {lockTag}
      {onNew ? (
        <Button icon={<PlusOutlined />} disabled={saving || unapproving} onClick={onNew}>
          新增
        </Button>
      ) : null}
      <Button type="primary" disabled={saving || unapproving} onClick={() => onSaveAndNew()}>
        保存并新增
      </Button>
      <Button disabled={saving || unapproving} onClick={() => onSave()}>
        保存
      </Button>
      <Button onClick={onCancel} disabled={saving || unapproving}>
        取消
      </Button>
      {lockButton}
    </Space>
  );
}
