import { useRef, useState } from 'react';
import { openingStockPayload } from '@/services/api/openingStockPayload';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function OpeningStockDialog({ items = [], open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    date: todayKarachi(),
    itemId: '',
    name: '',
    capacity: '0',
    qty: '',
    rate: '',
    retailPrice: '0',
    wholesalePrice: '0',
    policy: 'FIFO',
    batch: '',
    expiry: '',
  });
  const [errorMsg, setErrorMsg] = useState('');
  const attempt = useRef(null);

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.opening(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      attempt.current = null;
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg([err.message || 'Unable to save opening stock.', ...Object.entries(err.fieldErrors || {}).map(([key, value]) => `${key}: ${value}`)].join(' ')),
  });

  if (!open) return null;

  const handleExistingChange = (id) => {
    const found = items.find((i) => i.id === id);
    if (found) {
      setForm((prev) => ({
        ...prev,
        itemId: id,
        name: found.name,
        capacity: String(found.capacity || 0),
        rate: String(found.cost || 0),
        retailPrice: String(found.retailPrice || 0),
        wholesalePrice: String(found.wholesalePrice || 0),
        policy: found.policy || 'FIFO',
      }));
    } else {
      setForm((prev) => ({ ...prev, itemId: '' }));
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    const payload = openingStockPayload(form);
    const signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, key: crypto.randomUUID() };
    }
    mutation.mutate({ ...payload, idempotencyKey: attempt.current.key });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add Opening Stock"
      subtitle="One-time pre-operations cutover inventory entry."
      className="max-w-[680px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="os-date">Opening Date *</Label>
            <Input
              id="os-date"
              type="date"
              value={form.date}
              max={todayKarachi()}
              onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="os-existing">Existing Item (optional)</Label>
            <Select
              id="os-existing"
              value={form.itemId}
              onChange={(e) => handleExistingChange(e.target.value)}
            >
              <option value="">New Bardana item</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.capacity} KG)
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="os-name">Item Name *</Label>
            <Input
              id="os-name"
              value={form.name}
              readOnly={Boolean(form.itemId)}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Mesh Bag 50KG"
            />
          </div>
          <div>
            <Label htmlFor="os-cap">Bag Capacity (KG, 0 if N/A)</Label>
            <Input
              id="os-cap"
              type="number"
              min="0"
              value={form.capacity}
              readOnly={Boolean(form.itemId)}
              onChange={(e) => setForm((p) => ({ ...p, capacity: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="os-qty">Quantity (Pieces) *</Label>
            <Input
              id="os-qty"
              type="number"
              min="1"
              step="1"
              value={form.qty}
              onChange={(e) => setForm((p) => ({ ...p, qty: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="os-rate">Unit Cost (PKR) *</Label>
            <Input
              id="os-rate"
              type="number"
              min="0"
              step="0.01"
              value={form.rate}
              onChange={(e) => setForm((p) => ({ ...p, rate: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="os-retail">Retail Price (PKR)</Label>
            <Input
              id="os-retail"
              readOnly={Boolean(form.itemId)}
              type="number"
              min="0"
              step="0.01"
              value={form.retailPrice}
              onChange={(e) => setForm((p) => ({ ...p, retailPrice: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="os-wholesale">Wholesale Price (PKR)</Label>
            <Input
              id="os-wholesale"
              readOnly={Boolean(form.itemId)}
              type="number"
              min="0"
              step="0.01"
              value={form.wholesalePrice}
              onChange={(e) => setForm((p) => ({ ...p, wholesalePrice: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="os-policy">Stock Rotation Policy</Label>
            <Select
              id="os-policy"
              value={form.policy}
              disabled={Boolean(form.itemId)}
              onChange={(e) => setForm((p) => ({ ...p, policy: e.target.value }))}
            >
              <option value="FIFO">FIFO</option>
              <option value="FEFO">FEFO</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="os-batch">Batch / Lot {form.policy === 'FEFO' ? '*' : ''}</Label>
            <Input
              id="os-batch"
              value={form.batch}
              onChange={(e) => setForm((p) => ({ ...p, batch: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="os-expiry">Expiry Date {form.policy === 'FEFO' ? '*' : ''}</Label>
            <Input
              id="os-expiry"
              type="date"
              value={form.expiry}
              onChange={(e) => setForm((p) => ({ ...p, expiry: e.target.value }))}
            />
          </div>
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Opening Stock'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
