import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { D, sub, sumBy, toFixed2 } from '@/domain/money';
import { formatKg } from '@/domain/storeLedger.mjs';
import { formatOperationalQuantity, formatPostedRate, hasWeightInput } from '@/domain/purchaseByWeight.mjs';
import { calcPurchaseLine, canCloseTrip, canStartTrip, getPendingBardanaQty } from '@/domain/trips';
import { isManualBrokerage } from '@/domain/tripBrokerage.mjs';
import { todayKarachi, formatKarachiDateTime } from '@/domain/dates';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { DataTable } from '@/components/shared/DataTable';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { ConfirmAction } from '@/components/shared/ConfirmAction';
import { StartTripDialog } from './StartTripDialog';
import { TripEditUnlockDialog } from './TripEditUnlockDialog';
import { SettlementDialog } from '@/features/parties/SettlementDialog';
import { TripPaymentsDialog } from '@/features/saafi-bikri/TripPaymentsDialog';
import { TripVoidDialog } from '@/features/saafi-bikri/TripVoidDialog';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/formatters';

// Display quantities without redundant trailing zeros; retain the purchased-unit
// snapshot and show its KG equivalent when the units differ.
function formatPurchaseParticulars(goods, weightKg) {
  const exactQty = D(goods.entryQty ?? goods.qty ?? 0).toFixed();
  const qty = hasWeightInput(goods) ? formatOperationalQuantity(exactQty) : exactQty;
  const unit = goods.entryUnit || 'KG';
  const weight = D(weightKg).toFixed();
  const isKg = unit.trim().toUpperCase() === 'KG' && D(exactQty).eq(weight);
  return `${goods.commodity} — ${qty} × ${unit}${isKg ? '' : ` (${formatKg(weight)})`}`;
}

