import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function LotCount({ lot }) {
  const client = useQueryClient();
  const [bags, setBags] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [confirmed, setConfirmed] = useState(false);
  const valid = /^\d+$/.test(bags) && Number.isSafeInteger(Number(bags)) &&
    Number(bags) > 0 && Number(bags) <= 1000000000;
  const mutation = useMutation({
    mutationFn: () => erpService.stores.confirmBags(lot.store_id, lot.receipt_id, {
      bags: Number(bags), idempotencyKey: key
    }),
    onSuccess: async () => {
      setConfirmed(true);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['trips'] }),
        client.invalidateQueries({ queryKey: ['stores'] })
      ]);
    }
  });
  return <section className="space-y-2 rounded-md border border-[var(--erp-border)] p-3">
    <strong>{lot.commodity} · Lot {lot.lot_number || '—'}</strong>
    <p className="text-sm">{Number(lot.available_weight_kg).toLocaleString('en-PK', { maximumFractionDigits: 6 })} KG remaining</p>
    {confirmed ? <p role="status">Bags confirmed.</p> : lot.received_bags != null ?
      <p>Received bags: {lot.received_bags}</p> : <>
      <Label htmlFor={'count-' + lot.receipt_id}>Actual received bags (total for this lot)</Label>
      <Input id={'count-' + lot.receipt_id} type="number" min="1" step="1" value={bags}
        disabled={mutation.isPending} onChange={e => { setBags(e.target.value); setKey(crypto.randomUUID()); }} />
      <p className="text-xs">Count the physical bags before confirming. This count cannot be edited after posting.</p>
      <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
        {mutation.isPending ? 'Confirming...' : 'Confirm received bags'}
      </Button>
      {mutation.error && <p role="alert" className="text-sm text-red-700">{mutation.error.message}</p>}
    </>}
  </section>;
}

export function ConfirmTripStoreBagsDialog({ trip, onOpenChange }) {
  const { data: lots = [], isPending, error, refetch } = useQuery({
    queryKey: ['trips', 'store-stock', trip.id],
    queryFn: () => erpService.trips.storeStock(trip.id)
  });
  const activeLots = lots.filter(l => Number(l.available_weight_kg) > 0);
  return <Dialog open onOpenChange={onOpenChange} title="Confirm actual store bags"
    subtitle={trip.code || trip.display_code} className="max-w-[520px]">
    <div className="space-y-3">
      <p className="text-sm">Enter the physical bag count received for each lot. Supplier pricing and purchased KG stay unchanged.</p>
      {isPending ? <p>Loading lots...</p> : error ?
        <div role="alert">{error.message} <Button onClick={() => refetch()}>Retry</Button></div> :
        !activeLots.length ? <p>No remaining store stock found.</p> :
        activeLots.map(lot => <LotCount key={lot.receipt_id} lot={lot} />)}
      <Button onClick={() => onOpenChange(false)}>Close</Button>
    </div>
  </Dialog>;
}
