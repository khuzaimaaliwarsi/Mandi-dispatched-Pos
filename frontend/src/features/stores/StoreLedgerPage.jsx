import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { erpService } from '@/services';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { EntityDetailsDialog } from '@/components/shared/EntityDetailsDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { todayKarachi } from '@/domain/dates';
import { formatPkr } from '@/lib/formatters';
import { buildStoreStatement, formatKg, kgUnits, kgString } from '@/domain/storeLedger.mjs';
import { ConfirmStoreBags } from './ConfirmStoreBags';
import { AddStoreDialog } from './AddStoreDialog';
import { PartyLedgerPage } from '@/features/parties/PartyLedgerPage';
import { usePrintableReport } from '@/hooks/usePrintableReport';

export function StoreLedgerDirectory() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [viewStore, setViewStore] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const { data: stores = [], isPending, isError, error, refetch } = useQuery({
    queryKey: ['stores', 'directory'], queryFn: () => erpService.stores.list()
  });
  const filtered = stores.filter(s => [s.name, s.location].some(v => String(v || '').toLowerCase().includes(search.toLowerCase().trim())));
  const total = filtered.reduce((n, s) => n + kgUnits(s.held_weight_kg), 0n);
  const sumField = key => kgString(filtered.reduce((n, s) => n + kgUnits(s[key]), 0n));
  const columns = [
    { accessorKey: 'name', header: 'Store', cell: ({ row }) => <Button onClick={() => navigate('/ledgers/stores/' + row.original.id)}>{row.original.name}</Button> },
    { accessorKey: 'location', header: 'Location', cell: ({ row }) => row.original.location || '—' },
    ...[['truck_numbers','Truck No'],['lot_numbers','Lot No'],['commodities','Commodity'],['varieties','Variety']].map(([key, header]) => ({
      accessorKey: key, header, cell: ({ row }) => key === 'truck_numbers' && row.original[key]
        ? <div className="whitespace-nowrap">{row.original[key].split(',').map(truck => <div key={truck.trim()}>{truck.trim()}</div>)}</div>
        : row.original[key] || '—'
    })),
    ...[['stock_in_bags','Bags In'],['truck_out_bags','Bags Out'],['available_bags','Bags Remaining']].map(([key, header]) => ({
      accessorKey: key, header, meta: { numeric: true }, cell: ({ row }) => row.original[key] == null ? 'Uncounted' : Number(row.original[key]).toLocaleString('en-PK')
    })),
    { accessorKey: 'held_trip_count', header: 'Held Trips', meta: { numeric: true } },
    { accessorKey: 'stock_in_kg', header: 'Stock In', meta: { numeric: true }, cell: ({ row }) => formatKg(row.original.stock_in_kg) },
    { accessorKey: 'truck_out_kg', header: 'Truck Out', meta: { numeric: true }, cell: ({ row }) => formatKg(row.original.truck_out_kg) },
    { accessorKey: 'held_weight_kg', header: 'Remaining Stock', meta: { numeric: true }, cell: ({ row }) => formatKg(row.original.held_weight_kg) },
    {
      accessorKey: 'balance_amount',
      header: 'Amount Balance',
      meta: { numeric: true },
      cell: ({ row }) => {
        const val = Number(row.original.balance_amount || 0);
        if (!row.original.party_id && val === 0) return <span className="text-[var(--erp-muted)]">0.00</span>;
        return <MoneyCell value={row.original.balance_amount || '0.00'} />;
      },
    },
    {
      id: 'action',
      header: 'Action',
      meta: { headerClassName: 'pl-6', cellClassName: 'pl-6' },
      cell: ({ row }) => (
        <Button
          size="sm"
          variant="primary"
          onClick={() => navigate('/ledgers/stores/' + row.original.id + '?tab=account')}
        >
          Ledger
        </Button>
      ),
    }
  ];
  const totalBalance = filtered.reduce((n, s) => n + Number(s.balance_amount || 0), 0);
  return <div>
    <PageHeader
      title="Store Ledger"
      description="Store stock balances, payable accounts, and individual stock statements."
      actions={
        <Button variant="primary" onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4" />
          <span>Add Store</span>
        </Button>
      }
    />
    <SectionPanel bodyClassName="p-0">
      <FilterBar><div className="flex-1"><Label htmlFor="store-ledger-search">Search store</Label>
        <Input id="store-ledger-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Store name or location" />
      </div></FilterBar>
      {isPending ? <LoadingState label="Loading stores..." /> : isError ?
        <div className="p-4" role="alert">{error?.message} <Button onClick={() => refetch()}>Retry</Button></div> :
        <DataTable columns={columns} data={filtered} getRowId={r => r.id}
          totalsRow={filtered.length ? { name: 'Total', stock_in_kg: formatKg(sumField('stock_in_kg')), truck_out_kg: formatKg(sumField('truck_out_kg')), held_weight_kg: formatKg(kgString(total)), balance_amount: formatPkr(totalBalance) } : null}
          emptyTitle="No stores found" scrollLabel="Store ledger directory" />}
    </SectionPanel>
    <EntityDetailsDialog entity={viewStore} onClose={() => setViewStore(null)} />
    <AddStoreDialog open={addOpen} onOpenChange={setAddOpen} />
  </div>;
}

