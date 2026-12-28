import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Eye } from 'lucide-react';
import { erpService } from '@/services';
import { LEDGER_ROLES } from '@/app/navigation';
import { todayKarachi } from '@/domain/dates';
import { sub, sumBy, toFixed2 } from '@/domain/money';
import { formatOutstandingLabel, getBilledColumnLabel } from '@/domain/parties';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { EntityDetailsDialog, getEntityRoleTooltip } from '@/components/shared/EntityDetailsDialog';
import { PartyProfileDialog } from './PartyProfileDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

export function PartyDirectoryPage() {
  const { role: roleSlug } = useParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [balanceSide, setBalanceSide] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [viewEntity, setViewEntity] = useState(null);

  const roleMeta = LEDGER_ROLES.find((r) => r.slug === roleSlug) || null;
  const internalRole = roleMeta?.internalType || '';
  const pageTitle = roleMeta ? `${roleMeta.label} Ledger` : 'All Party Ledgers';

  const { data: parties = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['parties', 'directory', internalRole, search, balanceSide],
    queryFn: () =>
      erpService.parties.listWithBalances({
        role: internalRole,
        search,
        balanceSide,
        asOfDate: todayKarachi(),
      }),
  });

  const totals = useMemo(() => {
    const opening = sumBy(parties, (p) => p.openingBalance);
    const grossBilled = sumBy(parties, (p) => p.grossBilled);
    const returnsTotal = sumBy(parties, (p) => p.returnsTotal);
    const billed = sumBy(parties, (p) => p.totalBilled);
    const paid = sumBy(parties, (p) => p.totalPaid);
    const grossRec = sumBy(parties, (p) => p.grossReceived);
    const refundPaid = sumBy(parties, (p) => p.refundPaid);
    const received = sumBy(parties, (p) => p.totalReceived);
    const rec = sumBy(parties, (p) => p.receivable);
    const pay = sumBy(parties, (p) => p.payable);
    return {
      name: 'Total',
      openingLabel: formatOutstandingLabel(opening),
      grossBilled: formatPkr(toFixed2(grossBilled)),
      returnsTotal: formatPkr(toFixed2(returnsTotal)),
      totalBilled: formatPkr(toFixed2(billed)),
      totalPaid: formatPkr(toFixed2(paid)),
      grossReceived: formatPkr(toFixed2(grossRec)),
      refundPaid: formatPkr(toFixed2(refundPaid)),
      totalReceived: formatPkr(toFixed2(received)),
      receivable: formatPkr(toFixed2(rec)),
      payable: formatPkr(toFixed2(pay)),
      outstandingLabel: formatOutstandingLabel(sub(rec, pay)),
      rawTotals: {
        grossBilled: Number(toFixed2(grossBilled)),
        returnsTotal: Number(toFixed2(returnsTotal)),
        totalBilled: Number(toFixed2(billed)),
        totalPaid: Number(toFixed2(paid)),
        grossReceived: Number(toFixed2(grossRec)),
        refundPaid: Number(toFixed2(refundPaid)),
        totalReceived: Number(toFixed2(received)),
        receivable: Number(toFixed2(rec)),
        payable: Number(toFixed2(pay)),
      },
    };
  }, [parties]);

  const grossHeader = getBilledColumnLabel(internalRole, 'Gross');
  const billedHeader = getBilledColumnLabel(internalRole, 'Net');

  const printSpec = useMemo(() => {
    if (isLoading || isError) return null;
    const headers = [
      'Name / Business',
      ...(internalRole ? [] : ['Role']),
      'Address',
      'Phone',
      'Opening Balance',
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
    const rows = parties.map((p) => {
      const roleName = LEDGER_ROLES.find((r) => r.internalType === p.type)?.label || p.type;
      return [
        p.business ? `${p.name} (${p.business})` : p.name,
        ...(internalRole ? [] : [roleName]),
        p.address || '—',
        p.phone || '—',
        p.openingLabel,
        Number(p.grossBilled || 0),
        Number(p.returnsTotal || 0),
        Number(p.totalBilled || 0),
        Number(p.totalPaid || 0),
        Number(p.grossReceived || 0),
        Number(p.refundPaid || 0),
        Number(p.totalReceived || 0),
        Number(p.receivable || 0),
        Number(p.payable || 0),
        p.outstandingLabel,
      ];
    });
    const totalsArr = [
      'Total',
      ...(internalRole ? [] : ['']),
      '',
      '',
      totals.openingLabel,
      totals.rawTotals.grossBilled,
      totals.rawTotals.returnsTotal,
      totals.rawTotals.totalBilled,
      totals.rawTotals.totalPaid,
      totals.rawTotals.grossReceived,
      totals.rawTotals.refundPaid,
      totals.rawTotals.totalReceived,
      totals.rawTotals.receivable,
      totals.rawTotals.payable,
      totals.outstandingLabel,
    ];
    const startNum = internalRole ? 3 : 4;
    const numericCols = Array.from({ length: 11 }, (_, i) => startNum + i);
    const moneyCols = Array.from({ length: 9 }, (_, i) => startNum + 1 + i);
    return {
      title: pageTitle,
      sheetName: pageTitle,
      exportFilename: `${pageTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.xlsx`,
      description:
        'Party account directory, billed totals, settlements, and outstanding balances · PKR',
      orientation: 'landscape',
      periodLabel: `As of ${todayKarachi()} · PKR`,
      filters: [
        { label: 'Role', value: roleMeta ? roleMeta.label : '' },
        { label: 'Balance Side', value: balanceSide },
        { label: 'Search', value: search },
      ],
      headers,
      rows,
      totalsRow: parties.length ? totalsArr : null,
      numericColumns: numericCols,
      moneyColumns: moneyCols,
      printSections: [
        {
          title: 'Section 1 of 2 — Party Profile, Opening & Billed Summary',
          columns: Array.from({ length: startNum + 4 }, (_, i) => i),
        },
        {
          title: 'Section 2 of 2 — Settlements & Outstanding Balances',
          columns: [
            0,
            startNum + 4,
            startNum + 5,
            startNum + 6,
            startNum + 7,
            startNum + 8,
            startNum + 9,
            startNum + 10,
          ],
        },
      ],
      footnote:
        'Summary of all party accounts and balances reconciling with canonical ledgers and control accounts.',
    };
  }, [
    isLoading,
    isError,
    parties,
    totals,
    internalRole,
    grossHeader,
    billedHeader,
    pageTitle,
    roleMeta,
    balanceSide,
    search,
  ]);

  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);

  const columns = [
    {
      accessorKey: 'name',
      header: 'Name / Business',
      cell: ({ row }) => (
        <div>
          <Link
            to={`/ledgers/party/${row.original.id}`}
            className="font-medium text-[var(--erp-primary)] underline-offset-2 hover:underline focus-visible:underline"
            aria-label={`Open ${row.original.name} ledger`}
          >{row.original.name}</Link>
          {row.original.business && (
            <div className="text-[11px] text-[var(--erp-muted)]">{row.original.business}</div>
          )}
        </div>
      ),
    },
    ...(internalRole
      ? []
      : [
          {
            accessorKey: 'type',
            header: 'Role',
            cell: ({ row }) => {
              const mapped = LEDGER_ROLES.find((r) => r.internalType === row.original.type);
              return mapped ? mapped.label : row.original.type;
            },
          },
        ]),
    {
      accessorKey: 'address',
      header: 'Address',
      cell: ({ row }) => row.original.address || '—',
    },
    {
      accessorKey: 'phone',
      header: 'Phone',
      meta: { nowrap: true },
      cell: ({ row }) => row.original.phone || '—',
    },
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
    },
    {
      id: 'actions',
      header: 'Action',
      cell: ({ row }) => (
        <Button
          size="sm"
          variant="primary"
          onClick={() => navigate(`/ledgers/party/${row.original.id}`)}
        >
          Ledger
        </Button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={pageTitle}
        description="Search party accounts, inspect balances, and open full running statements."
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
            <Button variant="primary" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              <span>Add {roleMeta ? roleMeta.label : 'Party'}</span>
            </Button>
          </div>
        }
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <div className="w-[180px]">
            <Label htmlFor="pd-side">Balance Side</Label>
            <Select
              id="pd-side"
              value={balanceSide}
              onChange={(e) => setBalanceSide(e.target.value)}
            >
              <option value="">All balances</option>
              <option value="receivable">Receivable</option>
              <option value="payable">Payable</option>
              <option value="balanced">Balanced (0.00)</option>
            </Select>
          </div>
          <div className="flex-1 min-w-[220px]">
            <Label htmlFor="pd-search">Search</Label>
            <Input
              id="pd-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Party name, business, phone, city..."
            />
          </div>
        </FilterBar>

        {isError ? (
          <div className="p-4 text-red-700">Unable to verify party balances: {error?.message || 'Request failed'} <Button onClick={() => refetch()}>Retry</Button></div>
        ) : isLoading ? (
          <LoadingState label="Loading party directory..." />
        ) : (
          <DataTable
            columns={columns}
            data={parties}
            totalsRow={parties.length ? totals : null}
            emptyTitle="No matching party accounts"
            emptyDescription="Add a party account or clear your filters."
            scrollLabel="Party directory"
          />
        )}
      </SectionPanel>

      <PartyProfileDialog
        key={internalRole || 'all'}
        defaultRole={internalRole || 'Supplier'}
        open={addOpen}
        onOpenChange={setAddOpen}
      />
      <EntityDetailsDialog entity={viewEntity} onClose={() => setViewEntity(null)} />
    </div>
  );
}
