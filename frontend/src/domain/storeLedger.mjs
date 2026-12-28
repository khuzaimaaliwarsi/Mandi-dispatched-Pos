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
  let bagBalance = 0, bagOpening = 0, bagsIn = 0, bagsOut = 0;
  const rows = [];
  for (const m of ordered) {
    const incoming = kgUnits(m.in_kg), outgoing = kgUnits(m.out_kg);
    balance += incoming - outgoing;
    bagBalance = bagBalance == null || m.in_bags == null || m.out_bags == null
      ? null : bagBalance + Number(m.in_bags) - Number(m.out_bags);
    if (from && m.date < from) { opening = balance; bagOpening = bagBalance; continue; }
    bagsIn = bagsIn == null || m.in_bags == null ? null : bagsIn + Number(m.in_bags);
    bagsOut += Number(m.out_bags || 0);
    received += incoming;
    dispatched += outgoing;
    rows.push({ ...m, id: m.reference + ':' + m.source_trip_code + ':' + m.order, balance: kgString(balance), bag_balance: bagBalance });
  }
  return { opening: kgString(opening), received: kgString(received), dispatched: kgString(dispatched), closing: kgString(balance), bagOpening, bagsIn, bagsOut, bagClosing: bagBalance, rows };
}
export function formatKg(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return '—';
  const rounded = Number(n.toFixed(2));
  return `${rounded.toLocaleString('en-US', { maximumFractionDigits: 2 })} KG`;
}
