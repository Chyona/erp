import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Input, Space, Tabs, App, Tooltip } from 'antd';
import {
  DeleteOutlined,
  DownloadOutlined,
  ReloadOutlined,
  SearchOutlined
} from '@ant-design/icons';
import { useLocation, useParams } from 'react-router-dom';
import SalaryPayrollTable from './SalaryPayrollTable';
import LaborLedgerTable from './LaborLedgerTable';
import {
  Salary,
  calcLaborRow,
  calcSalaryRowsWithYtdMap,
  calcSalaryTotals,
  calcLaborTotals,
  createLaborRow,
  createSalaryRow,
  hasPayrollVoucherLinks,
  isPayrollPayoutLinkType,
  PAYROLL_DELETE_BLOCKED_BY_VOUCHER_MESSAGE,
  PAYROLL_EDIT_BLOCKED_BY_VOUCHER_MESSAGE,
  seedPayrollPeriodRows,
  type PayrollPeriodData,
  type PayrollPeriodView,
  type PayrollStore,
  type SalaryYtdPriorTotals
} from '../services/salary';
import { PayrollStaff } from '../services/payrollStaff';
import { ExportUtil } from '../services/export';
import { ErpApi } from '../services/erpApi';
import { useApp } from '../context/AppContext';
import { usePageTabs, useTabDataRefresh, useTabPaneKey } from '../context/PageTabsContext';
import { useAuth } from '../context/AuthContext';
import { confirmDanger } from '../utils/confirmAction';
import { resolveTabIdentity } from '../utils/pageTabs';

const PAYROLL_SHEET_LIST_PATH = '/payroll/sheet';

const EMPTY_SALARY_TOTALS = {
  baseSalary: 0,
  allowance: 0,
  performanceBonus: 0,
  subsidy: 0,
  absenceDeduction: 0,
  preTaxSalary: 0,
  pension: 0,
  medical: 0,
  unemployment: 0,
  workInjury: 0,
  maternityInsurance: 0,
  housingFund: 0,
  socialSecurityTotal: 0,
  otherDeduction: 0,
  cumulativeIncome: 0,
  cumulativeSpecialDeduction: 0,
  childEducation: 0,
  housingLoan: 0,
  housingRent: 0,
  elderlySupport: 0,
  continuingEducation: 0,
  infantCare: 0,
  cumulativeSpecialAdditionalTotal: 0,
  cumulativeOtherDeduction: 0,
  cumulativeTaxPayable: 0,
  cumulativeTaxPaid: 0,
  withheldTax: 0,
  netSalary: 0
};

function isPeriodEmpty(data: Pick<PayrollPeriodData, 'salaryRows' | 'laborRows'>) {
  return !data.salaryRows.length && !data.laborRows.length;
}

