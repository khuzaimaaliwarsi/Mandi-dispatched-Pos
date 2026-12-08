import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function StockTallyDialog({ item, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [countedQty, setCountedQty] = useState(() => String(item?.availableQty ?? item?.totalQty ?? 0));
  const [reason, setReason] = useState('');
  const [rate, setRate] = useState(() => String(item?.avgCost ?? item?.cost ?? item?.current_purchase_cost ?? 0));
  const [batch, setBatch] = useState('');
  const [expiry, setExpiry] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const stockQuery = useQuery({
    queryKey: ['inventory', 'tallyAsOf', item?.id, date],
    queryFn: () => erpService.inventory.listItemsWithStock(date),
    enabled: Boolean(open && item?.id && date && date <= todayKarachi()),
    staleTime: 0,
  });
  const stockRow = stockQuery.data?.find((row) => row.id === item?.id);
  const rawStock = stockRow?.availableQty;
  const systemQty = rawStock == null ? NaN : Number(rawStock);
  const stockReady = stockQuery.isSuccess && !stockQuery.isFetching && Number.isSafeInteger(systemQty) && systemQty >= 0;

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.tally(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to post stock tally.'),
  });

  if (!open || !item) return null;

  const isGain = stockReady && Number(countedQty) > systemQty;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (mutation.isPending) return;
    setErrorMsg('');
    const counted = Number(countedQty);
    if (!date || date > todayKarachi() || !stockReady) {
      setErrorMsg('Select a valid date and wait for warehouse stock to load.');
      return;
    }
    if (!String(countedQty).trim() || !Number.isSafeInteger(counted) || counted < 0) {
      setErrorMsg('Enter a non-negative whole physical count.');
      return;
    }
    if (!reason.trim()) {
      setErrorMsg('Reason / audit note is required.');
      return;
    }
    const delta = counted - systemQty;
    if (delta === 0) {
      setErrorMsg('Physical count matches system stock. No adjustment required.');
      return;
    }
    if (delta > 0 && (!String(rate).trim() || !Number.isFinite(Number(rate)) || Number(rate) <= 0)) {
      setErrorMsg('Enter a positive gain unit cost.');
      return;
    }
    if (delta > 0 && item.policy === 'FEFO' && (!batch.trim() || !expiry || expiry < date)) {
      setErrorMsg('FEFO gain requires a batch and valid non-expired expiry date.');
      return;
    }
    mutation.mutate({
      itemId: item.id,
      effectiveDate: date,
      adjustmentKind: delta > 0 ? 'Tally Gain' : 'Tally Loss',
      quantity: Math.abs(delta),
      countedQty: counted,
      reason: reason.trim(),
      valuationRate: delta > 0 ? rate : '0.00',
      batch: delta > 0 ? batch.trim() : '',
      expiryDate: delta > 0 && expiry ? expiry : null,
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Stock Tally — ${item.name}`}
      subtitle={`System warehouse count as of selected date: ${stockReady ? `${systemQty} pcs` : stockQuery.isError ? 'Unavailable' : '—'}`}
      className="max-w-[500px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="tl-date">Tally Date *</Label>
            <Input
              id="tl-date"
              type="date"
              value={date}
              max={todayKarachi()}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="tl-counted">Physical Counted Qty *</Label>
            <Input
              id="tl-counted"
              type="number"
              min="0"
              step="1"
              value={countedQty}
              onChange={(e) => setCountedQty(e.target.value)}
            />
          </div>
        </div>

        <div>
          <Label htmlFor="tl-reason">Reason / Audit Note *</Label>
          <Input
            id="tl-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Physical stock verification variance reason"
          />
        </div>

        {isGain && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd]">
            <div>
              <Label htmlFor="tl-rate">Gain Unit Cost (PKR)</Label>
              <Input
                id="tl-rate"
                type="number"
                min="0"
                step="0.01"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="tl-batch">Batch {item.policy === 'FEFO' ? '*' : ''}</Label>
              <Input id="tl-batch" value={batch} onChange={(e) => setBatch(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="tl-expiry">Expiry {item.policy === 'FEFO' ? '*' : ''}</Label>
              <Input
                id="tl-expiry"
                type="date"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
              />
            </div>
          </div>
        )}

        {stockQuery.isError && <p className="text-[12px] text-[var(--erp-danger)]">Unable to load stock for selected date.</p>}
        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Posting...' : 'Save Tally Adjustment'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
