import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { TripLoadFields, validTripLoad } from './TripLoadFields';
import { RdAllocationFields } from './RdAllocationFields';
import { StoreDispatchCosts } from './StoreDispatchCosts';
import { prepareDispatchCosts } from '@/domain/storeDispatchCosts.mjs';
import { normalizeDriverPhone, isValidDriverPhone } from '@/features/stores/storeDispatchFormUtils';

function dispatchedKgPreview(quantity, unit) {
  if (!unit || !/^\d{1,12}(?:\.\d{1,6})?$/.test(String(quantity)) || Number(quantity) <= 0) return null;
  const kg = new Decimal(quantity).mul(unit.kgPerUnit);
  if (!kg.isFinite() || kg.decimalPlaces() > 6) return null;
  return kg;
}

export function StoreStartTripDialog({ trip, onOpenChange }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [time, setTime] = useState('09:00');
  const [receiptId, setReceiptId] = useState('');
  const [load, setLoad] = useState(() => ({ unitId: '', quantity: '' }));
  const [truck, setTruck] = useState('');
  const [destination, setDestination] = useState(trip.to || '');
  const [bags, setBags] = useState('');
  const [driver, setDriver] = useState('');
  const [phone, setPhone] = useState('');
  const [rdId, setRdId] = useState(trip.rd?.id || trip.rd_party_id || '');
  const [allocations, setAllocations] = useState(() => (trip.rd_allocations || []).map(a => ({ ...a })));
  const [error, setError] = useState('');
  const [expenses, setExpenses] = useState([]);
  const [bardana, setBardana] = useState([]);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const { data: lots = [], isPending: loadingLots, error: lotsError } = useQuery({
    queryKey: ['trips', 'store-stock', trip.id],
    queryFn: () => erpService.trips.storeStock(trip.id),
  });
  const { data: units = [], isPending: loadingUnits } = useQuery({
    queryKey: ['settings', 'units', 'commodity-active'],
    queryFn: () => erpService.settings.getUnits({ commodityOnly: true, activeOnly: true }),
  });
  const currentLot = lots.find(l => l.receipt_id === receiptId) || lots.find(l => Number(l.available_weight_kg) > 0);
  const selectedUnitId = load.unitId || (units.some(u => u.id === currentLot?.unit_id)
    ? currentLot.unit_id
    : (units.some(u => u.id === trip.registered_load?.unitId) ? trip.registered_load.unitId : ''));
  const unit = units.find(u => u.id === selectedUnitId);
  const kg = useMemo(() => dispatchedKgPreview(load.quantity, unit), [load.quantity, unit]);
  const available = new Decimal(currentLot?.available_weight_kg || '0');
  const hasStock = lots.some(l => Number(l.available_weight_kg) > 0);

  const mutation = useMutation({
    mutationFn: () => erpService.trips.startFromStore(trip.id, {
      ...prepareDispatchCosts(expenses, bardana),
      receiptId: currentLot.receipt_id,
      dispatchedDate: date,
      dispatchTime: time,
      tripLoad: { unitId: selectedUnitId, quantity: load.quantity },
      actualLoadedBags: Number(bags),
      truckRegistration: truck.trim(),
      destinationCity: destination.trim(),
      driverName: driver.trim(),
      driverPhone: phone,
      rdPartyId: allocations.length ? allocations[0].rdPartyId : rdId || null,
      ...(allocations.length ? { rdAllocations: allocations.map(({ rdPartyId, quantityKg }) => ({ rdPartyId, quantityKg })) } : {}),
      idempotencyKey,
    }),
    onSuccess: (dispatch) => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['stores'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      onOpenChange(false);
      if (dispatch?.tripId) navigate(`/trips/${dispatch.tripId}`);
    },
    onError: (err) => setError(err.message || 'Unable to dispatch this truck.'),
  });

  function submit(e) {
    e.preventDefault();
    setError('');
    if (!currentLot || !hasStock || available.lte(0)) return setError('No stock remaining in this store lot.');
    if (!date || date < (currentLot.received_date || '').slice(0, 10) || date > todayKarachi() || !time) {
      return setError('Select a valid departure date and time, not before the stock receipt.');
    }
    if (!truck.trim() || !destination.trim()) return setError('Truck number and destination are required.');
    if (!validTripLoad(selectedUnitId, load.quantity) || !kg || kg.lte(0)) {
      return setError('Select a unit and enter a valid dispatch quantity.');
    }
    if (kg.gt(available)) return setError(`Only ${available.toString()} KG available in this lot.`);
    if (!/^\d+$/.test(bags) || Number(bags) < 1 || Number(bags) > 1000000000 || !Number.isSafeInteger(Number(bags))) {
      return setError('Enter the actual whole number of bags physically loaded.');
    }
    if (allocations.length) {
      const ids = allocations.map(a => a.rdPartyId);
      if (ids.some(id => !id) || new Set(ids).size !== ids.length ||
          allocations.some(a => !/^\d{1,12}(?:\.\d{1,6})?$/.test(String(a.quantityKg)) || new Decimal(a.quantityKg).lte(0))) {
        return setError('Select distinct RDs and enter positive allocated KG for each.');
      }
      const total = allocations.reduce((sum, a) => sum.plus(a.quantityKg), new Decimal(0));
      if (!total.eq(kg)) return setError(`RD allocation must total ${kg.toString()} KG for this truck.`);
    }
    if (!isValidDriverPhone(phone)) return setError('Driver phone must be exactly 11 digits or blank.');
    try { prepareDispatchCosts(expenses, bardana); } catch (err) { return setError(err.message); }
    if (!mutation.isPending) mutation.mutate();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!mutation.isPending) onOpenChange(open); }}
      title={`Start Trip — ${trip.code || trip.display_code || 'At Store'}`}
      subtitle={`${trip.storeName || 'Store'} · Available stock: ${lots.reduce((sum, lot) => sum + Number(lot.available_weight_kg || 0), 0).toLocaleString('en-PK')} KG`}
      className="max-w-[650px]">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-[12.5px] text-[var(--erp-muted)]">
          Enter how much to send in this truck. The remaining stock stays at store. A separate Registered Trip will be created automatically.
        </p>
        {loadingLots ? <p className="text-sm">Loading store stock...</p> : lotsError ? <p role="alert" className="text-sm text-red-700">{lotsError.message}</p> : !hasStock ?
          <p role="status" className="text-sm">All store stock has been dispatched. No more trips can start from this purchase.</p> : (
          <>
            <div>
              <Label htmlFor="store-trip-lot">Commodity / Lot *</Label>
              <Select id="store-trip-lot" value={currentLot?.receipt_id || ''} onChange={(e) => { setReceiptId(e.target.value); setLoad({ unitId: '', quantity: '' }); }}>
                {lots.filter(l => Number(l.available_weight_kg) > 0).map(l => (
                  <option key={l.receipt_id} value={l.receipt_id}>{l.commodity} · Lot {l.lot_number || '—'} · Available {new Decimal(l.available_weight_kg).toFixed()} KG</option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label htmlFor="store-trip-date">Actual Departure Date *</Label>
                <Input id="store-trip-date" type="date" value={date} min={currentLot?.received_date?.slice(0, 10) || trip.date} max={todayKarachi()} onChange={e => setDate(e.target.value)} /></div>
              <div><Label htmlFor="store-trip-time">Actual Departure Time *</Label>
                <Input id="store-trip-time" type="time" value={time} onChange={e => setTime(e.target.value)} /></div>
              <div><Label htmlFor="store-trip-truck">Truck Registration *</Label>
                <Input id="store-trip-truck" value={truck} maxLength={40} onChange={e => setTruck(e.target.value)} placeholder="e.g. LES-4412" /></div>
              <div><Label htmlFor="store-trip-dest">Destination City *</Label>
                <Input id="store-trip-dest" value={destination} maxLength={80} onChange={e => setDestination(e.target.value)} /></div>
            </div>
            <TripLoadFields prefix="store-trip-load" showBags={false} units={units} unitId={selectedUnitId} quantity={load.quantity} onChange={setLoad} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label htmlFor="store-trip-bags">Actual Loaded Bags * (manual)</Label>
                <Input id="store-trip-bags" type="number" min="1" step="1" value={bags} onChange={e => setBags(e.target.value)} /></div>
              <div className="rounded-md border border-[var(--erp-border)] p-2.5 text-sm">
                <div>Dispatch: <strong>{kg ? `${kg.toString()} KG` : '—'}</strong></div>
                <div>Remaining: <strong>{kg && kg.lte(available) ? available.minus(kg).toString() : available.toString()} KG</strong></div>
              </div>
              <div><Label htmlFor="store-trip-driver">Driver Name</Label><Input id="store-trip-driver" value={driver} maxLength={80} onChange={e => setDriver(e.target.value)} /></div>
              <div><Label htmlFor="store-trip-phone">Driver Phone (11 digits)</Label>
                <Input id="store-trip-phone" type="tel" inputMode="numeric" maxLength={11} value={phone} onChange={e => setPhone(normalizeDriverPhone(e.target.value))} /></div>
            </div>
            {!allocations.length && <div><Label htmlFor="store-trip-rd">RD (Destination Selling Party)</Label>
              <PartySelectWithCreate id="store-trip-rd" role="Receiver" value={rdId} onChange={setRdId} placeholder="Select RD (required before Saafi Bikri)..." /></div>}
            <RdAllocationFields value={allocations} initialRdId={rdId}
              onChange={rows => { setAllocations(rows); setRdId(rows[0]?.rdPartyId || ''); }} />
            {allocations.length > 0 && kg && <p className="text-xs text-[var(--erp-muted)]">Allocate exactly {kg.toString()} KG for this truck.</p>}
            <StoreDispatchCosts date={date} expenses={expenses} setExpenses={setExpenses}
              bardana={bardana} setBardana={setBardana} disabled={mutation.isPending} />
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" disabled={mutation.isPending} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={loadingLots || loadingUnits || mutation.isPending || !hasStock}>
            {mutation.isPending ? 'Dispatching...' : 'Confirm Dispatch'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
