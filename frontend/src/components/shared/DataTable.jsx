import { flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { cn } from '@/lib/utils';
import { EmptyState } from './EmptyState';

export function DataTable({
  columns,
  data = [],
  totalsRow = null,
  emptyTitle = 'No records found',
  emptyDescription,
  getRowId,
  scrollLabel = 'Table',
  className,
}) {
  'use no memo';
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId,
  });

  if (!data.length) {
    return (
      <div className={cn('w-full', className)}>
        <EmptyState title={emptyTitle} description={emptyDescription} />
      </div>
    );
  }

  return (
    <div
      data-scroll-container="true"
      data-scroll-label={scrollLabel}
      className={cn('w-full max-w-full overflow-x-auto', className)}
    >
      <table className="w-full border-collapse text-[12px] leading-[1.45] text-[var(--erp-ink)] tabular-nums">
        <thead>
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                const isNumeric = Boolean(header.column.columnDef.meta?.numeric);
                return (
                  <th
                    key={header.id}
                    className={cn(
                      'bg-[#f5f7fa] text-[#526174] font-medium text-[11.5px] whitespace-nowrap px-3 py-2.5 border-b border-[var(--erp-border)]',
                      isNumeric ? 'text-right' : 'text-left',
                      header.column.columnDef.meta?.headerClassName
                    )}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>

        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className="hover:bg-[#f8fafc] transition-colors">
              {row.getVisibleCells().map((cell) => {
                const colDef = cell.column.columnDef;
                const isNumeric = Boolean(colDef.meta?.numeric);
                const colKey = String(colDef.accessorKey || cell.column.id || '');
                const noWrap =
                  isNumeric ||
                  Boolean(colDef.meta?.nowrap) ||
                  /^(date|effectiveDate|registeredDate|dispatchDate|arrivalDate|id|ref|displayRef|voucher|invoice|originalBill|docRef|billRef|purchaseId)$/i.test(
                    colKey
                  );
                return (
                  <td
                    key={cell.id}
                    className={cn(
                      'px-3 py-2.5 border-b border-[var(--erp-border)] align-middle',
                      isNumeric ? 'text-right whitespace-nowrap' : 'text-left',
                      noWrap && !isNumeric && 'whitespace-nowrap tabular-nums',
                      colDef.meta?.cellClassName
                    )}
                  >
                    {flexRender(colDef.cell, cell.getContext())}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>

        {totalsRow && (
          <tfoot>
            <tr className="bg-[#edf2f7] font-semibold text-[var(--erp-ink)]">
              {table.getAllLeafColumns().map((column) => {
                const isNumeric = Boolean(column.columnDef.meta?.numeric);
                const content = totalsRow[column.id] ?? '';
                return (
                  <td
                    key={column.id}
                    className={cn(
                      'px-3 py-2.5 border-b border-[var(--erp-border)] whitespace-nowrap tabular-nums',
                      isNumeric ? 'text-right' : 'text-left'
                    )}
                  >
                    {content}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
