import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { formatPkr } from '@/lib/formatters';
import { ReportPageShell } from './ReportPageShell';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SettlementDialog } from '@/features/parties/SettlementDialog';
import { VoidSaleDialog } from '@/features/bardana/VoidSaleDialog';
import { TripVoidDialog } from '@/features/saafi-bikri/TripVoidDialog';

function getSourceHref(row) {
  if (row.tripId) return `/trips/${row.tripId}`;
  if (row.sourceKind === 'Bardana' || row.sourceKind === 'BardanaVoid') {
    return `/bardana/invoices/${row.billRef || row.ref}`;
  }
  if (row.sourceKind === 'Expense') return `/documents/expense/${row.ref}`;
  if (row.sourceKind === 'ExpenseReversal') return `/documents/expense/${row.billRef || row.ref}`;
  if (row.sourceKind === 'Purchase' || row.sourceKind === 'Return') {
    return row.partyId ? `/ledgers/party/${row.partyId}` : '/bardana/purchases';
  }
  if (row.partyId) return `/ledgers/party/${row.partyId}`;
  return '/finance/journals';
}

export function DailyRegisterReport({ mode = 'combined', title, description }) {
  const queryClient = useQueryClient();
  const today = todayKarachi();
  const [dateRange, setDateRange] = useState({ from: today, to: today });
  const [category, setCategory] = useState('');
  const [account, setAccount] = useState('');
  const [search, setSearch] = useState('');

  const [settleTarget, setSettleTarget] = useState(null);
  const [voidSaleTarget, setVoidSaleTarget] = useState(null);
  const [voidTripTarget, setVoidTripTarget] = useState(null);

  const queryKeyName =
    mode === 'income'
      ? 'detailedIncome'
      : mode === 'expense'
        ? 'detailedExpenses'
        : 'incomeExpense';

  const { data: report, isLoading } = useQuery({
    queryKey: ['reports', queryKeyName, dateRange.from, dateRange.to, category, account, search],
    queryFn: () => {
      const params = {
        from: dateRange.from,
        to: dateRange.to,
        category,
        account,
        search,
      };
      if (mode === 'income') return erpService.reports.detailedIncome(params);
      if (mode === 'expense') return erpService.reports.detailedExpenses(params);
      return erpService.reports.incomeExpense(params);
    },
  });

  const showDescription = mode !== 'combined';
  const showRecognizedIncome = mode !== 'expense';
  const showRecognizedExpense = mode !== 'income';

  const handleOpenVoid = async (row) => {
    if (!row.voidTarget) return;
    if (row.voidTarget.kind === 'Bardana') {
      const inv = await erpService.inventory.getInvoice(row.voidTarget.id);
      setVoidSaleTarget(inv);
    } else if (row.voidTarget.kind === 'Trip') {
      const tripDetail = await erpService.trips.get(row.voidTarget.id);
      setVoidTripTarget({
        id: tripDetail.id,
        rdName: tripDetail.rd?.name,
        netSaafiBikri: tripDetail.totals?.netSaafiBikri,
        netRDReceived: tripDetail.totals?.netRDReceived,
      });
    }
  };

  const columns = useMemo(() => {
    const base = [
      { accessorKey: 'date', header: 'Date' },
      {
        accessorKey: 'ref',
        header: 'Reference / Bill',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <Link
                to={getSourceHref(r)}
                className="font-medium text-[var(--erp-primary)] hover:underline"
              >
                {r.displayRef || r.ref}
              </Link>
              {r.billRef && r.billRef !== r.ref && (
                <div className="text-[11px] text-[var(--erp-muted)]">
                  Bill: {r.displayBillRef || r.billRef}
                </div>
              )}
            </div>
          );
        },
      },
      { accessorKey: 'kind', header: 'Category' },
      {
        accessorKey: 'partyName',
        header: 'Party',
        cell: ({ row }) => {
          const r = row.original;
          return r.partyId ? (
            <Link to={`/ledgers/party/${r.partyId}`} className="hover:underline">
              {r.partyName}
            </Link>
          ) : (
            r.partyName || '—'
          );
        },
      },
    ];

    if (showDescription) {
      base.push({
        accessorKey: 'desc',
        header: 'Description',
        cell: ({ row }) => (
          <span className="block max-w-[240px] truncate" title={row.original.desc || ''}>
            {row.original.desc || '—'}
          </span>
        ),
      });
    }

    base.push(
      {
        accessorKey: 'account',
        header: 'Cash / Bank',
        cell: ({ row }) => row.original.account || '—',
      },
      {
        accessorKey: 'booked',
        header: 'Booked Value*',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.booked} />,
      },
      ...(showRecognizedIncome
        ? [
            {
              accessorKey: 'recognizedIncome',
              header: 'Recognized Income',
              meta: { numeric: true },
              cell: ({ row }) => <MoneyCell value={row.original.recognizedIncome} />,
            },
          ]
        : []),
      ...(showRecognizedExpense
        ? [
            {
              accessorKey: 'recognizedExpense',
              header: 'Recognized Expense',
              meta: { numeric: true },
              cell: ({ row }) => <MoneyCell value={row.original.recognizedExpense} />,
            },
          ]
        : []),
      {
        accessorKey: 'cashIn',
        header: 'Cash Received',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.cashIn} />,
      },
      {
        accessorKey: 'cashOut',
        header: 'Cash Paid',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.cashOut} />,
      },
      {
        accessorKey: 'billDueNow',
        header: 'Bill Due Now**',
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.billDueNow === null || row.original.billDueNow === undefined ? (
            <span className="text-[var(--erp-muted)]">—</span>
          ) : (
            <MoneyCell value={row.original.billDueNow} />
          ),
      },
      {
        id: 'actions',
        header: 'Actions',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="flex items-center gap-1.5 no-print">
              <Link to={getSourceHref(r)}>
                <Button size="sm">View</Button>
              </Link>
              <Link to={`/documents/auto/${r.ref}`}>
                <Button size="sm">Document</Button>
              </Link>
              {r.settleTarget && (
                <Button size="sm" variant="primary" onClick={() => setSettleTarget(r.settleTarget)}>
                  {r.settleTarget.direction === 'RECEIPT' ? 'Receive' : 'Pay'}
                </Button>
              )}
              {r.voidTarget && (
                <Button size="sm" variant="destructive" onClick={() => handleOpenVoid(r)}>
                  Return / Void
                </Button>
              )}
            </div>
          );
        },
      }
    );

    return base;
  }, [showDescription, showRecognizedIncome, showRecognizedExpense]);

  const totalsRow = report
    ? {
        date: 'Total',
        booked: formatPkr(report.totals.booked),
        ...(showRecognizedIncome
          ? { recognizedIncome: formatPkr(report.totals.recognizedIncome) }
          : {}),
        ...(showRecognizedExpense
          ? { recognizedExpense: formatPkr(report.totals.recognizedExpense) }
          : {}),
        cashIn: formatPkr(report.totals.cashIn),
        cashOut: formatPkr(report.totals.cashOut),
        billDueNow: '—',
      }
    : null;

  const buildReportDataset = () => {
    if (!report) return null;
    const headers = [
      'Date',
      'Reference',
      'Original Bill',
      'Category',
      'Party',
      ...(showDescription ? ['Description'] : []),
      'Cash / Bank',
      'Booked Value',
      ...(showRecognizedIncome ? ['Recognized Income'] : []),
      ...(showRecognizedExpense ? ['Recognized Expense'] : []),
      'Cash Received',
      'Cash Paid',
      'Bill Due Now',
    ];
    const rows = report.rows.map((r) => [
      r.date,
      r.displayRef || r.ref,
      r.displayBillRef || r.billRef || '',
      r.kind,
      r.partyName || '—',
      ...(showDescription ? [r.desc || ''] : []),
      r.account || '—',
      Number(r.booked || 0),
      ...(showRecognizedIncome ? [Number(r.recognizedIncome || 0)] : []),
      ...(showRecognizedExpense ? [Number(r.recognizedExpense || 0)] : []),
      Number(r.cashIn || 0),
      Number(r.cashOut || 0),
      r.billDueNow !== null && r.billDueNow !== undefined ? Number(r.billDueNow) : '—',
    ]);
    const totals = [
      'Total',
      '',
      '',
      '',
      '',
      ...(showDescription ? [''] : []),
      '',
      Number(report.totals.booked || 0),
      ...(showRecognizedIncome ? [Number(report.totals.recognizedIncome || 0)] : []),
      ...(showRecognizedExpense ? [Number(report.totals.recognizedExpense || 0)] : []),
      Number(report.totals.cashIn || 0),
      Number(report.totals.cashOut || 0),
      '—',
    ];
    const firstNumericIdx = showDescription ? 7 : 6;
    const numericCount = 4 + (showRecognizedIncome ? 1 : 0) + (showRecognizedExpense ? 1 : 0);
    const numericColumns = Array.from({ length: numericCount }, (_, i) => firstNumericIdx + i);
    return { headers, rows, totals, numericColumns };
  };

  const printDataset = buildReportDataset();
  const printSpec = useMemo(() => {
    if (!printDataset) return null;
    const acctColEnd = showDescription ? 6 : 5;
    const finCols = Array.from(
      { length: printDataset.headers.length - (acctColEnd + 1) },
      (_, i) => acctColEnd + 1 + i
    );
    return {
      title,
      sheetName: title,
      exportFilename: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.xlsx`,
      description,
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      filters: [
        { label: 'Category', value: category },
        { label: 'Account', value: account },
        { label: 'Search', value: search },
      ],
      headers: printDataset.headers,
      rows: printDataset.rows,
      totalsRow: printDataset.totals,
      numericColumns: printDataset.numericColumns,
      moneyColumns: printDataset.numericColumns,
      printSections: [
        {
          title: 'Section 1 of 2 — Transaction Particulars & Settlement Account',
          columns: Array.from({ length: acctColEnd + 1 }, (_, i) => i),
        },
        {
          title: 'Section 2 of 2 — Booked Values, Recognized Amounts & Cash Flow',
          columns: [0, 1, ...finCols],
        },
      ],
      footnote:
        '* Booked value includes open trip costs and stock purchases. Trip revenue and trip costs are recognized at closing. Settlements use their actual dates; opening balances and internal transfers are excluded. ** Current bill due can repeat across rows and is not summed.',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, title, description, dateRange.from, dateRange.to, category, account, search, mode]);

  return (
    <>
      <ReportPageShell
        title={title}
        description={description}
        dateRange={dateRange}
        onDateChange={setDateRange}
        printSpec={printSpec}
        filters={
          <>
            <div className="w-[180px]">
              <Label htmlFor="rep-cat">Category</Label>
              <Select id="rep-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">All categories</option>
                {(report?.categories || []).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-[190px]">
              <Label htmlFor="rep-acct">Cash / Bank</Label>
              <Select id="rep-acct" value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">All accounts</option>
                {(report?.accounts || []).map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-[210px]">
              <Label htmlFor="rep-search">Search</Label>
              <Input
                id="rep-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Ref, party, category..."
              />
            </div>
          </>
        }
        footnote="* Booked value includes open trip costs and stock purchases. Trip revenue and trip costs are recognized at closing. Settlements use their actual dates; opening balances and internal transfers are excluded. ** Current bill due can repeat across rows and is not summed."
      >
        {isLoading ? (
          <LoadingState label={`Loading ${title}...`} />
        ) : (
          <DataTable
            columns={columns}
            data={report?.rows || []}
            totalsRow={report?.rows?.length ? totalsRow : null}
            getRowId={(r) => r.id}
            emptyTitle="No matching transactions in this period"
            scrollLabel={title}
          />
        )}
      </ReportPageShell>

      <SettlementDialog
        open={Boolean(settleTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setSettleTarget(null);
            queryClient.invalidateQueries({ queryKey: ['reports'] });
          }
        }}
        direction={settleTarget?.direction || 'PAY'}
        scope={
          settleTarget?.obligationId
            ? { type: 'SINGLE', obligationId: settleTarget.obligationId }
            : settleTarget?.tripId
              ? { type: 'TRIP', tripId: settleTarget.tripId }
              : { type: 'PARTY', partyId: settleTarget?.partyId }
        }
        title={
          settleTarget?.direction === 'RECEIPT'
            ? `Receive from ${settleTarget?.partyName || 'Party'}`
            : `Pay ${settleTarget?.partyName || 'Party'}`
        }
        subtitle="Source-linked settlement voucher"
      />

      <VoidSaleDialog
        open={Boolean(voidSaleTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setVoidSaleTarget(null);
            queryClient.invalidateQueries({ queryKey: ['reports'] });
          }
        }}
        invoice={voidSaleTarget}
      />

      <TripVoidDialog
        open={Boolean(voidTripTarget)}
        onOpenChange={(open) => {
          if (!open) setVoidTripTarget(null);
        }}
        trip={voidTripTarget}
      />
    </>
  );
}
