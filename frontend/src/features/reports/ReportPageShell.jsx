import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { Button } from '@/components/ui/button';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

export function ReportPageShell({
  title,
  description,
  dateRange,
  onDateChange,
  asOfOnly = false,
  filters,
  onExportXlsx,
  onPrint,
  printSpec = null,
  exportFilename = '',
  exportSheetName = '',
  headerActions,
  footnote,
  children,
}) {
  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec, {
    filename: exportFilename || printSpec?.exportFilename,
    sheetName: exportSheetName || printSpec?.sheetName,
  });
  const effectiveOnPrint = onPrint || handlePrint;
  const effectiveOnExportXlsx = onExportXlsx || handleExportXlsx;

  const periodLabel = asOfOnly
    ? `As of ${dateRange.to} · PKR`
    : `${dateRange.from ? `${dateRange.from} to ` : 'Through '}${dateRange.to} · PKR`;

  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            {headerActions}
            <Button size="default" onClick={effectiveOnExportXlsx}>
              <ErpIcon name="file-spreadsheet" className="text-[13px]" />
              <span>Excel (.xlsx)</span>
            </Button>
            <Button size="default" onClick={effectiveOnPrint}>
              <ErpIcon name="print" className="text-[13px]" />
              <span>Print / PDF</span>
            </Button>
          </div>
        }
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter
            from={dateRange.from}
            to={dateRange.to}
            onChange={onDateChange}
            asOfOnly={asOfOnly}
          />
          {filters}
        </FilterBar>

        <div className="px-4 py-2 border-b border-[var(--erp-border)] bg-[#fafbfd] text-[12px] text-[var(--erp-muted)]">
          {periodLabel}
        </div>

        {children}

        {footnote && (
          <div className="px-4 py-2.5 border-t border-[var(--erp-border)] bg-[#fafbfd] text-[11.5px] text-[var(--erp-muted)]">
            {footnote}
          </div>
        )}
      </SectionPanel>
    </div>
  );
}
