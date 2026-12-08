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

function VoidSaleDialogInner({ invoice, onClose }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [cashBankAccount, setCashBankAccount] = useState('');
  const [narration, setNarration] = useState('');
  const { data: meData } = useQuery({ queryKey: ['auth', 'me'], queryFn: () => erpService.auth.me(), staleTime: 60000 });
  const actor = meData?.user?.displayName || meData?.user?.username || '';
  const [confirmPhysicalReturn, setConfirmPhysicalReturn] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const { data: liquidityAccounts = [] } = useQuery({
    queryKey: ['finance', 'liquidity'],
    queryFn: () => erpService.finance.listLiquidityAccounts(),
  });

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.voidSale(invoice.id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      onClose();
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to void sale invoice.'),
  });

  const refundDue = Number(invoice.received || 0);
  const activeAccount = cashBankAccount || liquidityAccounts[0]?.id || '';

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!confirmPhysicalReturn) { setErrorMsg('Confirm physical return before voiding.'); return; }
    if (!actor) { setErrorMsg('Authenticated user is required.'); return; }
    if (!narration.trim()) { setErrorMsg('Void reason is required.'); return; }
    if (refundDue > 0 && !activeAccount) { setErrorMsg('Select a refund account.'); return; }
    mutation.mutate({
      effectiveDate: date,
      cashBankAccountId: refundDue > 0 ? activeAccount : null,
      reason: narration,
      confirmPhysicalReturn,
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Return / Void — ${invoice.invoice}`}
      subtitle={`${invoice.party} · Original Date ${invoice.date}`}
      className="max-w-[540px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="rounded-[6px] border border-[#f2d3d3] bg-[var(--erp-danger-soft)] px-4 py-2.5 text-[12.5px] text-[var(--erp-danger)]">
          Original Net: <strong>Rs. {formatPkr(invoice.invoiceNet)}</strong> · Cash Refund:{' '}
          <strong>Rs. {formatPkr(invoice.received)}</strong> · Cancel Unpaid:{' '}
          <strong>Rs. {formatPkr(invoice.outstanding)}</strong>. Original stock cost will be
          restored upon physical return confirmation.
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="vs-date">Void Effective Date *</Label>
            <Input
              id="vs-date"
              type="date"
              value={date}
              min={invoice.date}
              max={todayKarachi()}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="vs-actor">Actor (Logged-in User)</Label>
            <Input
              id="vs-actor"
              value={actor}
              readOnly
              placeholder="Loading authenticated user..."
            />
          </div>
        </div>

        {refundDue > 0 && (
          <div>
            <Label htmlFor="vs-account">Refund Cash / Bank Account *</Label>
            <Select
              id="vs-account"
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
        )}

        <div>
          <Label htmlFor="vs-narration">Reason / Narration *</Label>
          <Input
            id="vs-narration"
            value={narration}
            onChange={(e) => setNarration(e.target.value)}
            placeholder="Mandatory reason for full sale void"
          />
        </div>

        <label className="flex items-center gap-2 text-[12.5px] text-[var(--erp-ink)] cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={confirmPhysicalReturn}
            onChange={(e) => { setConfirmPhysicalReturn(e.target.checked); setErrorMsg(''); }}
          />
          <span>Confirm full void and physical return of all sold Bardana stock</span>
        </label>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" disabled={mutation.isPending || !confirmPhysicalReturn || !actor || !narration.trim() || (refundDue > 0 && !activeAccount)}>
            {mutation.isPending ? 'Voiding...' : 'Confirm Full Void'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function VoidSaleDialog({ invoice, open, onOpenChange }) {
  if (!open || !invoice) return null;
  return (
    <VoidSaleDialogInner
      key={invoice.invoice}
      invoice={invoice}
      onClose={() => onOpenChange?.(false)}
    />
  );
}
