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

function TripVoidDialogInner({ trip, onClose }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [cashBankAccount, setCashBankAccount] = useState('');
  const [narration, setNarration] = useState('');
  const [actor, setActor] = useState('Unverified Local Operator');
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const { data: liquidityAccounts = [] } = useQuery({
    queryKey: ['finance', 'liquidity'],
    queryFn: () => erpService.finance.listLiquidityAccounts(),
  });

  const mutation = useMutation({
    mutationFn: (payload) => erpService.saafiBikri.void(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      onClose();
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to void trip Saafi Bikri.'),
  });

  const totalSale = Number(trip.netSaafiBikri || trip.grossSaafiBikri || 0);
  const totalReceived = Number(trip.netRDReceived || 0);
  const totalDue = Math.max(0, totalSale - totalReceived);
  const activeAccount = cashBankAccount || liquidityAccounts[0]?.id || '';

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate({
      tripId: trip.id,
      date,
      cashBankAccount: totalReceived > 0 ? activeAccount : '',
      narration,
      confirmVoid,
      actor: actor.trim() || 'Unverified Local Operator',
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Void Saafi Bikri — ${trip.displayRef || trip.display_code || trip.tripCode || trip.id}`}
      subtitle={`RD: ${trip.rdName || trip.rd?.name || 'RD'}`}
      className="max-w-[540px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="rounded-[6px] border border-[#f2d3d3] bg-[var(--erp-danger-soft)] px-4 py-2.5 text-[12.5px] text-[var(--erp-danger)]">
          Recognized Saafi Bikri: <strong>Rs. {formatPkr(totalSale)}</strong> · Cash Refund:{' '}
          <strong>Rs. {formatPkr(totalReceived)}</strong> · Cancel Unpaid AR:{' '}
          <strong>Rs. {formatPkr(totalDue)}</strong>. Actual incurred trip costs remain recorded.
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="tv-date">Void Effective Date *</Label>
            <Input
              id="tv-date"
              type="date"
              value={date}
              max={todayKarachi()}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="tv-actor">Actor (Demo Attribution) *</Label>
            <Input
              id="tv-actor"
              value={actor}
              onChange={(e) => setActor(e.target.value)}
              placeholder="Operator name"
            />
          </div>
        </div>

        {totalReceived > 0 && (
          <div>
            <Label htmlFor="tv-account">Refund Cash / Bank Account *</Label>
            <Select
              id="tv-account"
              value={activeAccount}
              onChange={(e) => setCashBankAccount(e.target.value)}
            >
              <option value="">Select account...</option>
              {liquidityAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name || acc.label}
                </option>
              ))}
            </Select>
          </div>
        )}

        <div>
          <Label htmlFor="tv-narration">Reason / Narration *</Label>
          <Input
            id="tv-narration"
            value={narration}
            onChange={(e) => setNarration(e.target.value)}
            placeholder="Mandatory reason for voiding trip Saafi Bikri"
          />
        </div>

        <label className="flex items-center gap-2 text-[12.5px] text-[var(--erp-ink)] cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={confirmVoid}
            onChange={(e) => setConfirmVoid(e.target.checked)}
          />
          <span>Confirm full void of closed trip Saafi Bikri revenue</span>
        </label>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" disabled={mutation.isPending}>
            {mutation.isPending ? 'Voiding...' : 'Confirm Trip Sale Void'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function TripVoidDialog({ trip, open, onOpenChange }) {
  if (!open || !trip) return null;
  return <TripVoidDialogInner key={trip.id} trip={trip} onClose={() => onOpenChange?.(false)} />;
}
