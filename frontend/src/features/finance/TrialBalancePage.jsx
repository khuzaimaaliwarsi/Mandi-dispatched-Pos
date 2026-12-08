import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { LoadingState } from '@/components/shared/LoadingState';
import { formatPkr } from '@/lib/formatters';
import { Button } from '@/components/ui/button';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

export function TrialBalancePage() {
  const [dateRange, setDateRange] = useState({ from: '', to: todayKarachi() });

  const { data: tb, isLoading, error } = useQuery({
    queryKey: ['finance', 'trialBalance', dateRange.from, dateRange.to],
    queryFn: () => erpService.finance.getTrialBalance(dateRange),
  });

  const columns = [
    { accessorKey: 'code', header: 'Code' },
    { accessorKey: 'name', header: 'Account' },
    { accessorKey: 'type', header: 'Classification' },
    {
      accessorKey: 'openingDr',
      header: 'Opening Dr',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.openingDr} />,
    },
    {
      accessorKey: 'openingCr',
      header: 'Opening Cr',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.openingCr} />,
    },
    {
      accessorKey: 'periodDr',
      header: 'Period Dr',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.periodDr} />,
    },
    {
      accessorKey: 'periodCr',
      header: 'Period Cr',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.periodCr} />,
    },
    {
      accessorKey: 'closingDr',
      header: 'Closing Dr',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.closingDr} />,
    },
    {
      accessorKey: 'closingCr',
      header: 'Closing Cr',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.closingCr} />,
    },
  ];

  const totals = tb
    ? {
        code: 'Total',
        openingDr: formatPkr(tb.totals.openingDr),
        openingCr: formatPkr(tb.totals.openingCr),
        periodDr: formatPkr(tb.totals.periodDr),
        periodCr: formatPkr(tb.totals.periodCr),
        closingDr: formatPkr(tb.totals.closingDr),
        closingCr: formatPkr(tb.totals.closingCr),
      }
    : null;

  const printSpec = useMemo(() => {
    if (!tb) return null;
    return {
      title: 'Trial Balance',
      sheetName: 'Trial Balance',
      exportFilename: 'trial-balance.xlsx',
      description: 'Opening, period movement, and closing debit/credit balances · PKR',
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      statusLabel: tb.balanced ? 'Balanced (0.00 Diff)' : `Out of balance (${tb.closingDiff})`,
      headers: [
        'Code',
        'Account',
        'Classification',
        'Opening Dr',
        'Opening Cr',
        'Period Dr',
        'Period Cr',
        'Closing Dr',
        'Closing Cr',
      ],
      rows: tb.rows.map((r) => [
        r.code,
        r.name,
        r.type,
        Number(r.openingDr || 0),
        Number(r.openingCr || 0),
        Number(r.periodDr || 0),
        Number(r.periodCr || 0),
        Number(r.closingDr || 0),
        Number(r.closingCr || 0),
      ]),
      totalsRow: tb.rows.length
        ? [
            'Total',
            '',
            '',
            Number(tb.totals.openingDr || 0),
            Number(tb.totals.openingCr || 0),
            Number(tb.totals.periodDr || 0),
            Number(tb.totals.periodCr || 0),
            Number(tb.totals.closingDr || 0),
            Number(tb.totals.closingCr || 0),
          ]
        : null,
      numericColumns: [3, 4, 5, 6, 7, 8],
      moneyColumns: [3, 4, 5, 6, 7, 8],
      footnote:
        'Derived strictly from double-entry journal postings within the selected period. Closing Debit = Closing Credit.',
    };
  }, [tb, dateRange.from, dateRange.to]);

  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);

  if (error) throw error;

  return (
    <div>
      <PageHeader
        title="Trial Balance"
        description="Opening, period movement, and closing debit/credit balances · PKR"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {tb && (
              <StatusLabel
                status={tb.balanced ? 'Balanced (0.00 Diff)' : `Out of balance (${tb.closingDiff})`}
              />
            )}
            <Button onClick={handleExportXlsx} className="no-print">
              <ErpIcon name="file-spreadsheet" className="text-[13px]" />
              <span>Excel (.xlsx)</span>
            </Button>
            <Button onClick={handlePrint} className="no-print">
              <ErpIcon name="print" className="text-[13px]" />
              <span>Print / PDF</span>
            </Button>
          </div>
        }
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter from={dateRange.from} to={dateRange.to} onChange={setDateRange} />
        </FilterBar>

        {isLoading ? (
          <LoadingState label="Calculating Trial Balance..." />
        ) : (
          <DataTable
            columns={columns}
            data={tb?.rows || []}
            totalsRow={tb?.rows?.length ? totals : null}
            getRowId={(r) => r.key}
            emptyTitle="No journal postings in this period"
            scrollLabel="Trial Balance"
          />
        )}
      </SectionPanel>
    </div>
  );
}
