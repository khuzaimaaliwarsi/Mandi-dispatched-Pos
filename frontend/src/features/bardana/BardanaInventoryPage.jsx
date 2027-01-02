import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { sumBy, toFixed2 } from '@/domain/money';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { OpeningStockDialog } from './OpeningStockDialog';
import { StockOutDialog } from './StockOutDialog';
import { StockTallyDialog } from './StockTallyDialog';
import { SupplierReturnDialog } from './SupplierReturnDialog';
import { EditBardanaItemDialog } from './EditBardanaItemDialog';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

export function BardanaInventoryPage() {
  const navigate = useNavigate();
  const [itemFilter, setItemFilter] = useState('');
  const [search, setSearch] = useState('');
  const [openingOpen, setOpeningOpen] = useState(false);
  const [stockOutItem, setStockOutItem] = useState(null);
  const [tallyItem, setTallyItem] = useState(null);
  const [returnItem, setReturnItem] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const [batchesItem, setBatchesItem] = useState(null);
  const [movementsItem, setMovementsItem] = useState(null);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['inventory', 'itemsWithStock'],
    queryFn: () => erpService.inventory.listItemsWithStock(todayKarachi()),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (itemFilter && it.id !== itemFilter) return false;
      if (q && !`${it.name} ${it.policy} ${it.capacity}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, itemFilter, search]);

  const totals = useMemo(() => {
    const totalQty = filtered.reduce((s, it) => s + (it.availableQty || 0), 0);
    const totalVal = toFixed2(sumBy(filtered, (it) => it.warehouseValue));
    return {
      name: 'Total',
      availableQty: totalQty,
      warehouseValue: formatPkr(totalVal),
    };
  }, [filtered]);

  const columns = [
    { accessorKey: 'name', header: 'Bardana Item' },
    {
      accessorKey: 'capacity',
      header: 'Capacity (KG)',
      meta: { numeric: true },
      cell: ({ row }) => (row.original.capacity ? `${row.original.capacity} KG` : '—'),
    },
    { accessorKey: 'policy', header: 'Policy' },
    {
      accessorKey: 'availableQty',
      header: 'Available (pcs)',
      meta: { numeric: true },
    },
    {
      accessorKey: 'avgCost',
      header: 'Avg Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.avgCost} />,
    },
    {
      accessorKey: 'nextUnitCost',
      header: 'Next FIFO/FEFO Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.nextUnitCost} />,
    },
    {
      accessorKey: 'retailPrice',
      header: 'Retail Price',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.retailPrice} />,
    },
    {
      accessorKey: 'wholesalePrice',
      header: 'Wholesale Price',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.wholesalePrice} />,
    },
    {
      accessorKey: 'warehouseValue',
      header: 'Stock Value',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.warehouseValue} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => {
        const it = row.original;
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <Button
              size="sm"
              variant="primary"
              onClick={() => navigate(`/bardana/purchases?itemId=${encodeURIComponent(it.id)}`)}
            >
              Purchase
            </Button>
            <Button size="sm" onClick={() => setStockOutItem(it)}>
              Stock Out
            </Button>
            <Button size="sm" onClick={() => setReturnItem(it)}>
              Return / Refund
            </Button>
            <Button size="sm" onClick={() => setTallyItem(it)}>
              Tally
            </Button>
            <Button size="sm" onClick={() => setEditItem(it)}>
              Edit
            </Button>
            <Button size="sm" onClick={() => setBatchesItem(it)}>
              View Batches
            </Button>
            <Button size="sm" onClick={() => setMovementsItem(it)}>
              History
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        title="Bardana Inventory"
        description="Unified opening and current warehouse stock levels, lot costing, and item actions."
        actions={
          <>
            <Button variant="default" onClick={() => setOpeningOpen(true)}>
              <Plus className="h-4 w-4" />
              <span>Add Opening Stock</span>
            </Button>
            <Button variant="primary" onClick={() => navigate('/bardana/purchases')}>
              <Plus className="h-4 w-4" />
              <span>Add New Stock</span>
            </Button>
          </>
        }
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <div className="w-[220px]">
            <Label htmlFor="inv-item-filter">Item</Label>
            <Select
              id="inv-item-filter"
              value={itemFilter}
              onChange={(e) => setItemFilter(e.target.value)}
            >
              <option value="">All items</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex-1 min-w-[200px]">
            <Label htmlFor="inv-search">Search</Label>
            <Input
              id="inv-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item name, policy..."
            />
          </div>
        </FilterBar>

        {isLoading ? (
          <LoadingState label="Loading Bardana inventory..." />
        ) : (
          <DataTable
            columns={columns}
            data={filtered}
            totalsRow={filtered.length ? totals : null}
            emptyTitle="No Bardana items in inventory"
            emptyDescription="Add opening stock or record a stock purchase to begin."
            scrollLabel="Bardana inventory"
          />
        )}
      </SectionPanel>

      <OpeningStockDialog items={items} open={openingOpen} onOpenChange={setOpeningOpen} />
      <StockOutDialog
        item={stockOutItem}
        open={Boolean(stockOutItem)}
        onOpenChange={(o) => !o && setStockOutItem(null)}
      />
      <StockTallyDialog
        key={tallyItem?.id || 'tally'}
        item={tallyItem}
        open={Boolean(tallyItem)}
        onOpenChange={(o) => !o && setTallyItem(null)}
      />
      <SupplierReturnDialog
        key={returnItem?.id || 'ret'}
        item={returnItem}
        open={Boolean(returnItem)}
        onOpenChange={(o) => !o && setReturnItem(null)}
      />
      <EditBardanaItemDialog
        key={editItem?.id || 'edit'}
        item={editItem}
        open={Boolean(editItem)}
        onOpenChange={(o) => !o && setEditItem(null)}
      />
      <StockBatchesDialog
        item={batchesItem}
        open={Boolean(batchesItem)}
        onOpenChange={(o) => !o && setBatchesItem(null)}
      />
      <ItemMovementsDialog
        item={movementsItem}
        open={Boolean(movementsItem)}
        onOpenChange={(o) => !o && setMovementsItem(null)}
      />
    </div>
  );
}

function StockBatchesDialog({ item, open, onOpenChange }) {
  const asOfDate = todayKarachi();
  const { data: lotsMap, isPending, isError, error, refetch } = useQuery({
    queryKey: ['inventory', 'warehouseLots', item?.id, asOfDate],
    queryFn: () => erpService.inventory.listWarehouseLotsMap({ asOfDate, itemId: item.id }),
    enabled: Boolean(open && item?.id),
    refetchOnMount: 'always',
  });
  if (!open || !item) return null;
  const lots = lotsMap?.[item.id]?.lots || [];
  const totalRem = lots.reduce((s, l) => s + Number(l.remainingQty || 0), 0);
  const totalVal = toFixed2(sumBy(lots, (l) => l.remainingValue || 0));

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    { accessorKey: 'sourceType', header: 'Source' },
    {
      accessorKey: 'sourceRef',
      header: 'Ref',
      cell: ({ row }) => row.original.displayRef || row.original.sourceRef,
    },
    { accessorKey: 'supplier', header: 'Party / Source' },
    {
      accessorKey: 'batch',
      header: 'Batch',
      cell: ({ row }) => row.original.batch || '—',
    },
    {
      accessorKey: 'expiry',
      header: 'Expiry',
      cell: ({ row }) => row.original.expiry || '—',
    },
    { accessorKey: 'originalQty', header: 'Original Qty', meta: { numeric: true } },
    { accessorKey: 'remainingQty', header: 'Remaining Qty', meta: { numeric: true } },
    {
      accessorKey: 'rate',
      header: 'Purchase Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.rate} />,
    },
    {
      accessorKey: 'remainingValue',
      header: 'Remaining Value',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.remainingValue} />,
    },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Stock Batches — ${item.name}`}
      subtitle={`Policy: ${item.policy || 'FIFO'} · Avg Cost: Rs. ${formatPkr(item.avgCost)} · Next ${item.policy || 'FIFO'} Cost: Rs. ${formatPkr(item.nextUnitCost)}`}
      className="max-w-[920px]"
    >
      {isPending ? <LoadingState label="Loading stock batches..." /> : isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>Unable to load stock batches: {error?.message || 'Request failed.'}</p>
          <Button size="sm" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : (
      <DataTable
        columns={columns}
        data={lots}
        totalsRow={
          lots.length
            ? { date: 'Total', remainingQty: totalRem, remainingValue: formatPkr(totalVal) }
            : null
        }
        emptyTitle="No active stock batches"
        scrollLabel="Stock batches"
      />
      )}
    </Dialog>
  );
}

