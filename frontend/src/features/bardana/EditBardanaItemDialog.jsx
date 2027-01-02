import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function EditBardanaItemDialog({ item, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(() => item?.name || '');
  const [capacityKg, setCapacityKg] = useState(() =>
    item?.capacity_kg != null ? String(Number(item.capacity_kg)) : ''
  );
  const [rotationPolicy, setRotationPolicy] = useState(() => item?.rotation_policy || item?.policy || 'FIFO');
  const [retailPrice, setRetailPrice] = useState(() =>
    item?.retailPrice != null ? String(Number(item.retailPrice)) : ''
  );
  const [wholesalePrice, setWholesalePrice] = useState(() =>
    item?.wholesalePrice != null ? String(Number(item.wholesalePrice)) : ''
  );
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.updateItem(item.id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setError(err?.message || 'Unable to update item.'),
  });

  if (!item) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Enter item name.');
    if (!capacityKg || Number(capacityKg) <= 0) return setError('Enter a positive capacity (KG).');
    if (retailPrice === '' || Number(retailPrice) < 0) return setError('Enter a valid retail price.');
    if (wholesalePrice === '' || Number(wholesalePrice) < 0) return setError('Enter a valid wholesale price.');
    mutation.mutate({
      name: name.trim(),
      capacityKg: String(capacityKg).trim(),
      rotationPolicy,
      retailPrice: String(retailPrice).trim(),
      wholesalePrice: String(wholesalePrice).trim(),
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!mutation.isPending) onOpenChange(next);
      }}
      title={`Edit Item — ${item.name}`}
      subtitle="Changes apply to future sales only. Previous invoices and reports stay unchanged."
      className="max-w-[480px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <Label htmlFor="edit-bardana-name">Item Name *</Label>
          <Input
            id="edit-bardana-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="edit-bardana-capacity">Capacity (KG) *</Label>
            <Input
              id="edit-bardana-capacity"
              type="number"
              min="0.000001"
              step="any"
              value={capacityKg}
              onChange={(e) => setCapacityKg(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="edit-bardana-policy">Policy *</Label>
            <Select
              id="edit-bardana-policy"
              value={rotationPolicy}
              onChange={(e) => setRotationPolicy(e.target.value)}
            >
              <option value="FIFO">FIFO</option>
              <option value="FEFO">FEFO</option>
            </Select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="edit-bardana-retail">Retail Price (PKR) *</Label>
            <Input
              id="edit-bardana-retail"
              type="number"
              min="0"
              step="0.01"
              value={retailPrice}
              onChange={(e) => setRetailPrice(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="edit-bardana-wholesale">Wholesale Price (PKR) *</Label>
            <Input
              id="edit-bardana-wholesale"
              type="number"
              min="0"
              step="0.01"
              value={wholesalePrice}
              onChange={(e) => setWholesalePrice(e.target.value)}
              required
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-[12px] text-[var(--erp-danger)]">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