export function StoreLedgerStatement() {
  const { storeId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [range, setRange] = useState({ from: '', to: todayKarachi() });
  const [enabling, setEnabling] = useState(false);
  const [activeTab, setActiveTab] = useState(() => (searchParams.get('tab') === 'account' ? 'account' : 'stock'));
  const valid = !range.from || !range.to || range.from <= range.to;
  const { data: stores = [], isPending: storePending, isError: storeError, error: storeErr } = useQuery({
    queryKey: ['stores', 'directory'], queryFn: () => erpService.stores.list()
  });
  const { data: movements = [], isPending, isError, error, refetch } = useQuery({
    queryKey: ['stores', storeId, 'ledger'], queryFn: () => erpService.stores.ledger(storeId), enabled: Boolean(storeId)
  });
  const store = stores.find(s => s.id === storeId);
  const statement = useMemo(() => valid ? buildStoreStatement(movements, range) : null, [movements, range, valid]);
  const printSpec = useMemo(() => {
    if (!store || !statement || isPending || isError) return null;
    return {
      title: store.name + ' — Store Ledger', sheetName: 'Store Ledger', description: 'Stock statement · KG',
      orientation: 'landscape', periodLabel: (range.from || 'All') + ' to ' + (range.to || 'All'),
      summaryItems: [{ label: 'Store', value: store.name }, { label: 'Location', value: store.location || '—' },
        { label: 'Closing stock', value: formatKg(statement.closing) }, { label: 'Closing bags', value: statement.bagClosing ?? 'Uncounted' }],
      headers: ['Date','Reference','Source Trip','Lot No','Commodity','Variety','Truck No','Bags In','Bags Out','Bags Remaining','In KG','Out KG','Balance KG'],
      rows: [['—','—','—','—','Opening balance','—','—',0,0,statement.bagOpening,0,0,Number(statement.opening)],
        ...statement.rows.map(r => [r.date,r.reference,r.source_trip_code,r.lot_number || '—',
          r.commodity,r.variety || '—',r.truck_registration || '—',r.in_bags,r.out_bags,r.bag_balance,Number(r.in_kg),Number(r.out_kg),Number(r.balance)])],
      totalsRow: ['Total','','','','Closing balance','','',statement.bagsIn,statement.bagsOut,statement.bagClosing,Number(statement.received),Number(statement.dispatched),Number(statement.closing)],
      numericColumns: [7,8,9,10,11,12], footnote: 'Stock movements in date and posting order. Quantities in KG.'
    };
  }, [store, statement, range, isPending, isError]);
  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);
  const columns = [
    { accessorKey: 'date', header: 'Date' },
    { accessorKey: 'reference', header: 'Reference' },
    { accessorKey: 'movement_type', header: 'Type', cell: ({ row }) => row.original.movement_type === 'STOCK_IN' ? 'Stock In' : 'Truck Out' },
    { accessorKey: 'source_trip_code', header: 'Source Trip' },
    { accessorKey: 'lot_number', header: 'Lot No', cell: ({ row }) => row.original.lot_number || '—' },
    { accessorKey: 'commodity', header: 'Commodity' },
    { accessorKey: 'variety', header: 'Variety', cell: ({ row }) => row.original.variety || '—' },
    { accessorKey: 'truck_registration', header: 'Truck No', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.truck_registration || '—'}</span> },
    { id: 'confirmBags', header: 'Receipt count', cell: ({ row }) => row.original.movement_type === 'STOCK_IN' && row.original.in_bags == null && row.original.receipt_id
      ? <ConfirmStoreBags storeId={storeId} receiptId={row.original.receipt_id} /> : '—' },
    ...[['in_bags','Bags In'],['out_bags','Bags Out'],['bag_balance','Bags Remaining']].map(([key, header]) => ({
      id: key, header, meta: { numeric: true }, cell: ({ row }) =>
        row.original.id === 'opening' && (key === 'in_bags' || key === 'out_bags')
          ? '—'
          : row.original[key] == null
            ? 'Uncounted'
            : Number(row.original[key]).toLocaleString('en-PK')
    })),
    ...[['in_kg','In KG'],['out_kg','Out KG'],['balance','Balance KG']].map(([key, header]) => ({
      id: key, header, meta: { numeric: true }, cell: ({ row }) => formatKg(row.original[key])
    }))
  ];
  if (storePending || isPending) return <LoadingState label="Loading store ledger..." />;
  if (storeError || isError) return <SectionPanel title="Store ledger unavailable"><p role="alert">{(storeErr || error)?.message}</p><Button onClick={() => refetch()}>Retry</Button></SectionPanel>;
  if (!store) return <SectionPanel title="Store not found"><Button onClick={() => navigate('/ledgers/stores')}>Back to stores</Button></SectionPanel>;
  const rows = statement
    ? [
        ...[...statement.rows].reverse(),
        { id: 'opening', date: '—', reference: '—', source_trip_code: 'Opening balance', movement_type: '', commodity: '—', in_kg: '0', out_kg: '0', balance: statement.opening, bag_balance: statement.bagOpening },
      ]
    : [];
  // Opening row has a separate label in the Type column.
  columns[2].cell = ({ row }) => row.original.id === 'opening' ? 'Balance forward' : row.original.movement_type === 'STOCK_IN' ? 'Stock In' : 'Truck Out';
  columns[3].cell = ({ row }) => row.original.id === 'opening' ? '—' : row.original.source_trip_code;
  return <div>
    <PageHeader title={store.name} description={'Store ledger · ' + (store.location || 'Stock statement')}
      actions={<>
        {activeTab === 'stock' && (
          <>
            <Button onClick={handleExportXlsx} disabled={!printSpec}>Excel (.xlsx)</Button>
            <Button onClick={handlePrint} disabled={!printSpec}>Print / PDF</Button>
          </>
        )}
        <Button onClick={() => navigate('/ledgers/stores')}>Back to stores</Button></>} />
    <div className="mb-3 flex items-center gap-2 border-b border-[var(--erp-border)] pb-2">
      <Button
        size="sm"
        variant={activeTab === 'stock' ? 'primary' : 'default'}
        onClick={() => setActiveTab('stock')}
      >
        Stock Statement
      </Button>
      <Button
        size="sm"
        variant={activeTab === 'account' ? 'primary' : 'default'}
        onClick={() => setActiveTab('account')}
      >
        Account &amp; Payments{Number(store.balance_amount || 0) !== 0 ? ` (${formatPkr(store.balance_amount)})` : ''}
      </Button>
    </div>
    {activeTab === 'stock' ? (
      <SectionPanel title="Stock statement" bodyClassName="p-0">
        <FilterBar><DateRangeFilter from={range.from} to={range.to} onChange={setRange} /></FilterBar>
        {valid && statement && <>
          <DataTable columns={columns} data={rows} getRowId={r => r.id} scrollLabel="Store stock statement"
            totalsRow={{ reference: 'Total', movement_type: 'Closing balance', in_kg: formatKg(statement.received),
              out_kg: formatKg(statement.dispatched), balance: formatKg(statement.closing) }} />
        </>}
      </SectionPanel>
    ) : store.party_id ? (
      <PartyLedgerPage partyId={store.party_id} embedded />
    ) : (
      <SectionPanel title="Account & Payments">
        <div className="space-y-3 text-[13px]">
          <p className="text-[var(--erp-muted)]">
            Enable the payable account for <strong>{store.name}</strong> to record rent, advances, payments, and opening balance.
          </p>
          <Button
            variant="primary"
            disabled={enabling}
            onClick={async () => {
              setEnabling(true);
              try {
                await erpService.stores.create({
                  name: store.name,
                  location: store.location || '',
                  ownerName: store.owner_name || '',
                  phone: store.phone || '',
                });
                await queryClient.invalidateQueries({ queryKey: ['stores'] });
                await queryClient.invalidateQueries({ queryKey: ['parties'] });
              } finally {
                setEnabling(false);
              }
            }}
          >
            {enabling ? 'Enabling...' : 'Enable Account'}
          </Button>
        </div>
      </SectionPanel>
    )}
  </div>;
}
