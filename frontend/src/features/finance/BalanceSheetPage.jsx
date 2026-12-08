import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { LoadingState } from '@/components/shared/LoadingState';
import { formatPkr } from '@/lib/formatters';
import { Button } from '@/components/ui/button';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

function StatementBlock({ title, rows, totalLabel, totalAmount }) {
  return (
    <div className="rounded-[6px] border border-[var(--erp-border)] overflow-hidden">
      <table className="w-full text-[12.5px] border-collapse tabular-nums">
        <thead>
          <tr className="bg-[#f5f7fa] text-[#526174]">
            <th className="px-3.5 py-2.5 text-left border-b border-[var(--erp-border)]">{title}</th>
            <th className="px-3.5 py-2.5 text-right border-b border-[var(--erp-border)]">
              Amount (PKR)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={2} className="px-3.5 py-4 text-center text-[var(--erp-muted)]">
                No balances
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.key} className="border-b border-[var(--erp-border)]">
                <td className="px-3.5 py-2">{r.name}</td>
                <td className="px-3.5 py-2 text-right">{formatPkr(r.amount)}</td>
              </tr>
            ))
          )}
        </tbody>
        <tfoot>
          <tr className="bg-[#edf2f7] font-semibold">
            <td className="px-3.5 py-2.5">{totalLabel}</td>
            <td className="px-3.5 py-2.5 text-right">{formatPkr(totalAmount)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function BalanceSheetPage() {
  const [dateRange, setDateRange] = useState({ from: '', to: todayKarachi() });

  const { data: bs, isLoading } = useQuery({
    queryKey: ['finance', 'balanceSheet', dateRange.to],
    queryFn: () => erpService.finance.getBalanceSheet(dateRange.to),
  });

  const equityRows = useMemo(
    () =>
      bs
        ? [
            ...bs.equity,
            {
              key: 'ACCUMULATED_EARNINGS',
              name: 'Current / Accumulated Recognized Earnings',
              amount: bs.accumulatedResult,
            },
          ]
        : [],
    [bs]
  );

  const printSpec = useMemo(() => {
    if (!bs) return null;
    return {
      title: 'Balance Sheet',
      sheetName: 'Balance Sheet',
      exportFilename: 'balance-sheet.xlsx',
      description: 'Financial position (Assets = Liabilities + Equity) as of selected date · PKR',
      orientation: 'landscape',
      periodLabel: `As of ${dateRange.to} · PKR`,
      statusLabel: bs.balanced ? 'Reconciled (Diff 0.00)' : `Difference: ${bs.difference}`,
      statementBlocks: [
        {
          column: 'left',
          title: 'Assets',
          rows: bs.assets,
          totalLabel: 'Total Assets',
          totalAmount: bs.totalAssets,
        },
        {
          column: 'right',
          title: 'Liabilities',
          rows: bs.liabilities,
          totalLabel: 'Total Liabilities',
          totalAmount: bs.totalLiabilities,
        },
        {
          column: 'right',
          title: 'Capital & Equity',
          rows: equityRows,
          totalLabel: 'Total Equity',
          totalAmount: bs.totalEquity,
        },
      ],
      proofBar: {
        left: `Total Liabilities + Equity: Rs. ${formatPkr(bs.totalLiabilitiesAndEquity)}`,
        right: `Assets − (Liabilities + Equity) = Rs. ${formatPkr(bs.difference)}`,
      },
      moneyColumns: [2],
      numericColumns: [2],
      footnote:
        'Statement of Financial Position: Total Assets = Total Liabilities + Capital & Recognized Earnings.',
    };
  }, [bs, equityRows, dateRange.to]);

  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);

  return (
    <div>
      <PageHeader
        title="Balance Sheet"
        description="Financial position (Assets = Liabilities + Equity) as of selected date · PKR"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {bs && (
              <StatusLabel
                status={bs.balanced ? 'Reconciled (Diff 0.00)' : `Difference: ${bs.difference}`}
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
          <DateRangeFilter
            from={dateRange.from}
            to={dateRange.to}
            onChange={setDateRange}
            asOfOnly
          />
        </FilterBar>

        {isLoading || !bs ? (
          <LoadingState label="Calculating Balance Sheet..." />
        ) : (
          <div className="p-4 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <StatementBlock
                title="Assets"
                rows={bs.assets}
                totalLabel="Total Assets"
                totalAmount={bs.totalAssets}
              />

              <div className="space-y-4">
                <StatementBlock
                  title="Liabilities"
                  rows={bs.liabilities}
                  totalLabel="Total Liabilities"
                  totalAmount={bs.totalLiabilities}
                />
                <StatementBlock
                  title="Capital & Equity"
                  rows={equityRows}
                  totalLabel="Total Equity"
                  totalAmount={bs.totalEquity}
                />
              </div>
            </div>

            <div className="rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px] tabular-nums">
              <span>
                Total Liabilities + Equity:{' '}
                <strong>Rs. {formatPkr(bs.totalLiabilitiesAndEquity)}</strong>
              </span>
              <span
                className={
                  bs.balanced
                    ? 'text-[var(--erp-success)] font-semibold'
                    : 'text-[var(--erp-danger)] font-semibold'
                }
              >
                Assets − (Liabilities + Equity) = Rs. {formatPkr(bs.difference)}
              </span>
            </div>
          </div>
        )}
      </SectionPanel>
    </div>
  );
}
