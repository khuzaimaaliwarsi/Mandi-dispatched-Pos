// Canonical manual journal request contract; no database or UI dependencies.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isManualJournalAccount(a) {
  return !!a && uuid.test(a.id || '') && a.active === true && a.manual_post_allowed === true;
}
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function cents(value) {
  const s = String(value ?? '').trim() || '0';
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(s)) throw new Error('Enter non-negative amounts with at most two decimal places.');
  const [whole, fraction = ''] = s.split('.');
  return BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0'));
}
function money(n) { return `${n / 100n}.${String(n % 100n).padStart(2, '0')}`; }
export function buildJournalPayload({ date, desc, reference, lines, accounts, today }) {
  if (!validDate(date) || (today && date > today)) throw new Error('Select a valid posting date, not in the future.');
  const description = String(desc || '').trim();
  const ref = String(reference || '').trim();
  if (!description || description.length > 240) throw new Error('Enter a narration of 1–240 characters.');
  if (ref.length > 80) throw new Error('Reference cannot exceed 80 characters.');
  if (!Array.isArray(lines) || lines.length < 2) throw new Error('At least two journal lines are required.');
  const allowed = new Set(accounts.filter(isManualJournalAccount).map(a => a.id));
  let totalDebit = 0n, totalCredit = 0n;
  const normalized = lines.map((line, i) => {
    if (!allowed.has(line.account)) throw new Error(`Line ${i + 1}: select an active account allowed for manual posting.`);
    const debit = cents(line.debit), credit = cents(line.credit);
    if ((debit > 0n) === (credit > 0n)) throw new Error(`Line ${i + 1}: enter either debit or credit, not both.`);
    totalDebit += debit; totalCredit += credit;
    return { chartAccountId: line.account, debit: money(debit), credit: money(credit) };
  });
  if (totalDebit === 0n || totalDebit !== totalCredit) throw new Error('Total debit must equal total credit and be greater than zero.');
  return { effectiveDate: date, description, reference: ref, lines: normalized };
}