function ItemMovementsDialog({ item, open, onOpenChange }) {
  const { data: newestFirst = [], isPending, isError, error, refetch } = useQuery({
    queryKey: ['inventory', 'itemMovements', item?.id],
    queryFn: async () => {
      const result = await erpService.inventory.getItemMovementHistory(item.id);
      const fields = ['qtyIn', 'qtyOut', 'netQty', 'value', 'runningQty', 'runningValue'];
      if (!Array.isArray(result) || result.some(r => fields.some(f => r[f] == null || r[f] === '' || !Number.isFinite(Number(r[f]))))) {
        throw new Error('Incomplete stock history response. Check the backend version.');
      }
      return result;
    },
    enabled: Boolean(open && item?.id),
    refetchOnMount: 'always',
  });

  if (!open || !item) return null;

  const rows = [...newestFirst].reverse(); // API newest-first; show chronological running balances.
  const closing = rows[rows.length - 1];
  const totalIn = rows.reduce((s, r) => s + Number(r.qtyIn), 0);
  const totalOut = rows.reduce((s, r) => s + Number(r.qtyOut), 0);

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'ref',
      header: 'Reference',
      cell: ({ row }) => row.original.displayRef || row.original.ref,
    },
    { accessorKey: 'movementType', header: 'Movement Type' },
    {
      accessorKey: 'qtyIn',
      header: 'Qty In',
      meta: { numeric: true },
      cell: ({ row }) => (row.original.qtyIn > 0 ? row.original.qtyIn : '—'),
    },
    {
      accessorKey: 'qtyOut',
      header: 'Qty Out',
      meta: { numeric: true },
      cell: ({ row }) => (row.original.qtyOut > 0 ? row.original.qtyOut : '—'),
    },
    {
      accessorKey: 'netQty',
      header: 'Net',
      meta: { numeric: true },
      cell: ({ row }) =>
        row.original.netQty > 0
          ? `+${row.original.netQty}`
          : row.original.netQty < 0
            ? String(row.original.netQty)
            : '0',
    },
    {
      accessorKey: 'unitCost',
      header: 'Unit Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.unitCost} />,
    },
    {
      accessorKey: 'value',
      header: 'Value (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.value} />,
    },
    { accessorKey: 'runningQty', header: 'Running Qty', meta: { numeric: true } },
    {
      accessorKey: 'runningValue',
      header: 'Running Value',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.runningValue} />,
    },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Stock Movement History — ${item.name}`}
      subtitle={`Policy: ${item.policy || 'FIFO'} · All posted warehouse movements (oldest first)`}
      className="max-w-[980px]"
    >
      {isPending ? (
        <LoadingState label="Loading movement history..." />
      ) : isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>Unable to load movement history: {error?.message || 'Request failed.'}</p>
          <Button size="sm" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          totalsRow={
            rows.length
              ? {
                  date: 'Total',
                  qtyIn: totalIn,
                  qtyOut: totalOut,
                  netQty: totalIn - totalOut,
                  value: formatPkr(closing.runningValue),
                  runningQty: closing.runningQty,
                  runningValue: formatPkr(closing.runningValue),
                }
              : null
          }
          emptyTitle="No stock movements recorded for this item"
          scrollLabel="Item movement history"
        />
      )}
      <p className="mt-2 text-xs text-[var(--erp-muted)]">Balances represent warehouse stock only. Consumption at a trip site does not deduct warehouse stock a second time.</p>
    </Dialog>
  );
}
