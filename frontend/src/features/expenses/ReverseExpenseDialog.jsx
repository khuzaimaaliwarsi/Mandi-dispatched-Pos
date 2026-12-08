import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatPkr } from '@/lib/formatters';

export function ReverseExpenseDialog({ expense, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [reason, setReason] = useState('');
  const { data: session } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => erpService.auth.me(),
  });
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) => erpService.expenses.reverse(expense.id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to reverse expense.'),
  });

  if (!open || !expense) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate({ effectiveDate: date, reason });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Reverse Expense — ${expense.id}`}
      subtitle={`${expense.category} · Rs. ${formatPkr(expense.amount)} (${expense.method})`}
      className="max-w-[480px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="rounded-[6px] border border-[#f2d3d3] bg-[var(--erp-danger-soft)] px-3.5 py-2.5 text-[12px] text-[var(--erp-danger)]">
          Reversing this voucher preserves the original record and posts a counter-entry restoring
          Rs. {formatPkr(expense.amount)} to <strong>{expense.method}</strong>.
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="re-date">Reversal Date *</Label>
            <Input
              id="re-date"
              type="date"
              value={date}
              min={expense.date}
              max={todayKarachi()}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="re-actor">Actor *</Label>
            <Input id="re-actor" value={session?.user?.displayName || ''} readOnly />
          </div>
        </div>

        <div>
          <Label htmlFor="re-reason">Reversal Reason *</Label>
          <Input
            id="re-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mandatory reason for reversal"
          />
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" disabled={mutation.isPending}>
            {mutation.isPending ? 'Reversing...' : 'Confirm Reversal'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
