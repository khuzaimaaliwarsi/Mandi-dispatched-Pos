import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { D, add, mul, round2, sub, sumBy, toFixed2 } from '@/domain/money';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { SettlementDialog } from '@/features/parties/SettlementDialog';
import { VoidSaleDialog } from './VoidSaleDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

function createEmptyPosLine() {
  return {
    localKey: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    itemId: '',
    qty: '1',
    rate: '0.00',
    discount: '0.00',
  };
}

// Validate the draft before contacting the API. The server remains authoritative.
function validatePosDraft({ date, today, lines, items, walkIn, customerId, payMode,
  invoiceDiscount, netTotal, received, activeAccount, liquidityAccounts }) {
  const uuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const cents = (v) => {
    const str = String(v ?? '').trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(str)) return NaN;
    const [whole, fraction = ''] = str.split('.');
    const n = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(n) ? n : NaN;
  };
  if (!date || date > today) return 'Select a valid sale date (not in the future).';
  if (!walkIn && !uuid(customerId)) return 'Select a customer.';
  if (!lines.length) return 'Add at least one item.';
  const quantities = new Map();
  let total = 0;
  for (const [i, line] of lines.entries()) {
    const item = items.find((x) => x.id === line.itemId);
    if (!uuid(line.itemId) || !item) return `Select a Bardana item on line ${i + 1}.`;
    const qty = Number(line.qty);
    const rate = cents(line.rate);
    const discount = cents(line.discount || '0');
    if (!Number.isSafeInteger(qty) || qty <= 0) return `Enter a positive whole quantity on line ${i + 1}.`;
    if (!Number.isSafeInteger(rate) || !Number.isSafeInteger(discount) || !Number.isSafeInteger(qty * rate) || discount > qty * rate) return `Check rate and discount on line ${i + 1}.`;
    const combined = (quantities.get(item.id) || 0) + qty;
    quantities.set(item.id, combined);
    const available = Number(item.availableQty);
    if (item.availableQty == null || !Number.isFinite(available)) return `Stock availability is unavailable for ${item.name}. Please refresh and try again.`;
    if (combined > available) return `Insufficient stock for ${item.name}. Only ${available} pieces available; you requested ${combined} pieces.`;
    total += qty * rate - discount;
  }
  const invDiscount = cents(invoiceDiscount || '0');
  const net = cents(netTotal);
  const paid = cents(received);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(invDiscount) || !Number.isSafeInteger(net) || net <= 0 || total - invDiscount !== net) return 'Invoice total must be positive and discount must be valid.';
  if (!Number.isSafeInteger(paid) || paid > net) return 'Check the amount received.';
  if (!walkIn && payMode === 'partial' && (paid <= 0 || paid >= net)) return 'Partial payment must be greater than zero and less than invoice total.';
  if (paid > 0 && (!uuid(activeAccount) || !liquidityAccounts.some((a) => a.id === activeAccount))) return 'Select a valid Cash / Bank account.';
  return '';
}

