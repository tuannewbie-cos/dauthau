/**
 * Deterministic Vietnamese VNĐ currency formatting & magnitude readout utilities.
 */

export function formatVndDots(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '';
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${grouped}`;
}

/**
 * Deterministic live Vietnamese unit readout:
 * - 500 -> "500 đồng"
 * - 500000 -> "500 nghìn đồng"
 * - 520500 -> "520 nghìn 500 đồng"
 * - 450000000 -> "450 triệu đồng"
 * - 450500000 -> "450 triệu 500 nghìn đồng"
 * - 5800000000 -> "5 tỷ 800 triệu đồng"
 * - 68200000000 -> "68 tỷ 200 triệu đồng"
 * - 72000000000 -> "72 tỷ đồng"
 */
export function formatVndWords(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '';
  const abs = Math.round(Math.abs(value));
  const prefix = value < 0 ? 'âm ' : '';

  if (abs === 0) return '0 đồng';
  if (abs < 1_000) return `${prefix}${abs} đồng`;

  const ty = Math.floor(abs / 1_000_000_000);
  const trieu = Math.floor((abs % 1_000_000_000) / 1_000_000);
  const nghin = Math.floor((abs % 1_000_000) / 1_000);
  const dong = abs % 1_000;

  const parts: string[] = [];
  if (ty > 0) parts.push(`${formatVndDots(ty)} tỷ`);
  if (trieu > 0) parts.push(`${trieu} triệu`);
  if (nghin > 0 && ty === 0) parts.push(`${nghin} nghìn`);
  else if (nghin > 0 && ty > 0 && trieu === 0) parts.push(`${nghin} nghìn`);
  if (dong > 0 && ty === 0 && trieu === 0) parts.push(`${dong}`);

  return `${prefix}${parts.join(' ')} đồng`;
}

export function formatVndWithWords(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return 'Chưa rõ';
  if (value === 0) return '0 VNĐ';
  const dots = formatVndDots(value);
  const words = formatVndWords(value).replace(/ đồng$/, '');
  return `${dots} VNĐ (${words})`;
}

export function parseShorthandVnd(raw: string): number {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return 0;
  // If user typed Vietnamese decimal shorthand like "68,2" (single comma with 1-2 decimals and no dots)
  if (/^\d+,\d{1,3}$/.test(cleaned)) {
    return Number(cleaned.replace(',', '.')) || 0;
  }
  const digitsOnly = cleaned.replace(/[^\d]/g, '');
  return digitsOnly ? Number(digitsOnly) : 0;
}
