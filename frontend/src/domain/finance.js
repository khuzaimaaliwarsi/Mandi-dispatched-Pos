import { D, add, maxD, round2, sub, sumBy, toFixed2 } from './money';
import {
  COA_BASE,
  buildJournalEntries,
  getAccountBalance,
  getAccountMeta,
  getLiquidityKeys,
} from './accounting';
import { formatIsoDate, todayKarachi } from './dates';
import { formatDisplayRef } from './references';

export const COA_TYPES = ['Asset', 'Liability', 'Income', 'Equity', 'Expense'];

export const COA_GROUPS = {
  Asset: ['Current Assets', 'Fixed Assets', 'Other Assets', 'Cash & Bank'],
  Liability: ['Current Liabilities', 'Long-Term Liabilities'],
  Income: ['Operating Revenue', 'Non-Operating Income'],
  Equity: ['Equity'],
  Expense: ['Direct Costs', 'Operating Expenses', 'Finance & Other Expenses'],
};

export const PROTECTED_CONTROL_KEYS = new Set([
  'WIP',
  'STOCK',
  'SITE',
  'AR',
  'AP',
  'DEFER',
  'TRREV',
  'INVREV',
  'TRCOGS',
  'INVCOGS',
]);

const BASE_CODES = {
  WIP: '1-001',
  STOCK: '1-002',
  SITE: '1-003',
  AR: '1-004',
  AP: '2-001',
  DEFER: '2-002',
  TRREV: '3-001',
  INVREV: '3-002',
  EQ: '4-001',
  OWNCAP: '4-002',
  DRAW: '4-003',
  TRCOGS: '5-001',
  INVCOGS: '5-002',
  OPEX: '5-003',
  ADJ: '5-004',
};

const GROUP_CODE_RANGES = {
  'Asset|Current Assets': { prefix: '1', start: 5 },
  'Asset|Cash & Bank': { prefix: '1', start: 101 },
  'Asset|Fixed Assets': { prefix: '1', start: 201 },
  'Asset|Other Assets': { prefix: '1', start: 301 },
  'Liability|Current Liabilities': { prefix: '2', start: 3 },
  'Liability|Long-Term Liabilities': { prefix: '2', start: 201 },
  'Income|Operating Revenue': { prefix: '3', start: 3 },
  'Income|Non-Operating Income': { prefix: '3', start: 201 },
  'Equity|Equity': { prefix: '4', start: 4 },
  'Expense|Direct Costs': { prefix: '5', start: 5 },
  'Expense|Operating Expenses': { prefix: '5', start: 101 },
  'Expense|Finance & Other Expenses': { prefix: '5', start: 201 },
};

function getReservedSystemAndLiquidityCodes(state) {
  const used = new Set(Object.values(BASE_CODES));
  const journal = buildJournalEntries(state);
  const liqKeys = getLiquidityKeys(state, journal);
  liqKeys.forEach((_, idx) => {
    used.add(`1-${String(101 + idx).padStart(3, '0')}`);
  });
  return used;
}

export function generateNextChartCode(state, kind, group, excludeId = '') {
  const used = getReservedSystemAndLiquidityCodes(state);
  for (const c of state?.coa || []) {
    if (excludeId && c.id === excludeId) continue;
    if (c.code) used.add(String(c.code).trim());
  }
  const range = GROUP_CODE_RANGES[`${kind}|${group}`] || {
    prefix: String(Math.max(1, COA_TYPES.indexOf(kind) + 1)),
    start: 1,
  };
  let seq = range.start;
  let candidate = `${range.prefix}-${String(seq).padStart(3, '0')}`;
  while (used.has(candidate)) {
    seq += 1;
    candidate = `${range.prefix}-${String(seq).padStart(3, '0')}`;
  }
  return candidate;
}

export function ensureUniqueChartCodes(state) {
  if (!state || typeof state !== 'object' || !(state.coa || []).length) return state;
  const used = getReservedSystemAndLiquidityCodes(state);
  let changed = false;

  const nextCoa = (state.coa || []).map((c) => {
    const rawCode = String(c.code || '').trim();
    if (rawCode && !used.has(rawCode)) {
      used.add(rawCode);
      return c;
    }
    const range = GROUP_CODE_RANGES[`${c.kind}|${c.group}`] || {
      prefix: String(Math.max(1, COA_TYPES.indexOf(c.kind) + 1)),
      start: 1,
    };
    let seq = range.start;
    let candidate = `${range.prefix}-${String(seq).padStart(3, '0')}`;
    while (used.has(candidate)) {
      seq += 1;
      candidate = `${range.prefix}-${String(seq).padStart(3, '0')}`;
    }
    used.add(candidate);
    changed = true;
    return { ...c, code: candidate };
  });

  return changed ? { ...state, coa: nextCoa } : state;
}

