import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

export function SupplierReturnDialog({ item, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [purchaseId, setPurchaseId] = useState('');
  const [date, setDate] = useState(() => todayKarachi());
  const [mode, setMode] = useState('CREDIT_REFUND');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [exchangeBatch, setExchangeBatch] = useState('');
  const [exchangeExpiry, setExchangeExpiry] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const { data: eligibleLots = [], isLoading } = useQuery({
    queryKey: ['inventory', 'returnLots', item?.id],
    queryFn: () => erpService.inventory.listEligibleSupplierReturnLots(item?.id || ''),
    enabled: Boolean(open && item?.id),
  });

  const activeLot =
    eligibleLots.find((l) => l.purchaseId === purchaseId) || eligibleLots[0] || null;

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.supplierReturn(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to process supplier return.'),
  });

  if (!open || !item) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!activeLot) {
      setErrorMsg('No eligible purchase lot available to return.');
      return;
    }
    mutation.mutate({
      purchaseId: activeLot.purchaseId,
      date,
      qty,
      reason,
      mode,
      exchangeBatch,
      exchangeExpiry,
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Supplier Return / Exchange — ${item.name}`}
      subtitle="Return stock against original purchase layer or record equal-value replacement."
      className="max-w-[580px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        {isLoading ? (
          <div className="py-4 text-[12px] text-[var(--erp-muted)]">Loading purchase lots...</div>
        ) : !eligibleLots.length ? (
          <div className="py-4 text-[12.5px] text-[var(--erp-muted)]">
            No remaining purchase lots available for supplier return on this item.
          </div>
        ) : (
          <>
            <div>
              <Label htmlFor="sr-lot">Original Purchase Lot *</Label>
              <Select
                id="sr-lot"
                value={activeLot?.purchaseId || ''}
                onChange={(e) => setPurchaseId(e.target.value)}
              >
                {eligibleLots.map((l) => (
                  <option key={l.purchaseId} value={l.purchaseId}>
                    {l.displayRef || 'Purchase'} · {l.batch || 'No batch'} ·{' '}
                    {l.supplierName || l.supplier || l.party || 'Unknown supplier'} · {l.date} · Rem:{' '}
                    {l.remainingQty} pcs @ Rs. {formatPkr(l.rate)} (AP Due: Rs.{' '}
                    {formatPkr(l.remainingPayable)})
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="sr-date">Return Date *</Label>
                <Input
                  id="sr-date"
                  type="date"
                  value={date}
                  min={activeLot?.date}
                  max={todayKarachi()}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="sr-mode">Return Type *</Label>
                <Select id="sr-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="CREDIT_REFUND">Credit / Refund</option>
                  <option value="EXCHANGE">Equal-Value Exchange</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="sr-qty">Quantity (max {activeLot?.remainingQty}) *</Label>
                <Input
                  id="sr-qty"
                  type="number"
                  min="1"
                  max={activeLot?.remainingQty}
                  step="1"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                />
              </div>
            </div>

            {mode === 'EXCHANGE' && item.policy === 'FEFO' && (
              <div className="grid grid-cols-2 gap-3 p-3 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd]">
                <div>
                  <Label htmlFor="sr-ebatch">Replacement Batch *</Label>
                  <Input
                    id="sr-ebatch"
                    value={exchangeBatch}
                    onChange={(e) => setExchangeBatch(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="sr-eexp">Replacement Expiry *</Label>
                  <Input
                    id="sr-eexp"
                    type="date"
                    value={exchangeExpiry}
                    onChange={(e) => setExchangeExpiry(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div>
              <Label htmlFor="sr-reason">Narration / Reason *</Label>
              <Input
                id="sr-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for supplier return or exchange"
              />
            </div>
          </>
        )}

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {eligibleLots.length > 0 && (
            <Button type="submit" variant="primary" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving...' : 'Post Supplier Return'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
