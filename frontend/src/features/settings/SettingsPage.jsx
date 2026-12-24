import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/shared/PhoneInput';
import { validContactPhone } from '@/lib/phone';
import { Label } from '@/components/ui/label';

function unitErrorMessage(err, fallback) {
  const detail = Object.entries(err.fieldErrors || {})
    .map(([field, message]) => `${field}: ${message}`)
    .join('; ');
  return [err.message || fallback, detail].filter(Boolean).join(' — ');
}

function CompanyProfileSection({ profile }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(profile?.name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [email, setEmail] = useState(profile?.email || '');
  const [address, setAddress] = useState(profile?.address || '');
  const [logo, setLogo] = useState(profile?.logo || '');
  const [logoReading, setLogoReading] = useState(false);
  const [message, setMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) => erpService.settings.updateProfile(payload),
    onSuccess: (saved) => {
      queryClient.setQueryData(['settings', 'profile'], saved);
      setLogo(saved?.logo || '');
      queryClient.invalidateQueries({ queryKey: ['settings', 'profile'] });
      setErrorMsg('');
      setMessage('Company profile saved.');
    },
    onError: (err) => {
      setMessage('');
      setErrorMsg(err.message || 'Unable to save company profile.');
    },
  });

  const handleLogoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setMessage('');
    setErrorMsg('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErrorMsg('Logo must be a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > 524288) {
      setErrorMsg('Logo image exceeds maximum size (512 KiB).');
      return;
    }
    const reader = new FileReader();
    setLogoReading(true);
    reader.onload = () => setLogo(String(reader.result || ''));
    reader.onerror = () => setErrorMsg('Unable to read logo image. Please select it again.');
    reader.onloadend = () => setLogoReading(false);
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setMessage('');
    setErrorMsg('');
    if (logoReading || mutation.isPending) return;
    if (!validContactPhone(phone)) {
      setErrorMsg('Phone must contain at most 11 digits.');
      return;
    }
    mutation.mutate({ name, phone, email, address, ...(logo !== (profile?.logo || '') ? { logo } : {}) });
  };

  return (
    <SectionPanel
      title="Company Profile"
      description="Business identity and logo shown across sidebar and printable documents."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="cp-name">Business / Company Name *</Label>
            <Input
              id="cp-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter business name"
            />
          </div>
          <div>
            <Label htmlFor="cp-phone">Phone</Label>
            <PhoneInput
              id="cp-phone"
              value={phone}
              onValueChange={setPhone}
              placeholder="0300-0000000"
            />
          </div>
          <div>
            <Label htmlFor="cp-email">Email</Label>
            <Input
              id="cp-email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="accounts@company.pk"
            />
          </div>
          <div>
            <Label htmlFor="cp-address">Address</Label>
            <Input
              id="cp-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Mandi, Plot, City"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1">
          <div className="flex items-center gap-3">
            {logo ? (
              <img
                src={logo}
                alt="Company logo preview"
                className="h-12 w-12 rounded-[8px] border border-[var(--erp-border)] object-contain bg-white"
              />
            ) : (
              <div className="h-12 w-12 rounded-[8px] border border-dashed border-[var(--erp-border)] grid place-items-center text-[11px] text-[var(--erp-muted)]">
                No logo
              </div>
            )}
            <div>
              <Label htmlFor="cp-logo">Company Logo (PNG / JPG / WebP, max 512 KiB)</Label>
              <input
                id="cp-logo"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoUpload}
                disabled={logoReading || mutation.isPending}
                className="block text-[12px] text-[var(--erp-muted)] mt-1"
              />
            </div>
          </div>

          {logo && (
            <Button type="button" size="sm" disabled={logoReading || mutation.isPending} onClick={() => { setLogo(''); setMessage(''); }}>
              Remove Logo
            </Button>
          )}
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}
        {message && <p className="text-[12px] text-[var(--erp-success)] font-medium">{message}</p>}

        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={mutation.isPending || logoReading}>
            {mutation.isPending ? 'Saving...' : 'Save Company Profile'}
          </Button>
        </div>
      </form>
    </SectionPanel>
  );
}

