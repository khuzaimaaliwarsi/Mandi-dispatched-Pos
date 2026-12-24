import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';

export function RdAllocationFields({ value = [], initialRdId = '', onChange, disabled = false }) {
  function change(index, patch) {
    onChange(value.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  return <div className="space-y-3">
    {value.map((row, index) => <div key={index} className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_100px_auto] items-end">
      <div className="min-w-0"><Label>RD #{index + 1}</Label><fieldset disabled={disabled} className="m-0 border-0 p-0">
        <PartySelectWithCreate role="Receiver" value={row.rdPartyId || ''} onChange={rdPartyId => change(index, { rdPartyId })} placeholder="Select RD..." />
      </fieldset></div>
      <div className="min-w-0"><Label>Allocated KG</Label><Input type="number" min="0.000001" step="any" disabled={disabled}
        value={row.quantityKg || ''} onChange={e => change(index, { quantityKg: e.target.value })} /></div>
      <div className="flex items-end"><Button type="button" disabled={disabled} onClick={() => onChange(value.filter((_, i) => i !== index))}>Remove RD</Button></div>
    </div>)}
    <Button type="button" disabled={disabled} onClick={() => onChange([...(!value.length && initialRdId ? [{ rdPartyId: initialRdId, quantityKg: '' }] : value), { rdPartyId: '', quantityKg: '' }])}>Add RD allocation</Button>
    {value.length > 0 && <p className="text-[12px] text-[var(--erp-muted)]">Allocated total: {value.reduce((s, r) => s + (Number(r.quantityKg) || 0), 0)} KG. Allocate the full trip load.</p>}
  </div>;
}
