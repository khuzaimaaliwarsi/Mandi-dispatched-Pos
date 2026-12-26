import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import Decimal from 'decimal.js';

export function RdAllocationFields({ value = [], initialRdId = '', onChange, disabled = false, showBags = false, totalBags, totalKg }) {
  function change(index, patch) {
    onChange(value.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  const auto = showBags && Number.isSafeInteger(Number(totalBags)) && Number(totalBags) > 0 &&
    totalKg != null && new Decimal(totalKg).gt(0);
  function changeBags(index, raw) {
    let quantityKg = '';
    if (auto && /^\d+$/.test(raw) && Number(raw) > 0 && Number(raw) <= Number(totalBags)) {
      quantityKg = new Decimal(totalKg).mul(raw).div(totalBags).toDecimalPlaces(6).toFixed();
    }
    change(index, { bagCount: raw, quantityKg });
  }
  function changeKg(index, raw) {
    let bagCount = '';
    if (auto && /^\d+(?:\.\d{1,6})?$/.test(raw) && new Decimal(raw).gt(0) && new Decimal(raw).lte(totalKg)) {
      bagCount = new Decimal(raw).mul(totalBags).div(totalKg).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed();
    }
    change(index, { quantityKg: raw, ...(auto ? { bagCount } : {}) });
  }
  return <div className="space-y-3">
    {value.map((row, index) => <div key={index} className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_100px_100px_auto] items-end">
      <div className="min-w-0"><Label>RD #{index + 1}</Label><fieldset disabled={disabled} className="m-0 border-0 p-0">
        <PartySelectWithCreate role="Receiver" value={row.rdPartyId || ''} onChange={rdPartyId => change(index, { rdPartyId })} placeholder="Select RD..." />
      </fieldset></div>
      <div className="min-w-0"><Label>Allocated KG</Label><Input type="number" min="0.000001" step="any" disabled={disabled}
        value={row.quantityKg || ''} onChange={e => changeKg(index, e.target.value)} /></div>
      {showBags && <div><Label>Allocated Bags</Label><Input type="number" min="1" step="1" disabled={disabled}
        value={row.bagCount || ''} onChange={e => changeBags(index, e.target.value)} /></div>}
      <div className="flex items-end"><Button type="button" disabled={disabled} onClick={() => onChange(value.filter((_, i) => i !== index))}>Remove RD</Button></div>
    </div>)}
    <Button type="button" disabled={disabled} onClick={() => onChange([...(!value.length && initialRdId ? [{ rdPartyId: initialRdId, quantityKg: '' }] : value), { rdPartyId: '', quantityKg: '' }])}>Add RD allocation</Button>
    {value.length > 0 && <p className="text-[12px] text-[var(--erp-muted)]">Allocated total: {value.reduce((s, r) => s + (Number(r.quantityKg) || 0), 0)} KG. Allocate the full trip load.</p>}
    {auto && value.length > 0 && <p className="text-[12px] text-[var(--erp-muted)]">KG and bags are calculated proportionally. Bag counts are rounded to whole bags. Check that all RD totals match the truck load.</p>}
  </div>;
}