export default function PayrollSheetDetailPanel({ readOnly = false }: { readOnly?: boolean }) {
  const { message, modal } = App.useApp();
  const { periodKey = '' } = useParams();
  const location = useLocation();
  const paneKey = useTabPaneKey();
  const { closeTabAndOpen } = usePageTabs();
  const { refreshKey, refresh } = useApp();
  const { user } = useAuth();
  const tabDataRefresh = useTabDataRefresh();
  const [data, setData] = useState<PayrollPeriodView | null>(null);
  const [staffMembers, setStaffMembers] = useState<Awaited<ReturnType<typeof PayrollStaff.getAll>>['staff']>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [activeTab, setActiveTab] = useState('salary');
  const [payrollStore, setPayrollStore] = useState<PayrollStore>({});
  const [ytdPriorMap, setYtdPriorMap] = useState<Map<string, SalaryYtdPriorTotals>>(new Map());

  const calcSalaryRows = useCallback(
    (rows: PayrollPeriodData['salaryRows']) =>
      calcSalaryRowsWithYtdMap(payrollStore, periodKey, rows, ytdPriorMap),
    [payrollStore, periodKey, ytdPriorMap]
  );

  const periodLabel = Salary.formatPeriodLabel(periodKey);

  const exitToPayrollSheetList = useCallback(() => {
    const closingKey =
      paneKey ?? resolveTabIdentity(location.pathname, location.search).key;
    closeTabAndOpen(closingKey, PAYROLL_SHEET_LIST_PATH);
  }, [paneKey, location.pathname, location.search, closeTabAndOpen]);

  const deletePeriodAndExit = useCallback(
    async (options: { successMessage?: string } = {}) => {
      try {
        await Salary.deletePeriod(periodKey);
        refresh();
        if (options.successMessage) message.success(options.successMessage);
        exitToPayrollSheetList();
      } catch (err) {
        message.error((err as Error).message || '删除失败');
      }
    },
    [periodKey, refresh, exitToPayrollSheetList, message]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [sheet, org, calcContext] = await Promise.all([
        Salary.getPeriod(periodKey),
        PayrollStaff.getAll(),
        Salary.getSalaryCalcContext(periodKey)
      ]);
      setPayrollStore(calcContext.store);
      setYtdPriorMap(calcContext.ytdPriorMap);
      // 已关联凭证时仅查看：不自动补空白行，避免误改结构
      if (!readOnly && !hasPayrollVoucherLinks(sheet)) {
        const seeded = seedPayrollPeriodRows(sheet);
        const needsSeed =
          seeded.salaryRows.length !== sheet.salaryRows.length ||
          seeded.laborRows.length !== sheet.laborRows.length;
        if (needsSeed) {
          setData({
            ...sheet,
            salaryRows: seeded.salaryRows,
            laborRows: seeded.laborRows,
            salaryRowsCalculated: calcSalaryRowsWithYtdMap(
              calcContext.store,
              periodKey,
              seeded.salaryRows,
              calcContext.ytdPriorMap
            ),
            salaryTotals: calcSalaryTotals(
              seeded.salaryRows,
              calcContext.store,
              periodKey,
              calcContext.ytdPriorMap
            ),
            laborRowsCalculated: seeded.laborRows.map(calcLaborRow),
            laborTotals: calcLaborTotals(seeded.laborRows)
          });
        } else {
          setData(sheet);
        }
      } else {
        setData(sheet);
      }
      setStaffMembers(org.staff);
    } catch (err) {
      message.error((err as Error).message || '加载失败');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [periodKey, message, readOnly]);

  useEffect(() => {
    setKeyword('');
    setActiveTab('salary');
  }, [periodKey]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey, tabDataRefresh]);

  const filteredSalaryRows = useMemo(() => {
    const rows = data?.salaryRowsCalculated ?? [];
    const text = keyword.trim().toLowerCase();
    if (!text) return rows;
    return rows.filter((row) => row.name.toLowerCase().includes(text));
  }, [data, keyword]);

  const filteredLaborRows = useMemo(() => {
    const rows = data?.laborRowsCalculated ?? [];
    const text = keyword.trim().toLowerCase();
    if (!text) return rows;
    return rows.filter((row) => row.name.toLowerCase().includes(text));
  }, [data, keyword]);

  const lockedByVoucher = Boolean(data && hasPayrollVoucherLinks(data));
  // 只有关联工资/劳务发放凭证后才完全锁定；其余关联仍可修改发放时间和备注
  const payoutVoucherLinked = Boolean(
    data?.voucherLinks.some((link) => isPayrollPayoutLinkType(link.linkType))
  );
  const effectiveReadOnly = readOnly || payoutVoucherLinked;
  const payoutOnlyEditable = !readOnly && lockedByVoucher && !payoutVoucherLinked;

  const persist = useCallback(
    async (nextData: PayrollPeriodData, options: { silent?: boolean } = {}) => {
      if (effectiveReadOnly) return;
      setSaving(true);
      try {
        await Salary.savePeriod({
          ...nextData,
          createdBy: nextData.createdBy || user?.nickname || user?.username,
          creationMethod: nextData.creationMethod || data?.creationMethod || 'manual'
        });
        const [refreshed, calcContext] = await Promise.all([
          Salary.getPeriod(periodKey),
          Salary.getSalaryCalcContext(periodKey)
        ]);
        setPayrollStore(calcContext.store);
        setYtdPriorMap(calcContext.ytdPriorMap);
        setData(refreshed);
        refresh();
        if (!options.silent) message.success('已保存');
      } catch (err) {
        message.error((err as Error).message || '保存失败');
      } finally {
        setSaving(false);
      }
    },
    [effectiveReadOnly, periodKey, data, message, refresh, user?.nickname, user?.username]
  );

  const updateSalaryRows = (salaryRows: PayrollPeriodData['salaryRows']) => {
    if (!data || effectiveReadOnly) return;
    const salaryRowsCalculated = calcSalaryRows(salaryRows);
    setData((prev) =>
      prev
        ? {
            ...prev,
            salaryRows,
            salaryRowsCalculated,
            salaryTotals: calcSalaryTotals(salaryRows, payrollStore, periodKey, ytdPriorMap)
          }
        : prev
    );
  };

  const updateLaborRows = (laborRows: PayrollPeriodData['laborRows']) => {
    if (!data || effectiveReadOnly) return;
    const laborRowsCalculated = laborRows.map(calcLaborRow);
    setData((prev) =>
      prev
        ? {
            ...prev,
            laborRows,
            laborRowsCalculated,
            laborTotals: calcLaborTotals(laborRows)
          }
        : prev
    );
  };

  const handleRemoveRow = (
    nextSalaryRows: PayrollPeriodData['salaryRows'],
    nextLaborRows: PayrollPeriodData['laborRows']
  ) => {
    if (effectiveReadOnly || lockedByVoucher || !data) return;
    if (isPeriodEmpty({ salaryRows: nextSalaryRows, laborRows: nextLaborRows })) {
      if (hasPayrollVoucherLinks(data)) {
        message.warning(PAYROLL_DELETE_BLOCKED_BY_VOUCHER_MESSAGE);
        return;
      }
      void (async () => {
        const ok = await confirmDanger(modal, {
          title: '删除工资表？',
          content: `删除最后一行后「${periodLabel}」工资表将为空，确定删除整张工资表吗？`
        });
        if (!ok) return;
        await deletePeriodAndExit({ successMessage: '工资表已删除' });
      })();
      return;
    }

    let salaryRows = nextSalaryRows;
    let laborRows = nextLaborRows;
    if (!salaryRows.length) salaryRows = [createSalaryRow(periodKey)];
    if (!laborRows.length) laborRows = [createLaborRow(periodKey)];

    updateSalaryRows(salaryRows);
    updateLaborRows(laborRows);
  };

  const handleSave = async () => {
    if (!data) return;
    await persist({
      periodKey,
      salaryCategory: data.salaryCategory,
      creationMethod: data.creationMethod,
      createdBy: data.createdBy,
      createdAt: data.createdAt,
      voucherLinks: data.voucherLinks,
      salaryRows: data.salaryRows,
      laborRows: data.laborRows
    });
  };

  const handleExport = async () => {
    if (!data || loading || saving || data.periodKey !== periodKey) return;
    setExporting(true);
    const loadingKey = 'payroll-sheet-export';
    message.loading({ content: '正在生成 Excel…', key: loadingKey, duration: 0 });
    try {
      const result = await ExportUtil.exportPayrollSheetWorkbook(data);
      message.success({
        content: `已导出：工资 ${result.salaryCount} 人，劳务 ${result.laborCount} 人`,
        key: loadingKey
      });
      await ErpApi.addAuditLog(
        '导出',
        '工资表',
        `${periodLabel}：工资 ${result.salaryCount} 人，劳务 ${result.laborCount} 人`
      );
    } catch (err) {
      message.error({ content: (err as Error).message || '导出失败', key: loadingKey });
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteSheet = async () => {
    if (data && hasPayrollVoucherLinks(data)) {
      message.warning(PAYROLL_DELETE_BLOCKED_BY_VOUCHER_MESSAGE);
      return;
    }
    const ok = await confirmDanger(modal, {
      title: '删除工资表？',
      content: `确定删除「${periodLabel}」工资表吗？`
    });
    if (!ok) return;
    await deletePeriodAndExit({ successMessage: '已删除' });
  };

  const tableLoading = loading || saving;

  return (
    <div className="payroll-sheet-detail-panel">
      <div className="payroll-sheet-detail-panel__toolbar">
        <Space wrap size={12} align="center">
          <span className="payroll-sheet-detail-panel__period">{periodLabel}</span>
          {lockedByVoucher ? (
            payoutVoucherLinked ? (
              <Tooltip title={PAYROLL_EDIT_BLOCKED_BY_VOUCHER_MESSAGE}>
                <span className="payroll-sheet-detail-panel__readonly-hint">
                  已关联工资/劳务发放凭证 · 仅可查看
                </span>
              </Tooltip>
            ) : (
              <span className="payroll-sheet-detail-panel__readonly-hint">
                {payoutOnlyEditable
                  ? '已关联凭证 · 可修改发放时间和备注'
                  : '已关联凭证 · 仅可查看'}
              </span>
            )
          ) : null}
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="姓名"
            value={keyword}
            className="payroll-sheet-detail-panel__search"
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadData()}>
            刷新
          </Button>
        </Space>
        <Space wrap size={8} className="payroll-sheet-detail-panel__actions">
          {!effectiveReadOnly ? (
            <Button type="primary" loading={saving} onClick={() => void handleSave()}>
              保存
            </Button>
          ) : null}
          <Button
            icon={<DownloadOutlined />}
            loading={exporting}
            disabled={!data || loading || saving}
            onClick={() => void handleExport()}
          >
            导出
          </Button>
          {!effectiveReadOnly && !lockedByVoucher ? (
            <Button danger icon={<DeleteOutlined />} onClick={() => void handleDeleteSheet()}>
              删除
            </Button>
          ) : null}
        </Space>
      </div>

      <div className="payroll-sheet-detail-panel__table">
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          destroyOnHidden
          animated={{ inkBar: true, tabPane: false }}
          className="payroll-sheet-tabs payroll-sheet-tabs--fill"
          items={[
            {
              key: 'salary',
              label: `工资${data?.salaryRows.length ? ` (${data.salaryRows.length})` : ''}`,
              children: (
                <div className="payroll-sheet-tab-panel">
                  <SalaryPayrollTable
                  periodKey={periodKey}
                  rows={filteredSalaryRows}
                  totals={data?.salaryTotals ?? EMPTY_SALARY_TOTALS}
                  staffMembers={staffMembers}
                  readOnly={effectiveReadOnly}
                  lockedExceptPayout={payoutOnlyEditable}
                  loading={tableLoading}
                  onChange={(rows) => updateSalaryRows(rows)}
                  onAddRow={() => {
                    if (!data || effectiveReadOnly || lockedByVoucher) return;
                    updateSalaryRows([...data.salaryRows, createSalaryRow(periodKey)]);
                  }}
                  onRemoveRow={(id) => {
                    if (!data || effectiveReadOnly || lockedByVoucher) return;
                    handleRemoveRow(
                      data.salaryRows.filter((row) => row.id !== id),
                      data.laborRows
                    );
                  }}
                />
                </div>
              )
            },
            {
              key: 'labor',
              label: `劳务${data?.laborRows.length ? ` (${data.laborRows.length})` : ''}`,
              children: (
                <div className="payroll-sheet-tab-panel">
                  <LaborLedgerTable
                  fillPage
                  periodKey={periodKey}
                  rows={filteredLaborRows}
                  totals={data?.laborTotals ?? {
                    grossAmount: 0,
                    personalVat: 0,
                    incomeAfterVat: 0,
                    taxExemptExpense: 0,
                    taxableIncome: 0,
                    withheldTax: 0,
                    netAmount: 0
                  }}
                  staffMembers={staffMembers}
                  readOnly={effectiveReadOnly}
                  lockedExceptPayout={payoutOnlyEditable}
                  loading={tableLoading}
                  onChange={(rows) => updateLaborRows(rows)}
                  onAddRow={() => {
                    if (!data || effectiveReadOnly || lockedByVoucher) return;
                    updateLaborRows([...data.laborRows, createLaborRow(periodKey)]);
                  }}
                  onRemoveRow={(id) => {
                    if (!data || effectiveReadOnly || lockedByVoucher) return;
                    handleRemoveRow(
                      data.salaryRows,
                      data.laborRows.filter((row) => row.id !== id)
                    );
                  }}
                />
                </div>
              )
            }
          ]}
        />
      </div>
    </div>
  );
}