export function listChartOfAccounts(state) {
  const journal = buildJournalEntries(state);
  const liqKeys = getLiquidityKeys(state, journal);
  const customCoa = state.coa || [];

  const list = Object.entries(COA_BASE).map(([key, meta]) => ({
    key,
    code: BASE_CODES[key] || '0-000',
    name: meta.name,
    type: meta.type,
    group: meta.group,
    protected: PROTECTED_CONTROL_KEYS.has(key),
    system: true,
  }));

  liqKeys.forEach((lk, idx) => {
    list.push({
      key: lk,
      code: `1-${String(101 + idx).padStart(3, '0')}`,
      name: lk.slice(2),
      type: 'Asset',
      group: 'Cash & Bank',
      protected: false,
      system: true,
      liquidity: true,
    });
  });

  customCoa.forEach((c) => {
    list.push({
      key: c.id,
      code: c.code,
      name: c.name,
      type: c.kind,
      group: c.group,
      protected: false,
      system: false,
    });
  });

  return list;
}

function consolidateLiquidityJournalRows(entries = []) {
  const out = [];
  const voucherGroups = new Map();
  for (const j of entries) {
    const dir = D(j.debit || 0).gt(0) ? 'in' : 'out';
    if (!j.ref || j.stream === 'Journal' || j.stream === 'Opening') {
      out.push(j);
      continue;
    }
    const key = `${j.date}|${j.ref}|${j.account}|${j.stream || ''}|${dir}`;
    if (!voucherGroups.has(key)) {
      const merged = {
        ...j,
        _descs: j.desc ? [j.desc] : [],
      };
      voucherGroups.set(key, merged);
      out.push(merged);
    } else {
      const grp = voucherGroups.get(key);
      grp.debit = toFixed2(round2(add(grp.debit || 0, j.debit || 0)));
      grp.credit = toFixed2(round2(add(grp.credit || 0, j.credit || 0)));
      if (j.desc && !grp._descs.includes(j.desc)) {
        grp._descs.push(j.desc);
        grp.desc = `${grp._descs[0]} (+${grp._descs.length - 1} more)`;
      }
    }
  }
  return out;
}

export function buildCashAccountStatement(
  accountKey,
  state,
  { from = '', to = todayKarachi() } = {}
) {
  const journal = buildJournalEntries(state);
  const allRows = consolidateLiquidityJournalRows(journal.filter((j) => j.account === accountKey));

  const opening = from
    ? round2(
        sumBy(
          allRows.filter((j) => j.date < from),
          (j) => sub(j.debit, j.credit)
        )
      )
    : D(0);

  let running = opening;
  const rows = allRows
    .filter((j) => (!from || j.date >= from) && (!to || j.date <= to))
    .map((j, idx) => {
      running = round2(add(running, sub(j.debit, j.credit)));
      return {
        id: `${j.date}-${j.ref}-${idx}`,
        date: formatIsoDate(j.date),
        ref: j.ref,
        displayRef: j.displayRef || formatDisplayRef(j.ref, state),
        desc: j.desc,
        party: j.party || '—',
        stream: j.stream || '—',
        debit: j.debit,
        credit: j.credit,
        running: toFixed2(running),
      };
    });

  const totalDebit = round2(sumBy(rows, (r) => r.debit));
  const totalCredit = round2(sumBy(rows, (r) => r.credit));

  return {
    accountKey,
    accountName: accountKey.startsWith('L:') ? accountKey.slice(2) : accountKey,
    opening: toFixed2(opening),
    rows,
    totalDebit: toFixed2(totalDebit),
    totalCredit: toFixed2(totalCredit),
    closing: toFixed2(running),
  };
}

export function buildCashBook(
  state,
  { from = '', to = todayKarachi(), accountKey = '', stream = '' } = {}
) {
  const journal = buildJournalEntries(state);
  const allLiq = consolidateLiquidityJournalRows(
    journal.filter(
      (j) =>
        String(j.account).startsWith('L:') &&
        (!accountKey || j.account === accountKey) &&
        (!stream || j.stream === stream)
    )
  );

  const opening = from
    ? round2(
        sumBy(
          allLiq.filter((j) => j.date < from),
          (j) => sub(j.debit, j.credit)
        )
      )
    : D(0);

  let running = opening;
  const rows = allLiq
    .filter((j) => (!from || j.date >= from) && (!to || j.date <= to))
    .map((j, idx) => {
      running = round2(add(running, sub(j.debit, j.credit)));
      return {
        id: `CB-${j.date}-${j.ref}-${idx}`,
        date: formatIsoDate(j.date),
        ref: j.ref,
        displayRef: j.displayRef || formatDisplayRef(j.ref, state),
        account: j.account.slice(2),
        stream: j.stream || '—',
        party: j.party || '—',
        desc: j.desc,
        debit: j.debit,
        credit: j.credit,
        running: toFixed2(running),
      };
    });

  return {
    opening: toFixed2(opening),
    rows,
    totalIn: toFixed2(sumBy(rows, (r) => r.debit)),
    totalOut: toFixed2(sumBy(rows, (r) => r.credit)),
    closing: toFixed2(running),
  };
}

