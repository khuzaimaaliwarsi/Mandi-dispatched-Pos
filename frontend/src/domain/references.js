const SEQUENTIAL_PREFIXES = new Set([
  'VCH',
  'RCT',
  'BINV',
  'BPUR',
  'JV',
  'EXP',
  'EREV',
  'RET',
  'TRF',
  'VOID',
  'ADJ',
  'TLY',
  'REST',
  'ISS',
  'SOUT',
  'OST',
  'OP',
  'PAY',
  'REV',
]);

function getPrefix(id) {
  const str = String(id || '').trim();
  const idx = str.indexOf('-');
  if (idx <= 0) return '';
  return str.slice(0, idx).toUpperCase();
}

function isAlreadyFiveDigitSeq(id, prefix) {
  return new RegExp(`^${prefix}-\\d{5}$`).test(String(id || '').trim());
}

export function ensureDisplayRefs(state) {
  if (!state || typeof state !== 'object') return state;

  const existingRefs = state.displayRefs ? { ...state.displayRefs } : {};
  const counters = state.refCounters ? { ...state.refCounters } : {};
  const used = new Set(Object.values(existingRefs));
  let changed = false;

  const register = (rawId) => {
    const id = String(rawId || '').trim();
    if (!id) return;
    if (existingRefs[id]) return;

    const prefix = getPrefix(id);
    if (!SEQUENTIAL_PREFIXES.has(prefix)) return;

    if (isAlreadyFiveDigitSeq(id, prefix) && !used.has(id)) {
      existingRefs[id] = id;
      used.add(id);
      const n = Number(id.slice(prefix.length + 1));
      if (Number.isFinite(n) && n > (counters[prefix] || 0)) {
        counters[prefix] = n;
      }
      changed = true;
      return;
    }

    let nextNum = (counters[prefix] || 0) + 1;
    let candidate = `${prefix}-${String(nextNum).padStart(5, '0')}`;
    while (used.has(candidate)) {
      nextNum += 1;
      candidate = `${prefix}-${String(nextNum).padStart(5, '0')}`;
    }
    counters[prefix] = nextNum;
    existingRefs[id] = candidate;
    used.add(candidate);
    changed = true;
  };

  for (const d of state.docs || []) {
    if (d.invoice) register(d.invoice);
    register(d.id);
    for (const p of d.payments || []) {
      if (p.voucher) register(p.voucher);
      register(p.id);
    }
  }

  for (const t of state.trips || []) {
    for (const g of t.goods || []) {
      for (const p of g.payments || []) {
        if (p.voucher) register(p.voucher);
        register(p.id);
      }
      for (const p of g.bpay || []) {
        if (p.voucher) register(p.voucher);
        register(p.id);
      }
    }
    for (const ex of t.expenses || []) {
      for (const p of ex.payments || []) {
        if (p.voucher) register(p.voucher);
        register(p.id);
      }
    }
    for (const s of t.sales || []) {
      for (const p of s.payments || []) {
        if (p.voucher) register(p.voucher);
        register(p.id);
      }
    }
  }

  for (const iss of state.issues || []) register(iss.id);
  for (const op of state.openStock || []) register(op.id);
  for (const adj of state.adjustments || []) register(adj.id);
  for (const r of state.returns || []) {
    register(r.id);
    for (const p of r.refundPayments || []) {
      if (p.voucher) register(p.voucher);
      register(p.id);
    }
  }
  for (const v of state.voids || []) register(v.id);
  for (const exp of state.businessExpenses || []) {
    register(exp.id);
    if (exp.reversal?.id) register(exp.reversal.id);
  }
  for (const tr of state.transfers || []) register(tr.id);
  for (const jv of state.manualJournals || []) register(jv.id);
  for (const op of state.openParty || []) {
    register(op.id);
    for (const p of op.payments || []) {
      if (p.voucher) register(p.voucher);
      register(p.id);
    }
  }

  if (!changed && state.displayRefs && state.refCounters) return state;
  return {
    ...state,
    displayRefs: existingRefs,
    refCounters: counters,
  };
}

export function formatDisplayRef(idOrRef, stateOrMap) {
  const str = String(idOrRef || '').trim();
  if (!str) return '—';
  const map = stateOrMap?.displayRefs || stateOrMap || {};
  if (map[str]) return map[str];
  return str;
}

export function resolveInternalRef(displayOrInternalId, state) {
  const str = String(displayOrInternalId || '').trim();
  if (!str) return '';
  const map = state?.displayRefs || {};
  if (map[str]) return str;
  for (const [internalId, disp] of Object.entries(map)) {
    if (disp === str) return internalId;
  }
  return str;
}
