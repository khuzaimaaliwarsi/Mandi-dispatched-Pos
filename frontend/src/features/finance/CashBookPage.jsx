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
import { LoadingState } from '@/components/shared/LoadingState';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';
import { Button } from '@/components/ui/button';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

export function CashBookPage() {
  const [dateRange, setDateRange] = useState({ from: '', to: todayKarachi() });
  const [accountKey, setAccountKey] = useState('');
  const [stream, setStream] = useState('');

  const { data: accounts = [] } = useQuery({
    queryKey: ['finance', 'cashBankDetails'],
    queryFn: () => erpService.finance.listCashBankDetails(todayKarachi()),
  });

  const { data: cashBook, isLoading, error } = useQuery({
    queryKey: ['finance', 'cashBook', dateRange.from, dateRange.to, accountKey, stream],
    queryFn: () =>
      erpService.finance.getCashBook({
        from: dateRange.from,
        to: dateRange.to,
        accountKey,
        stream,
      }),
  });

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'ref',
      header: 'Voucher / Ref',
      cell: ({ row }) => row.original.displayRef || row.original.ref,
    },
    { accessorKey: 'account', header: 'Cash / Bank' },
    { accessorKey: 'stream', header: 'Type' },
    { accessorKey: 'party', header: 'Party' },
    { accessorKey: 'desc', header: 'Description' },
    {
      accessorKey: 'debit',
      header: 'Inflow (Dr)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.debit} />,
    },
    {
      accessorKey: 'credit',
      header: 'Outflow (Cr)',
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

  const tableRows = cashBook
    ? [
        {
          id: 'CB-OPEN',
          date: '—',
          ref: '—',
          account: '—',
          stream: 'Opening',
          party: '—',
          desc: 'Period opening balance',
          debit: '0.00',
          credit: '0.00',
          running: cashBook.opening,
        },
        ...cashBook.rows,
      ]
    : [];

  const totals = cashBook
    ? {
        date: 'Total',
        desc: 'Closing liquidity balance (all movements)',
        debit: formatPkr(cashBook.totalIn),
        credit: formatPkr(cashBook.totalOut),
        running: formatPkr(cashBook.closing),
      }
    : null;

  const printSpec = useMemo(() => {
    if (!cashBook) return null;
    const acctLabel = accountKey
      ? accounts.find((a) => a.accountKey === accountKey)?.label || accountKey
      : '';
    return {
      title: 'Cash Book',
      sheetName: 'Cash Book',
      exportFilename: 'cash-book.xlsx',
      description:
        'Chronological cash and bank inflows, outflows, transfers, and running balances · PKR',
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      filters: [
        { label: 'Account', value: acctLabel },
        { label: 'Stream', value: stream },
      ],
      headers: [
        'Date',
        'Voucher / Ref',
        'Cash / Bank',
        'Type',
        'Party',
        'Description',
        'Inflow (Dr)',
        'Outflow (Cr)',
        'Running Balance',
      ],
      rows: tableRows.map((r) => [
        r.date,
        r.displayRef || r.ref,
        r.account,
        r.stream,
        r.party,
        r.desc,
        Number(r.debit || 0),
        Number(r.credit || 0),
        Number(r.running || 0),
      ]),
      totalsRow: [
        'Total',
        '',
        '',
        '',
        '',
        'Closing liquidity balance (all movements)',
        Number(cashBook.totalIn || 0),
        Number(cashBook.totalOut || 0),
        Number(cashBook.closing || 0),
      ],
      numericColumns: [6, 7, 8],
      moneyColumns: [6, 7, 8],
      footnote:
        'Only posted cash/bank entries are included. Movement filters limit displayed rows and inflow/outflow totals; running and closing balances include all movements for the selected account scope.',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cashBook, accounts, accountKey, stream, dateRange.from, dateRange.to]);

  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);

  if (error) throw error;

  return (
    <div>
      <PageHeader
        title="Cash Book"
        description="Chronological cash and bank inflows, outflows, transfers, and running balances · PKR"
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
          </div>
        }
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter from={dateRange.from} to={dateRange.to} onChange={setDateRange} />
          <div className="w-[190px]">
            <Label htmlFor="cb-account">Account</Label>
            <Select
              id="cb-account"
              value={accountKey}
              onChange={(e) => setAccountKey(e.target.value)}
            >
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.accountKey} value={a.accountKey}>
                  {a.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[160px]">
            <Label htmlFor="cb-stream">Movement Type</Label>
            <Select id="cb-stream" value={stream} onChange={(e) => setStream(e.target.value)}>
              <option value="">All types</option>
              <option value="Trips">Trips</option>
              <option value="Inventory">Inventory</option>
              <option value="Business">Business Expense</option>
              <option value="Transfer">Transfer</option>
              <option value="Opening">Opening</option>
              <option value="Settlement">Settlement</option>
              <option value="Journal">Journal</option>
              <option value="Other">Other</option>
            </Select>
          </div>
        </FilterBar>

        {stream && (
          <p className="px-3 py-2 text-xs">Movement filter limits rows and flow totals; running and closing balances include all movements.</p>
        )}
        {isLoading ? (
          <LoadingState label="Loading Cash Book..." />
        ) : (
          <DataTable
            columns={columns}
            data={tableRows}
            totalsRow={totals}
            scrollLabel="Cash Book"
          />
        )}
      </SectionPanel>
    </div>
  );
}