export function SettingsPage() {
  const queryClient = useQueryClient();

  const { data: profile, isLoading: profileLoading } = useQuery({
    queryKey: ['settings', 'profile'],
    queryFn: () => erpService.settings.getProfile(),
  });

  const { data: units = [], isLoading: unitsLoading } = useQuery({
    queryKey: ['settings', 'units'],
    queryFn: () => erpService.settings.getUnits({ activeOnly: false }),
  });

  const { data: status, isLoading: statusLoading, isError: statusError, refetch: refetchStatus } = useQuery({
    queryKey: ['workspace', 'status'],
    queryFn: () => erpService.workspace.getStatus(),
  });

  // Units state
  const [unitName, setUnitName] = useState('');
  const [unitKg, setUnitKg] = useState('');
  const [editingUnitId, setEditingUnitId] = useState(null);
  const [editUnitName, setEditUnitName] = useState('');
  const [editUnitKg, setEditUnitKg] = useState('');
  const [unitError, setUnitError] = useState('');

  const addUnitMutation = useMutation({
    mutationFn: (payload) => erpService.settings.createUnit(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings', 'units'] });
      setUnitName('');
      setUnitKg('');
      setUnitError('');
    },
    onError: (err) => setUnitError(unitErrorMessage(err, 'Unable to add unit.')),
  });

  const updateUnitMutation = useMutation({
    mutationFn: ({ id, payload }) => erpService.settings.updateUnit(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings', 'units'] });
      setEditingUnitId(null);
      setUnitError('');
    },
    onError: (err) => setUnitError(unitErrorMessage(err, 'Unable to update unit.')),
  });

  const deleteUnitMutation = useMutation({
    mutationFn: (id) => erpService.settings.deleteUnit(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings', 'units'] });
      setUnitError('');
    },
    onError: (err) => setUnitError(err.message || 'Unable to delete unit.'),
  });

  if (profileLoading || unitsLoading || statusLoading) {
    return <LoadingState label="Loading settings..." />;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Company profile, units of measurement and server database status."
        actions={
          status && (
            <StatusLabel
              status={
                status.isEmpty
                  ? 'Empty Workspace'
                  : status.mode === 'demo'
                    ? 'Demo Workspace'
                    : 'Active Workspace'
              }
            />
          )
        }
      />

      <CompanyProfileSection profile={profile} />

      {/* Units of Measurement */}
      <SectionPanel
        title="Units of Measurement"
        description="KG is the commodity base unit; Piece is used for Bardana items. Editing or removing a bag unit preserves historical transaction snapshots."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setUnitError('');
            if (!unitName.trim() || !Number.isFinite(Number(unitKg)) || Number(unitKg) <= 0) {
              setUnitError('Enter a unit name and a positive KG factor.');
              return;
            }
            addUnitMutation.mutate({ name: unitName.trim(), kgPerUnit: Number(unitKg) });
          }}
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end mb-4"
        >
          <div>
            <Label htmlFor="un-name">New Unit / Bag Label *</Label>
            <Input
              id="un-name"
              value={unitName}
              onChange={(e) => setUnitName(e.target.value)}
              placeholder="e.g. 25 KG Bag"
            />
          </div>
          <div>
            <Label htmlFor="un-kg">KG per Unit *</Label>
            <Input
              id="un-kg"
              type="number"
              step="0.001"
              min="0.001"
              value={unitKg}
              onChange={(e) => setUnitKg(e.target.value)}
              placeholder="e.g. 25"
            />
          </div>
          <div>
            <Button type="submit" variant="primary" disabled={addUnitMutation.isPending}>
              + Add Unit
            </Button>
          </div>
        </form>

        {unitError && (
          <p className="text-[12px] text-[var(--erp-danger)] font-medium mb-3">{unitError}</p>
        )}

        <div className="overflow-x-auto border border-[var(--erp-border)] rounded-[6px]">
          <table className="w-full text-[12.5px] border-collapse tabular-nums">
            <thead>
              <tr className="bg-[#f5f7fa] text-[#526174]">
                <th className="px-3 py-2 text-left border-b border-[var(--erp-border)]">Unit</th>
                <th className="px-3 py-2 text-right border-b border-[var(--erp-border)]">
                  KG Factor
                </th>
                <th className="px-3 py-2 text-left border-b border-[var(--erp-border)]">Scope</th>
                <th className="px-3 py-2 text-right border-b border-[var(--erp-border)]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {units.filter((u) => u.unit_kind !== 'PIECE').map((u) => {
                const isEditing = editingUnitId === u.id;
                return (
                  <tr key={u.id} className="border-b border-[var(--erp-border)]">
                    <td className="px-3 py-2 font-medium">
                      {isEditing ? (
                        <Input
                          value={editUnitName}
                          onChange={(e) => setEditUnitName(e.target.value)}
                          className="h-8 max-w-[180px]"
                        />
                      ) : (
                        u.name
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {isEditing ? (
                        <Input
                          type="number"
                          step="0.001"
                          value={editUnitKg}
                          onChange={(e) => setEditUnitKg(e.target.value)}
                          className="h-8 max-w-[120px] ml-auto text-right"
                        />
                      ) : (
                        u.kgPerUnit == null ? '—' : `${u.kgPerUnit} KG`
                      )}
                    </td>
                    <td className="px-3 py-2 text-[var(--erp-muted)]">
                      {u.system ? 'System base commodity unit' : 'Configurable bag size'}
                      {u.active === false && <span className="ml-2 font-medium">(Inactive)</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {u.system ? (
                        <span className="text-[11.5px] text-[var(--erp-muted)]">Protected</span>
                      ) : u.active === false ? (
                        <Button size="sm" variant="primary" disabled={updateUnitMutation.isPending || deleteUnitMutation.isPending}
                          onClick={() => updateUnitMutation.mutate({ id: u.id, payload: { active: true } })}>
                          Restore
                        </Button>
                      ) : isEditing ? (
                        <div className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() =>
                              updateUnitMutation.mutate({
                                id: u.id,
                                payload: { name: editUnitName.trim(), kgPerUnit: Number(editUnitKg) },
                              })
                            }
                          >
                            Save
                          </Button>
                          <Button size="sm" onClick={() => setEditingUnitId(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            onClick={() => {
                              setEditingUnitId(u.id);
                              setEditUnitName(u.name);
                              setEditUnitKg(String(u.kgPerUnit));
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => deleteUnitMutation.mutate(u.id)}
                          >
                            Deactivate
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-[#fafbfd]">
                <td className="px-3 py-2 font-medium">Piece</td>
                <td className="px-3 py-2 text-right text-[var(--erp-muted)]">—</td>
                <td className="px-3 py-2 text-[var(--erp-muted)]">
                  System Bardana unit (bag capacity KG is metadata)
                </td>
                <td className="px-3 py-2 text-right text-[11.5px] text-[var(--erp-muted)]">
                  Protected
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </SectionPanel>

      <SectionPanel title="Data Management & Backup" description="Live PostgreSQL record counts (all dates).">
        {statusError || !status?.counts ? (
          <div role="alert" className="text-sm text-red-700">Database status unavailable. Counts cannot be verified.</div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-4 text-[12.5px]">
            {[
              ['Trips', 'trips'], ['Parties', 'parties'], ['Bardana Items', 'items'],
              ['Stock / POS Docs', 'docs'], ['Business Expenses', 'businessExpenses'], ['Cash / Bank', 'bankAccounts'],
            ].map(([label, key]) => (
              <div key={key} className="rounded-[6px] border border-[var(--erp-border)] px-3 py-2">
                <div className="text-[var(--erp-muted)]">{label}</div>
                <div className="text-[16px] font-semibold tabular-nums">{status.counts[key] ?? 'Unavailable'}</div>
              </div>
            ))}
          </div>
        )}
        <Button onClick={() => refetchStatus()}>Refresh counts</Button>
        <p className="mt-3 text-[12px] text-[var(--erp-muted)]">Counts include historical and inactive records where applicable. Stock / POS documents exclude trip registration itself.</p>
        <div className="mt-4 rounded border border-[var(--erp-border)] p-3 text-sm" role="note">
          Server backup and restore are administrator-managed. Browser JSON backup, restore and Delete All Data are unavailable for this PostgreSQL workspace. Use a verified server database backup and isolated restore procedure instead.
        </div>
      </SectionPanel>
    </div>
  );
}
