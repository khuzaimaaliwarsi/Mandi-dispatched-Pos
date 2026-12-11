import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { erpService } from '@/services';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/shared/PhoneInput';
import { validContactPhone } from '@/lib/phone';
import { Label } from '@/components/ui/label';

const ROLE_DISPLAY = {
  Supplier: 'Supplier',
  Broker: 'Broker',
  Labour: 'Labour',
  Selector: 'Selector',
  Transporter: 'Transporter',
  'Direct Vendor': 'Direct Vendor',
  Other: 'Other',
  Receiver: 'RD',
  'Bardana Vendor': 'Bardana Supplier',
  'Bardana Customer': 'Bardana Client',
};

export function PartySelectWithCreate({
  role,
  value,
  onChange,
  placeholder = 'Select party...',
  allowEmpty = true,
  requirePhone = false,
  id,
  ariaLabel,
}) {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [formState, setFormState] = useState({
    name: '',
    business: '',
    phone: '',
    address: '',
  });
  const [errorMsg, setErrorMsg] = useState('');

  const { data: parties = [] } = useQuery({
    queryKey: ['parties', role || 'ALL'],
    queryFn: () => erpService.parties.list(role),
  });

  const createMutation = useMutation({
    mutationFn: (payload) => erpService.parties.create(payload),
    onSuccess: (created) => {
      queryClient.setQueryData(['parties', role || 'ALL'], (old = []) =>
        old.some((p) => p.id === created.id) ? old : [...old, created]
      );
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      onChange(created.id, created);
      setModalOpen(false);
      setFormState({ name: '', business: '', phone: '', address: '' });
      setErrorMsg('');
    },
    onError: (err) => {
      setErrorMsg(err.message || 'Could not create party.');
    },
  });

  const roleLabel = ROLE_DISPLAY[role] || role || 'Party';

  const handleOpenModal = () => {
    setErrorMsg('');
    setFormState({ name: '', business: '', phone: '', address: '' });
    setModalOpen(true);
  };

  const handleCreateSubmit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!formState.name.trim()) {
      setErrorMsg(`${roleLabel} name is required.`);
      return;
    }
    if (requirePhone && !formState.phone.trim()) {
      setErrorMsg(`Phone number is required for ${roleLabel}.`);
      return;
    }
    if (!validContactPhone(formState.phone)) {
      setErrorMsg('Phone must contain at most 11 digits.');
      return;
    }
    createMutation.mutate({
      ...formState,
      type: role,
    });
  };

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <Select
        id={id}
        aria-label={ariaLabel || roleLabel}
        value={value || ''}
        onChange={(e) => {
          const selected = parties.find((p) => p.id === e.target.value) || null;
          onChange(e.target.value, selected);
        }}
        className="flex-1 min-w-0"
      >
        {allowEmpty && <option value="">{placeholder}</option>}
        {parties.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.business ? ` — ${p.business}` : ''}
          </option>
        ))}
      </Select>

      <Button
        type="button"
        variant="default"
        size="default"
        onClick={handleOpenModal}
        title={`Add new ${roleLabel}`}
        aria-label={`Add new ${roleLabel}`}
        className="shrink-0 px-2.5"
      >
        <Plus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Add</span>
      </Button>

      <Dialog
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={`Quick add ${roleLabel}`}
        subtitle="Creates a permanent party ledger account and selects it immediately."
        className="max-w-[500px]"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-3">
          <div>
            <Label htmlFor="qa-party-name">{roleLabel} name *</Label>
            <Input
              id="qa-party-name"
              value={formState.name}
              onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
              placeholder={`Enter ${roleLabel.toLowerCase()} name`}
              autoFocus
            />
          </div>
          <div>
            <Label htmlFor="qa-party-business">Business / Mandi</Label>
            <Input
              id="qa-party-business"
              value={formState.business}
              onChange={(e) => setFormState((s) => ({ ...s, business: e.target.value }))}
              placeholder="Optional business name"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="qa-party-phone">Phone</Label>
              <PhoneInput
                id="qa-party-phone"
                value={formState.phone}
                onValueChange={(phone) => setFormState((s) => ({ ...s, phone }))}
                placeholder="03xx-xxxxxxx"
              />
            </div>
            <div>
              <Label htmlFor="qa-party-address">City / Address</Label>
              <Input
                id="qa-party-address"
                value={formState.address}
                onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))}
                placeholder="City or mandi location"
              />
            </div>
          </div>

          {errorMsg && (
            <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="default" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Saving...' : `Save ${roleLabel}`}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
