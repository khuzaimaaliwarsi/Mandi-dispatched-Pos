import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { formatPkr } from '@/lib/formatters';
import { ReportPageShell } from './ReportPageShell';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export function BardanaStockReportPage() {
  const today = todayKarachi();
  const [dateRange, setDateRange] = useState({ from: today, to: today });
  const [itemId, setItemId] = useState('');
  const [search, setSearch] = useState('');

  const { data: items = [] } = useQuery({
    queryKey: ['inventory', 'items'],
    queryFn: () => erpService.inventory.listItems(),
  });

  const { data: report, isLoading } = useQuery({
    queryKey: ['reports', 'bardanaStock', dateRange.from, dateRange.to, itemId, search],
    queryFn: () =>
      erpService.reports.bardanaStock({
        from: dateRange.from,
        to: dateRange.to,
        itemId,
        search,
      }),
  });

  const columns = useMemo(
    () => [
      { accessorKey: 'name', header: 'Bardana Item' },
      {
        accessorKey: 'openingQty',
        header: 'Opening Qty / Value',
        meta: { numeric: true },
        cell: ({ row }) =>
          `${row.original.openingQty} / Rs. ${formatPkr(row.original.openingValue)}`,
      },
      {
        accessorKey: 'purchasedQty',
        header: 'Purchased Qty',
        meta: { numeric: true },
      },
      {
        accessorKey: 'avgPurchaseRate',
        header: 'Avg Purchase Rate',
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.avgPurchaseRate ? <MoneyCell value={row.original.avgPurchaseRate} /> : '—',
      },
      {
        accessorKey: 'purchaseValue',
        header: 'Purchase Value',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.purchaseValue} />,
      },
      {
        accessorKey: 'soldQty',
        header: 'Sold Qty (Net)',
        meta: { numeric: true },
      },
      {
        accessorKey: 'avgSaleRate',
        header: 'Avg Sale Rate',
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.avgSaleRate ? <MoneyCell value={row.original.avgSaleRate} /> : '—',
      },
      {
        accessorKey: 'netSaleValue',
        header: 'Net Sale Value',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.netSaleValue} />,
      },
      {
        accessorKey: 'cogs',
        header: 'Cost of Sales',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.cogs} />,
      },
      {
        accessorKey: 'profit',
        header: 'Profit / Loss',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.profit} />,
      },
      {
        accessorKey: 'tripUsedQty',
        header: 'Trip Used Qty',
        meta: { numeric: true },
      },
      {
        accessorKey: 'tripUsedCost',
        header: 'Trip Usage Cost',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.tripUsedCost} />,
      },
      {
        accessorKey: 'supplierReturnQty',
        header: 'Supplier Return Qty',
        meta: { numeric: true },
      },
      {
        accessorKey: 'damageQty',
        header: 'Damage Qty',
        meta: { numeric: true },
      },
      {
        accessorKey: 'damageValue',
        header: 'Damage / Loss Value',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.damageValue} />,
      },
      {
        accessorKey: 'gainQty',
        header: 'Gain Qty',
        meta: { numeric: true },
      },
      {
        accessorKey: 'gainValue',
        header: 'Gain Value',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.gainValue} />,
      },
      {
        accessorKey: 'totalStockInQty',
        header: 'Net Stock In',
        meta: { numeric: true },
      },
      {
        accessorKey: 'totalStockOutQty',
        header: 'Net Stock Out',
        meta: { numeric: true },
      },
      {
        accessorKey: 'availableQty',
        header: 'Closing Qty',
        meta: { numeric: true },
      },
      {
        accessorKey: 'stockValue',
        header: 'Stock Value',
        meta: { numeric: true },
        cell: ({ row }) => <MoneyCell value={row.original.stockValue} />,
      },
    ],
    []
  );

  const totalsRow = report
    ? {
        name: 'Total',
        openingQty: report.totals.openingQty,
        openingValue: formatPkr(report.totals.openingValue),
        purchasedQty: report.totals.purchasedQty,
        purchaseValue: formatPkr(report.totals.purchaseValue),
        soldQty: report.totals.soldQty,
        netSaleValue: formatPkr(report.totals.netSaleValue),
        cogs: formatPkr(report.totals.cogs),
        profit: formatPkr(report.totals.profit),
        tripUsedQty: report.totals.tripUsedQty,
        tripUsedCost: formatPkr(report.totals.tripUsedCost),
        supplierReturnQty: report.totals.supplierReturnQty,
        damageQty: report.totals.damageQty,
        damageValue: formatPkr(report.totals.damageValue),
        gainQty: report.totals.gainQty,
        gainValue: formatPkr(report.totals.gainValue),
        totalStockInQty: report.totals.totalStockInQty,
        totalStockOutQty: report.totals.totalStockOutQty,
        availableQty: report.totals.availableQty,
        stockValue: formatPkr(report.totals.stockValue),
      }
    : null;

  const stockDataset = useMemo(() => {
    if (!report) return null;
    const headers = [
      'Bardana Item',
      'Opening Qty',
      'Opening Value',
      'Purchased Qty',
      'Avg Purchase Rate',
      'Purchase Value',
      'Sold Qty (Net)',
      'Avg Sale Rate',
      'Net Sale Value',
      'Cost of Sales',
      'Profit / Loss',
      'Trip Used Qty',
      'Trip Usage Cost',
      'Supplier Return Qty',
      'Damage Qty',
      'Damage / Loss Value',
      'Gain Qty',
      'Gain Value',
      'Net Stock In',
      'Net Stock Out',
      'Closing Qty',
      'Stock Value',
    ];
    const rows = report.rows.map((r) => [
      r.name,
      Number(r.openingQty || 0),
      Number(r.openingValue || 0),
      Number(r.purchasedQty || 0),
      r.avgPurchaseRate ? Number(r.avgPurchaseRate) : '—',
      Number(r.purchaseValue || 0),
      Number(r.soldQty || 0),
      r.avgSaleRate ? Number(r.avgSaleRate) : '—',
      Number(r.netSaleValue || 0),
      Number(r.cogs || 0),
      Number(r.profit || 0),
      Number(r.tripUsedQty || 0),
      Number(r.tripUsedCost || 0),
      Number(r.supplierReturnQty || 0),
      Number(r.damageQty || 0),
      Number(r.damageValue || 0),
      Number(r.gainQty || 0),
      Number(r.gainValue || 0),
      Number(r.totalStockInQty || 0),
      Number(r.totalStockOutQty || 0),
      Number(r.availableQty || 0),
      Number(r.stockValue || 0),
    ]);
    const totals = [
      'Total',
      Number(report.totals.openingQty || 0),
      Number(report.totals.openingValue || 0),
      Number(report.totals.purchasedQty || 0),
      '',
      Number(report.totals.purchaseValue || 0),
      Number(report.totals.soldQty || 0),
      '',
      Number(report.totals.netSaleValue || 0),
      Number(report.totals.cogs || 0),
      Number(report.totals.profit || 0),
      Number(report.totals.tripUsedQty || 0),
      Number(report.totals.tripUsedCost || 0),
      Number(report.totals.supplierReturnQty || 0),
      Number(report.totals.damageQty || 0),
      Number(report.totals.damageValue || 0),
      Number(report.totals.gainQty || 0),
      Number(report.totals.gainValue || 0),
      Number(report.totals.totalStockInQty || 0),
      Number(report.totals.totalStockOutQty || 0),
      Number(report.totals.availableQty || 0),
      Number(report.totals.stockValue || 0),
    ];
    return { headers, rows, totals };
  }, [report]);

  const printSpec = useMemo(() => {
    if (!stockDataset) return null;
    const itemLabel = itemId ? items.find((i) => i.id === itemId)?.name || itemId : '';
    return {
      title: 'Bardana Stock Report',
      sheetName: 'Bardana Stock',
      exportFilename: 'bardana-stock-report.xlsx',
      description: 'Item-wise opening, purchases, net sales, COGS, trip usage, and stock · PKR',
      orientation: 'landscape',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      filters: [
        { label: 'Item', value: itemLabel },
        { label: 'Search', value: search },
      ],
      headers: stockDataset.headers,
      rows: stockDataset.rows,
      totalsRow: stockDataset.totals,
      numericColumns: Array.from({ length: 21 }, (_, i) => i + 1),
      moneyColumns: [2, 4, 5, 7, 8, 9, 10, 12, 15, 17, 21],
      printSections: [
        {
          title: 'Section 1 of 4 — Opening Stock & Purchases Summary',
          columns: [0, 1, 2, 3, 4, 5],
        },
        {
          title: 'Section 2 of 4 — Sales & Gross Profitability',
          columns: [0, 6, 7, 8, 9, 10],
        },
        {
          title: 'Section 3 of 4 — Trip Usage, Returns & Stock Adjustments',
          columns: [0, 11, 12, 13, 14, 15, 16, 17],
        },
        {
          title: 'Section 4 of 4 — Net Stock Movement & Closing Valuation',
          columns: [0, 18, 19, 20, 21],
        },
      ],
      footnote:
        'FIFO / FEFO batch valuation. Closing Stock Value reflects remaining warehouse lots at as-of date.',
    };
  }, [stockDataset, items, itemId, search, dateRange.from, dateRange.to]);

  return (
    <ReportPageShell
      title="Bardana Stock Report"
      description="Item-wise opening, purchases, net sales, COGS, trip usage, and stock · PKR"
      dateRange={dateRange}
      onDateChange={setDateRange}
      printSpec={printSpec}
      filters={
        <>
          <div className="w-[210px]">
            <Label htmlFor="bs-item">Bardana Item</Label>
            <Select id="bs-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">All items</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.capacityKg ? `${item.name} (${item.capacityKg} KG)` : item.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[200px]">
            <Label htmlFor="bs-search">Search</Label>
            <Input
              id="bs-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Item name or policy..."
            />
          </div>
        </>
      }
      footnote="Quantities use each item's base unit (Piece). Available stock is valued using active FIFO/FEFO lots as of To date; sales, purchases, trip usage, and losses reflect period movements."
    >
      {isLoading ? (
        <LoadingState label="Calculating Bardana Stock Report..." />
      ) : (
        <DataTable
          columns={columns}
          data={report?.rows || []}
          totalsRow={report?.rows?.length ? totalsRow : null}
          getRowId={(r) => r.id}
          emptyTitle="No matching Bardana items"
          scrollLabel="Bardana Stock Report"
        />
      )}
    </ReportPageShell>
  );
}
