import { remainingBardanaStock } from '@/domain/storeDispatchCosts.mjs';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

const roles = [
  ['Store', 'Store Rent / Storage'],
  ['Labour', 'Labour'], ['Selector', 'Selector'], ['Transporter', 'Truck Rent / Transporter'],
  ['Direct Vendor', 'Direct Vendor'], ['Other', 'Other Direct Cost'], ['Allahu Akbar', 'Allahu Akbar'],
];
const newExpense = () => ({ key: crypto.randomUUID(), role: 'Labour', partyId: '', amount: '', payMode: 'unpaid', paidAmount: '', accountId: '', details: '' });
const newBardana = () => ({ key: crypto.randomUUID(), itemId: '', quantity: '', usedQty: '0', returnQty: '0' });

export function StoreDispatchCosts({ date, expenses, setExpenses, bardana, setBardana, disabled, defaultStorePartyId = '' }) {
  const accounts = useQuery({ queryKey: ['finance', 'liquidity'], queryFn: () => erpService.finance.listLiquidityAccounts(), enabled: expenses.length > 0 });
  const stock = useQuery({ queryKey: ['inventory', 'itemsWithStock', date], queryFn: () => erpService.inventory.listItemsWithStock(date), enabled: bardana.length > 0 });
  const update = (setter, key, patch) => setter(rows => rows.map(row => row.key === key ? { ...row, ...patch } : row));
  return <fieldset disabled={disabled} className="m-0 space-y-4 border-0 p-0">
    <section className="space-y-3 rounded-md border border-[var(--erp-border)] p-3">
      <div className="flex items-center justify-between"><strong>Trip Expenses</strong>
        <Button type="button" onClick={() => setExpenses(rows => [...rows, newExpense()])}>Add Expense</Button></div>
      {expenses.map((e, i) => <div key={e.key} className="space-y-2 rounded-md border border-[var(--erp-border)] p-3">
        <div className="flex justify-between"><span>Expense #{i + 1}</span><Button type="button" onClick={() => setExpenses(rows => rows.filter(r => r.key !== e.key))}>Remove</Button></div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div><Label>Expense Type</Label><Select value={e.role} onChange={ev => update(setExpenses, e.key, { role: ev.target.value, partyId: ev.target.value === 'Store' && defaultStorePartyId ? defaultStorePartyId : '' })}>
            {roles.map(([role, label]) => <option key={role} value={role}>{label}</option>)}</Select></div>
          <div><Label>Party</Label><PartySelectWithCreate role={(e.role === 'Allahu Akbar' || e.role === 'Store') ? 'Other' : e.role} value={e.partyId} onChange={partyId => update(setExpenses, e.key, { partyId })} placeholder="Select party..." /></div>
          <div><Label>Amount (PKR)</Label><Input type="number" min="0.01" step="0.01" value={e.amount} onChange={ev => update(setExpenses, e.key, { amount: ev.target.value })} /></div>
          <div><Label>Payment Status</Label><Select value={e.payMode} onChange={ev => update(setExpenses, e.key, { payMode: ev.target.value })}>
            <option value="unpaid">Unpaid</option><option value="partial">Partial</option><option value="full">Paid in Full</option></Select></div>
          {e.payMode === 'partial' && <div><Label>Paid Amount</Label><Input type="number" min="0.01" step="0.01" value={e.paidAmount} onChange={ev => update(setExpenses, e.key, { paidAmount: ev.target.value })} /></div>}
          {e.payMode !== 'unpaid' && <div><Label>Cash / Bank</Label><Select value={e.accountId} onChange={ev => update(setExpenses, e.key, { accountId: ev.target.value })}>
            <option value="">Select account...</option>{(accounts.data || []).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</Select></div>}
        </div>
      </div>)}
      {expenses.length > 0 && <p className="text-xs">Expense total: PKR {expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0).toLocaleString('en-PK')}</p>}
      {expenses.length > 0 && accounts.error && <p role="alert">{accounts.error.message}</p>}
    </section>
    <section className="space-y-3 rounded-md border border-[var(--erp-border)] p-3">
      <div className="flex items-center justify-between"><strong>Bardana Usage</strong>
        <Button type="button" onClick={() => setBardana(rows => [...rows, newBardana()])}>Add Bardana Item</Button></div>
      {bardana.map((b, i) => {
        const item = (stock.data || []).find(item => item.id === b.itemId);
        const remaining = item ? remainingBardanaStock(item.availableQty, bardana, b.itemId) : null;
        return <div key={b.key} className="space-y-2">
        <div className="flex justify-between"><span>Bardana #{i + 1}</span><Button type="button" onClick={() => setBardana(rows => rows.filter(r => r.key !== b.key))}>Remove</Button></div>
        <div><Label>Bardana Item</Label><Select value={b.itemId} onChange={ev => update(setBardana, b.key, { itemId: ev.target.value })}>
          <option value="">Select item...</option>{(stock.data || []).map(item => <option key={item.id} value={item.id}>{item.name} · {item.availableQty} pcs</option>)}</Select></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[['quantity','Issued (pcs)'],['usedQty','Consumed (pcs)'],['returnQty','Returned (pcs)']].map(([key,label]) =>
          <div key={key}><Label>{label}</Label><Input type="number" min={key === 'quantity' ? 1 : 0} step="1" value={b[key]} onChange={ev => update(setBardana, b.key, { [key]: ev.target.value })} /></div>)}
          <div><Label>Remaining (pcs)</Label><Input readOnly value={!item ? '—' : remaining ?? 'Invalid'} /></div>
        </div>
        {item && <p className="text-xs">Store remaining = available − total issued + total returned.</p>}
        {(item && remaining === null || Number(b.usedQty || 0) + Number(b.returnQty || 0) > Number(b.quantity || 0)) && <p role="alert" className="text-xs text-red-600">Check quantities. Consumed + returned cannot exceed issued, and issued cannot exceed stock.</p>}
      </div>; })}
      {bardana.length > 0 && stock.error && <p role="alert">{stock.error.message}</p>}
    </section>
  </fieldset>;
}
