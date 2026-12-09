import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function StartTripDialogInner({ trip, onOpenChange }) {
  const queryClient = useQueryClient();
  const [dispatchDate, setDispatchDate] = useState(() => {
    const today = todayKarachi();
    return trip.date && trip.date > today ? trip.date : today;
  });
  const [dispatchTime, setDispatchTime] = useState('09:00');
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      erpService.trips.dispatch(trip.id, {
        effectiveDate: dispatchDate,
        dispatchDate,
        dispatchTime,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => {
      setErrorMsg(err.message || 'Unable to start trip.');
    },
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!dispatchDate || !dispatchTime) {
      setErrorMsg('Actual departure date and time are required.');
      return;
    }
    if (dispatchDate < trip.date) {
      setErrorMsg(`Departure date cannot precede registration date (${trip.date}).`);
      return;
    }
    mutation.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Start Trip — ${trip.code || trip.display_code || 'Trip'}`}
      subtitle={`${trip.truck} · ${trip.from} → ${trip.to}${trip.storeName ? ` (Held at ${trip.storeName})` : ''}`}
      className="max-w-[460px]"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-[12.5px] text-[var(--erp-muted)]">
          Confirm actual departure date and time. Historical holding store details will be
          preserved.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="start-dispatch-date">Actual Departure Date *</Label>
            <Input
              id="start-dispatch-date"
              type="date"
              value={dispatchDate}
              min={trip.date}
              onChange={(e) => setDispatchDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="start-dispatch-time">Actual Departure Time *</Label>
            <Input
              id="start-dispatch-time"
              type="time"
              value={dispatchTime}
              onChange={(e) => setDispatchTime(e.target.value)}
            />
          </div>
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="default" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Starting...' : 'Confirm Dispatch'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function StartTripDialog({ trip, open, onOpenChange }) {
  if (!open || !trip) return null;
  return <StartTripDialogInner key={trip.id} trip={trip} onOpenChange={onOpenChange} />;
}
