import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { D, round2, sub, sumBy, toFixed2 } from '@/domain/money';
import { previewOldestFirst } from '@/domain/settlements';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

function SettlementDialogInner({ direction, scope, title, subtitle, onClose }) {
  const queryClient = useQueryClient();
  const isReceipt = direction === 'RECEIPT';

  const [effectiveDate, setEffectiveDate] = useState(() => todayKarachi());
  const [mode, setMode] = useState('OLDEST_FIRST');
  const [customAmount, setCustomAmount] = useState(null);
  const [manualMap, setManualMap] = useState({});
  const [cashBankAccount, setCashBankAccount] = useState('');
  const [reference, setReference] = useState('');
  const [allowAdvance, setAllowAdvance] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [idempotencyKey] = useState(
    () => `IDEM-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  );

  const { data: eligible = [], isLoading, error: eligibleError, isFetching } = useQuery({
    queryKey: ['settlements', 'eligible', direction, JSON.stringify(scope), effectiveDate],
    queryFn: () => erpService.settlements.getEligible({ direction, scope, effectiveDate }),
  });

  const { data: liquidityAccounts = [] } = useQuery({
    queryKey: ['finance', 'liquidity'],
    queryFn: () => erpService.finance.listLiquidityAccounts(),
  });

  const totalOutstanding = useMemo(() => toFixed2(sumBy(eligible, (ob) => ob.due)), [eligible]);

  const activeAmount = customAmount !== null ? customAmount : totalOutstanding;
  const activeAccount = cashBankAccount || liquidityAccounts[0]?.id || '';

  const preview = useMemo(() => {
    if (!eligible.length) return { allocations: [], error: '' };
    if (mode === 'MANUAL') {
      const rows = eligible.map((ob) => {
        const val = round2(manualMap[ob.id] || 0);
        return {
          obligationId: ob.id,
          ref: ob.ref,
          date: ob.date,
          dueBefore: ob.due,
          allocated: toFixed2(val),
          dueAfter: toFixed2(sub(ob.due, val)),
        };
      });
      return { allocations: rows, error: '' };
    }

    try {
      const amt = round2(activeAmount || 0);
      if (amt.lte(0)) return { allocations: [], error: '' };
      return {
        allocations: previewOldestFirst(eligible, amt, effectiveDate).allocations,
        error: '',
      };
    } catch (err) {
      return { allocations: [], error: err.message };
    }
  }, [eligible, mode, manualMap, activeAmount, effectiveDate]);

  const mutation = useMutation({
    mutationFn: (payload) => erpService.settlements.post(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['saafi'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['settlements'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['stores'] });
      onClose();
    },
    onError: (err) => {
      setErrorMsg(err.message || 'Could not post settlement.');
    },
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');

    const totalToPost =
      mode === 'MANUAL' ? toFixed2(sumBy(Object.values(manualMap), (v) => v || 0)) : activeAmount;

    if (D(totalToPost || 0).lte(0)) {
      setErrorMsg('Enter a positive settlement amount.');
      return;
    }
    if (!activeAccount) {
      setErrorMsg('Select a cash or bank account.');
      return;
    }

    const advanceEnabled = allowAdvance && scope.type === 'PARTY' && mode === 'OLDEST_FIRST';
    if (eligibleError || isFetching || (!advanceEnabled && preview.error)) return;
    if (advanceEnabled) {
      mutation.mutate({
        direction: isReceipt ? 'RECEIPT' : 'PAYMENT', partyId: scope.partyId,
        scope: { type: 'ALL' }, mode, amount: totalToPost, effectiveDate,
        cashBankAccountId: activeAccount, reference, idempotencyKey, allowAdvance: true
      });
      return;
    }
    const selected = mode === 'MANUAL'
      ? eligible.filter((ob) => D(manualMap[ob.id] || 0).gt(0))
      : eligible.filter((ob) => preview.allocations.some((a) => a.obligationId === ob.id));
    const partyIds = [...new Set(selected.map((ob) => ob.partyId))];
    if (partyIds.length !== 1 || !partyIds[0]) { setErrorMsg('Settlement must belong to one named party.'); return; }
    if (selected.some((ob) => mode === 'MANUAL' && D(manualMap[ob.id] || 0).gt(ob.due))) { setErrorMsg('Allocation exceeds bill due.'); return; }
    mutation.mutate({
      direction: isReceipt ? 'RECEIPT' : 'PAYMENT',
      partyId: partyIds[0],
      scope: scope.type === 'PARTY' ? { type: 'ALL' } : scope,
      mode,
      amount: totalToPost,
      effectiveDate,
      cashBankAccountId: activeAccount,
      reference,
      idempotencyKey,
      allocations:
        mode === 'MANUAL'
          ? selected.map((ob) => ({
              obligationId: ob.id,
              amount: manualMap[ob.id] || '0',
            }))
          : [],
    });
  };

  const advanceEnabled = allowAdvance && scope.type === 'PARTY' && mode === 'OLDEST_FIRST';
  const allocLookup = new Map(preview.allocations.map((a) => [a.obligationId, a]));

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={title || (isReceipt ? 'Receive Payment' : 'Make Payment')}
      subtitle={subtitle}
      className="max-w-[880px]"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-[6px] border border-[#dceae7] bg-[#f0f6f5] px-4 py-2.5 text-[12.5px] text-[#334e48]">
          Total eligible outstanding: <strong>Rs. {formatPkr(totalOutstanding)}</strong> · Enter a
          smaller amount for partial settlement. Oldest bills are cleared first; manual allocation
          is also available.
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="settle-date">Settlement Date *</Label>
            <Input
              id="settle-date"
              type="date"
              value={effectiveDate}
              max={todayKarachi()}
              onChange={(e) => { setEffectiveDate(e.target.value); setManualMap({}); setCustomAmount(null); }}
            />
          </div>

          <div>
            <Label htmlFor="settle-account">Cash / Bank Account *</Label>
            <Select
              id="settle-account"
              value={activeAccount}
              onChange={(e) => setCashBankAccount(e.target.value)}
            >
              <option value="">Select account...</option>
              {liquidityAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.label}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="settle-mode">Allocation Mode</Label>
            <Select id="settle-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="OLDEST_FIRST">Oldest-first automatic</option>
              <option value="MANUAL">Manual allocation</option>
            </Select>
          </div>

          <div>
            <Label htmlFor="settle-amount">
              {isReceipt ? 'Amount to receive (PKR)' : 'Amount to pay (PKR)'}
            </Label>
            {mode === 'OLDEST_FIRST' ? (
              <div className="flex gap-1.5">
                <Input
                  id="settle-amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={activeAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                />
                <Button type="button" size="sm" onClick={() => setCustomAmount(totalOutstanding)}>
                  Full
                </Button>
              </div>
            ) : (
              <Input
                id="settle-amount"
                value={formatPkr(sumBy(Object.values(manualMap), (v) => v || 0))}
                readOnly
              />
            )}
          </div>
        </div>

        {scope.type === 'PARTY' && mode === 'OLDEST_FIRST' && (
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={allowAdvance} onChange={e => setAllowAdvance(e.target.checked)} />
            Allow advance for any amount above outstanding
            {advanceEnabled && Number(activeAmount) > Number(totalOutstanding) &&
              <strong> · Advance Rs. {formatPkr(Number(activeAmount) - Number(totalOutstanding))}</strong>}
          </label>
        )}

        <div>
          <Label htmlFor="settle-ref">Reference / Narration</Label>
          <Input
            id="settle-ref"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Cheque no., bank slip, or remarks"
          />
        </div>

        {/* Eligible obligations table */}
        <div className="rounded-[6px] border border-[var(--erp-border)] overflow-x-auto">
          <table className="w-full text-[12px] border-collapse tabular-nums">
            <thead>
              <tr className="bg-[#f5f7fa] text-[#526174]">
                <th className="px-3 py-2 text-left border-b border-[var(--erp-border)]">Date</th>
                <th className="px-3 py-2 text-left border-b border-[var(--erp-border)]">
                  Bill / Ref
                </th>
                <th className="px-3 py-2 text-left border-b border-[var(--erp-border)]">
                  Particulars
                </th>
                <th className="px-3 py-2 text-right border-b border-[var(--erp-border)]">
                  Current Due
                </th>
                <th className="px-3 py-2 text-right border-b border-[var(--erp-border)]">
                  Allocated
                </th>
                <th className="px-3 py-2 text-right border-b border-[var(--erp-border)]">After</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-[var(--erp-muted)]">
                    Loading eligible bills...
                  </td>
                </tr>
              ) : !eligible.length ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-[var(--erp-muted)]">
                    No eligible unpaid bills for the selected date.
                  </td>
                </tr>
              ) : (
                eligible.map((ob) => {
                  const allocRow = allocLookup.get(ob.id);
                  const allocatedVal = allocRow ? allocRow.allocated : '0.00';
                  const afterVal = allocRow ? allocRow.dueAfter : ob.due;
                  return (
                    <tr key={ob.id} className="border-b border-[var(--erp-border)]">
                      <td className="px-3 py-2 whitespace-nowrap">{ob.date}</td>
                      <td className="px-3 py-2 font-medium whitespace-nowrap">
                        {ob.displayRef || ob.ref}
                      </td>
                      <td className="px-3 py-2 text-[var(--erp-muted)]">{ob.desc}</td>
                      <td className="px-3 py-2 text-right">{formatPkr(ob.due)}</td>
                      <td className="px-3 py-2 text-right">
                        {mode === 'MANUAL' ? (
                          <Input
                            type="number"
                            min="0"
                            max={ob.due}
                            step="0.01"
                            value={manualMap[ob.id] ?? ''}
                            onChange={(e) =>
                              setManualMap((prev) => ({
                                ...prev,
                                [ob.id]: e.target.value,
                              }))
                            }
                            className="w-[115px] ml-auto text-right min-h-[30px]"
                            placeholder="0.00"
                          />
                        ) : (
                          formatPkr(allocatedVal)
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-medium">{formatPkr(afterVal)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {(errorMsg || eligibleError || (!advanceEnabled && preview.error)) && (
          <p className="text-[12px] text-[var(--erp-danger)] font-medium">
            {errorMsg || eligibleError?.message || preview.error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={mutation.isPending || isFetching || Boolean(eligibleError) || (!advanceEnabled && (!eligible.length || Boolean(preview.error)))}
          >
            {mutation.isPending
              ? 'Posting...'
              : isReceipt
                ? 'Post Receipt Voucher'
                : 'Post Payment Voucher'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function SettlementDialog({ open, onOpenChange, ...props }) {
  if (!open) return null;
  return <SettlementDialogInner {...props} onClose={() => onOpenChange?.(false)} />;
}