export function ViewTripPage() {
  const { tripId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [startOpen, setStartOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeError, setCloseError] = useState('');
  const [settlementConfig, setSettlementConfig] = useState(null);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);

  const { data: trip, isLoading } = useQuery({
    queryKey: ['trips', 'detail', tripId],
    queryFn: () => erpService.trips.get(tripId),
  });

  const closeMutation = useMutation({
    mutationFn: () => erpService.trips.close(tripId, { effectiveDate: todayKarachi() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setCloseOpen(false);
      setCloseError('');
    },
    onError: (err) => {
      setCloseError(err.message || 'Unable to close trip.');
    },
  });

  if (isLoading) {
    return <LoadingState label="Loading trip statement..." />;
  }

  if (!trip) {
    return (
      <SectionPanel title="Trip not found">
        <Button onClick={() => navigate('/trips')}>Back to Registered Trips</Button>
      </SectionPanel>
    );
  }

  const totals = trip.totals;
  const purchasedWeightKg = trip.storeDispatch?.dispatchedWeightKg != null
    ? D(trip.storeDispatch.dispatchedWeightKg).toFixed()
    : sumBy(trip.goods || [], (g) => calcPurchaseLine(g).weightKg).toFixed();
  const pendingBardana = getPendingBardanaQty(trip.id, trip.issues);
  const closable = canCloseTrip(trip, trip.issues);
  const isClosed = trip.status === 'Closed';

  // Build cost & party obligation rows
  const costRows = [];
  (trip.goods || []).forEach((g, idx) => {
    const calc = calcPurchaseLine(g);
    const baseAmt = g.origPurchaseAmount != null ? toFixed2(g.origPurchaseAmount) : calc.purchaseAmount;
    const baseQty = g.origEntryQty != null ? { ...g, entryQty: g.origEntryQty, entryUnit: g.origEntryUnit || g.entryUnit } : g;
    const baseWeight = g.origWeightKg != null ? g.origWeightKg : calc.weightKg;
    const baseRate = g.origEntryRate ?? g.entryRate;
    const baseUnit = g.origEntryUnit || g.entryUnit || 'KG';
    const rateText =
      baseRate != null && baseRate !== '' && Number(baseRate) > 0
        ? ` · @ Rs. ${formatPkr(baseRate)} / ${baseUnit}`
        : '';
    const paid = sumBy(g.payments || [], (p) => (p.reversed ? 0 : p.amount || 0));
    const due = sub(baseAmt, paid);
    costRows.push({
      id: g.id || `${trip.id}-GOODS-${idx}`,
      category: 'Supplier',
      party: g.supplier || 'Cash Supplier',
      anonymous: Boolean(g.anonymous),
      particulars: `${formatPurchaseParticulars(baseQty, baseWeight)}${rateText}`,
      amount: baseAmt,
      paid: toFixed2(paid),
      due: toFixed2(due),
    });

    const baseBrkAmt = g.origBrokerageAmount != null ? toFixed2(g.origBrokerageAmount) : calc.brokerageAmount;
    if (D(baseBrkAmt).gt(0)) {
      const bpaid = sumBy(g.bpay || [], (p) => (p.reversed ? 0 : p.amount || 0));
      const bdue = sub(baseBrkAmt, bpaid);
      costRows.push({
        id: g.brokerObId || `${trip.id}-BROKER-${idx}`,
        category: 'Broker',
        party: g.broker || 'Broker',
        anonymous: false,
        particulars: isManualBrokerage(g) ? 'Brokerage · Manual Amount' : `Brokerage · ${D(baseWeight).toFixed()} KG × ${formatPostedRate(D(g.brokerageRatePerKg ?? g.brokerRate ?? 0).toFixed())}`,
        amount: baseBrkAmt,
        paid: toFixed2(bpaid),
        due: toFixed2(bdue),
      });
    }
  });

  if (trip.storeDispatch) {
    costRows.push({
      id: `STORE-${trip.storeDispatch.dispatchId}`,
      category: 'Store allocation',
      party: trip.storeDispatch.storeName,
      anonymous: true,
      particulars: `${trip.storeDispatch.commodity} / Lot ${trip.storeDispatch.lotNumber || '—'} · From ${trip.storeDispatch.sourceTripCode} · ${formatKg(trip.storeDispatch.dispatchedWeightKg)}`,
      amount: toFixed2(D(trip.storeDispatch.allocatedMaterialCost).plus(trip.storeDispatch.allocatedOverheadCost)),
      paid: '0.00',
      due: '0.00', // Internal WIP transfer, not a second supplier payable
    });
  }

  (trip.expenses || []).forEach((ex, idx) => {
    const paid = sumBy(ex.payments || [], (p) => (p.reversed ? 0 : p.amount || 0));
    const due = sub(ex.amount || 0, paid);
    costRows.push({
      id: ex.id || `${trip.id}-EXP-${idx}`,
      category: ex.role || 'Expense',
      party: ex.party || 'Cash Expense',
      anonymous: Boolean(ex.anonymous),
      particulars: ex.details ? `${ex.type} · ${ex.details}` : ex.type,
      amount: toFixed2(ex.amount || 0),
      paid: toFixed2(paid),
      due: toFixed2(due),
    });
  });

  (trip.costRevisions || []).forEach((rev, idx) => {
    if (rev.eventKind !== 'TRIP_COST_REVISION' || rev.direction !== 'AP') return;
    const paid = sumBy(rev.payments || [], (p) => (p.reversed ? 0 : p.amount || 0));
    const due = sub(rev.amount || 0, paid);
    const kindLabel =
      rev.obligationKind === 'BROKERAGE'
        ? 'Brokerage Adj.'
        : rev.obligationKind === 'SUPPLIER_PURCHASE'
          ? 'Supplier Adj.'
          : 'Expense Adj.';
    const rateText =
      rev.newEntryRate != null
        ? rev.oldEntryRate != null && !D(rev.oldEntryRate).eq(D(rev.newEntryRate))
          ? `Rate ${formatPostedRate(rev.oldEntryRate)} → ${formatPostedRate(rev.newEntryRate)}`
          : `Rate ${formatPostedRate(rev.newEntryRate)}`
        : '';
    const adjParts = [rev.displayCode];
    if (rev.newWeightKg) {
      const qtyText =
        rev.newEntryQty && rev.unitLabel && !/^kg$/i.test(String(rev.unitLabel).trim())
          ? `${Number(rev.newEntryQty).toLocaleString('en-US', { maximumFractionDigits: 2 })} × ${rev.unitLabel} `
          : '';
      adjParts.push(`${qtyText}(${formatKg(rev.newWeightKg)})`);
    }
    if (rateText) adjParts.push(rateText);
    if (rev.reason) adjParts.push(rev.reason);
    const adjParticulars = adjParts.join(' · ');
    costRows.push({
      id: rev.id || `${trip.id}-REV-${idx}`,
      obligationId: rev.id,
      partyId: rev.partyId,
      category: kindLabel,
      party: rev.partyName || '—',
      anonymous: !rev.partyId,
      particulars: adjParticulars,
      amount: toFixed2(rev.amount || 0),
      paid: toFixed2(paid),
      due: toFixed2(due),
    });
  });

  (trip.costCredits || []).forEach((cr, idx) => {
    if (cr.direction !== 'AP') return;
    const negAmt = toFixed2(D(cr.amount || 0).negated());
    const kindLabel =
      cr.obligationKind === 'BROKERAGE'
        ? 'Brokerage Credit'
        : cr.obligationKind === 'SUPPLIER_PURCHASE'
          ? 'Supplier Credit'
          : 'Expense Credit';
    const rateText =
      cr.newEntryRate != null
        ? cr.oldEntryRate != null && !D(cr.oldEntryRate).eq(D(cr.newEntryRate))
          ? `Rate ${formatPostedRate(cr.oldEntryRate)} → ${formatPostedRate(cr.newEntryRate)}`
          : `Rate ${formatPostedRate(cr.newEntryRate)}`
        : '';
    const crParts = [cr.displayCode];
    if (cr.newWeightKg) {
      const qtyText =
        cr.newEntryQty && cr.unitLabel && !/^kg$/i.test(String(cr.unitLabel).trim())
          ? `${Number(cr.newEntryQty).toLocaleString('en-US', { maximumFractionDigits: 2 })} × ${cr.unitLabel} `
          : '';
      crParts.push(`${qtyText}(${formatKg(cr.newWeightKg)})`);
    }
    if (rateText) crParts.push(rateText);
    if (cr.reason) crParts.push(cr.reason);
    costRows.push({
      id: cr.id || `${trip.id}-CR-${idx}`,
      obligationId: cr.obligationId,
      partyId: cr.partyId,
      category: kindLabel,
      party: cr.partyName || '—',
      anonymous: true,
      particulars: crParts.join(' · '),
      amount: negAmt,
      paid: '0.00',
      due: negAmt,
    });
  });

  (trip.costRevisions || []).forEach((rev, idx) => {
    if (rev.eventKind !== 'TRIP_EDIT_OVERPAYMENT_CREDIT') return;
    const negAmt = toFixed2(D(rev.amount || 0).negated());
    costRows.push({
      id: rev.id || `${trip.id}-ADV-${idx}`,
      obligationId: rev.id,
      partyId: rev.partyId,
      category: 'Advance / Refund',
      party: rev.partyName || '—',
      anonymous: true,
      particulars: `${rev.displayCode}${rev.reason ? ` · ${rev.reason}` : ''}`,
      amount: negAmt,
      paid: '0.00',
      due: negAmt,
    });
  });

  const costColumns = [
    { accessorKey: 'category', header: 'Category' },
    { accessorKey: 'party', header: 'Party' },
    { accessorKey: 'particulars', header: 'Particulars' },
    {
      accessorKey: 'amount',
      header: 'Amount',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.amount} />,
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
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => {
        const canPay = !row.original.anonymous && Number(row.original.due) > 0.005;
        return canPay ? (
          <Button
            size="sm"
            variant="primary"
            onClick={() =>
              setSettlementConfig({
                direction: 'PAY',
                scope: { type: 'SINGLE', sourceDocumentId: row.original.id },
                title: `Pay ${row.original.category} — ${row.original.party}`,
                subtitle: `${trip.code || trip.display_code || trip.id} · ${row.original.particulars}`,
              })
            }
          >
            Pay
          </Button>
        ) : (
          <span className="text-[var(--erp-muted)]">—</span>
        );
      },
    },
  ];

  // Saafi Bikri rows
  const saleRows = (trip.sales || []).map((s, idx) => {
    const rec = sumBy(s.payments || [], (p) => (p.reversed ? 0 : p.amount || 0));
    const due = sub(s.net ?? s.amount ?? 0, rec);
    return {
      ...s,
      serial: idx + 1,
      received: toFixed2(rec),
      outstanding: toFixed2(due),
      status: totals?.tripVoid
        ? Number(totals.tripVoid.actualRefund || 0) > 0 &&
          Number(totals.tripVoid.cancelledDue || 0) <= 0
          ? 'Voided / Refunded'
          : Number(totals.tripVoid.actualRefund || 0) > 0
            ? 'Voided / Partial Refund'
            : 'Voided / Cancelled'
        : due.lte(0)
          ? 'Received'
          : rec.gt(0)
            ? 'Partial'
            : 'Unpaid',
    };
  });

  const saleColumns = [
    { accessorKey: 'serial', header: '#' },
    { accessorKey: 'saleDate', header: 'Sale date' },
    {
      accessorKey: 'soldKg',
      header: 'Sold KG',
      meta: { numeric: true },
      cell: ({ row }) => (row.original.soldKg ? formatKg(row.original.soldKg) : '—'),
    },
    {
      accessorKey: 'net',
      header: 'Sale amount',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.net} />,
    },
    {
      accessorKey: 'received',
      header: 'Received',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.received} />,
    },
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
  ];

  const bardanaRows = (trip.issues || []).map((iss) => {
    const usedCost = sumBy(iss.events || [], (ev) => ev.usedCost ?? 0);
    return {
      id: iss.id,
      itemName: iss.itemName || iss.itemId,
      sent: iss.sent,
      used: iss.used,
      back: iss.back,
      pending: Math.max(0, (iss.sent || 0) - (iss.used || 0) - (iss.back || 0)),
      cost: toFixed2(usedCost),
    };
  });

  const bardanaColumns = [
    { accessorKey: 'itemName', header: 'Item' },
    { accessorKey: 'sent', header: 'Issued', meta: { numeric: true } },
    { accessorKey: 'used', header: 'Consumed', meta: { numeric: true } },
    { accessorKey: 'back', header: 'Returned', meta: { numeric: true } },
    { accessorKey: 'pending', header: 'Pending', meta: { numeric: true } },
    {
      accessorKey: 'cost',
      header: 'Consumed Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.cost} />,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Trip ${trip.code || trip.display_code || trip.id}`}
        description="Complete operational and financial statement."
        actions={
          <>
            <Button onClick={() => navigate('/trips')}>Back to trips</Button>
            <Button onClick={() => navigate(`/documents/trip/${trip.id}`)}>
              Print / 80mm &amp; A4
            </Button>
            {!isClosed && (
              <Button onClick={() => setUnlockOpen(true)}>Edit trip</Button>
            )}
            {canStartTrip(trip) && (trip.status !== 'At Store' || Number(trip.storeAvailableKg) > 0) && (
              <Button variant="primary" onClick={() => setStartOpen(true)}>
                Start Trip
              </Button>
            )}
            {['Dispatched', 'Arrived'].includes(trip.status) && (
              <Button variant="primary" onClick={() => navigate(`/trips/${trip.id}/saafi-bikri`)}>
                Saafi Bikri
              </Button>
            )}
            {trip.status === 'Arrived' && (
              <Button
                variant="success"
                disabled={!closable}
                title={
                  closable
                    ? 'Close trip and recognize revenue/cost'
                    : pendingBardana > 0
                      ? `Reconcile ${pendingBardana} pending Bardana piece(s) first`
                      : 'Record Saafi Bikri and RD before closing'
                }
                onClick={() => {
                  setCloseError('');
                  setCloseOpen(true);
                }}
              >
                Close Trip
              </Button>
            )}
            {isClosed && (trip.sales || []).length > 0 && !totals?.tripVoid && (
              <Button variant="destructive" onClick={() => setVoidOpen(true)}>
                Void Saafi Bikri
              </Button>
            )}
          </>
        }
      />

      {totals?.tripVoid && (
        <div className="rounded-[6px] border border-[#f2d3d3] bg-[var(--erp-danger-soft)] px-4 py-2.5 text-[12.5px] text-[var(--erp-danger)]">
          <strong>Saafi Bikri voided ({totals.tripVoid.displayRef || totals.tripVoid.displayCode || totals.tripVoid.id}):</strong> Effective{' '}
          {totals.tripVoid.date} · Refunded Rs. {formatPkr(totals.tripVoid.actualRefund)} · Cancelled AR
          Rs. {formatPkr(totals.tripVoid.cancelledDue)} · Reason: {totals.tripVoid.reason}. Incurred
          trip costs remain recorded.
        </div>
      )}

      {trip.status === 'Arrived' && pendingBardana > 0 && (
        <div className="rounded-[6px] border border-[#f3deb3] bg-[var(--erp-warning-soft)] px-4 py-2.5 text-[12.5px] text-[var(--erp-warning)]">
          <strong>Closure blocked:</strong> {pendingBardana} Bardana piece(s) are still pending at
          site. Reconcile used/returned quantities before closing this trip.
        </div>
      )}

      {trip.storeDispatch && (
        <div className="rounded-[6px] border border-[var(--erp-border)] bg-[#f5f8fc] px-4 py-3 text-[12.5px]">
          <strong>Store truck dispatch:</strong> {trip.storeDispatch.dispatchCode} · Source purchase{' '}
          <Button variant="outline" size="sm" onClick={() => navigate(`/trips/${trip.storeDispatch.sourceTripId}`)}>
            {trip.storeDispatch.sourceTripCode}
          </Button>{' '}
          · {trip.storeDispatch.commodity} / Lot {trip.storeDispatch.lotNumber || '—'} ·{' '}
          {formatKg(trip.storeDispatch.dispatchedWeightKg)} · <strong>{trip.storeDispatch.actualLoadedBags} actual loaded bags</strong>.
          Original supplier bill remains on the source purchase; this truck has only an allocated WIP cost.
        </div>
      )}

      {/* Trip Metadata */}
      <SectionPanel title="Trip information" actions={<StatusLabel status={trip.status} />}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[12.5px]">
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Truck registration</div>
            <div className="font-semibold">{trip.truck}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Route</div>
            <div className="font-semibold">
              {trip.from} → {trip.to}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">RD accounts</div>
            <div className="font-semibold">{trip.rdAllocations?.length
              ? trip.rdAllocations.map(a => <div key={a.rdPartyId}>{a.name || 'RD'} · {formatKg(a.quantityKg)}</div>)
              : trip.rd?.name || '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Registered date</div>
            <div className="font-semibold">{trip.date}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Driver</div>
            <div className="font-semibold">{trip.driver || '—'}</div>
            <div className="text-[12px]">{trip.driverPhone || '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Departure</div>
            <div className="font-semibold">
              {trip.dispatchAt ? formatKarachiDateTime(trip.dispatchAt) : trip.dispatchDate || '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Arrival</div>
            <div className="font-semibold">{trip.arrivalDate || '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Holding store</div>
            <div className="font-semibold">{trip.storeName || '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">{trip.storeDispatch ? 'Dispatched Commodity Weight' : 'Purchased Commodity Weight'}</div>
            <div className="font-semibold">{formatKg(purchasedWeightKg)}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Registered Load</div>
            <div className="font-semibold" title={trip.registered_load ? D(trip.registered_load.quantity).toFixed() : undefined}>{trip.registered_load ? (trip.registered_load.unitName === 'KG' ? formatKg(trip.registered_load.quantity) : `${(trip.goods || []).some(hasWeightInput) ? formatOperationalQuantity(D(trip.registered_load.quantity).toFixed()) : D(trip.registered_load.quantity).toFixed()} × ${trip.registered_load.unitName}`) : trip.storeDispatch ? `${trip.storeDispatch.actualLoadedBags} Bags (actual)` : '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Actual Dispatched Load</div>
            <div className="font-semibold" title={trip.dispatch_load ? D(trip.dispatch_load.quantity).toFixed() : undefined}>
              {trip.dispatch_load
                ? trip.dispatch_load.bagCount != null && Number(trip.dispatch_load.bagCount) > 0
                  ? `${Number(trip.dispatch_load.bagCount).toLocaleString('en-PK')} Bags (actual)`
                  : trip.dispatch_load.unitName === 'KG'
                    ? formatKg(trip.dispatch_load.quantity)
                    : `${(trip.goods || []).some(hasWeightInput) ? formatOperationalQuantity(D(trip.dispatch_load.quantity).toFixed()) : D(trip.dispatch_load.quantity).toFixed()} × ${trip.dispatch_load.unitName}`
                : trip.storeDispatch
                  ? `${trip.storeDispatch.actualLoadedBags} Bags (actual)`
                  : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Store Actual Bags</div>
            <div className="font-semibold">
              {trip.storeReceivedBags != null
                ? `${Number(trip.storeReceivedBags).toLocaleString('en-US')} Bags${
                    trip.storeRemainingBags != null &&
                    trip.storeRemainingBags !== trip.storeReceivedBags
                      ? ` (${Number(trip.storeRemainingBags).toLocaleString('en-US')} remaining)`
                      : ''
                  }`
                : trip.storeName
                  ? 'Uncounted'
                  : '—'}
            </div>
          </div>
        </div>
      </SectionPanel>

      {/* Financial Summary Side-by-Side */}
      <SectionPanel
        title="Financial summary"
        subtitle={`PKR · ${isClosed ? 'Final (Recognized)' : 'Provisional'}`}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-[6px] border border-[var(--erp-border)] overflow-hidden">
            <table className="w-full text-[12.5px] border-collapse tabular-nums">
              <thead>
                <tr className="bg-[#f5f7fa] text-[#526174]">
                  <th className="px-3 py-2 text-left border-b border-[var(--erp-border)]">
                    Trip costs
                  </th>
                  <th className="px-3 py-2 text-right border-b border-[var(--erp-border)]">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Commodity purchase</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.goodsCost)}</td>
                </tr>
                {trip.storeDispatch && (
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3 py-2">Store goods cost allocated (no new purchase)</td>
                    <td className="px-3 py-2 text-right">{formatPkr(trip.storeDispatch.allocatedMaterialCost)}</td>
                  </tr>
                )}
                {trip.storeDispatch && (
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3 py-2">Source brokerage / overhead allocated</td>
                    <td className="px-3 py-2 text-right">{formatPkr(trip.storeDispatch.allocatedOverheadCost)}</td>
                  </tr>
                )}
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Brokerage</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.brokerageCost)}</td>
                </tr>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Other trip expenses</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.otherExpenses)}</td>
                </tr>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Bardana consumed (noncash)</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.internalBardanaCost)}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="bg-[#edf2f7] font-semibold">
                  <td className="px-3 py-2">Total trip cost</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.tripCost)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="rounded-[6px] border border-[var(--erp-border)] overflow-hidden">
            <table className="w-full text-[12.5px] border-collapse tabular-nums">
              <thead>
                <tr className="bg-[#f5f7fa] text-[#526174]">
                  <th className="px-3 py-2 text-left border-b border-[var(--erp-border)]">
                    Sales &amp; settlement
                  </th>
                  <th className="px-3 py-2 text-right border-b border-[var(--erp-border)]">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Saafi Bikri</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.netSaafiBikri)}</td>
                </tr>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Paid to external parties</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.externalPaid)}</td>
                </tr>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Payables remaining</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.tripPayable)}</td>
                </tr>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">Received from RD</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.netRDReceived)}</td>
                </tr>
                <tr className="border-b border-[var(--erp-border)]">
                  <td className="px-3 py-2">RD receivable</td>
                  <td className="px-3 py-2 text-right">{formatPkr(totals.tripReceivable)}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="bg-[#edf2f7] font-semibold">
                  <td className="px-3 py-2">Net profit / loss ({totals.resultLabel})</td>
                  <td className="px-3 py-2 text-right">
                    {totals.hasSales || totals.tripVoid
                      ? formatPkr(totals.tripResult)
                      : 'Sale Pending'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </SectionPanel>

      {/* Cost & Party Accounts */}
      <SectionPanel title="Cost & party accounts" bodyClassName="p-0">
        <DataTable
          columns={costColumns}
          data={costRows}
          totalsRow={
            costRows.length
              ? {
                  category: 'Total',
                  amount: formatPkr(sumBy(costRows, row => row.amount).toFixed(2)),
                  paid: formatPkr(totals.externalPaid),
                  due: formatPkr(totals.tripPayable),
                }
              : null
          }
          scrollLabel="Cost & party accounts"
        />
      </SectionPanel>

      {/* Saafi Bikri — RD Sales */}
      <SectionPanel
        title="Saafi Bikri — RD sales"
        bodyClassName="p-0"
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setPaymentsOpen(true)}>
              See All Payments
            </Button>
            {Number(totals.tripReceivable) > 0.005 && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'RECEIPT',
                    scope: { type: 'TRIP', tripId: trip.id },
                    title: `Receive All — ${trip.code || trip.display_code || trip.id}`,
                    subtitle: `${trip.rd?.name || 'RD'} · Trip-scoped collection`,
                  })
                }
              >
                Receive All
              </Button>
            )}
            {['Dispatched', 'Arrived'].includes(trip.status) && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => navigate(`/trips/${trip.id}/saafi-bikri`)}
              >
                Add sale update
              </Button>
            )}
          </div>
        }
      >
        <DataTable
          columns={saleColumns}
          data={saleRows}
          totalsRow={
            saleRows.length
              ? {
                  serial: 'Total',
                  net: formatPkr(totals.netSaafiBikri),
                  received: formatPkr(totals.netRDReceived),
                  outstanding: formatPkr(totals.tripReceivable),
                }
              : null
          }
          emptyTitle="No Saafi Bikri recorded yet"
          scrollLabel="Saafi Bikri sales"
        />
      </SectionPanel>

      {/* Bardana Usage */}
      <SectionPanel title="Bardana usage" bodyClassName="p-0">
        <DataTable
          columns={bardanaColumns}
          data={bardanaRows}
          totalsRow={
            bardanaRows.length
              ? {
                  itemName: 'Total',
                  cost: formatPkr(totals.internalBardanaCost),
                }
              : null
          }
          emptyTitle="No Bardana issued to this trip"
          scrollLabel="Bardana usage"
        />
      </SectionPanel>

      <StartTripDialog trip={trip} open={startOpen} onOpenChange={setStartOpen} />

      <TripEditUnlockDialog
        open={unlockOpen}
        onOpenChange={setUnlockOpen}
        tripCode={trip.code || trip.display_code}
        onUnlocked={(editAuth) => {
          setUnlockOpen(false);
          navigate(`/trips/${trip.id}/edit`, { state: { editAuth } });
        }}
      />

      <ConfirmAction
        open={closeOpen}
        onOpenChange={setCloseOpen}
        title={`Close Trip — ${trip.code || trip.display_code || trip.id}`}
        message={
          closeError ||
          `Closing this trip will recognize Rs. ${formatPkr(totals.netSaafiBikri)} Saafi Bikri revenue and Rs. ${formatPkr(totals.tripCost)} trip cost in the accounting ledger, and lock source costs/sales. Post-close settlements remain enabled.`
        }
        confirmLabel="Confirm Close Trip"
        variant="success"
        busy={closeMutation.isPending}
        onConfirm={() => closeMutation.mutate()}
      />

      <SettlementDialog
        open={Boolean(settlementConfig)}
        onOpenChange={(o) => {
          if (!o) setSettlementConfig(null);
        }}
        {...settlementConfig}
      />

      <TripPaymentsDialog
        trip={trip}
        totals={totals}
        open={paymentsOpen}
        onOpenChange={setPaymentsOpen}
        onReceiveAll={() =>
          setSettlementConfig({
            direction: 'RECEIPT',
            scope: { type: 'TRIP', tripId: trip.id },
            title: `Receive All — ${trip.code || trip.display_code || trip.id}`,
            subtitle: `${trip.rd?.name || 'RD'} · Trip-scoped collection`,
          })
        }
      />

      <TripVoidDialog
        trip={{
          id: trip.id,
          rdName: trip.rd?.name,
          netSaafiBikri: totals.netSaafiBikri,
          netRDReceived: totals.netRDReceived,
        }}
        open={voidOpen}
        onOpenChange={setVoidOpen}
      />
    </div>
  );
}
