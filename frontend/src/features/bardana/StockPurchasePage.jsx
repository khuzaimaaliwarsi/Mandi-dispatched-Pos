import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { mul, round2, sub, sumBy, toFixed2 } from '@/domain/money';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { SettlementDialog } from '@/features/parties/SettlementDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

export function StockPurchasePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialItemId = searchParams.get('itemId') || '';
  const queryClient = useQueryClient();

  const { data: items = [] } = useQuery({
    queryKey: ['inventory', 'itemsWithStock'],
    queryFn: () => erpService.inventory.listItemsWithStock(todayKarachi()),
  });

  const { data: purchases = [], isLoading } = useQuery({
    queryKey: ['inventory', 'purchases'],
    queryFn: () => erpService.inventory.listPurchases(),
  });

  const { data: liquidityAccounts = [] } = useQuery({
    queryKey: ['finance', 'liquidity'],
    queryFn: () => erpService.finance.listLiquidityAccounts(),
  });

  const preselectedItem = items.find((i) => i.id === initialItemId);

  const [form, setForm] = useState({
    date: todayKarachi(),
    vendorId: '',
    itemId: initialItemId,
    name: preselectedItem?.name || '',
    capacity: String(preselectedItem?.capacity ?? 0),
    qty: '',
    cost: preselectedItem?.cost || '',
    retailPrice: preselectedItem?.retailPrice || '0',
    wholesalePrice: preselectedItem?.wholesalePrice || '0',
    policy: preselectedItem?.policy || 'FIFO',
    batch: '',
    expiry: '',
    reference: '',
    payMode: 'unpaid',
    paidAmount: '0.00',
    paymentAccount: '',
  });
  const [errorMsg, setErrorMsg] = useState('');
  const purchaseAttempt = useRef(null);
  const [settlementConfig, setSettlementConfig] = useState(null);

  const totalPurchase = useMemo(() => {
    const q = Number(form.qty || 0);
    const c = Number(form.cost || 0);
    if (!Number.isFinite(q) || !Number.isFinite(c) || q <= 0 || c < 0) return '0.00';
    return toFixed2(round2(mul(q, c)));
  }, [form.qty, form.cost]);

  const paidNum =
    form.payMode === 'full'
      ? totalPurchase
      : form.payMode === 'unpaid'
        ? '0.00'
        : toFixed2(form.paidAmount || 0);
  const outstanding = toFixed2(sub(totalPurchase, paidNum));

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.purchase(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      purchaseAttempt.current = null;
      setForm((p) => ({
        ...p,
        qty: '',
        batch: '',
        expiry: '',
        reference: '',
        payMode: 'unpaid',
        paidAmount: '0.00',
        paymentAccount: '',
        ...(!p.itemId ? { name: '', capacity: '0', cost: '', retailPrice: '0', wholesalePrice: '0', policy: 'FIFO' } : {}),
      }));
      setErrorMsg('');
    },
    onError: (err) => setErrorMsg(err.message || 'Could not record stock purchase.'),
  });

  const handleItemSelect = (id) => {
    const found = items.find((i) => i.id === id);
    if (found) {
      setForm((p) => ({
        ...p,
        itemId: id,
        name: found.name,
        capacity: String(found.capacity || 0),
        cost: String(found.cost || ''),
        retailPrice: String(found.retailPrice || 0),
        wholesalePrice: String(found.wholesalePrice || 0),
        policy: found.policy || 'FIFO',
      }));
    } else {
      setForm((p) => ({ ...p, itemId: '', name: '', capacity: '0', cost: '', retailPrice: '0', wholesalePrice: '0', policy: 'FIFO', batch: '', expiry: '' }));
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (mutation.isPending) return;
    if (!form.vendorId) return setErrorMsg('Select a Bardana supplier.');
    if (!form.date || form.date > todayKarachi()) return setErrorMsg('Purchase date cannot be in the future.');
    if (!form.itemId && !form.name.trim()) return setErrorMsg('Enter the new item name.');
    if (!Number.isSafeInteger(Number(form.qty)) || Number(form.qty) <= 0 || !Number.isFinite(Number(form.cost)) || Number(form.cost) <= 0) return setErrorMsg('Enter a positive whole quantity and positive purchase cost.');
    if (form.policy === 'FEFO' && (!form.batch.trim() || !form.expiry)) return setErrorMsg('FEFO requires a batch and expiry date.');
    const paid = Number(paidNum);
    if (form.payMode === 'partial' && (!Number.isFinite(paid) || paid <= 0 || paid >= Number(totalPurchase))) return setErrorMsg('Partial payment must be greater than zero and less than the purchase total.');
    const account = form.payMode === 'unpaid' ? null : liquidityAccounts.find((a) => a.id === form.paymentAccount);
    if (form.payMode !== 'unpaid' && !account) return setErrorMsg('Select a valid Cash / Bank account.');
    const payload = {
      supplierPartyId: form.vendorId,
      ...(form.itemId ? { itemId: form.itemId } : { newItem: {
        name: form.name.trim(), capacityKg: form.capacity || '0', rotationPolicy: form.policy,
        retailPrice: form.retailPrice || '0', wholesalePrice: form.wholesalePrice || '0',
      } }),
      effectiveDate: form.date,
      quantity: Number(form.qty), unitCost: form.cost,
      retailPrice: form.retailPrice || '0', wholesalePrice: form.wholesalePrice || '0',
      batch: form.batch.trim(), expiryDate: form.expiry || null, supplierBillRef: form.reference.trim(),
      payMode: form.payMode, paidAmount: paidNum, cashBankAccountId: account?.id ?? null,
    };
    const fingerprint = JSON.stringify(payload);
    if (purchaseAttempt.current?.fingerprint !== fingerprint) purchaseAttempt.current = { fingerprint, key: crypto.randomUUID() };
    mutation.mutate({ ...payload, idempotencyKey: purchaseAttempt.current.key });
  };

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'id',
      header: 'Purchase ID',
      cell: ({ row }) => row.original.displayRef || row.original.id,
    },
    { accessorKey: 'party', header: 'Bardana Supplier' },
    { accessorKey: 'itemName', header: 'Item' },
    { accessorKey: 'qty', header: 'Qty (pcs)', meta: { numeric: true } },
    {
      accessorKey: 'rate',
      header: 'Unit Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.rate} />,
    },
    {
      accessorKey: 'total',
      header: 'Total',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.total} />,
    },
    {
      accessorKey: 'paid',
      header: 'Paid',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.paid} />,
    },
    {
      accessorKey: 'due',
      header: 'Outstanding',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.due} />,
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => {
        const due = Number(row.original.due);
        const paid = Number(row.original.paid);
        return <StatusLabel status={due <= 0.005 ? 'Paid' : paid > 0 ? 'Partial' : 'Unpaid'} />;
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <Button
            size="sm"
            onClick={() =>
              navigate(`/documents/bardana-purchase/${encodeURIComponent(row.original.id)}`)
            }
          >
            View / Invoice
          </Button>
          {Number(row.original.due) > 0.005 && (
            <Button
              size="sm"
              variant="primary"
              onClick={() =>
                setSettlementConfig({
                  direction: 'PAYMENT',
                  scope: { type: 'SINGLE', sourceDocumentId: row.original.id, partyId: row.original.supplierPartyId },
                  title: `Pay Bardana Supplier — ${row.original.party}`,
                  subtitle: `${row.original.displayRef || row.original.id} · ${row.original.itemName}`,
                })
              }
            >
              Pay
            </Button>
          )}
        </div>
      ),
    },
  ];

  const totals = {
    date: 'Total',
    total: formatPkr(toFixed2(sumBy(purchases, (p) => p.total))),
    paid: formatPkr(toFixed2(sumBy(purchases, (p) => p.paid))),
    due: formatPkr(toFixed2(sumBy(purchases, (p) => p.due))),
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock Purchase"
        description="Purchase Bardana lots from named suppliers with FIFO/FEFO tracking."
      />

      <SectionPanel title="Record stock purchase">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <Label htmlFor="sp-date">Purchase Date *</Label>
              <Input
                id="sp-date"
                type="date"
                value={form.date}
                max={todayKarachi()}
                onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
              />
            </div>
            <div>
              <Label>Bardana Supplier *</Label>
              <PartySelectWithCreate
                role="Bardana Vendor"
                value={form.vendorId}
                onChange={(id) => setForm((p) => ({ ...p, vendorId: id }))}
                placeholder="Select supplier..."
              />
            </div>
            <div>
              <Label htmlFor="sp-existing">Existing Item (optional)</Label>
              <Select
                id="sp-existing"
                value={form.itemId}
                onChange={(e) => handleItemSelect(e.target.value)}
              >
                <option value="">New Bardana item</option>
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name} ({it.capacity} KG)
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="col-span-2 md:col-span-1">
              <Label htmlFor="sp-name">Item Name *</Label>
              <Input
                id="sp-name"
                value={form.name}
                readOnly={Boolean(form.itemId)}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Mesh Bag 50KG"
              />
            </div>
            <div>
              <Label htmlFor="sp-cap">Capacity (KG)</Label>
              <Input
                id="sp-cap"
                type="number"
                min="0"
                value={form.capacity}
                readOnly={Boolean(form.itemId)}
                onChange={(e) => setForm((p) => ({ ...p, capacity: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="sp-qty">Quantity (pcs) *</Label>
              <Input
                id="sp-qty"
                type="number"
                min="1"
                step="1"
                value={form.qty}
                onChange={(e) => setForm((p) => ({ ...p, qty: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="sp-cost">Purchase Cost / Unit *</Label>
              <Input
                id="sp-cost"
                type="number"
                min="0"
                step="0.01"
                value={form.cost}
                onChange={(e) => setForm((p) => ({ ...p, cost: e.target.value }))}
              />
            </div>
            <div>
              <Label>Total Purchase (PKR)</Label>
              <Input value={`Rs. ${formatPkr(totalPurchase)}`} readOnly />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <div>
              <Label htmlFor="sp-retail">Retail Price</Label>
              <Input
                id="sp-retail"
                type="number"
                min="0"
                step="0.01"
                value={form.retailPrice}
                onChange={(e) => setForm((p) => ({ ...p, retailPrice: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="sp-wholesale">Wholesale Price</Label>
              <Input
                id="sp-wholesale"
                type="number"
                min="0"
                step="0.01"
                value={form.wholesalePrice}
                onChange={(e) => setForm((p) => ({ ...p, wholesalePrice: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="sp-policy">Rotation Policy</Label>
              <Select
                id="sp-policy"
                value={form.policy}
                disabled={Boolean(form.itemId)}
                onChange={(e) => setForm((p) => ({ ...p, policy: e.target.value }))}
              >
                <option value="FIFO">FIFO</option>
                <option value="FEFO">FEFO</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="sp-batch">Batch / Lot {form.policy === 'FEFO' ? '*' : ''}</Label>
              <Input
                id="sp-batch"
                value={form.batch}
                onChange={(e) => setForm((p) => ({ ...p, batch: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="sp-expiry">Expiry {form.policy === 'FEFO' ? '*' : ''}</Label>
              <Input
                id="sp-expiry"
                type="date"
                value={form.expiry}
                onChange={(e) => setForm((p) => ({ ...p, expiry: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="sp-ref">Bill Reference</Label>
              <Input
                id="sp-ref"
                value={form.reference}
                onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-[var(--erp-border)]">
            <div>
              <Label htmlFor="sp-paymode">Payment Status</Label>
              <Select
                id="sp-paymode"
                value={form.payMode}
                onChange={(e) => setForm((p) => ({ ...p, payMode: e.target.value }))}
              >
                <option value="unpaid">Unpaid (Credit)</option>
                <option value="partial">Partial Payment</option>
                <option value="full">Paid in Full</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="sp-paid">Paid Amount (PKR)</Label>
              <Input
                id="sp-paid"
                type="number"
                min="0"
                step="0.01"
                value={paidNum}
                readOnly={form.payMode !== 'partial'}
                onChange={(e) => setForm((p) => ({ ...p, paidAmount: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="sp-account">Cash / Bank Account</Label>
              <Select
                id="sp-account"
                value={form.paymentAccount}
                disabled={form.payMode === 'unpaid'}
                onChange={(e) => setForm((p) => ({ ...p, paymentAccount: e.target.value }))}
              >
                <option value="">Select account...</option>
                {liquidityAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Outstanding Payable</Label>
              <Input value={`Rs. ${formatPkr(outstanding)}`} readOnly />
            </div>
          </div>

          {errorMsg && (
            <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>
          )}

          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving...' : 'Save Stock Purchase'}
            </Button>
          </div>
        </form>
      </SectionPanel>

      <SectionPanel title="Purchase history" bodyClassName="p-0">
        {isLoading ? (
          <div className="p-6 text-center text-[12px] text-[var(--erp-muted)]">
            Loading purchases...
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={purchases}
            totalsRow={purchases.length ? totals : null}
            emptyTitle="No Bardana purchases recorded yet"
            scrollLabel="Stock purchase history"
          />
        )}
      </SectionPanel>

      <SettlementDialog
        open={Boolean(settlementConfig)}
        onOpenChange={(o) => !o && setSettlementConfig(null)}
        {...settlementConfig}
      />
    </div>
  );
}
