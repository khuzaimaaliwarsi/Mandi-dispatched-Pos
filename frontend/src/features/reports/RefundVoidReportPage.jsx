import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { formatKarachiDateTime, todayKarachi } from '@/domain/dates';
import { formatPkr } from '@/lib/formatters';
import { ReportPageShell } from './ReportPageShell';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function RefundVoidReportPage() {
  const today = todayKarachi();
  const [dateRange, setDateRange] = useState({
    from: `${today.slice(0, 7)}-01`,
    to: today,
  });
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');

  const { data: report, isLoading } = useQuery({
    queryKey: ['reports', 'refunds', dateRange.from, dateRange.to, type, search],
    queryFn: () =>
      erpService.reports.refunds({
        from: dateRange.from,
        to: dateRange.to,
        type,
        search,
      }),
  });

  const columns = useMemo(
    () => [
      { accessorKey: 'effectiveDate', header: 'Effective Date' },
      {
        accessorKey: 'ref',
        header: 'Reference',
        cell: ({ row }) => row.original.displayRef || row.original.ref,
      },
      {
        accessorKey: 'originalBill',
        header: 'Original Bill / Return',
        cell: ({ row }) => (
          <Link
            to={row.original.sourceLink}
            className="font-medium text-[var(--erp-primary)] hover:underline"
          >
            {row.original.displayOriginalBill || row.original.originalBill}
          </Link>
        ),
      },
      { accessorKey: 'typeLabel', header: 'Type' },
      { accessorKey: 'party', header: 'Party' },
      { accessorKey: 'account', header: 'Account' },
      {
        accessorKey: 'creditVoidAmount',
        header: 'Return / Void Value',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.creditVoidAmount} />,
      },
      {
        accessorKey: 'cashOut',
        header: 'Cash Refund (Out)',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.cashOut} />,
      },
      {
        accessorKey: 'cashIn',
        header: 'Refund Received (In)',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.cashIn} />,
      },
      {
        accessorKey: 'payableCancelled',
        header: 'Payable Cancelled',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.payableCancelled} />,
      },
      {
        accessorKey: 'receivableCancelled',
        header: 'Receivable Cancelled',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.receivableCancelled} />,
      },
      { accessorKey: 'actor', header: 'Recorded By' },
      {
        accessorKey: 'recordedAt',
        header: 'Recorded At',
        cell: ({ row }) =>
          row.original.recordedAt ? formatKarachiDateTime(row.original.recordedAt) : 'Not recorded',
      },
      {
        accessorKey: 'narration',
        header: 'Narration',
        cell: ({ row }) => (
          <span className="block max-w-[240px] truncate" title={row.original.narration}>
            {row.original.narration}
          </span>
        ),
      },
      {
        id: 'actions',
        header: 'Action',
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5 no-print">
            <Link to={row.original.sourceLink}>
              <Button size="sm">Source</Button>
            </Link>
            <Link to={`/documents/auto/${row.original.ref}`}>
              <Button size="sm">Document</Button>
            </Link>
          </div>
        ),
      },
    ],
    []
  );

  const totalsRow = report
    ? {
        effectiveDate: 'Total',
        creditVoidAmount: formatPkr(report.totals.creditVoidAmount),
        cashOut: formatPkr(report.totals.cashOut),
        cashIn: formatPkr(report.totals.cashIn),
        payableCancelled: formatPkr(report.totals.payableCancelled),
        receivableCancelled: formatPkr(report.totals.receivableCancelled),
      }
    : null;

  const refundDataset = useMemo(() => {
    if (!report) return null;
    const headers = [
      'Effective Date',
      'Reference',
      'Original Bill / Return',
      'Type',
      'Party',
      'Account',
      'Return / Void Value',
      'Cash Refund (Out)',
      'Refund Received (In)',
      'Payable Cancelled',
      'Receivable Cancelled',
      'Recorded By',
      'Recorded At',
      'Narration',
    ];
    const rows = report.rows.map((r) => [
      r.effectiveDate,
      r.displayRef || r.ref,
      r.displayOriginalBill || r.originalBill,
      r.typeLabel,
      r.party,
      r.account,
      Number(r.creditVoidAmount || 0),
      Number(r.cashOut || 0),
      Number(r.cashIn || 0),
      Number(r.payableCancelled || 0),
      Number(r.receivableCancelled || 0),
      r.actor,
      r.recordedAt ? formatKarachiDateTime(r.recordedAt) : 'Not recorded',
      r.narration,
    ]);
    const totals = [
      'Total',
      '',
      '',
      '',
      '',
      '',
      Number(report.totals.creditVoidAmount || 0),
      Number(report.totals.cashOut || 0),
      Number(report.totals.cashIn || 0),
      Number(report.totals.payableCancelled || 0),
      Number(report.totals.receivableCancelled || 0),
      '',
      '',
      '',
    ];
    return { headers, rows, totals };
  }, [report]);

  const printSpec = useMemo(() => {
    if (!refundDataset) return null;
    const typeMap = {
      sale: 'Bardana sale void',
      trip: 'Trip sale void',
      return: 'Supplier return',
      receipt: 'Supplier refund collection',
    };
    return {
      title: 'Refund / Void Report',
      sheetName: 'Refund & Void',
      exportFilename: 'refund-void-report.xlsx',
      description: 'History of sale voids, cash refunds, and supplier returns · PKR',
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      filters: [
        { label: 'Type', value: type ? typeMap[type] || type : '' },
        { label: 'Search', value: search },
      ],
      headers: refundDataset.headers,
      rows: refundDataset.rows,
      totalsRow: refundDataset.totals,
      numericColumns: [6, 7, 8, 9, 10],
      moneyColumns: [6, 7, 8, 9, 10],
      printSections: [
        {
          title: 'Section 1 of 2 — Document References & Cash Refund Impact',
          columns: [0, 1, 2, 3, 4, 5, 6, 7, 8],
        },
        {
          title: 'Section 2 of 2 — Cancelled Balances & Audit Trail',
          columns: [0, 1, 9, 10, 11, 12, 13],
        },
      ],
      footnote:
        'Returns, sale voids, and cash refund collections use their respective effective dates. Actual cash refunds and supplier credits are distinct amounts.',
    };
  }, [refundDataset, dateRange.from, dateRange.to, type, search]);

  return (
    <ReportPageShell
      title="Refund / Void Report"
      description="History of sale voids, cash refunds, and supplier returns · PKR"
      dateRange={dateRange}
      onDateChange={setDateRange}
      printSpec={printSpec}
      filters={
        <>
          <div className="w-[210px]">
            <Label htmlFor="rf-type">Type</Label>
            <Select id="rf-type" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              <option value="sale">Bardana sale void</option>
              <option value="trip">Trip sale void</option>
              <option value="return">Supplier return</option>
              <option value="receipt">Supplier refund collection</option>
              <option value="Supplier Refund Reversal">Supplier refund reversal</option>
              <option value="Equal-Value Exchange">Equal-value exchange</option>
              <option value="Expense Reversal">Expense reversal</option>
              <option value="Voucher Reversal">Voucher reversal</option>
            </Select>
          </div>
          <div className="w-[220px]">
            <Label htmlFor="rf-search">Search</Label>
            <Input
              id="rf-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ref, bill, party, narration..."
            />
          </div>
        </>
      }
      footnote="Returns, sale voids, and cash refund collections use their respective effective dates. Actual cash refunds and supplier credits are distinct amounts."
    >
      {isLoading ? (
        <LoadingState label="Loading Refund / Void Report..." />
      ) : (
        <DataTable
          columns={columns}
          data={report?.rows || []}
          totalsRow={report?.rows?.length ? totalsRow : null}
          getRowId={(r) => r.id}
          emptyTitle="No refunds or voids in this period"
          scrollLabel="Refund / Void Report"
        />
      )}
    </ReportPageShell>
  );
}
