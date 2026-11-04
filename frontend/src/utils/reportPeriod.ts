import dayjs, { type Dayjs } from 'dayjs';
import { clampMonthRangeToToday } from './dateConstraints';

export function defaultReportPeriod() {
  const now = dayjs();
  const month = now.month() + 1;
  return {
    type: 'month',
    year: now.year(),
    month,
    quarter: Math.ceil(month / 3)
  };
}

export function currentReportMonthPeriod() {
  const now = dayjs();
  return { year: now.year(), month: now.month() + 1 };
}

/** 工资模块默认查询月份（当月） */
export function defaultPayrollMonthDayjs(): Dayjs {
  const { year, month } = currentReportMonthPeriod();
  return dayjs(`${year}-${String(month).padStart(2, '0')}-01`);
}

/** 工资模块默认月份范围（起止均为当月） */
export function defaultPayrollMonthRange(): [Dayjs, Dayjs] {
  const current = defaultPayrollMonthDayjs();
  return [current, current];
}

const PAYROLL_MONTH_RANGE_STORAGE_KEY = 'erp_payroll_month_range';

/** 读取上次工资表查询月份；无记录或无效时回退当月 */
export function loadPayrollMonthRange(): [Dayjs, Dayjs] {
  const fallback = defaultPayrollMonthRange();
  try {
    const raw = localStorage.getItem(PAYROLL_MONTH_RANGE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { start?: unknown; end?: unknown };
    if (typeof parsed.start !== 'string' || typeof parsed.end !== 'string') return fallback;
    const start = dayjs(parsed.start);
    const end = dayjs(parsed.end);
    if (!start.isValid() || !end.isValid()) return fallback;
    return clampMonthRangeToToday([start, end]) ?? fallback;
  } catch {
    return fallback;
  }
}

/** 记录本次工资表查询月份 */
export function savePayrollMonthRange(range: [Dayjs, Dayjs]): void {
  try {
    localStorage.setItem(
      PAYROLL_MONTH_RANGE_STORAGE_KEY,
      JSON.stringify({
        start: range[0].startOf('month').format('YYYY-MM-DD'),
        end: range[1].startOf('month').format('YYYY-MM-DD')
      })
    );
  } catch {
    // 存储失败时不影响查询
  }
}

export function currentReportQuarterPeriod() {
  const now = dayjs();
  const month = now.month() + 1;
  return { year: now.year(), quarter: Math.ceil(month / 3) };
}

export function compareReportMonth(
  a: { year: number; month: number },
  b: { year: number; month: number }
) {
  return a.year * 12 + a.month - (b.year * 12 + b.month);
}

export function compareReportQuarter(
  a: { year: number; quarter: number },
  b: { year: number; quarter: number }
) {
  return a.year * 4 + a.quarter - (b.year * 4 + b.quarter);
}

export function isFutureReportMonth(year: number, month: number) {
  return compareReportMonth({ year, month }, currentReportMonthPeriod()) > 0;
}

export function isFutureReportQuarter(year: number, quarter: number) {
  return compareReportQuarter({ year, quarter }, currentReportQuarterPeriod()) > 0;
}

export function clampReportPeriodToNow<T extends {
  type: 'month' | 'quarter';
  year: number;
  month?: number;
  quarter?: number;
}>(period: T): T {
  if (period.type === 'quarter' && period.quarter != null) {
    if (isFutureReportQuarter(period.year, period.quarter)) {
      const current = currentReportQuarterPeriod();
      return { ...period, year: current.year, quarter: current.quarter };
    }
    return period;
  }
  if (period.month != null && isFutureReportMonth(period.year, period.month)) {
    const current = currentReportMonthPeriod();
    return {
      ...period,
      year: current.year,
      month: current.month,
      quarter: Math.ceil(current.month / 3)
    };
  }
  return period;
}

/** 财务报表默认按当前季度 */
export function defaultReportsPeriod() {
  return { ...defaultReportPeriod(), type: 'quarter' as const };
}

/** 普票减免结转默认与损益结转一致，按季 */
export function defaultTaxExemptionPeriod() {
  return { ...defaultReportPeriod(), type: 'quarter' as const };
}

export function reportPeriodToDateRange(period) {
  const year = period.year;
  if (period.type === 'quarter') {
    const startMonth = (period.quarter - 1) * 3 + 1;
    const endMonth = period.quarter * 3;
    const start = dayjs(
      `${year}-${String(startMonth).padStart(2, '0')}-01`
    ).startOf('day');
    const end = dayjs(`${year}-${String(endMonth).padStart(2, '0')}-01`).endOf('month');
    return [start, end];
  }
  const start = dayjs(`${year}-${String(period.month).padStart(2, '0')}-01`).startOf('day');
  return [start, start.endOf('month')];
}

export function formatQuarterLabel(year: number, quarter: number) {
  return `${year}年Q${quarter}`;
}

export function formatReportPeriod(period) {
  if (period.type === 'quarter') {
    return formatQuarterLabel(period.year, period.quarter);
  }
  return `${period.year}年${period.month}期`;
}

/** 普票减免结转期间键：2026-08 / 2026-Q3 */
export function taxExemptionPeriodKey(period) {
  if (period.type === 'quarter') {
    return `${period.year}-Q${period.quarter}`;
  }
  return `${period.year}-${String(period.month).padStart(2, '0')}`;
}

export function voucherInReportPeriod(dateStr, period) {
  const [start, end] = reportPeriodToDateRange(period);
  const d = dayjs(dateStr);
  return !d.isBefore(start, 'day') && !d.isAfter(end, 'day');
}

export function reportPeriodEndDate(period) {
  const year = period.year;
  if (period.type === 'quarter') {
    const endMonth = period.quarter * 3;
    return dayjs(`${year}-${String(endMonth).padStart(2, '0')}-01`)
      .endOf('month')
      .format('YYYY-MM-DD');
  }
  return dayjs(`${year}-${String(period.month).padStart(2, '0')}-01`)
    .endOf('month')
    .format('YYYY-MM-DD');
}

export function formatTaxExemptionPeriod(period) {
  if (period.type === 'quarter') {
    return formatQuarterLabel(period.year, period.quarter);
  }
  return `${period.year}年${period.month}月`;
}

export function parseTaxExemptionPeriodKey(key, type = 'month') {
  const periodType = type || 'month';
  if (periodType === 'quarter' || /-Q[1-4]$/.test(key)) {
    const match = key.match(/^(\d{4})-Q([1-4])$/);
    if (match) {
      return { type: 'quarter', year: +match[1], quarter: +match[2] };
    }
  }
  const match = key.match(/^(\d{4})-(\d{2})$/);
  if (match) {
    return { type: 'month', year: +match[1], month: +match[2] };
  }
  return defaultReportPeriod();
}

export function formatStoredTaxExemptionPeriod(voucher) {
  if (!voucher?.taxExemptionPeriod) return '';
  const period = parseTaxExemptionPeriodKey(
    voucher.taxExemptionPeriod,
    voucher.taxExemptionPeriodType || 'month'
  );
  return formatTaxExemptionPeriod(period);
}

/** 损益结转默认按当前季度 */
export function defaultProfitLossClosingPeriod() {
  return { ...defaultReportPeriod(), type: 'quarter' as const };
}

export function formatStoredProfitLossClosingPeriod(voucher: {
  profitLossClosingPeriod?: string;
  profitLossClosingPeriodType?: string;
}) {
  if (!voucher?.profitLossClosingPeriod) return '';
  const period = parseTaxExemptionPeriodKey(
    voucher.profitLossClosingPeriod,
    voucher.profitLossClosingPeriodType || 'month'
  );
  return formatReportPeriod({ ...period, type: period.type || 'month' });
}

export function expectedProfitLossClosingDate(voucher: {
  profitLossClosingPeriod?: string;
  profitLossClosingPeriodType?: string;
}) {
  if (!voucher?.profitLossClosingPeriod) return '';
  const period = parseTaxExemptionPeriodKey(
    voucher.profitLossClosingPeriod,
    voucher.profitLossClosingPeriodType || 'month'
  );
  return reportPeriodEndDate({ ...period, type: period.type || 'month' });
}

/** 结转凭证应使用的日期：当前期间最后一天 */
export function expectedCarryForwardDate(voucher) {
  if (!voucher?.taxExemptionPeriod) return '';
  const period = parseTaxExemptionPeriodKey(
    voucher.taxExemptionPeriod,
    voucher.taxExemptionPeriodType || 'month'
  );
  return reportPeriodEndDate(period);
}
