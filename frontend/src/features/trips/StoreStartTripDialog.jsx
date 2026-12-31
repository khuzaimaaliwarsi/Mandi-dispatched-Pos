import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { formatKg } from '@/domain/storeLedger.mjs';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { RdAllocationFields } from './RdAllocationFields';
import { StoreDispatchCosts } from './StoreDispatchCosts';
import { prepareDispatchCosts } from '@/domain/storeDispatchCosts.mjs';
import { normalizeDriverPhone, isValidDriverPhone } from '@/features/stores/storeDispatchFormUtils';

export function StoreStartTripDialog({ trip, onOpenChange }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [time, setTime] = useState('09:00');
  const [receiptId, setReceiptId] = useState('');
  const [truck, setTruck] = useState('');
  const [destination, setDestination] = useState(trip.to || '');
  const [bags, setBags] = useState('');
  const [rentPerBag, setRentPerBag] = useState('');
  const [driver, setDriver] = useState('');
  const [phone, setPhone] = useState('');
  const [rdId, setRdId] = useState(trip.rd?.id || trip.rd_party_id || '');
  const [allocations, setAllocations] = useState(() => (trip.rd_allocations || []).map(a => ({ ...a })));
  const [error, setError] = useState('');
  const [receivedBags, setReceivedBags] = useState('');
  const [countKey, setCountKey] = useState(() => crypto.randomUUID());
  const [expenses, setExpenses] = useState([]);
  const [bardana, setBardana] = useState([]);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const { data: lots = [], isPending: loadingLots, error: lotsError } = useQuery({
    queryKey: ['trips', 'store-stock', trip.id],
    queryFn: () => erpService.trips.storeStock(trip.id),
  });
  const currentLot = lots.find(l => l.receipt_id === receiptId) || lots.find(l => Number(l.available_weight_kg) > 0);
  const available = new Decimal(currentLot?.available_weight_kg || '0');
  const kg = useMemo(() => {
    const count = Number(bags);
    const remaining = Number(currentLot?.available_bags);
    if (!/^\d+$/.test(bags) || !Number.isSafeInteger(count) || count < 1 || !remaining || count > remaining) return null;
    return count === remaining ? available : available.mul(count).div(remaining).toDecimalPlaces(6);
  }, [bags, currentLot?.available_bags, currentLot?.available_weight_kg]);
  const totalStoreRent = useMemo(() => {
    const count = Number(bags);
    if (!/^\d+$/.test(bags) || !Number.isSafeInteger(count) || count < 1) return null;
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(rentPerBag) || Number(rentPerBag) <= 0) return null;
    return new Decimal(count).mul(rentPerBag).toDecimalPlaces(2);
  }, [bags, rentPerBag]);
  const syncStoreRent = (nextBags, nextRate, lotPartyId) => {
    const count = Number(nextBags);
    const validBags = /^\d+$/.test(nextBags) && Number.isSafeInteger(count) && count >= 1;
    const validRate = /^\d{1,10}(?:\.\d{1,2})?$/.test(nextRate) && Number(nextRate) > 0;
    setExpenses((rows) => {
      const existing = rows.find((r) => r.key === 'auto-store-rent');
      if (!validBags || !validRate) {
        return existing ? rows.filter((r) => r.key !== 'auto-store-rent') : rows;
      }
      const amount = new Decimal(count).mul(nextRate).toDecimalPlaces(2).toFixed(2);
      const details = `${count} bags × Rs. ${nextRate}/bag`;
      const partyId = existing?.partyId || lotPartyId || '';
      if (existing) {
        return rows.map((r) =>
          r.key === 'auto-store-rent'
            ? { ...r, role: 'Store', partyId, amount, details }
            : r
        );
      }
      return [
        ...rows,
        {
          key: 'auto-store-rent',
          role: 'Store',
          partyId,
          amount,
          payMode: 'unpaid',
          paidAmount: '',
          accountId: '',
          details,
        },
      ];
    });
  };
  const hasStock = lots.some(l => Number(l.available_weight_kg) > 0);

  const countMutation = useMutation({
    mutationFn: () => erpService.stores.confirmBags(currentLot.store_id, currentLot.receipt_id, {
      bags: Number(receivedBags), idempotencyKey: countKey
    }),
    onSuccess: () => {
      setReceivedBags(''); setCountKey(crypto.randomUUID()); setError('');
      queryClient.invalidateQueries({ queryKey: ['trips', 'store-stock', trip.id] });
      queryClient.invalidateQueries({ queryKey: ['stores'] });
    },
    onError: err => setError(err.message || 'Unable to confirm bags')
  });
  const mutation = useMutation({
    mutationFn: () => erpService.trips.startFromStore(trip.id, {
      ...prepareDispatchCosts(expenses, bardana),
      receiptId: currentLot.receipt_id,
      dispatchedDate: date,
      dispatchTime: time,
      actualLoadedBags: Number(bags),
      truckRegistration: truck.trim(),
      destinationCity: destination.trim(),
      driverName: driver.trim(),
      driverPhone: phone,
      rdPartyId: allocations.length ? allocations[0].rdPartyId : rdId || null,
      ...(allocations.length ? { rdAllocations: allocations.map(({ rdPartyId, quantityKg, bagCount }) => ({ rdPartyId, quantityKg, bagCount: Number(bagCount) })) } : {}),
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
    if (currentLot?.available_bags == null) return setError('Confirm actual received bags first.');
    if (!currentLot || !hasStock || available.lte(0)) return setError('No stock remaining in this store lot.');
    if (!date || date < (currentLot.received_date || '').slice(0, 10) || date > todayKarachi() || !time) {
      return setError('Select a valid departure date and time, not before the stock receipt.');
    }
    if (!truck.trim() || !destination.trim()) return setError('Truck number and destination are required.');
    if (!/^\d+$/.test(bags) || Number(bags) < 1 || Number(bags) > 1000000000 || !Number.isSafeInteger(Number(bags))) {
      return setError('Enter the actual whole number of bags physically loaded.');
    }
    if (Number(bags) > Number(currentLot.available_bags)) return setError(`Only ${currentLot.available_bags} bags available in this lot.`);
    if (!kg || kg.lte(0)) return setError('Unable to calculate dispatch weight. Refresh the store stock.');
    if (allocations.length) {
      if (allocations.some(a => !/^\d+$/.test(String(a.bagCount)) || Number(a.bagCount) < 1) ||
          allocations.reduce((n, a) => n + Number(a.bagCount), 0) !== Number(bags)) {
        return setError('RD allocated bags must equal actual loaded bags.');
      }
      const ids = allocations.map(a => a.rdPartyId);
      if (ids.some(id => !id) || new Set(ids).size !== ids.length ||
          allocations.some(a => !/^\d{1,12}(?:\.\d{1,6})?$/.test(String(a.quantityKg)) || new Decimal(a.quantityKg).lte(0))) {
        return setError('Select distinct RDs and enter positive allocated KG for each.');
      }
      const total = allocations.reduce((sum, a) => sum.plus(a.quantityKg), new Decimal(0));
      if (!total.eq(kg)) return setError(`RD allocation must total ${formatKg(kg)} for this truck.`);
    }
    if (!isValidDriverPhone(phone)) return setError('Driver phone must be exactly 11 digits or blank.');
    try { prepareDispatchCosts(expenses, bardana); } catch (err) { return setError(err.message); }
    if (!mutation.isPending) mutation.mutate();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!mutation.isPending) onOpenChange(open); }}
      title={`Start Trip — ${trip.code || trip.display_code || 'At Store'}`}
      subtitle={`${trip.storeName || 'Store'} · Available stock: ${formatKg(lots.reduce((sum, lot) => sum + Number(lot.available_weight_kg || 0), 0))}`}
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
              <Select id="store-trip-lot" value={currentLot?.receipt_id || ''} onChange={(e) => { setReceiptId(e.target.value); setBags(''); setRentPerBag(''); setAllocations([]); setExpenses(rows => rows.filter(r => r.key !== 'auto-store-rent')); }}>
                {lots.filter(l => Number(l.available_weight_kg) > 0).map(l => (
                  <option key={l.receipt_id} value={l.receipt_id}>{l.commodity} · Lot {l.lot_number || '—'} · Available {l.available_bags == null ? 'Uncounted' : l.available_bags + ' bags'} · {formatKg(l.available_weight_kg)}</option>
                ))}
              </Select>
            </div>
            {currentLot?.available_bags == null ? <div className="space-y-2 rounded-md border p-3">
              <Label htmlFor="store-received-bags">Actual received bags (total for this lot)</Label>
              <Input id="store-received-bags" type="number" min="1" step="1" value={receivedBags}
                onChange={e => { setReceivedBags(e.target.value); setCountKey(crypto.randomUUID()); }} />
              <Button type="button" disabled={countMutation.isPending || !Number.isSafeInteger(Number(receivedBags)) || Number(receivedBags) < 1}
                onClick={() => { setError(''); countMutation.mutate(); }}>Confirm received bags</Button>
            </div> : <p>Available: <strong>{currentLot.available_bags} bags · {formatKg(available)}</strong></p>}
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label htmlFor="store-trip-bags">Bags to load on truck *</Label>
                <Input id="store-trip-bags" type="number" min="1" step="1" value={bags} onChange={e => { setBags(e.target.value); syncStoreRent(e.target.value, rentPerBag, currentLot?.store_party_id); }} /></div>
              <div className="rounded-md border border-[var(--erp-border)] p-2.5 text-sm">
                <div>Calculated dispatch weight: <strong>{kg ? formatKg(kg) : '—'}</strong></div>
                <div>Remaining bags: <strong>{currentLot?.available_bags == null ? 'Unconfirmed' : Math.max(0, Number(currentLot.available_bags) - (Number(bags) || 0))}</strong></div>
                <div>Remaining: <strong>{formatKg(kg && kg.lte(available) ? available.minus(kg) : available)}</strong></div>
              </div>
              <div><Label htmlFor="store-rent-per-bag">Store Rent / Bag (PKR)</Label>
                <Input id="store-rent-per-bag" type="number" min="0" step="0.01" placeholder="e.g. 40" value={rentPerBag} onChange={e => { setRentPerBag(e.target.value); syncStoreRent(bags, e.target.value, currentLot?.store_party_id); }} /></div>
              <div className="rounded-md border border-[var(--erp-border)] bg-[var(--erp-surface)] p-2.5 text-sm flex flex-col justify-center">
                <span className="text-xs text-[var(--erp-muted)]">Total Store Rent ({bags && rentPerBag ? `${bags} × ${rentPerBag}` : 'auto'})</span>
                <strong className="text-base">{totalStoreRent ? `PKR ${Number(totalStoreRent.toFixed(2)).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}</strong>
              </div>
              <p className="text-xs text-[var(--erp-muted)] sm:col-span-2">Weight is allocated proportionally from remaining lot KG and bags. Actual weighed truck weight may differ.</p>
              <div><Label htmlFor="store-trip-driver">Driver Name</Label><Input id="store-trip-driver" value={driver} maxLength={80} onChange={e => setDriver(e.target.value)} /></div>
              <div><Label htmlFor="store-trip-phone">Driver Phone (11 digits)</Label>
                <Input id="store-trip-phone" type="tel" inputMode="numeric" maxLength={11} value={phone} onChange={e => setPhone(normalizeDriverPhone(e.target.value))} /></div>
            </div>
            {!allocations.length && <div><Label htmlFor="store-trip-rd">RD (Destination Selling Party)</Label>
              <PartySelectWithCreate id="store-trip-rd" role="Receiver" value={rdId} onChange={setRdId} placeholder="Select RD (required before Saafi Bikri)..." /></div>}
            <RdAllocationFields value={allocations} initialRdId={rdId} showBags
              totalBags={bags} totalKg={kg?.toFixed()}
              onChange={rows => { setAllocations(rows); setRdId(rows[0]?.rdPartyId || ''); }} />
            {allocations.length > 0 && kg && <p className="text-xs text-[var(--erp-muted)]">Truck weight: {formatKg(kg)}. Allocation uses the full calculated precision.</p>}
            <StoreDispatchCosts date={date} expenses={expenses} setExpenses={setExpenses}
              bardana={bardana} setBardana={setBardana} disabled={mutation.isPending}
              defaultStorePartyId={currentLot?.store_party_id || ''} />
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" disabled={mutation.isPending} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={loadingLots || mutation.isPending || !hasStock || currentLot?.available_bags == null}>
            {mutation.isPending ? 'Dispatching...' : 'Confirm Dispatch'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
