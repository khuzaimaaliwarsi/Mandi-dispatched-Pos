import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { D, sub, sumBy, toFixed2 } from '@/domain/money';
import { todayKarachi } from '@/domain/dates';
import { canCloseTrip, getPendingBardanaQty } from '@/domain/trips';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { DataTable } from '@/components/shared/DataTable';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { ConfirmAction } from '@/components/shared/ConfirmAction';
import { SettlementDialog } from '@/features/parties/SettlementDialog';
import { TripPaymentsDialog } from './TripPaymentsDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatPkr } from '@/lib/formatters';

export function SaafiBikriPage() {
  const { tripId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [saleDate, setSaleDate] = useState(() => todayKarachi());
  const [soldKg, setSoldKg] = useState('');
  const [amount, setAmount] = useState('');
  const [selectedRd, setSelectedRd] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [attachError, setAttachError] = useState('');

  const [arrivalConfirm, setArrivalConfirm] = useState({ open: false, receiveAfter: false });
  const [settlementConfig, setSettlementConfig] = useState(null);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeError, setCloseError] = useState('');

  const { data: trip, isLoading } = useQuery({
    queryKey: ['trips', 'detail', tripId],
    queryFn: () => erpService.trips.get(tripId),
  });


  const appendMutation = useMutation({
    mutationFn: (payload) => erpService.saafiBikri.append(tripId, payload),
    onSuccess: (res, variables) => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['saafi'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setAmount('');
      setSoldKg('');
      setErrorMsg('');
      if (variables.receiveAfter && res?.obligationId) {
        setSettlementConfig({
          direction: 'RECEIPT',
          scope: { type: 'SINGLE', obligationId: res.obligationId },
          title: `Receive RD Payment — ${trip?.code || trip?.display_code || tripId}`,
          subtitle: `${trip?.rd?.name || 'RD'} · Sale update`,
        });
      }
    },
    onError: (err) => {
      setErrorMsg(err.message || 'Could not save Saafi Bikri.');
    },
  });

  const attachMutation = useMutation({
    mutationFn: (fileObj) => erpService.saafiBikri.attachBill(tripId, fileObj),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['saafi', 'bill', tripId] });
      setAttachError('');
    },
    onError: (err) => {
      setAttachError(err.message || 'Unable to attach file.');
    },
  });

  const removeBillMutation = useMutation({
    mutationFn: () => erpService.saafiBikri.removeBill(tripId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['saafi', 'bill', tripId] });
      setAttachError('');
    },
    onError: (err) => {
      setAttachError(err.message || 'Unable to remove attachment.');
    },
  });

  const closeMutation = useMutation({
    mutationFn: () => erpService.trips.close(tripId, { effectiveDate: todayKarachi() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['saafi'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setCloseOpen(false);
      setCloseError('');
    },
    onError: (err) => {
      setCloseError(err.message || 'Unable to close trip.');
    },
  });

  if (isLoading) {
    return <LoadingState label="Loading Saafi Bikri workspace..." />;
  }

  if (!trip) {
    return (
      <SectionPanel title="Trip not found">
        <Button onClick={() => navigate('/trips')}>Back to Registered Trips</Button>
      </SectionPanel>
    );
  }

  if (['Open', 'At Store'].includes(trip.status)) {
    return (
      <SectionPanel title={`Saafi Bikri — ${trip.code || trip.display_code || trip.id}`}>
        <p className="text-[13px] text-[var(--erp-muted)]">
          This trip is currently <strong>{trip.status}</strong>. Start the trip before recording
          Saafi Bikri.
        </p>
        <div className="flex gap-2 mt-4">
          <Button onClick={() => navigate('/trips')}>Back to trips</Button>
          <Button variant="primary" onClick={() => navigate(`/trips/${trip.id}`)}>
            View Trip
          </Button>
        </div>
      </SectionPanel>
    );
  }

  if (!trip.rd?.name && !trip.rdAllocations?.length) {
    return (
      <SectionPanel title={`Saafi Bikri — ${trip.code || trip.display_code || trip.id}`}>
        <p className="text-[13px] text-[var(--erp-muted)]">
          Select and save the RD account in Trip Information before recording Saafi Bikri.
        </p>
        <div className="flex gap-2 mt-4">
          <Button onClick={() => navigate('/trips')}>Back to trips</Button>
          <Button variant="primary" onClick={() => navigate(`/trips/${trip.id}/edit?step=info`)}>
            Edit Trip Information
          </Button>
        </div>
      </SectionPanel>
    );
  }

  // Store dispatches have a fixed truck weight. Previous sale updates
  // consume this allowance, including sales posted in earlier sessions.
  const dispatchedKg = trip.storeDispatch?.dispatchedWeightKg;
  const soldBefore = (trip.sales || []).reduce((total, sale) => total.plus(sale.soldKg || 0), D(0));
  const remainingKg = dispatchedKg == null ? null : D(dispatchedKg).minus(soldBefore);
  const enteredKg = soldKg === '' ? null : Number(soldKg);
  const exceedsRemaining = remainingKg !== null && enteredKg !== null &&
    Number.isFinite(enteredKg) && D(soldKg).gt(remainingKg);
  const quantityError = exceedsRemaining
    ? `Sold KG cannot exceed remaining ${remainingKg.toFixed()} KG.`
    : '';
  const projectedRemainingKg = remainingKg === null ? null
    : remainingKg.minus(enteredKg !== null && Number.isFinite(enteredKg) && enteredKg > 0 ? D(soldKg) : 0);

  const handleSaleSubmit = (receiveAfter) => {
    setErrorMsg('');
    const amtNum = Number(amount);
    const kgNum = soldKg === '' ? null : Number(soldKg);
    if (!saleDate || saleDate < trip.date || saleDate > todayKarachi()) {
      setErrorMsg(`Sale date must be between ${trip.date} and ${todayKarachi()}.`);
      return;
    }
    if (!Number.isFinite(amtNum) || amtNum <= 0) {
      setErrorMsg('Enter a positive Saafi Bikri amount (PKR).');
      return;
    }
    if (trip.rdAllocations?.length && kgNum === null) {
      setErrorMsg('Enter sold KG for the selected RD.');
      return;
    }
    if (kgNum !== null && (!Number.isFinite(kgNum) || kgNum <= 0)) {
      setErrorMsg('Sold weight (KG) must be positive if entered.');
      return;
    }

    if (quantityError) {
      setErrorMsg(quantityError);
      return;
    }

    if (trip.status === 'Dispatched') {
      setArrivalConfirm({ open: true, receiveAfter });
      return;
    }

    appendMutation.mutate({
      effectiveDate: saleDate,
      amount: toFixed2(amtNum),
      soldKg: kgNum,
      ...(selectedRd ? { rdPartyId: selectedRd } : {}),
      confirmArrival: true,
      receiveAfter,
    });
  };

  const handleFileChange = (e) => {
    setAttachError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (
      !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 1048576
    ) {
      setAttachError('Choose a PDF, JPG, PNG, or WebP file up to 1 MiB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      attachMutation.mutate({
        name: file.name,
        size: file.size,
        type: file.type,
        data: reader.result,
      });
    };
    reader.readAsDataURL(file);
  };

  const totals = trip.totals;

  const salesRows = (trip.sales || []).map((s, idx) => {
    const rec = sumBy(s.payments || [], (p) => (p.reversed ? 0 : p.amount || 0));
    const net = D(s.net ?? s.amount ?? 0);
    const due = sub(net, rec);
    const status = totals?.tripVoid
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
          : 'Unpaid';
    return {
      ...s,
      serial: idx + 1,
      received: toFixed2(rec),
      outstanding: toFixed2(due),
      status,
    };
  });

  const columns = [
    { accessorKey: 'serial', header: '#' },
    { accessorKey: 'saleDate', header: 'Sale date' },
    {
      accessorKey: 'rd_name_snapshot',
      header: 'RD',
      cell: ({ row }) => row.original.rd_name_snapshot || trip.rd?.name || '—',
    },
    {
      accessorKey: 'soldKg',
      header: 'Sold weight (optional)',
      meta: { numeric: true },
      cell: ({ row }) => {
        const kg = row.original.soldKg;
        if (kg == null || kg === '') return '—';
        const value = Number(kg);
        return Number.isFinite(value)
          ? `${value.toLocaleString('en-PK', { maximumFractionDigits: 6 })} KG`
          : '—';
      },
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
      header: 'Payment status',
      cell: ({ row }) => <StatusLabel status={row.original.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => {
        const hasDue = Number(row.original.outstanding) > 0.005;
        return (
          <div className="flex items-center gap-1.5">
            <Button size="sm" onClick={() => navigate(`/documents/saafi-bikri/${row.original.id}`)}>
              Invoice
            </Button>
            {hasDue && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'RECEIPT',
                    scope: { type: 'SINGLE', sourceDocumentId: row.original.id },
                    title: `Receive RD Payment — ${trip.code || trip.display_code || trip.id}`,
                    subtitle: `${row.original.rd_name_snapshot || trip.rd?.name || 'RD'} · Sale #${row.original.serial}`,
                  })
                }
              >
                Receive
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const hasAnyReceivable = Number(totals.tripReceivable) > 0.005;
  const closable = canCloseTrip(trip, trip.issues);
  const pendingBardana = getPendingBardanaQty(trip.issues);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Saafi Bikri — ${trip.code || trip.display_code || trip.id}`}
        description="Record progressive sales updates received from the RD."
        actions={
          <>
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
            <Button onClick={() => navigate('/trips')}>Back to trips</Button>
            <Button onClick={() => navigate(`/trips/${trip.id}`)}>View trip</Button>
          </>
        }
      />

      {/* Metadata strip + Add sale update form */}
      <SectionPanel>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd] mb-4">
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">RD account</div>
            <div className="font-semibold text-[13px]">{trip.rd?.name || 'Multiple RDs'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Business</div>
            <div className="font-semibold text-[13px]">{trip.rd?.business || '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Route</div>
            <div className="font-semibold text-[13px]">
              {trip.from} → {trip.to}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Status</div>
            <div className="mt-0.5">
              <StatusLabel status={trip.status} />
            </div>
          </div>
        </div>

        {trip.status === 'Closed' ? (
          <p className="text-[12.5px] text-[var(--erp-muted)]">
            This trip is closed; new sale updates are locked, but outstanding receipts can still be
            collected below.
          </p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaleSubmit(false);
            }}
            className="space-y-3"
          >
            <h3 className="text-[14px] font-semibold text-[var(--erp-ink)]">Add sale update</h3>
            {Boolean(trip.rdAllocations?.length) && <div>
              <Label htmlFor="saafi-rd">RD account *</Label>
              <select id="saafi-rd" className="w-full rounded border p-2" required value={selectedRd || trip.rdAllocations[0].rdPartyId}
                onChange={e => setSelectedRd(e.target.value)}>
                {trip.rdAllocations.map(a => <option key={a.rdPartyId} value={a.rdPartyId}>{a.name} · {a.quantityKg} KG allocated</option>)}
              </select>
            </div>}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="saafi-date">Sale date *</Label>
                <Input
                  id="saafi-date"
                  type="date"
                  value={saleDate}
                  min={trip.date}
                  max={todayKarachi()}
                  onChange={(e) => setSaleDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="saafi-kg">Quantity sold (KG, optional)</Label>
                <Input
                  id="saafi-kg"
                  type="number"
                  min="0.001"
                  step="any"
                  value={soldKg}
                  onChange={(e) => setSoldKg(e.target.value)}
                  placeholder="Optional"
                  aria-invalid={Boolean(quantityError)}
                  aria-describedby={remainingKg !== null ? 'saafi-kg-remaining' : undefined}
                />
                {remainingKg !== null && (
                  <p id="saafi-kg-remaining" className="mt-1 text-[12px]">
                    {quantityError ? `Available: ${remainingKg.toFixed()} KG` :
                      `Remaining after sale: ${projectedRemainingKg.toFixed()} KG`}
                  </p>
                )}
                {quantityError && <p role="alert" className="text-[12px] text-[var(--erp-danger)]">{quantityError}</p>}
              </div>
              <div>
                <Label htmlFor="saafi-amount">Sale amount (PKR) *</Label>
                <Input
                  id="saafi-amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                />
              </div>
            </div>

            {errorMsg && (
              <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="submit" variant="default" disabled={appendMutation.isPending || Boolean(quantityError)}>
                Save sale — payment pending
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={appendMutation.isPending || Boolean(quantityError)}
                onClick={() => handleSaleSubmit(true)}
              >
                Save &amp; receive payment
              </Button>
            </div>
          </form>
        )}
      </SectionPanel>

      {/* Saafi Bikri History */}
      <SectionPanel
        title="Saafi Bikri history"
        bodyClassName="p-0"
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setPaymentsOpen(true)}>
              See All Payments
            </Button>
            {hasAnyReceivable && (trip.rdAllocations?.length || 0) <= 1 && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'RECEIPT',
                    scope: { type: 'TRIP', tripId: trip.id },
                    title: `Receive All — ${trip.code || trip.display_code || trip.id}`,
                    subtitle: `${trip.rd?.name || 'RD'} · Trip-scoped oldest-first / manual allocation`,
                  })
                }
              >
                Receive All
              </Button>
            )}
          </div>
        }
      >
        <DataTable
          columns={columns}
          data={salesRows}
          totalsRow={
            salesRows.length
              ? {
                  serial: 'Total',
                  net: formatPkr(totals.netSaafiBikri),
                  received: formatPkr(totals.netRDReceived),
                  outstanding: formatPkr(totals.tripReceivable),
                }
              : null
          }
          emptyTitle="No Saafi Bikri updates yet"
          emptyDescription="Add the first RD sale update above."
          scrollLabel="Saafi Bikri history"
        />

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 border-t border-[var(--erp-border)] bg-[#fafbfd]">
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Total Saafi Bikri</div>
            <strong className="text-[16px] tabular-nums">
              Rs. {formatPkr(totals.netSaafiBikri)}
            </strong>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Received from RD</div>
            <strong className="text-[16px] tabular-nums">
              Rs. {formatPkr(totals.netRDReceived)}
            </strong>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">RD receivable</div>
            <strong className="text-[16px] tabular-nums">
              Rs. {formatPkr(totals.tripReceivable)}
            </strong>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">
              {trip.status === 'Closed' ? 'Final profit / loss' : 'Provisional profit / loss'}
            </div>
            <strong className="text-[16px] tabular-nums">Rs. {formatPkr(totals.tripResult)}</strong>
          </div>
        </div>
      </SectionPanel>

      {/* Party Bill Attachment */}
      <SectionPanel
        title="Party bill / supporting document"
        subtitle="Optional PDF, JPG, PNG, or WebP up to 1 MiB."
      >
        {trip.saafiBill ? (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd] mb-3">
            <div>
              <div className="text-[13px] font-medium">{trip.saafiBill.name}</div>
              <div className="text-[11px] text-[var(--erp-muted)]">
                Uploaded {trip.saafiBill.date} · {(trip.saafiBill.size / 1024).toFixed(1)} KB
              </div>
            </div>
            <div className="flex items-center gap-3">
              {trip.saafiBill.id && (
                <a
                  href={`/api/v1/attachments/${encodeURIComponent(trip.saafiBill.id)}/download`}
                  download={trip.saafiBill.name}
                  className="text-[12px] font-medium text-[var(--erp-primary)] hover:underline"
                >
                  Download attachment
                </a>
              )}
              {trip.status !== 'Closed' && (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={removeBillMutation.isPending}
                  onClick={() => removeBillMutation.mutate()}
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-[var(--erp-muted)] mb-3">No bill attached yet.</p>
        )}

        {trip.status !== 'Closed' && (
          <div>
            <Input
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
            />
            {attachError && (
              <p className="text-[12px] text-[var(--erp-danger)] font-medium mt-1.5">
                {attachError}
              </p>
            )}
          </div>
        )}
      </SectionPanel>

      <ConfirmAction
        open={arrivalConfirm.open}
        onOpenChange={(o) => setArrivalConfirm((prev) => ({ ...prev, open: o }))}
        title="Confirm destination arrival"
        message="This truck is currently Dispatched. Confirm that the truck has arrived at its destination before recording Saafi Bikri."
        confirmLabel="Confirm Arrival & Save Sale"
        onConfirm={() => {
          const receiveAfter = arrivalConfirm.receiveAfter;
          setArrivalConfirm({ open: false, receiveAfter: false });
          appendMutation.mutate({
            effectiveDate: saleDate,
            amount: toFixed2(Number(amount)),
            soldKg: soldKg === '' ? null : Number(soldKg),
            ...(selectedRd ? { rdPartyId: selectedRd } : {}),
            confirmArrival: true,
            receiveAfter,
          });
        }}
      />

      <SettlementDialog
        open={Boolean(settlementConfig)}
        onOpenChange={(o) => {
          if (!o) setSettlementConfig(null);
        }}
        {...settlementConfig}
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

      <TripPaymentsDialog
        trip={trip}
        totals={totals}
        open={paymentsOpen}
        onOpenChange={setPaymentsOpen}
        onReceiveAll={(trip.rdAllocations?.length || 0) > 1 ? undefined : () =>
          setSettlementConfig({
            direction: 'RECEIPT',
            scope: { type: 'TRIP', tripId: trip.id },
            title: `Receive All — ${trip.code || trip.display_code || trip.id}`,
            subtitle: `${trip.rd?.name || 'RD'} · Trip-scoped oldest-first / manual allocation`,
          })
        }
      />
    </div>
  );
}
