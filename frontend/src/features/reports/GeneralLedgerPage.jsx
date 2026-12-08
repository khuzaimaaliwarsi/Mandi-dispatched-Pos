import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { LEDGER_ROLES } from '@/app/navigation';
import { getBilledColumnLabel } from '@/domain/parties';
import { formatPkr } from '@/lib/formatters';
import { ReportPageShell } from './ReportPageShell';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function GeneralLedgerPage() {
  const today = todayKarachi();
  const [dateRange, setDateRange] = useState({ from: '', to: today });
  const [role, setRole] = useState('');
  const [balanceType, setBalanceType] = useState('');
  const [search, setSearch] = useState('');

  const {
    data: report,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['reports', 'generalLedger', dateRange.from, dateRange.to, role, balanceType, search],
    queryFn: () =>
      erpService.reports.generalLedger({
        from: dateRange.from,
        to: dateRange.to,
        role,
        balanceType,
        search,
      }),
  });

  const grossHeader = getBilledColumnLabel(role, 'Gross');
  const billedHeader = getBilledColumnLabel(role, 'Net');

  const columns = useMemo(
    () => [
      {
        accessorKey: 'name',
        header: 'Party / Business',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <div className="font-medium">{r.name}</div>
              {r.business && (
                <div className="text-[11px] text-[var(--erp-muted)]">{r.business}</div>
              )}
            </div>
          );
        },
      },
      { accessorKey: 'roleLabel', header: 'Role' },
      { accessorKey: 'phone', header: 'Phone' },
      {
        accessorKey: 'openingLabel',
        header: 'Opening Balance',
        meta: { numeric: true },
      },
      {
        accessorKey: 'grossBilled',
        header: grossHeader,
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.grossBilled} />,
      },
      {
        accessorKey: 'returnsTotal',
        header: 'Returns',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.returnsTotal} />,
      },
      {
        accessorKey: 'totalBilled',
        header: billedHeader,
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.totalBilled} />,
      },
      {
        accessorKey: 'totalPaid',
        header: 'Total Paid',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.totalPaid} />,
      },
      {
        accessorKey: 'grossReceived',
        header: 'Gross Received',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.grossReceived} />,
      },
      {
        accessorKey: 'refundPaid',
        header: 'Refund Paid',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.refundPaid} />,
      },
      {
        accessorKey: 'totalReceived',
        header: 'Net Received',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.totalReceived} />,
      },
      {
        accessorKey: 'receivable',
        header: 'Receivable',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.receivable} />,
      },
      {
        accessorKey: 'payable',
        header: 'Payable',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.payable} />,
      },
      {
        accessorKey: 'outstandingLabel',
        header: 'Net Outstanding',
        meta: { numeric: true },
        cell: ({ row }) => <span className="font-medium">{row.original.outstandingLabel}</span>,
      },
      {
        id: 'actions',
        header: 'Action',
        cell: ({ row }) => (
          <Link to={`/ledgers/party/${row.original.id}`} className="no-print">
            <Button size="sm" variant="primary">
              Ledger
            </Button>
          </Link>
        ),
      },
    ],
    [grossHeader, billedHeader]
  );

  const totalsRow = report
    ? {
        name: 'Total',
        openingLabel: report.totals.openingLabel,
        grossBilled: formatPkr(report.totals.grossBilled),
        returnsTotal: formatPkr(report.totals.returnsTotal),
        totalBilled: formatPkr(report.totals.totalBilled),
        totalPaid: formatPkr(report.totals.totalPaid),
        grossReceived: formatPkr(report.totals.grossReceived),
        refundPaid: formatPkr(report.totals.refundPaid),
        totalReceived: formatPkr(report.totals.totalReceived),
        receivable: formatPkr(report.totals.receivable),
        payable: formatPkr(report.totals.payable),
        outstandingLabel: report.totals.outstandingLabel,
      }
    : null;

  const glDataset = useMemo(() => {
    if (!report) return null;
    const headers = [
      'Party',
      'Business',
      'Role',
      'Phone',
      'Opening Balance (Net)',
      grossHeader,
      'Returns',
      billedHeader,
      'Total Paid',
      'Gross Received',
      'Refund Paid',
      'Net Received',
      'Receivable',
      'Payable',
      'Net Outstanding',
    ];
    const rows = report.rows.map((r) => [
      r.name,
      r.business || '',
      r.roleLabel,
      r.phone,
      Number(r.openingNet || 0),
      Number(r.grossBilled || 0),
      Number(r.returnsTotal || 0),
      Number(r.totalBilled || 0),
      Number(r.totalPaid || 0),
      Number(r.grossReceived || 0),
      Number(r.refundPaid || 0),
      Number(r.totalReceived || 0),
      Number(r.receivable || 0),
      Number(r.payable || 0),
      r.outstandingLabel,
    ]);
    const totals = [
      'Total',
      '',
      '',
      '',
      Number(report.totals.openingNet || 0),
      Number(report.totals.grossBilled || 0),
      Number(report.totals.returnsTotal || 0),
      Number(report.totals.totalBilled || 0),
      Number(report.totals.totalPaid || 0),
      Number(report.totals.grossReceived || 0),
      Number(report.totals.refundPaid || 0),
      Number(report.totals.totalReceived || 0),
      Number(report.totals.receivable || 0),
      Number(report.totals.payable || 0),
      report.totals.outstandingLabel,
    ];
    return { headers, rows, totals };
  }, [report, grossHeader, billedHeader]);

  const printSpec = useMemo(() => {
    if (!glDataset) return null;
    const roleLabel = role ? LEDGER_ROLES.find((r) => r.internalType === role)?.label || role : '';
    const balLabel =
      balanceType === 'r'
        ? 'Receivables'
        : balanceType === 'p'
          ? 'Payables'
          : balanceType === 'z'
            ? 'Balanced'
            : '';
    return {
      title: 'General Ledger',
      sheetName: 'General Ledger',
      exportFilename: 'general-ledger-parties.xlsx',
      description: 'Consolidated party balances across all roles · PKR',
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      filters: [
        { label: 'Party Type', value: roleLabel },
        { label: 'Balance', value: balLabel },
        { label: 'Search', value: search },
      ],
      headers: glDataset.headers,
      rows: glDataset.rows,
      totalsRow: glDataset.totals,
      numericColumns: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
      moneyColumns: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
      printSections: [
        {
          title: 'Section 1 of 2 — Party Profile, Opening & Billed Summary',
          columns: [0, 1, 2, 3, 4, 5, 6, 7],
        },
        {
          title: 'Section 2 of 2 — Settlements & Outstanding Balances',
          columns: [0, 8, 9, 10, 11, 12, 13, 14],
        },
      ],
      footnote:
        'Consolidated party control summary reconciling with Party Receivables (AR) and Party Payables (AP).',
    };
  }, [glDataset, dateRange.from, dateRange.to, role, balanceType, search]);

  if (isError) {
    return (
      <ReportPageShell title="General Ledger" subtitle="Party-wise ledger summary">
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error?.message || 'Failed to load General Ledger.'}
        </div>
      </ReportPageShell>
    );
  }

  return (
    <ReportPageShell
      title="General Ledger"
      description="Consolidated party balances across all roles · PKR"
      dateRange={dateRange}
      onDateChange={setDateRange}
      printSpec={printSpec}
      filters={
        <>
          <div className="w-[180px]">
            <Label htmlFor="gl-role">Party Type</Label>
            <Select id="gl-role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All roles</option>
              {LEDGER_ROLES.map((r) => (
                <option key={r.internalType} value={r.internalType}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[160px]">
            <Label htmlFor="gl-side">Balance</Label>
            <Select
              id="gl-side"
              value={balanceType}
              onChange={(e) => setBalanceType(e.target.value)}
            >
              <option value="">All balances</option>
              <option value="r">Receivables</option>
              <option value="p">Payables</option>
              <option value="z">Balanced</option>
            </Select>
          </div>
          <div className="w-[220px]">
            <Label htmlFor="gl-search">Search</Label>
            <Input
              id="gl-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Party, business, phone, ref..."
            />
          </div>
        </>
      }
      footnote="Receivable and payable are gross outstanding balances as of the selected To date, including prior unpaid bills. Purchases / Billed, Paid, and Received reflect movements within the selected range; opening balances are excluded from new purchases and revenue."
    >
      {isLoading ? (
        <LoadingState label="Loading consolidated party balances..." />
      ) : (
        <DataTable
          columns={columns}
          data={report?.rows || []}
          totalsRow={report?.rows?.length ? totalsRow : null}
          getRowId={(r) => r.id}
          emptyTitle="No matching parties"
          scrollLabel="General Ledger"
        />
      )}
    </ReportPageShell>
  );
}
