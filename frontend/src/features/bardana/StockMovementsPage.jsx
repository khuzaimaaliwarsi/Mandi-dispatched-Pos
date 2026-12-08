import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { SettlementDialog } from '@/features/parties/SettlementDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function StockMovementsPage() {
  const [dateRange, setDateRange] = useState({ from: '', to: todayKarachi() });
  const [itemId, setItemId] = useState('');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [settlementConfig, setSettlementConfig] = useState(null);

  const { data: items = [] } = useQuery({
    queryKey: ['inventory', 'itemsWithStock'],
    queryFn: () => erpService.inventory.listItemsWithStock(todayKarachi()),
  });

  const { data: movements = [], isLoading } = useQuery({
    queryKey: ['inventory', 'movements', itemId, kind, dateRange.from, dateRange.to, search],
    queryFn: () =>
      erpService.inventory.listMovements({
        itemId,
        kind,
        from: dateRange.from,
        to: dateRange.to,
        search,
      }),
  });

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'id',
      header: 'Movement Ref',
      cell: ({ row }) => row.original.displayRef || row.original.displayId || row.original.id,
    },
    { accessorKey: 'itemName', header: 'Item' },
    { accessorKey: 'kind', header: 'Type' },
    { accessorKey: 'qty', header: 'Qty', meta: { numeric: true } },
    {
      accessorKey: 'cost',
      header: 'Value (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.cost} />,
    },
    { accessorKey: 'party', header: 'Supplier / Party' },
    {
      accessorKey: 'refundDue',
      header: 'Refund Due',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.refundDue} />,
    },
    { accessorKey: 'narration', header: 'Narration' },
    { accessorKey: 'actor', header: 'Actor' },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) =>
        Number(row.original.refundDue) > 0.005 ? (
          <Button
            size="sm"
            variant="primary"
            onClick={() =>
              setSettlementConfig({
                direction: 'RECEIPT',
                scope: { type: 'SINGLE', sourceDocumentId: row.original.documentId, partyId: row.original.partyId },
                title: `Collect Supplier Refund — ${row.original.party}`,
                subtitle: `${row.original.displayRef || row.original.id} · ${row.original.itemName}`,
              })
            }
          >
            Collect Refund
          </Button>
        ) : (
          <span className="text-[var(--erp-muted)]">—</span>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Stock Out / Return History"
        description="Damage, breakage, expiry, stock tally adjustments, supplier returns, and equal-value exchanges."
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter
            from={dateRange.from}
            to={dateRange.to}
            onChange={setDateRange}
            showPresets={false}
          />
          <div className="w-[180px]">
            <Label htmlFor="sm-item">Item</Label>
            <Select id="sm-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">All items</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[180px]">
            <Label htmlFor="sm-kind">Movement Type</Label>
            <Select id="sm-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All types</option>
              <option value="Damage">Damage</option>
              <option value="Breakage">Breakage</option>
              <option value="Expiry">Expiry</option>
              <option value="Tally Loss">Tally Loss</option>
              <option value="Tally Gain">Tally Gain</option>
              <option value="Supplier Return">Supplier Return</option>
              <option value="Equal-Value Exchange">Equal-Value Exchange</option>
            </Select>
          </div>
          <div className="flex-1 min-w-[180px]">
            <Label htmlFor="sm-search">Search</Label>
            <Input
              id="sm-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ref, party, narration..."
            />
          </div>
        </FilterBar>

        {isLoading ? (
          <div className="p-6 text-center text-[12px] text-[var(--erp-muted)]">
            Loading stock movements...
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={movements}
            emptyTitle="No stock out or return movements recorded"
            emptyDescription="Use Stock Out, Return / Refund, or Tally from Bardana Inventory to record movements."
            scrollLabel="Stock movements"
          />
        )}
      </SectionPanel>

      <SettlementDialog
        open={Boolean(settlementConfig)}
        onOpenChange={(o) => !o && setSettlementConfig(null)}
        {...settlementConfig}
      />
    </div>
  );
}
