import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { formatPkr } from '@/lib/formatters';
import { ReportPageShell } from './ReportPageShell';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

const TRIP_STATUSES = ['Open', 'At Store', 'Dispatched', 'Arrived', 'Closed'];

export function TripReportPage() {
  const today = todayKarachi();
  const [dateRange, setDateRange] = useState({ from: today, to: today });
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');

  const { data: report, isLoading } = useQuery({
    queryKey: ['reports', 'trips', dateRange.from, dateRange.to, status, search],
    queryFn: () =>
      erpService.reports.trips({
        from: dateRange.from,
        to: dateRange.to,
        status,
        search,
      }),
  });

  const columns = useMemo(
    () => [
      {
        accessorKey: 'displayRef',
        header: 'Trip ID',
        cell: ({ row }) => (
          <Link
            to={`/trips/${row.original.id}`}
            className="font-medium text-[var(--erp-primary)] hover:underline"
          >
            {row.original.displayRef || '—'}
          </Link>
        ),
      },
      { accessorKey: 'truck', header: 'Truck Registration' },
      { accessorKey: 'route', header: 'Route' },
      { accessorKey: 'rdName', header: 'RD' },
      { accessorKey: 'registeredDate', header: 'Registered' },
      { accessorKey: 'dispatchDate', header: 'Dispatch Date' },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => <StatusLabel status={row.original.status} />,
      },
      {
        accessorKey: 'purchaseCost',
        header: 'Purchase Cost',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.purchaseCost} />,
      },
      {
        accessorKey: 'otherCost',
        header: 'Other Incl. Brokerage',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.otherCost} />,
      },
      {
        accessorKey: 'bardanaCost',
        header: 'Bardana Cost',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.bardanaCost} />,
      },
      {
        accessorKey: 'storeCostTransfer',
        header: 'Store Cost Transfer (+/−)',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.storeCostTransfer} />,
      },
      {
        accessorKey: 'totalCost',
        header: 'Total Cost',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.totalCost} />,
      },
      {
        accessorKey: 'netSaafiBikri',
        header: 'Saafi Bikri',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.netSaafiBikri} />,
      },
      {
        accessorKey: 'profitLoss',
        header: 'Profit / Loss',
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.hasSales ? (
            <MoneyCell value={row.original.profitLoss} />
          ) : (
            <span className="text-[var(--erp-muted)]">Sale Pending</span>
          ),
      },
      { accessorKey: 'resultLabel', header: 'Result' },
      {
        id: 'actions',
        header: 'Action',
        cell: ({ row }) => (
          <Link to={`/trips/${row.original.id}`} className="no-print">
            <Button size="sm">View</Button>
          </Link>
        ),
      },
    ],
    []
  );

  const totalsRow = report
    ? {
        displayRef: 'Total',
        purchaseCost: formatPkr(report.totals.purchaseCost),
        otherCost: formatPkr(report.totals.otherCost),
        bardanaCost: formatPkr(report.totals.bardanaCost),
        storeCostTransfer: formatPkr(report.totals.storeCostTransfer),
        totalCost: formatPkr(report.totals.totalCost),
        netSaafiBikri: formatPkr(report.totals.netSaafiBikri),
        profitLoss: formatPkr(report.totals.profitLoss),
      }
    : null;

  const tripDataset = useMemo(() => {
    if (!report) return null;
    const headers = [
      'Trip ID',
      'Truck Registration',
      'Route',
      'RD',
      'Registered',
      'Dispatch Date',
      'Status',
      'Purchase Cost',
      'Other Incl. Brokerage',
      'Bardana Cost',
      'Store Cost Transfer (+/−)',
      'Total Cost',
      'Saafi Bikri',
      'Profit / Loss',
      'Result',
    ];
    const rows = report.rows.map((r) => [
      r.displayRef || '—',
      r.truck,
      r.route,
      r.rdName,
      r.registeredDate,
      r.dispatchDate,
      r.status,
      Number(r.purchaseCost || 0),
      Number(r.otherCost || 0),
      Number(r.bardanaCost || 0),
      Number(r.storeCostTransfer || 0),
      Number(r.totalCost || 0),
      Number(r.netSaafiBikri || 0),
      r.hasSales ? Number(r.profitLoss || 0) : '—',
      r.resultLabel,
    ]);
    const totals = [
      'Total',
      '',
      '',
      '',
      '',
      '',
      '',
      Number(report.totals.purchaseCost || 0),
      Number(report.totals.otherCost || 0),
      Number(report.totals.bardanaCost || 0),
      Number(report.totals.storeCostTransfer || 0),
      Number(report.totals.totalCost || 0),
      Number(report.totals.netSaafiBikri || 0),
      Number(report.totals.profitLoss || 0),
      '',
    ];
    return { headers, rows, totals };
  }, [report]);

  const printSpec = useMemo(() => {
    if (!tripDataset) return null;
    return {
      title: 'Trip Report',
      sheetName: 'Trip Report',
      exportFilename: 'trip-report.xlsx',
      description:
        'Trip-wise operational cohort, costs, Saafi Bikri, and final/provisional result · PKR',
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      filters: [
        { label: 'Status', value: status },
        { label: 'Search', value: search },
      ],
      headers: tripDataset.headers,
      rows: tripDataset.rows,
      totalsRow: tripDataset.totals,
      numericColumns: [7, 8, 9, 10, 11, 12, 13],
      moneyColumns: [7, 8, 9, 10, 11, 12, 13],
      printSections: [
        {
          title: 'Section 1 of 2 — Operational Schedule & Route',
          columns: [0, 1, 2, 3, 4, 5, 6],
        },
        {
          title: 'Section 2 of 2 — Trip Costs, Saafi Bikri & Financial Result',
          columns: [0, 7, 8, 9, 10, 11, 12, 13],
        },
      ],
      footnote:
        'Trip dates select matching operational trips; amounts show their current complete trip record (distinct from P&L close-date recognition). Open-trip results are provisional; unsold trips are excluded from profit totals.',
    };
  }, [tripDataset, dateRange.from, dateRange.to, status, search]);

  return (
    <ReportPageShell
      title="Trip Report"
      description="Trip-wise operational cohort, costs, Saafi Bikri, and final/provisional result · PKR"
      dateRange={dateRange}
      onDateChange={setDateRange}
      printSpec={printSpec}
      filters={
        <>
          <div className="w-[160px]">
            <Label htmlFor="tr-status">Status</Label>
            <Select id="tr-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {TRIP_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[230px]">
            <Label htmlFor="tr-search">Search</Label>
            <Input
              id="tr-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Trip ID, truck, RD, route..."
            />
          </div>
        </>
      }
      footnote="Trip dates select matching operational trips; amounts show their current complete trip record (distinct from P&L close-date recognition). Open-trip results are provisional; unsold trips are excluded from profit totals."
    >
      {isLoading ? (
        <LoadingState label="Loading Trip Report..." />
      ) : (
        <DataTable
          columns={columns}
          data={report?.rows || []}
          totalsRow={report?.rows?.length ? totalsRow : null}
          getRowId={(r) => r.id}
          emptyTitle="No matching trips in this period"
          scrollLabel="Trip Report"
        />
      )}
    </ReportPageShell>
  );
}
