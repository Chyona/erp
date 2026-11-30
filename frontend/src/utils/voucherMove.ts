import type { Voucher } from '../types';

/** 目标下拉中的「移到最后」 */
export const MOVE_TARGET_END = 'end';
/** 目标下拉中的「该月暂无凭证，作为第一张」 */
export const MOVE_TARGET_FIRST = 'first';

export type MoveTargetValue = number | typeof MOVE_TARGET_END | typeof MOVE_TARGET_FIRST;

export function getVoucherMonth(date: string): string {
  return String(date || '').slice(0, 7);
}

/** 年月偏移：'2026-10' + 1 → '2026-11' */
export function shiftYearMonth(yearMonth: string, delta: number): string {
  const [year, month] = String(yearMonth || '').split('-').map(Number);
  if (!year || !month) return yearMonth;
  const total = year * 12 + (month - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

function voucherNum(voucher: Voucher): number {
  return parseInt(voucher.voucherNumber, 10) || 0;
}

function sameTypeVouchers(vouchers: Voucher[], source: Voucher): Voucher[] {
  const type = source.voucherType || '记';
  return vouchers.filter((v) => (v.voucherType || '记') === type);
}

/** 目标年月选项：从凭证所在月到最新凭证月（至少包含下个月）。 */
export function buildMoveMonthOptions(
  vouchers: Voucher[],
  source: Voucher
): Array<{ value: string; label: string }> {
  const sourceMonth = getVoucherMonth(source.date);
  if (!sourceMonth) return [];

  const monthCounts = new Map<string, number>();
  for (const voucher of sameTypeVouchers(vouchers, source)) {
    const month = getVoucherMonth(voucher.date);
    if (!month) continue;
    monthCounts.set(month, (monthCounts.get(month) || 0) + 1);
  }

  const latest = [...monthCounts.keys()].reduce(
    (max, month) => (month > max ? month : max),
    sourceMonth
  );
  const nextMonth = shiftYearMonth(sourceMonth, 1);
  const endMonth = nextMonth > latest ? nextMonth : latest;

  const options: Array<{ value: string; label: string }> = [];
  for (let month = sourceMonth; month <= endMonth; month = shiftYearMonth(month, 1)) {
    const count = monthCounts.get(month) || 0;
    const parts = [month];
    if (month === sourceMonth) parts.push('本月');
    parts.push(count ? `${count} 张` : '暂无凭证');
    options.push({ value: month, label: parts.join(' · ') });
    if (options.length > 240) break;
  }
  return options;
}

/** 目标年月内可选的目标凭证（移到该凭证之前）。
 *  本月只列当前凭证之后、且跳过紧邻的下一张（移到它之前等于不移动）；
 *  末尾附「移到最后」；目标月无凭证时返回「作为第一张」。
 */
export function buildMoveTargetOptions(
  vouchers: Voucher[],
  source: Voucher,
  month: string
): Array<{ value: MoveTargetValue; label: string }> {
  if (!month) return [];
  const sourceMonth = getVoucherMonth(source.date);
  const sourceNum = voucherNum(source);

  const monthVouchers = sameTypeVouchers(vouchers, source)
    .filter((voucher) => getVoucherMonth(voucher.date) === month)
    .sort((a, b) => voucherNum(a) - voucherNum(b));

  if (month === sourceMonth) {
    const after = monthVouchers.filter((voucher) => voucherNum(voucher) > sourceNum);
    // 紧邻的下一张作为「之前」目标等于原地不动，排除
    const candidates = after.slice(1);
    if (!candidates.length) {
      return after.length ? [{ value: MOVE_TARGET_END, label: '（移到最后）' }] : [];
    }
    return [
      ...candidates.map((voucher) => ({
        value: voucherNum(voucher),
        label: `${voucher.voucherNo}　${voucher.date}`
      })),
      { value: MOVE_TARGET_END, label: '（移到最后）' }
    ];
  }

  if (!monthVouchers.length) {
    return [{ value: MOVE_TARGET_FIRST, label: '（该月暂无凭证，将作为第一张）' }];
  }

  return [
    ...monthVouchers.map((voucher) => ({
      value: voucherNum(voucher),
      label: `${voucher.voucherNo}　${voucher.date}`
    })),
    { value: MOVE_TARGET_END, label: '（移到最后）' }
  ];
}