export function PosSalesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [date, setDate] = useState(() => todayKarachi());
  const [walkIn, setWalkIn] = useState(true);
  const [customerId, setCustomerId] = useState('');
  const [priceMode, setPriceMode] = useState('Retail');
  const [lines, setLines] = useState([createEmptyPosLine()]);
  const [invoiceDiscount, setInvoiceDiscount] = useState('0.00');
  const [payMode, setPayMode] = useState('full');
  const [amountReceived, setAmountReceived] = useState('');
  const [cashBankAccount, setCashBankAccount] = useState('');
  const [reference, setReference] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [validationAttempted, setValidationAttempted] = useState(false);
  const submitLock = useRef(false);
  const completedDraft = useRef(null);
  const retryIntent = useRef(null);

  const [historyFilter, setHistoryFilter] = useState({ from: '', to: todayKarachi(), search: '' });
  const [settlementConfig, setSettlementConfig] = useState(null);
  const [voidTarget, setVoidTarget] = useState(null);

  const { data: items = [] } = useQuery({
    queryKey: ['inventory', 'itemsWithStock', date],
    queryFn: () => erpService.inventory.listItemsWithStock(date),
    enabled: Boolean(date) && date <= todayKarachi(),
  });

  const { data: liquidityAccounts = [] } = useQuery({
    queryKey: ['finance', 'liquidity'],
    queryFn: () => erpService.finance.listLiquidityAccounts(),
  });

  const { data: invoices = [], isLoading } = useQuery({
    queryKey: [
      'inventory',
      'salesInvoices',
      historyFilter.from,
      historyFilter.to,
      historyFilter.search,
    ],
    queryFn: () =>
      erpService.inventory.listSalesInvoices({
        from: historyFilter.from,
        to: historyFilter.to,
        search: historyFilter.search,
      }),
  });

  const totals = useMemo(() => {
    let gross = D(0);
    let lineDisc = D(0);
    let lineNet = D(0);
    for (const l of lines) {
      const q = Number(l.qty || 0);
      const r = Number(l.rate || 0);
      const d = Number(l.discount || 0);
      if (q > 0 && r >= 0) {
        const g = round2(mul(q, r));
        const ld = round2(d >= 0 ? d : 0);
        gross = add(gross, g);
        lineDisc = add(lineDisc, ld);
        lineNet = add(lineNet, sub(g, ld));
      }
    }
    const invDisc = round2(invoiceDiscount || 0);
    const netTotal = round2(sub(lineNet, invDisc));
    return {
      gross: toFixed2(gross),
      lineDisc: toFixed2(lineDisc),
      netTotal: toFixed2(netTotal.gt(0) ? netTotal : 0),
    };
  }, [lines, invoiceDiscount]);

  const effectiveReceived = walkIn
    ? totals.netTotal
    : payMode === 'full'
      ? totals.netTotal
      : payMode === 'unpaid'
        ? '0.00'
        : toFixed2(amountReceived || 0);
  const effectiveDue = toFixed2(sub(totals.netTotal, effectiveReceived));
  const activeAccount = cashBankAccount || liquidityAccounts[0]?.id || '';

  const draftError = validatePosDraft({ date, today: todayKarachi(), lines, items, walkIn,
    customerId, payMode, invoiceDiscount, netTotal: totals.netTotal, received: effectiveReceived,
    activeAccount, liquidityAccounts });

  const saleMutation = useMutation({
    retry: false,
    mutationFn: (payload) => erpService.inventory.sale(payload),
    onSuccess: (_result, _payload) => {
      completedDraft.current = retryIntent.current?.draftId;
      retryIntent.current = null;
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      setLines([createEmptyPosLine()]);
      setInvoiceDiscount('0.00');
      setAmountReceived('');
      setReference('');
      setValidationAttempted(false);
      setErrorMsg('');
    },
    onError: (err) => setErrorMsg(err.message || 'Could not post POS invoice.'),
    onSettled: () => { submitLock.current = false; },
  });

  const updateLine = (idx, patch) => {
    setLines((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const handlePriceModeChange = (mode) => {
    setPriceMode(mode);
    setLines((prev) =>
      prev.map((l) => {
        const it = items.find((x) => x.id === l.itemId);
        if (!it) return l;
        return {
          ...l,
          rate: mode === 'Wholesale' ? it.wholesalePrice || it.cost : it.retailPrice || it.cost,
        };
      })
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const draftId = lines[0]?.localKey;
    if (submitLock.current || saleMutation.isPending || completedDraft.current === draftId) return;
    if (draftError) {
      setErrorMsg('');
      setValidationAttempted(true);
      return;
    }
    setValidationAttempted(false);
    const payload = {
      effectiveDate: date,
      customerPartyId: walkIn ? null : customerId,
      walkIn,
      priceMode,
      lines: lines.map(({ itemId, qty, rate, discount }) => ({ itemId, qty, rate, discount })),
      invoiceDiscount: invoiceDiscount || '0.00',
      amountReceived: effectiveReceived,
      cashBankAccountId: Number(effectiveReceived) > 0 ? activeAccount : null,
      reference,
    };
    const fingerprint = JSON.stringify(payload);
    if (retryIntent.current?.fingerprint !== fingerprint || retryIntent.current?.draftId !== draftId) {
      if (!globalThis.crypto?.randomUUID) { setErrorMsg('Secure invoice submission requires HTTPS or localhost.'); return; }
      retryIntent.current = { fingerprint, draftId, key: globalThis.crypto.randomUUID() };
    }
    submitLock.current = true;
    setErrorMsg('');
    saleMutation.mutate({ ...payload, idempotencyKey: retryIntent.current.key });
  };

  const historyColumns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'invoice',
      header: 'Invoice #',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => navigate(`/bardana/invoices/${row.original.id}`)}
          className="font-semibold text-[var(--erp-primary)] hover:underline cursor-pointer"
        >
          {row.original.displayRef || row.original.invoice}
        </button>
      ),
    },
    { accessorKey: 'party', header: 'Customer' },
    { accessorKey: 'itemSummary', header: 'Items', meta: { nowrap: true, cellClassName: 'min-w-[170px] whitespace-nowrap break-normal' } },
    {
      accessorKey: 'invoiceNet',
      header: 'Original Net',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.invoiceNet} />,
    },
    {
      accessorKey: 'grossReceived',
      header: 'Received (Before Refund)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.grossReceived} />,
    },
    { accessorKey: 'refund', header: 'Refund', meta: { numeric: true }, cell: ({ row }) => <MoneyCell value={row.original.refund} /> },
    { accessorKey: 'netReceived', header: 'Net Received', meta: { numeric: true }, cell: ({ row }) => <MoneyCell value={row.original.netReceived} /> },
    { accessorKey: 'activeNet', header: 'Net Sales', meta: { numeric: true }, cell: ({ row }) => <MoneyCell value={row.original.activeNet} /> },
    {
      accessorKey: 'outstanding',
      header: 'Outstanding',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.outstanding} />,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusLabel status={row.original.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => {
        const inv = row.original;
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <Button size="sm" onClick={() => navigate(`/bardana/invoices/${inv.id}`)}>
              View / Invoice
            </Button>
            {!inv.voided && !inv.walkIn && Number(inv.outstanding) > 0.005 && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'RECEIPT',
                    scope: { type: 'SINGLE', sourceDocumentId: inv.id, partyId: inv.customerPartyId },
                    title: `Receive Payment — ${inv.invoice}`,
                    subtitle: `${inv.party} · Bardana POS Invoice`,
                  })
                }
              >
                Receive
              </Button>
            )}
            {!inv.voided && (
              <Button size="sm" variant="destructive" onClick={() => setVoidTarget(inv)}>
                Return / Void
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const historyTotals = {
    date: 'Total',
    invoiceNet: formatPkr(toFixed2(sumBy(invoices, (i) => i.invoiceNet))),
    grossReceived: formatPkr(toFixed2(sumBy(invoices, (i) => i.grossReceived))),
    refund: formatPkr(toFixed2(sumBy(invoices, (i) => i.refund))),
    netReceived: formatPkr(toFixed2(sumBy(invoices, (i) => i.netReceived))),
    activeNet: formatPkr(toFixed2(sumBy(invoices, (i) => i.activeNet))),
    outstanding: formatPkr(toFixed2(sumBy(invoices, (i) => i.outstanding))),
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="POS & Sales"
        description="Multi-item Bardana invoicing with FIFO/FEFO costing, retail/wholesale pricing, and full void support."
      />

      <SectionPanel title="Create Bardana sale invoice">
        <form onSubmit={handleSubmit} className="space-y-4">
          <fieldset disabled={saleMutation.isPending} className="min-w-0 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="pos-date">Sale Date *</Label>
              <Input
                id="pos-date"
                type="date"
                value={date}
                max={todayKarachi()}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="pos-pricemode">Price Mode</Label>
              <Select
                id="pos-pricemode"
                value={priceMode}
                onChange={(e) => handlePriceModeChange(e.target.value)}
              >
                <option value="Retail">Retail</option>
                <option value="Wholesale">Wholesale</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="pos-cust-type">Customer Type</Label>
              <Select
                id="pos-cust-type"
                value={walkIn ? 'walkin' : 'registered'}
                onChange={(e) => {
                  const isWalkIn = e.target.value === 'walkin';
                  setWalkIn(isWalkIn);
                  if (isWalkIn) setPayMode('full');
                }}
              >
                <option value="walkin">Walk-in (Full Payment Only)</option>
                <option value="registered">Registered Bardana Client</option>
              </Select>
            </div>
            {!walkIn && (
              <div>
                <Label>Bardana Client (Name &amp; Phone) *</Label>
                <PartySelectWithCreate
                  role="Bardana Customer"
                  value={customerId}
                  onChange={(id) => setCustomerId(id)}
                  requirePhone
                  placeholder="Select client..."
                />
              </div>
            )}
          </div>

          {/* Line items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="mb-0">Invoice Line Items</Label>
              <Button
                type="button"
                size="sm"
                onClick={() => setLines((p) => [...p, createEmptyPosLine()])}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Item Line</span>
              </Button>
            </div>

            {lines.map((l, idx) => {
              const g = round2(mul(Number(l.qty || 0), Number(l.rate || 0)));
              const net = round2(sub(g, l.discount || 0));
              return (
                <div
                  key={l.localKey}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2.5 p-3 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd] items-end"
                >
                  <div className="md:col-span-4">
                    <Label>Item *</Label>
                    <Select
                      value={l.itemId}
                      onChange={(e) => {
                        const it = items.find((x) => x.id === e.target.value);
                        updateLine(idx, {
                          itemId: e.target.value,
                          rate: it
                            ? priceMode === 'Wholesale'
                              ? it.wholesalePrice || it.cost
                              : it.retailPrice || it.cost
                            : '0.00',
                        });
                      }}
                    >
                      <option value="">Select Bardana item...</option>
                      {items.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name} ({it.availableQty} pcs avail)
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="md:col-span-2">
                    <Label>Qty (pcs) *</Label>
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      value={l.qty}
                      onChange={(e) => updateLine(idx, { qty: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Label>Rate (PKR)</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={l.rate}
                      onChange={(e) => updateLine(idx, { rate: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Label>Line Discount</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={l.discount}
                      onChange={(e) => updateLine(idx, { discount: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2 flex items-center justify-between gap-2">
                    <div className="text-right flex-1">
                      <div className="text-[10.5px] text-[var(--erp-muted)]">Line Net</div>
                      <div className="font-semibold tabular-nums text-[13px]">{formatPkr(net)}</div>
                    </div>
                    {lines.length > 1 && (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 pt-2 border-t border-[var(--erp-border)]">
            <div>
              <Label htmlFor="pos-invdisc">Invoice Discount (PKR)</Label>
              <Input
                id="pos-invdisc"
                type="number"
                min="0"
                step="0.01"
                value={invoiceDiscount}
                onChange={(e) => setInvoiceDiscount(e.target.value)}
              />
            </div>
            <div>
              <Label>Net Invoice Total</Label>
              <Input value={`Rs. ${formatPkr(totals.netTotal)}`} readOnly />
            </div>
            <div>
              <Label htmlFor="pos-paymode">Payment</Label>
              <Select
                id="pos-paymode"
                value={walkIn ? 'full' : payMode}
                disabled={walkIn}
                onChange={(e) => setPayMode(e.target.value)}
              >
                <option value="full">Paid in Full</option>
                <option value="partial">Partial Payment</option>
                <option value="unpaid">Credit (Unpaid)</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="pos-received">Amount Received (PKR)</Label>
              <Input
                id="pos-received"
                type="number"
                min="0"
                step="0.01"
                value={effectiveReceived}
                readOnly={walkIn || payMode !== 'partial'}
                onChange={(e) => setAmountReceived(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="pos-account">Cash / Bank Account</Label>
              <Select
                id="pos-account"
                value={activeAccount}
                disabled={Number(effectiveReceived) <= 0}
                onChange={(e) => setCashBankAccount(e.target.value)}
              >
                <option value="">Select account...</option>
                {liquidityAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[12px] text-[var(--erp-muted)]">
              Invoice Due:{' '}
              <strong className="text-[var(--erp-ink)]">Rs. {formatPkr(effectiveDue)}</strong>
            </div>
            <Button type="submit" variant="primary" disabled={saleMutation.isPending}>
              {saleMutation.isPending ? 'Posting Invoice...' : 'Post Sale Invoice'}
            </Button>
          </div>

          </fieldset>
          {validationAttempted && draftError && (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-[var(--erp-danger)] font-medium">{draftError}</p>
          )}
          {errorMsg && (
            <p role="alert" className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>
          )}
        </form>
      </SectionPanel>

      <SectionPanel title="Sales invoice history" bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter
            from={historyFilter.from}
            to={historyFilter.to}
            onChange={(r) => setHistoryFilter((p) => ({ ...p, ...r }))}
            showPresets={false}
          />
          <div className="flex-1 min-w-[200px]">
            <Label htmlFor="pos-search">Search</Label>
            <Input
              id="pos-search"
              value={historyFilter.search}
              onChange={(e) => setHistoryFilter((p) => ({ ...p, search: e.target.value }))}
              placeholder="Invoice #, client, item..."
            />
          </div>
        </FilterBar>

        {isLoading ? (
          <div className="p-6 text-center text-[12px] text-[var(--erp-muted)]">
            Loading sales invoices...
          </div>
        ) : (
          <DataTable
            columns={historyColumns}
            data={invoices}
            totalsRow={invoices.length ? historyTotals : null}
            emptyTitle="No Bardana sales invoices yet"
            scrollLabel="POS sales history"
          />
        )}
      </SectionPanel>

      <SettlementDialog
        open={Boolean(settlementConfig)}
        onOpenChange={(o) => !o && setSettlementConfig(null)}
        {...settlementConfig}
      />

      <VoidSaleDialog
        key={voidTarget?.invoice || 'void'}
        invoice={voidTarget}
        open={Boolean(voidTarget)}
        onOpenChange={(o) => !o && setVoidTarget(null)}
      />
    </div>
  );
}
