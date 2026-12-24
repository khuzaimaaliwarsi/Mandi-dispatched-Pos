import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { TripLoadFields, validTripLoad } from './TripLoadFields';
import { StoreStartTripDialog } from './StoreStartTripDialog';

function StartTripDialogInner({ trip, onOpenChange }) {
  const queryClient = useQueryClient();
  const [dispatchDate, setDispatchDate] = useState(() => {
    const today = todayKarachi();
    return trip.date && trip.date > today ? trip.date : today;
  });
  const [dispatchTime, setDispatchTime] = useState('09:00');
  const [errorMsg, setErrorMsg] = useState('');
  const [load, setLoad] = useState(() => ({ unitId: trip.registered_load?.unitId || '', quantity: trip.registered_load?.quantity || '', bagCount: trip.registered_load?.bagCount || '' }));
  const [rdId, setRdId] = useState(trip.rd?.id || trip.rd_party_id || '');
  const { data: units = [], isLoading: unitsLoading } = useQuery({
    queryKey: ['settings', 'units', 'commodity-active'],
    queryFn: () => erpService.settings.getUnits({ commodityOnly: true, activeOnly: true }),
  });

  const mutation = useMutation({
    mutationFn: () =>
      erpService.trips.dispatch(trip.id, {
        effectiveDate: dispatchDate,
        dispatchDate,
        dispatchTime,
        tripLoad: load,
        rdPartyId: rdId || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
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
    if (!validTripLoad(load.unitId, load.quantity) || !units.some(u => u.id === load.unitId)) {
      setErrorMsg('Select a measurement unit and enter a positive quantity (up to 6 decimals).');
      return;
    }
    if (!mutation.isPending) mutation.mutate();
  };

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Start Trip — ${trip.code || trip.display_code || 'Trip'}`}
      subtitle={`${trip.truck} · ${trip.from} → ${trip.to}${trip.storeName ? ` (Held at ${trip.storeName})` : ''}`}
      className="max-w-[600px]"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-[12.5px] text-[var(--erp-muted)]">
          Confirm actual departure date, time, measurement unit, quantity and RD. Historical holding store details will be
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

        <TripLoadFields prefix="dispatch-load" bagCount={load.bagCount} units={units} unitId={load.unitId} quantity={load.quantity}
          savedLoad={trip.registered_load} onChange={setLoad} />
        <div>
          <Label htmlFor="dispatch-rd">RD (Destination Selling Party)</Label>
          <PartySelectWithCreate id="dispatch-rd" role="Receiver" value={rdId} onChange={(id) => setRdId(id)}
            placeholder="Select RD (required before Saafi Bikri)..." />
        </div>
        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="default" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending || unitsLoading}>
            {mutation.isPending ? 'Starting...' : 'Confirm Dispatch'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function StartTripDialog({ trip, open, onOpenChange }) {
  if (!open || !trip) return null;
  return trip.status === 'At Store'
    ? <StoreStartTripDialog key={trip.id} trip={trip} onOpenChange={onOpenChange} />
    : <StartTripDialogInner key={trip.id} trip={trip} onOpenChange={onOpenChange} />;
}
