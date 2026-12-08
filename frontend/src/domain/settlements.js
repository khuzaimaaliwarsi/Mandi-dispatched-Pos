import { D, add, minD, round2, sub, sumBy, toFixed2 } from './money';

export function getObligationDue(obligation, asOfDate = '9999-12-31') {
  if (!obligation || obligation.date > asOfDate) return D(0);
  const original = round2(obligation.amount || 0);
  const credits = round2(
    sumBy(
      (obligation.credits || []).filter((c) => c.date <= asOfDate),
      (c) => c.amount || 0
    )
  );
  const settled = round2(
    sumBy(
      (obligation.payments || []).filter((p) => p.date <= asOfDate && !p.reversed),
      (p) => p.amount || 0
    )
  );
  return round2(sub(sub(original, credits), settled));
}

export function previewOldestFirst(obligations, amount, effectiveDate = '9999-12-31') {
  const totalAmount = round2(amount);
  if (totalAmount.lte(0)) {
    throw new Error('Settlement amount must be positive.');
  }

  const eligible = (obligations || [])
    .map((ob) => ({ ob, due: getObligationDue(ob, effectiveDate) }))
    .filter(({ ob, due }) => ob.date <= effectiveDate && due.gt(0))
    .sort(
      (a, b) =>
        a.ob.date.localeCompare(b.ob.date) ||
        (a.ob.seq || 0) - (b.ob.seq || 0) ||
        String(a.ob.id).localeCompare(String(b.ob.id))
    );

  const totalEligibleDue = round2(sumBy(eligible, (x) => x.due));
  if (totalAmount.gt(totalEligibleDue)) {
    throw new Error('Settlement amount exceeds total eligible outstanding.');
  }

  let remaining = totalAmount;
  const allocations = [];
  for (const { ob, due } of eligible) {
    const alloc = minD(remaining, due);
    if (alloc.gt(0)) {
      allocations.push({
        obligationId: ob.id,
        ref: ob.ref,
        date: ob.date,
        dueBefore: toFixed2(due),
        allocated: toFixed2(alloc),
        dueAfter: toFixed2(sub(due, alloc)),
      });
      remaining = sub(remaining, alloc);
    }
    if (remaining.eq(0)) break;
  }

  return {
    totalAmount: toFixed2(totalAmount),
    totalEligibleDue: toFixed2(totalEligibleDue),
    allocations,
  };
}

export function validateManualAllocation(
  obligations,
  manualAllocations,
  totalAmount,
  effectiveDate = '9999-12-31'
) {
  const target = round2(totalAmount);
  if (target.lte(0)) {
    throw new Error('Settlement amount must be positive.');
  }

  let sumAlloc = D(0);
  const result = [];

  for (const entry of manualAllocations || []) {
    const alloc = round2(entry.amount || 0);
    if (alloc.lt(0)) {
      throw new Error('Allocation cannot be negative.');
    }
    if (alloc.eq(0)) continue;
    const ob = obligations.find((x) => x.id === entry.obligationId);
    if (!ob) {
      throw new Error(`Obligation ${entry.obligationId} not found.`);
    }
    if (ob.date > effectiveDate) {
      throw new Error(`Obligation ${ob.ref} post-dates payment date.`);
    }
    const due = getObligationDue(ob, effectiveDate);
    if (alloc.gt(due)) {
      throw new Error(`Allocation for ${ob.ref} exceeds current due (${toFixed2(due)}).`);
    }
    sumAlloc = add(sumAlloc, alloc);
    result.push({
      obligationId: ob.id,
      ref: ob.ref,
      dueBefore: toFixed2(due),
      allocated: toFixed2(alloc),
      dueAfter: toFixed2(sub(due, alloc)),
    });
  }

  if (!sumAlloc.eq(target)) {
    throw new Error(
      `Sum of allocations (${toFixed2(sumAlloc)}) must equal voucher amount (${toFixed2(target)}).`
    );
  }

  return result;
}
