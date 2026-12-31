import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/formatters';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

export function CashAccountStatementPage() {
  const { accountId } = useParams();
  const navigate = useNavigate();
  const [dateRange, setDateRange] = useState({ from: '', to: todayKarachi() });

  const { data: statement, isLoading, error } = useQuery({
    queryKey: ['finance', 'accountStatement', accountId, dateRange.from, dateRange.to],
    queryFn: () => erpService.finance.getAccountStatement(accountId, dateRange),
  });

  const printSpec = useMemo(() => {
    if (!statement) return null;
    const rows = [
      ['—', '—', '—', '—', 'Opening balance', 0, 0, Number(statement.opening || 0)],
      ...statement.rows.map((r) => [
        r.date,
        r.displayRef || r.ref,
        r.stream,
        r.party,
        r.desc,
        Number(r.debit || 0),
        Number(r.credit || 0),
        Number(r.running || 0),
      ]),
    ];
    return {
      title: `${statement.accountName} — Account Statement`,
      sheetName: 'Account Statement',
      exportFilename: `cash-account-statement-${accountId}.xlsx`,
      description: 'Individual liquidity account statement · PKR',
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      headers: [
        'Date',
        'Reference',
        'Source',
        'Party',
        'Description',
        'Debit (In)',
        'Credit (Out)',
        'Running Balance',
      ],
      rows,
      totalsRow: [
        'Total',
        '',
        '',
        '',
        'Closing balance',
        Number(statement.totalDebit || 0),
        Number(statement.totalCredit || 0),
        Number(statement.closing || 0),
      ],
      numericColumns: [5, 6, 7],
      moneyColumns: [5, 6, 7],
      footnote:
        'Individual liquidity account statement ordered chronologically with running balance verification.',
    };
  }, [statement, accountId, dateRange.from, dateRange.to]);

  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);

  if (isLoading) return <LoadingState label="Loading account statement..." />;
  if (error || !statement) return <p role="alert">{error?.message || 'Account statement unavailable.'}</p>;

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'ref',
      header: 'Reference',
      cell: ({ row }) => row.original.displayRef || row.original.ref,
    },
    { accessorKey: 'stream', header: 'Source' },
    { accessorKey: 'party', header: 'Party' },
    { accessorKey: 'desc', header: 'Description' },
    {
      accessorKey: 'debit',
      header: 'Debit (In)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.debit} />,
    },
    {
      accessorKey: 'credit',
      header: 'Credit (Out)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.credit} />,
    },
    {
      accessorKey: 'running',
      header: 'Running Balance',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.running} />,
    },
  ];

  const tableRows = [
    ...[...statement.rows].reverse(),
    {
      id: 'OP-BAL',
      date: '—',
      ref: '—',
      stream: '—',
      party: '—',
      desc: 'Opening balance',
      debit: '0.00',
      credit: '0.00',
      running: statement.opening,
    },
  ];

  const totals = {
    date: 'Total',
    desc: 'Closing balance',
    debit: formatPkr(statement.totalDebit),
    credit: formatPkr(statement.totalCredit),
    running: formatPkr(statement.closing),
  };

  return (
    <div>
      <PageHeader
        title={statement.accountName}
        description="Individual liquidity account statement · PKR"
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <Button onClick={handleExportXlsx}>
              <ErpIcon name="file-spreadsheet" className="text-[13px]" />
              <span>Excel (.xlsx)</span>
            </Button>
            <Button onClick={handlePrint}>
              <ErpIcon name="print" className="text-[13px]" />
              <span>Print / PDF</span>
            </Button>
            <Button onClick={() => navigate('/finance/cash-bank')}>Back to Cash &amp; Bank</Button>
          </div>
        }
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter from={dateRange.from} to={dateRange.to} onChange={setDateRange} />
        </FilterBar>

        <DataTable
          columns={columns}
          data={tableRows}
          totalsRow={totals}
          scrollLabel="Cash account statement"
        />
      </SectionPanel>
    </div>
  );
}