export function buildTrialBalance(state, { from = '', to = todayKarachi() } = {}) {
  const journal = buildJournalEntries(state);
  const accounts = listChartOfAccounts(state);
  const accountMap = new Map(accounts.map((a) => [a.key, a]));

  for (const j of journal) {
    if (!accountMap.has(j.account)) {
      const meta = getAccountMeta(j.account, state.coa);
      accountMap.set(j.account, {
        key: j.account,
        code: '9-000',
        name: meta.name,
        type: meta.type,
        group: meta.group,
      });
    }
  }

  const rows = [];
  for (const acc of accountMap.values()) {
    const accEntries = journal.filter((j) => j.account === acc.key);
    const openingSigned = from
      ? round2(
          sumBy(
            accEntries.filter((j) => j.date < from),
            (j) => sub(j.debit, j.credit)
          )
        )
      : D(0);

    const periodEntries = accEntries.filter(
      (j) => (!from || j.date >= from) && (!to || j.date <= to)
    );
    const periodDebit = round2(sumBy(periodEntries, (j) => j.debit));
    const periodCredit = round2(sumBy(periodEntries, (j) => j.credit));
    const closingSigned = round2(add(openingSigned, sub(periodDebit, periodCredit)));

    if (openingSigned.eq(0) && periodDebit.eq(0) && periodCredit.eq(0) && closingSigned.eq(0)) {
      continue;
    }

    rows.push({
      key: acc.key,
      code: acc.code,
      name: acc.name,
      type: acc.type,
      openingDr: toFixed2(maxD(openingSigned, 0)),
      openingCr: toFixed2(maxD(openingSigned.negated(), 0)),
      periodDr: toFixed2(periodDebit),
      periodCr: toFixed2(periodCredit),
      closingDr: toFixed2(maxD(closingSigned, 0)),
      closingCr: toFixed2(maxD(closingSigned.negated(), 0)),
    });
  }

  rows.sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name));

  const totals = {
    openingDr: toFixed2(sumBy(rows, (r) => r.openingDr)),
    openingCr: toFixed2(sumBy(rows, (r) => r.openingCr)),
    periodDr: toFixed2(sumBy(rows, (r) => r.periodDr)),
    periodCr: toFixed2(sumBy(rows, (r) => r.periodCr)),
    closingDr: toFixed2(sumBy(rows, (r) => r.closingDr)),
    closingCr: toFixed2(sumBy(rows, (r) => r.closingCr)),
  };

  const closingDiff = sub(totals.closingDr, totals.closingCr);

  return {
    rows,
    totals,
    closingDiff: toFixed2(closingDiff),
    balanced:
      D(totals.openingDr).eq(totals.openingCr) &&
      D(totals.periodDr).eq(totals.periodCr) &&
      closingDiff.eq(0),
  };
}

export function buildBalanceSheet(state, asOfDate = todayKarachi()) {
  const journal = buildJournalEntries(state);
  const accounts = listChartOfAccounts(state);
  const customCoa = state.coa || [];

  const assets = [];
  const liabilities = [];
  const equity = [];

  for (const acc of accounts) {
    const signed = getAccountBalance(journal, acc.key, asOfDate);
    if (signed.eq(0)) continue;
    if (acc.type === 'Asset') {
      assets.push({ key: acc.key, code: acc.code, name: acc.name, amount: toFixed2(signed) });
    } else if (acc.type === 'Liability') {
      liabilities.push({
        key: acc.key,
        code: acc.code,
        name: acc.name,
        amount: toFixed2(signed.negated()),
      });
    } else if (acc.type === 'Equity') {
      equity.push({
        key: acc.key,
        code: acc.code,
        name: acc.name,
        amount: toFixed2(signed.negated()),
      });
    }
  }

  const periodJournal = journal.filter((j) => j.date <= asOfDate);
  const recognizedIncome = round2(
    sumBy(
      periodJournal.filter((j) => getAccountMeta(j.account, customCoa).type === 'Income'),
      (j) => sub(j.credit, j.debit)
    )
  );
  const recognizedExpense = round2(
    sumBy(
      periodJournal.filter((j) => getAccountMeta(j.account, customCoa).type === 'Expense'),
      (j) => sub(j.debit, j.credit)
    )
  );
  const accumulatedResult = round2(sub(recognizedIncome, recognizedExpense));

  const totalAssets = round2(sumBy(assets, (a) => a.amount));
  const totalLiabilities = round2(sumBy(liabilities, (l) => l.amount));
  const ownerEquity = round2(sumBy(equity, (e) => e.amount));
  const totalEquity = round2(add(ownerEquity, accumulatedResult));
  const totalLiabilitiesAndEquity = round2(add(totalLiabilities, totalEquity));
  const difference = round2(sub(totalAssets, totalLiabilitiesAndEquity));

  return {
    asOfDate,
    assets,
    liabilities,
    equity,
    accumulatedResult: toFixed2(accumulatedResult),
    totalAssets: toFixed2(totalAssets),
    totalLiabilities: toFixed2(totalLiabilities),
    ownerEquity: toFixed2(ownerEquity),
    totalEquity: toFixed2(totalEquity),
    totalLiabilitiesAndEquity: toFixed2(totalLiabilitiesAndEquity),
    difference: toFixed2(difference),
    balanced: difference.eq(0),
  };
}
