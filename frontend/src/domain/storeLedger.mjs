// Stock quantities are stored as NUMERIC(18,6).
export function kgUnits(value) {
  const match = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(String(value ?? '0'));
  if (!match) throw new Error('Invalid stock quantity');
  const units = BigInt(match[2]) * 1000000n + BigInt((match[3] || '').padEnd(6, '0'));
  return match[1] ? -units : units;
}
export function kgString(units) {
  const sign = units < 0n ? '-' : '';
  const n = units < 0n ? -units : units;
  return sign + String(n / 1000000n) + '.' + String(n % 1000000n).padStart(6, '0');
}
export function buildStoreStatement(movements, { from = '', to = '' } = {}) {
  // The API returns reverse posting order. Preserve posting order for same-day rows.
  const ordered = movements.map((m, i) => ({ ...m, date: String(m.movement_date || '').slice(0, 10), order: i }))
    .filter(m => !to || m.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || b.order - a.order);
  let balance = 0n, opening = 0n, received = 0n, dispatched = 0n;
  const rows = [];
  for (const m of ordered) {
    const incoming = kgUnits(m.in_kg), outgoing = kgUnits(m.out_kg);
    balance += incoming - outgoing;
    if (from && m.date < from) { opening = balance; continue; }
    received += incoming;
    dispatched += outgoing;
    rows.push({ ...m, id: m.reference + ':' + m.source_trip_code + ':' + m.order, balance: kgString(balance) });
  }
  return { opening: kgString(opening), received: kgString(received), dispatched: kgString(dispatched), closing: kgString(balance), rows };
}
export function formatKg(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n.toLocaleString('en-PK', { maximumFractionDigits: 6 }) + ' KG' : '—';
}
