import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function PartyOpeningDialog({ party, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [side, setSide] = useState('CREDIT');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) => erpService.parties.addOpeningBalance(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to add opening balance.'),
  });

  if (!open || !party) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate({
      partyId: party.id,
      date,
      side,
      amount,
      ref,
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Opening Balance — ${party.name}`}
      subtitle="Pre-operations cutover balance (offset to Opening Equity, not income/expense)."
      className="max-w-[480px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="po-date">Opening Date *</Label>
            <Input
              id="po-date"
              type="date"
              value={date}
              max={todayKarachi()}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="po-side">Balance Side *</Label>
            <Select id="po-side" value={side} onChange={(e) => setSide(e.target.value)}>
              <option value="CREDIT">Credit — Payable</option>
              <option value="DEBIT">Debit — Receivable</option>
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="po-amount">Opening Outstanding (PKR) *</Label>
          <Input
            id="po-amount"
            type="number"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
          />
        </div>
        <div>
          <Label htmlFor="po-ref">Reference / Notes</Label>
          <Input
            id="po-ref"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            placeholder="Prior ledger cutover ref"
          />
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Opening Balance'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
