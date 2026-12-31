import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PhoneInput } from '@/components/shared/PhoneInput';

export function AddStoreDialog({ open, onOpenChange, onCreated }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [openingDate, setOpeningDate] = useState(() => todayKarachi());
  const [error, setError] = useState('');

  const reset = () => {
    setName('');
    setLocation('');
    setOwnerName('');
    setPhone('');
    setOpeningBalance('');
    setOpeningDate(todayKarachi());
    setError('');
  };

  const mutation = useMutation({
    mutationFn: (payload) => erpService.stores.create(payload),
    onSuccess: (store) => {
      queryClient.invalidateQueries({ queryKey: ['stores'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      reset();
      onOpenChange(false);
      if (onCreated) onCreated(store);
    },
    onError: (err) => {
      setError(err?.message || 'Unable to save store.');
    },
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Store name is required.');
      return;
    }
    if (phone && !/^[0-9]{0,11}$/.test(phone)) {
      setError('Phone must contain at most 11 digits.');
      return;
    }
    const op = String(openingBalance || '').trim();
    if (op && (!/^\d{1,12}(?:\.\d{1,2})?$/.test(op) || Number(op) < 0)) {
      setError('Opening payable must be a valid positive amount.');
      return;
    }
    mutation.mutate({
      name: cleanName,
      location: location.trim(),
      ownerName: ownerName.trim(),
      phone: phone.trim(),
      ...(op && Number(op) > 0 ? { openingBalance: op, openingDate } : {}),
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !mutation.isPending) reset();
        if (!mutation.isPending) onOpenChange(next);
      }}
      title="Add Store"
      subtitle="Create a holding store with its owner contact and payable account."
      className="max-w-[520px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <Label htmlFor="add-store-name">Store Name *</Label>
          <Input
            id="add-store-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Al-Madina Cold Store"
            maxLength={120}
          />
        </div>
        <div>
          <Label htmlFor="add-store-location">Location / City</Label>
          <Input
            id="add-store-location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Karachi"
            maxLength={160}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="add-store-owner">Owner Name</Label>
            <Input
              id="add-store-owner"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="Optional"
              maxLength={120}
            />
          </div>
          <div>
            <Label htmlFor="add-store-phone">Phone</Label>
            <PhoneInput
              id="add-store-phone"
              value={phone}
              onValueChange={setPhone}
              placeholder="03XXXXXXXXX"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--erp-border)]">
          <div>
            <Label htmlFor="add-store-opening">Opening Payable (PKR)</Label>
            <Input
              id="add-store-opening"
              type="number"
              min="0"
              step="0.01"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
              placeholder="0.00 (optional)"
            />
          </div>
          <div>
            <Label htmlFor="add-store-opening-date">Opening Date</Label>
            <Input
              id="add-store-opening-date"
              type="date"
              value={openingDate}
              max={todayKarachi()}
              onChange={(e) => setOpeningDate(e.target.value)}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-[12px] text-[var(--erp-danger)] font-medium">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" disabled={mutation.isPending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Store'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
