import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function StockOutDialog({ item, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [reason, setReason] = useState('Damage');
  const [qty, setQty] = useState('');
  const [narration, setNarration] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const stockQuery = useQuery({
    queryKey: ['inventory', 'stockOutAsOf', item?.id, date],
    queryFn: () => erpService.inventory.listItemsWithStock(date),
    enabled: Boolean(open && item?.id && date && date <= todayKarachi()),
  });
  const selectedStock = stockQuery.data?.find((row) => row.id === item?.id);
  const rawAvailable = selectedStock?.availableQty;
  const available = rawAvailable == null ? NaN : Number(rawAvailable);
  const hasAvailable = stockQuery.isSuccess && Number.isSafeInteger(available) && available >= 0;

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.stockOut(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to post stock out.'),
  });

  if (!open || !item) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    const quantity = Number(qty);
    if (!date || date > todayKarachi()) {
      setErrorMsg('Movement date cannot be in the future.');
      return;
    }
    if (!hasAvailable || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > available) {
      setErrorMsg('Enter a positive whole quantity within the available warehouse stock.');
      return;
    }
    if (!narration.trim()) {
      setErrorMsg('A stock loss narration is required.');
      return;
    }
    mutation.mutate({ itemId: item.id, effectiveDate: date, adjustmentKind: reason, quantity, reason: narration.trim() });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Stock Out — ${item.name}`}
      subtitle={`Warehouse stock as of selected date: ${hasAvailable ? `${available} pcs` : stockQuery.isError ? 'Unavailable' : '—'}`}
      className="max-w-[480px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="so-date">Movement Date *</Label>
            <Input
              id="so-date"
              type="date"
              value={date}
              max={todayKarachi()}
              required
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="so-reason">Reason *</Label>
            <Select id="so-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="Damage">Damage</option>
              <option value="Breakage">Breakage</option>
              <option value="Expiry">Expiry Disposal</option>
              <option value="Loss">Count / Shrinkage Loss</option>
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="so-qty">Quantity (Pieces) *</Label>
          <Input
            id="so-qty"
            type="number"
            min="1"
            max={hasAvailable ? available : undefined}
            required
            step="1"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="so-narration">Narration *</Label>
          <Input
            id="so-narration"
            required
            value={narration}
            onChange={(e) => setNarration(e.target.value)}
            placeholder="Mandatory explanation for stock loss"
          />
        </div>

        {stockQuery.isError && <p className="text-[12px] text-[var(--erp-danger)]">Unable to load warehouse stock for the selected date.</p>}
        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" disabled={mutation.isPending || stockQuery.isFetching || !hasAvailable || available === 0}>
            {mutation.isPending ? 'Posting...' : 'Record Stock Out'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
