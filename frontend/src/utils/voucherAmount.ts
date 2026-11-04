/**
 * 判断凭证分录金额是否有值。
 * - 空字符串 / null / undefined：无值
 * - 系统自动生成的分录用数值 0 表示空方：默认无值
 * - 手工录入的 0 在表单中存为字符串 '0'：有值，需要显示
 * - 手工凭证历史数据中的数值 0 由调用方通过 numericZeroHasValue 视为有值
 */
export function hasVoucherAmount(
  value: string | number | null | undefined,
  { numericZeroHasValue = false }: { numericZeroHasValue?: boolean } = {}
): boolean {
  if (value === '' || value === null || value === undefined) return false;
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  if (n === 0) return typeof value === 'string' || numericZeroHasValue;
  return true;
}
