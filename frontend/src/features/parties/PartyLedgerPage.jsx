import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { LEDGER_ROLES } from '@/app/navigation';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { EntityDetailsDialog, getEntityRoleTooltip } from '@/components/shared/EntityDetailsDialog';
import { SettlementDialog } from './SettlementDialog';
import { PartyProfileDialog } from './PartyProfileDialog';
import { PartyOpeningDialog } from './PartyOpeningDialog';
import { PartyPaymentsDialog } from './PartyPaymentsDialog';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/formatters';
import { formatKg } from '@/domain/storeLedger.mjs';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

export function PartyLedgerPage({ partyId: propPartyId, embedded = false } = {}) {
  const { partyId: routePartyId } = useParams();
  const partyId = propPartyId || routePartyId;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const adjustAdvances = useMutation({
    mutationFn: () => erpService.settlements.applyAdvances({
      partyId, effectiveDate: todayKarachi(), idempotencyKey: crypto.randomUUID()
    }),
    onSuccess: (result) => {
      for (const key of ['parties','settlements','finance','trips','inventory','reports','dashboard','saafi','stores'])
        queryClient.invalidateQueries({ queryKey: [key] });
      window.alert(result.applications?.length ? 'Advance adjusted successfully.' : 'No matching advance and open bill to adjust.');
    },
    onError: err => window.alert(err.message || 'Could not adjust advance.')
  });

  const [dateRange, setDateRange] = useState({ from: '', to: todayKarachi() });
  const [profileOpen, setProfileOpen] = useState(false);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [settlementConfig, setSettlementConfig] = useState(null);
  const [viewEntity, setViewEntity] = useState(null);

  const isDateRangeValid =
    (!dateRange.from || /^(19|20)\d{2}-\d{2}-\d{2}$/.test(dateRange.from)) &&
    (!dateRange.to || /^(19|20)\d{2}-\d{2}-\d{2}$/.test(dateRange.to)) &&
    (!dateRange.from || !dateRange.to || dateRange.from <= dateRange.to);

  const { data: statement, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['parties', 'statement', partyId, dateRange.from, dateRange.to],
    queryFn: () => erpService.parties.getStatement(partyId, dateRange),
    enabled: Boolean(partyId) && isDateRangeValid,
    placeholderData: (prev) => prev,
  });

  const printSpec = useMemo(() => {
    if (!statement || isError) return null;
    const p = statement.party;
    const rMeta = LEDGER_ROLES.find((r) => r.internalType === p.type);
    const rLabel = rMeta ? rMeta.label : p.type;
    const formatBagSubtext = (ev) => {
      if (!ev.weightKg) return null;
      const showBag = ev.entryQty && ev.entryUnit && !/^kg$/i.test(String(ev.entryUnit).trim());
      if (!showBag) return null;
      const qtyLabel = Number(ev.entryQty).toLocaleString('en-US', { maximumFractionDigits: 2 });
      const unitMatch = String(ev.entryUnit).trim().match(/^(\d+(?:\.\d+)?)\s*kg\s*(.+)?$/i);
      if (unitMatch) {
        const wLabel = Number(ev.weightKg).toLocaleString('en-US', { maximumFractionDigits: 2 });
        const perUnit = Number(unitMatch[1]).toLocaleString('en-US', { maximumFractionDigits: 2 });
        const unitName = (unitMatch[2] || 'Units').trim();
        return `${wLabel} ÷ ${perUnit} = ${qtyLabel} ${unitName}`;
      }
      return `${qtyLabel} × ${ev.entryUnit}`;
    };
    const formatWeightBag = (ev) => {
      if (!ev.weightKg) return '—';
      const subtext = formatBagSubtext(ev);
      return subtext ? `${formatKg(ev.weightKg)} (${subtext})` : formatKg(ev.weightKg);
    };
    const rows = [
      ['—', '—', '—', '—', 'Balance forward', 0, 0, statement.balanceForwardLabel, '—'],
      ...statement.events.map((ev) => [
        ev.date,
        ev.displayDocRef || ev.docRef,
        ev.truckRegistration || ev.truck || '—',
        formatWeightBag(ev),
        ev.expenseDetail ? `${ev.desc} (${ev.expenseDetail})` : ev.desc,
        Number(ev.dr || 0),
        Number(ev.cr || 0),
        ev.runningLabel,
        ev.voided ? '0.00 (Voided)' : ev.currentDue !== null ? Number(ev.currentDue || 0) : '—',
      ]),
    ];
    return {
      title: `${p.name} — Party Statement`,
      sheetName: 'Party Statement',
      exportFilename: `party-statement-${p.id}.xlsx`,
      description: `Account statement · ${rLabel} · PKR`,
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      filters: [{ label: 'Role', value: rLabel }],
      summaryItems: [
        {
          label: 'Party / Business',
          value: p.business ? `${p.name} · ${p.business}` : p.name,
        },
        { label: 'Phone', value: p.phone || '—' },
        {
          label: 'Receivable (as of To)',
          value: `Rs. ${formatPkr(statement.balancesAsOfTo.receivable)}`,
        },
        {
          label: 'Payable (as of To)',
          value: `Rs. ${formatPkr(statement.balancesAsOfTo.payable)}`,
        },
        { label: 'Closing Balance', value: statement.closingLabel },
      ],
      headers: [
        'Date',
        'Invoice / Bill No.',
        'Truck No.',
        'Weight / Bag',
        'Description',
        'Debit',
        'Credit',
        'Running Balance',
        'Bill Due Now',
      ],
      rows,
      totalsRow: [
        'Total',
        '',
        '',
        '',
        'Closing balance',
        Number(statement.periodDebit || 0),
        Number(statement.periodCredit || 0),
        statement.closingLabel,
        Number(statement.totalCurrentDue || 0),
      ],
      numericColumns: [5, 6, 7, 8],
      moneyColumns: [5, 6, 8],
      footnote:
        'Chronological party statement including opening balance, billed documents, credits, and settlements.',
    };
  }, [statement, isError, dateRange.from, dateRange.to]);

  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);

  if (isError) return <SectionPanel title="Party ledger unavailable"><p className="text-red-700">{error?.message || 'Unable to reconcile ledger'}</p><Button onClick={() => refetch()}>Retry</Button></SectionPanel>;

  if (isLoading) return <LoadingState label="Loading party statement..." />;

  if (!statement) {
    return (
      <SectionPanel title="Party not found">
        <Button onClick={() => navigate('/ledgers')}>Back to Party Ledgers</Button>
      </SectionPanel>
    );
  }

  const {
    party,
    balancesAsOfTo,
    balanceForwardLabel,
    events,
    periodDebit,
    periodCredit,
    closingLabel,
    totalCurrentDue,
    carriedCount,
  } = statement;

  const roleMeta = LEDGER_ROLES.find((r) => r.internalType === party.type);
  const roleLabel = roleMeta ? roleMeta.label : party.type;

  const hasPayable = Number(balancesAsOfTo.payable) - Number(balancesAsOfTo.advanceReceived || 0) > 0.005;
  const hasReceivable = Number(balancesAsOfTo.receivable) - Number(balancesAsOfTo.advancePaid || 0) > 0.005;

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'docRef',
      header: 'Invoice / bill no.',
      cell: ({ row }) => row.original.displayDocRef || row.original.docRef,
    },
    {
      accessorKey: 'truckRegistration',
      header: 'Truck No.',
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {row.original.truckRegistration || row.original.truck || '—'}
        </span>
      ),
    },
    {
      accessorKey: 'weightKg',
      header: 'Weight / Bag',
      cell: ({ row }) => {
        const { weightKg, entryQty, entryUnit } = row.original;
        if (!weightKg) return '—';
        const showBag = entryQty && entryUnit && !/^kg$/i.test(String(entryUnit).trim());
        if (!showBag) return formatKg(weightKg);
        const qtyLabel = Number(entryQty).toLocaleString('en-US', { maximumFractionDigits: 2 });
        const unitMatch = String(entryUnit).trim().match(/^(\d+(?:\.\d+)?)\s*kg\s*(.+)?$/i);
        const subtext = unitMatch
          ? `${Number(weightKg).toLocaleString('en-US', { maximumFractionDigits: 2 })} ÷ ${Number(unitMatch[1]).toLocaleString('en-US', { maximumFractionDigits: 2 })} = ${qtyLabel} ${(unitMatch[2] || 'Units').trim()}`
          : `${qtyLabel} × ${entryUnit}`;
        return (
          <div className="leading-tight whitespace-nowrap">
            <div>{formatKg(weightKg)}</div>
            <div className="text-[11px] text-slate-500">{subtext}</div>
          </div>
        );
      },
    },
    {
      accessorKey: 'desc',
      header: 'Description',
      cell: ({ row }) => {
        const text = String(row.original.desc || '');
        const detail = row.original.expenseDetail;
        if (detail) {
          return (
            <div className="leading-tight whitespace-nowrap">
              <div>{text}</div>
              <div className="text-[11px] text-slate-500">{detail}</div>
            </div>
          );
        }
        const match = text.match(/^(Trip edit [^:]+):\s*([\d.]+)\s*(?:->|→)\s*([\d.]+)$/i);
        if (!match) return text;
        return (
          <div className="leading-tight whitespace-nowrap">
            <div>{match[1]}</div>
            <div className="text-[11px] text-slate-500">
              {formatPkr(match[2])} → {formatPkr(match[3])}
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: 'dr',
      header: 'Debit',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.dr} />,
    },
    {
      accessorKey: 'cr',
      header: 'Credit',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.cr} />,
    },
    {
      accessorKey: 'runningLabel',
      header: 'Running balance',
      meta: { numeric: true },
    },
    {
      accessorKey: 'currentDue',
      header: 'Bill due now',
      meta: { numeric: true },
      cell: ({ row }) =>
        row.original.voided ? (
          <span className="text-[11px] text-[var(--erp-muted)]">0.00 (Voided)</span>
        ) : row.original.currentDue !== null ? (
          <MoneyCell value={row.original.currentDue} />
        ) : (
          '—'
        ),
    },
    {
      id: 'actions',
      header: 'Action',
      cell: ({ row }) => {
        const ev = row.original;
        if (ev.id === 'BAL-FWD') return <span className="text-[var(--erp-muted)]">—</span>;
        if (!ev.source || !ev.obligation) {
          return ev.ref && ev.ref !== '—' ? (
            <div className="flex items-center gap-1.5">
              <Button size="sm" onClick={() => navigate(`/documents/auto/${ev.ref}`)}>
                Voucher
              </Button>
              {statement?.party && (
                <Button
                  size="sm"
                  title={getEntityRoleTooltip(statement.party.type)}
                  aria-label={getEntityRoleTooltip(statement.party.type)}
                  onClick={() =>
                    setViewEntity({
                      ...statement.party,
                      tripId: ev.tripId || null,
                      docRef: ev.displayRef || ev.displayDocRef || ev.docRef,
                      outstandingLabel: statement.closingLabel,
                    })
                  }
                >
                  <Eye className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          ) : (
            <span className="text-[var(--erp-muted)]">—</span>
          );
        }
        const ob = ev.obligation;
        const canSettle = !ob.anonymous && !ev.voided && Number(ev.currentDue || 0) > 0.005;
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            {canSettle && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: ob.receipt ? 'RECEIPT' : 'PAY',
                    scope: { type: 'SINGLE', obligationId: ob.id },
                    title: `${ob.receipt ? 'Receive' : 'Pay'} — ${party.name}`,
                    subtitle: `${ev.displayDocRef || ev.docRef || ob.ref} · ${ob.desc}`,
                  })
                }
              >
                {ob.receipt ? 'Receive' : 'Pay'}
              </Button>
            )}
            {ob.tripId && (
              <Button size="sm" onClick={() => navigate(`/trips/${ob.tripId}`)}>
                Trip
              </Button>
            )}
            {statement?.party && (
              <Button
                size="sm"
                title={getEntityRoleTooltip(statement.party.type)}
                aria-label={getEntityRoleTooltip(statement.party.type)}
                onClick={() =>
                  setViewEntity({
                    ...statement.party,
                    tripId: ob.tripId,
                    docRef: ev.displayDocRef || ev.docRef || ob.ref,
                    outstandingLabel: statement.closingLabel,
                  })
                }
              >
                <Eye className="h-3.5 w-3.5" />
              </Button>
            )}
            {ob.docKind === 'Sale' ? (
              <Button size="sm" onClick={() => navigate(`/bardana/invoices/${ob.ref}`)}>
                Invoice
              </Button>
            ) : (
              ob.sourceType !== 'Opening' && (
                <Button size="sm" onClick={() => navigate(`/documents/auto/${ob.ref}`)}>
                  Document
                </Button>
              )
            )}
          </div>
        );
      },
    },
  ];

  // Show newest entries first while preserving chronologically calculated running balances.
  const tableRows = [
    ...[...events].reverse(),
    {
      id: 'BAL-FWD',
      date: '—',
      ref: '—',
      docRef: '—',
      desc: 'Balance forward',
      dr: '0.00',
      cr: '0.00',
      runningLabel: balanceForwardLabel,
      currentDue: null,
      source: false,
    },
  ];

  const totals = {
    date: 'Total',
    desc: 'Closing balance',
    dr: formatPkr(periodDebit),
    cr: formatPkr(periodCredit),
    runningLabel: closingLabel,
    currentDue: formatPkr(totalCurrentDue),
  };

  return (
    <div className="space-y-4">
      {(() => {
        const actionButtons = (
          <>
            <Button size={embedded ? 'sm' : 'default'} onClick={handleExportXlsx} className="no-print">
              <ErpIcon name="file-spreadsheet" className="text-[13px]" />
              <span>{embedded ? 'Account Excel' : 'Excel (.xlsx)'}</span>
            </Button>
            <Button size={embedded ? 'sm' : 'default'} onClick={handlePrint} className="no-print">
              <ErpIcon name="print" className="text-[13px]" />
              <span>{embedded ? 'Account PDF' : 'Print / PDF'}</span>
            </Button>
            {!embedded && (
              <Button
                onClick={() => navigate(roleMeta ? `/ledgers/type/${roleMeta.slug}` : '/ledgers')}
              >
                Back to directory
              </Button>
            )}
            <Button size={embedded ? 'sm' : 'default'} onClick={() => setProfileOpen(true)}>Profile / banks</Button>
            <Button size={embedded ? 'sm' : 'default'} onClick={() => setOpeningOpen(true)}>Opening balance</Button>
            <Button size={embedded ? 'sm' : 'default'} onClick={() => setSettlementConfig({ direction: 'PAY', scope: { type: 'PARTY', partyId: party.id }, title: 'Pay / Advance — ' + party.name })}>Pay / Advance</Button>
            <Button size={embedded ? 'sm' : 'default'} onClick={() => setSettlementConfig({ direction: 'RECEIPT', scope: { type: 'PARTY', partyId: party.id }, title: 'Receive / Advance — ' + party.name })}>Receive / Advance</Button>
            <Button size={embedded ? 'sm' : 'default'} disabled={adjustAdvances.isPending} onClick={() => {
              if (window.confirm('Adjust available advances against open bills for this party as of today?')) adjustAdvances.mutate();
            }}>Adjust Advance</Button>
            {hasPayable && (
              <Button
                size={embedded ? 'sm' : 'default'}
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'PAY',
                    scope: { type: 'PARTY', partyId: party.id },
                    title: `Pay All — ${party.name}`,
                    subtitle: `${roleLabel} · Oldest-first or manual allocation`,
                  })
                }
              >
                Pay All
              </Button>
            )}
            {hasReceivable && (
              <Button
                size={embedded ? 'sm' : 'default'}
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'RECEIPT',
                    scope: { type: 'PARTY', partyId: party.id },
                    title: `Receive All — ${party.name}`,
                    subtitle: `${roleLabel} · Oldest-first or manual allocation`,
                  })
                }
              >
                Receive All
              </Button>
            )}
          </>
        );
        return embedded ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 no-print">{actionButtons}</div>
        ) : (
          <PageHeader
            title={party.name}
            description={`Account statement · ${roleLabel}`}
            actions={actionButtons}
          />
        );
      })()}

      {(Number(balancesAsOfTo.advancePaid || 0) > 0 || Number(balancesAsOfTo.advanceReceived || 0) > 0) && (
        <SectionPanel title="Unadjusted advances">
          <div className="p-3 text-[13px]">
            Paid advance: Rs. {formatPkr(balancesAsOfTo.advancePaid || 0)} · Received advance: Rs. {formatPkr(balancesAsOfTo.advanceReceived || 0)}
            <p className="text-[var(--erp-muted)]">Use Adjust Advance to offset open bills for this party.</p>
          </div>
        </SectionPanel>
      )}
      {/* Party Summary Strip */}
      <SectionPanel>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-[12.5px]">
          <div className="md:col-span-2">
            <div className="text-[11px] text-[var(--erp-muted)]">Name / Business</div>
            <div className="font-semibold">
              {party.name}
              {party.business ? ` · ${party.business}` : ''}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Phone</div>
            <div className="font-semibold">{party.phone || '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Receivable (as of To)</div>
            <div className="font-semibold tabular-nums">
              Rs. {formatPkr(balancesAsOfTo.receivable)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Payable (as of To)</div>
            <div className="font-semibold tabular-nums">
              Rs. {formatPkr(balancesAsOfTo.payable)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Net Outstanding</div>
            <div className="font-semibold tabular-nums">{balancesAsOfTo.outstandingLabel}</div>
          </div>
        </div>
      </SectionPanel>

      {/* Single Statement Table */}
      <SectionPanel
        title="Ledger statement"
        bodyClassName="p-0"
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setPaymentsOpen(true)}>
              See All Payments
            </Button>
          </div>
        }
      >
        <FilterBar>
          <DateRangeFilter from={dateRange.from} to={dateRange.to} onChange={setDateRange} />
        </FilterBar>

        {carriedCount > 0 && (
          <div className="px-4 py-2.5 bg-[#f0f6f5] border-b border-[var(--erp-border)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#334e48]">
            <span>
              {carriedCount} earlier bill(s) predating <strong>{dateRange.from}</strong> still have
              an open balance. Use Pay All / Receive All or select All dates to settle individually.
            </span>
            <Button size="sm" onClick={() => setDateRange({ from: '', to: todayKarachi() })}>
              Show All Dates
            </Button>
          </div>
        )}

        <DataTable
          columns={columns}
          data={tableRows}
          totalsRow={totals}
          getRowId={(r) => r.id}
          scrollLabel="Party ledger statement"
        />

        <div className="p-4 border-t border-[var(--erp-border)] flex flex-wrap items-center justify-between gap-3 bg-[#fafbfd]">
          <p className="text-[11.5px] text-[var(--erp-muted)]">
            Statement running balances respect selected dates; Bill due now and settlement actions
            use current outstanding.
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setPaymentsOpen(true)}>
              See All Payments
            </Button>
            {hasPayable && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'PAY',
                    scope: { type: 'PARTY', partyId: party.id },
                    title: `Pay All — ${party.name}`,
                    subtitle: `${roleLabel} · Oldest-first or manual allocation`,
                  })
                }
              >
                Pay All
              </Button>
            )}
            {hasReceivable && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  setSettlementConfig({
                    direction: 'RECEIPT',
                    scope: { type: 'PARTY', partyId: party.id },
                    title: `Receive All — ${party.name}`,
                    subtitle: `${roleLabel} · Oldest-first or manual allocation`,
                  })
                }
              >
                Receive All
              </Button>
            )}
          </div>
        </div>
      </SectionPanel>

      <EntityDetailsDialog entity={viewEntity} onClose={() => setViewEntity(null)} />
      <PartyProfileDialog
        key={party.id}
        party={party}
        open={profileOpen}
        onOpenChange={setProfileOpen}
      />

      <PartyOpeningDialog
        key={`op-${party.id}`}
        party={party}
        open={openingOpen}
        onOpenChange={setOpeningOpen}
      />

      <PartyPaymentsDialog party={party} open={paymentsOpen} onOpenChange={setPaymentsOpen} />

      <SettlementDialog
        open={Boolean(settlementConfig)}
        onOpenChange={(o) => !o && setSettlementConfig(null)}
        {...settlementConfig}
      />
    </div>
  );
}
