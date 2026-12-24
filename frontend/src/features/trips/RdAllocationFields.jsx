import { allocationToKg, allocationFromKg } from '@/domain/rdAllocationQuantity.mjs';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';

export function RdAllocationFields({ value = [], initialRdId = '', units = [], onChange, disabled = false }) {
  const bagUnits = units.filter(u => u.unit_kind === 'BAG' && Number(u.kgPerUnit ?? u.kg_per_unit) > 0);
  function change(index, patch) {
    onChange(value.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  function factorFor(id) {
    const unit = bagUnits.find(u => u.id === id);
    return unit ? String(unit.kgPerUnit ?? unit.kg_per_unit) : '1';
  }
  return <div className="space-y-3">
    {value.map((row, index) => {
      const unitId = row.entryUnitId || 'KG';
      const factor = factorFor(unitId);
      const entered = row.entryQuantity ?? allocationFromKg(row.quantityKg, factor);
      return <div key={index} className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_140px_110px_auto] items-end">
        <div className="min-w-0"><Label>RD #{index + 1}</Label><fieldset disabled={disabled} className="m-0 border-0 p-0">
          <PartySelectWithCreate role="Receiver" value={row.rdPartyId || ''} onChange={rdPartyId => change(index, { rdPartyId })} placeholder="Select RD..." />
        </fieldset></div>
        <div><Label htmlFor={`rd-unit-${index}`}>Allocation unit</Label>
          <Select id={`rd-unit-${index}`} value={unitId} disabled={disabled} onChange={e => {
            const next = e.target.value;
            change(index, { entryUnitId: next, entryQuantity: allocationFromKg(row.quantityKg, factorFor(next)) });
          }}>
            <option value="KG">KG</option>
            {bagUnits.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </div>
        <div><Label htmlFor={`rd-qty-${index}`}>Quantity</Label>
          <Input id={`rd-qty-${index}`} type="number" min="0.000001" step="any" disabled={disabled} value={entered}
            onChange={e => change(index, { entryQuantity: e.target.value, quantityKg: allocationToKg(e.target.value, factor) })} />
          {unitId !== 'KG' && <p className="text-xs">{row.quantityKg || '0'} KG</p>}
        </div>
        <div className="flex items-end"><Button type="button" disabled={disabled} onClick={() => onChange(value.filter((_, i) => i !== index))}>Remove RD</Button></div>
      </div>;
    })}
    <Button type="button" disabled={disabled} onClick={() => onChange([...(!value.length && initialRdId ? [{ rdPartyId: initialRdId, quantityKg: '' }] : value), { rdPartyId: '', quantityKg: '' }])}>Add RD allocation</Button>
    {value.length > 0 && <p className="text-[12px] text-[var(--erp-muted)]">Allocated total: {value.reduce((s, r) => s + (Number(r.quantityKg) || 0), 0)} KG. Allocate the full trip load.</p>}
  </div>;
}
