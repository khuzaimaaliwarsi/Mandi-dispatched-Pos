import { formatIsoDate } from '@/domain/dates';
import { formatDisplayRef } from '@/domain/references';

export function formatPkr(value, { prefix = false } = {}) {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  const absFormatted = Math.abs(num).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = num < 0 ? '-' : '';
  return prefix ? `${sign}Rs. ${absFormatted}` : `${sign}${absFormatted}`;
}

export function formatDateCell(value) {
  return formatIsoDate(value);
}

export function formatRefCell(value, stateOrMap) {
  return formatDisplayRef(value, stateOrMap);
}
