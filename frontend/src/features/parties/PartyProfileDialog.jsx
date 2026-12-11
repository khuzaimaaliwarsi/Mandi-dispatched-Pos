import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { erpService } from '@/services';
import { LEDGER_ROLES } from '@/app/navigation';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/shared/PhoneInput';
import { validContactPhone } from '@/lib/phone';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function PartyProfileDialog({ party = null, defaultRole = 'Supplier', open, onOpenChange }) {
  const queryClient = useQueryClient();
  const isEdit = Boolean(party);

  const [form, setForm] = useState(() => ({
    name: party?.name || '',
    business: party?.business || '',
    phone: party?.phone || '',
    address: party?.address || '',
    type: party?.type || defaultRole,
    active: party?.active ?? true,
    banks: (party?.banks || []).map((b, i) => ({ ...b, localKey: b.id || `bk-${i}` })),
  }));
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) =>
      isEdit
        ? erpService.parties.updateProfile(party.id, payload)
        : erpService.parties.create(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to save party profile.'),
  });

  if (!open) return null;

  const addBank = () => {
    setForm((p) => ({
      ...p,
      banks: [
        ...p.banks,
        {
          localKey: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          bank: '',
          branch: '',
          title: '',
          accountNumber: '',
          iban: '',
        },
      ],
    }));
  };

  const updateBank = (idx, patch) => {
    setForm((p) => {
      const banks = [...p.banks];
      banks[idx] = { ...banks[idx], ...patch };
      return { ...p, banks };
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!validContactPhone(form.phone)) {
      setErrorMsg('Phone must contain at most 11 digits.');
      return;
    }
    mutation.mutate(form);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Party Profile — ${party.name}` : 'Add Party Account'}
      subtitle={
        isEdit ? `ID: ${party.id} · Role: ${party.type}` : 'Create a new party ledger account.'
      }
      className="max-w-[700px]"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {!isEdit && (
            <div>
              <Label htmlFor="pp-role">Party Role *</Label>
              <Select
                id="pp-role"
                value={form.type}
                onChange={(e) => setForm((p) => ({ ...p, type: e.target.value }))}
              >
                {LEDGER_ROLES.map((r) => (
                  <option key={r.slug} value={r.internalType}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <Label htmlFor="pp-name">Display Name *</Label>
            <Input
              id="pp-name"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="pp-biz">Business / Mandi</Label>
            <Input
              id="pp-biz"
              value={form.business}
              onChange={(e) => setForm((p) => ({ ...p, business: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="pp-phone">Phone</Label>
            <PhoneInput
              id="pp-phone"
              value={form.phone}
              onValueChange={(phone) => setForm((p) => ({ ...p, phone }))}
            />
          </div>
          <div className={isEdit ? 'md:col-span-2' : ''}>
            <Label htmlFor="pp-addr">Address / City</Label>
            <Input
              id="pp-addr"
              value={form.address}
              onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            />
          </div>
        </div>

        {/* Multiple bank accounts */}
        <div className="pt-2 border-t border-[var(--erp-border)] space-y-2.5">
          <div className="flex items-center justify-between">
            <Label className="mb-0">Bank Accounts (Optional)</Label>
            <Button type="button" size="sm" onClick={addBank}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Bank Account</span>
            </Button>
          </div>

          {form.banks.map((bk, idx) => (
            <div
              key={bk.localKey}
              className="p-3 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd] grid grid-cols-1 sm:grid-cols-5 gap-2 items-end"
            >
              <div>
                <Label>Bank Name</Label>
                <Input
                  value={bk.bank}
                  onChange={(e) => updateBank(idx, { bank: e.target.value })}
                  placeholder="Meezan, HBL..."
                />
              </div>
              <div>
                <Label>Branch</Label>
                <Input
                  value={bk.branch}
                  onChange={(e) => updateBank(idx, { branch: e.target.value })}
                />
              </div>
              <div>
                <Label>Account Title</Label>
                <Input
                  value={bk.title}
                  onChange={(e) => updateBank(idx, { title: e.target.value })}
                />
              </div>
              <div>
                <Label>Account / IBAN</Label>
                <Input
                  value={bk.iban || bk.accountNumber}
                  onChange={(e) => updateBank(idx, { iban: e.target.value })}
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() =>
                    setForm((p) => ({ ...p, banks: p.banks.filter((_, i) => i !== idx) }))
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Profile'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
