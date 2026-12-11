import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function validTripLoad(unitId, quantity) {
  return Boolean(unitId) && /^\d{1,12}(?:\.\d{1,6})?$/.test(String(quantity).trim()) && Number(quantity) > 0;
}

export function TripLoadFields({ prefix, units, unitId, quantity, onChange, disabled = false, savedLoad, required = true }) {
  const missingSavedUnit = savedLoad?.unitId === unitId && !units.some((u) => u.id === unitId);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <Label htmlFor={`${prefix}-unit`}>Measurement Unit{required ? ' *' : ''}</Label>
        <Select id={`${prefix}-unit`} value={unitId} disabled={disabled} onChange={(e) => onChange({ unitId: e.target.value, quantity })}>
          <option value="">Select measurement unit...</option>
          {missingSavedUnit && <option value={unitId} disabled={!disabled}>{savedLoad.unitName} ({savedLoad.kgPerUnit} KG) — saved</option>}
          {units.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.kgPerUnit} KG)</option>)}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${prefix}-qty`}>Quantity{required ? ' *' : ''}</Label>
        <Input id={`${prefix}-qty`} type="number" min="0.000001" step="any" value={quantity} disabled={disabled} onChange={(e) => onChange({ unitId, quantity: e.target.value })} placeholder="0" />
      </div>
    </div>
  );
}
