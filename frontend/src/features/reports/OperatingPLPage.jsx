import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { D, toFixed2 } from '@/domain/money';
import { todayKarachi } from '@/domain/dates';
import { formatPkr } from '@/lib/formatters';
import { ReportPageShell } from './ReportPageShell';
import { LoadingState } from '@/components/shared/LoadingState';

export function OperatingPLPage() {
  const today = todayKarachi();
  const [dateRange, setDateRange] = useState({ from: today, to: today });

  const { data: pl, isLoading } = useQuery({
    queryKey: ['reports', 'operatingPL', dateRange.from, dateRange.to],
    queryFn: () => erpService.reports.operatingPL(dateRange),
  });

  const statementRows = pl
    ? [
        { type: 'section', label: 'OPERATING REVENUE' },
        ...pl.operatingRevenue.map((r) => ({ type: 'item', label: r.name, amount: r.amount })),
        { type: 'summary', label: 'Total Operating Revenue', amount: pl.totalOperatingRevenue },
        { type: 'section', label: 'DIRECT COST OF SALES' },
        ...pl.directCosts.map((r) => ({ type: 'item', label: r.name, amount: r.amount })),
        { type: 'summary', label: 'Gross Profit / Loss', amount: pl.grossProfit },
        { type: 'section', label: 'OPERATING EXPENSES' },
        ...pl.operatingExpenses.map((r) => ({ type: 'item', label: r.name, amount: r.amount })),
        { type: 'summary', label: 'Operating Profit / Loss', amount: pl.operatingProfit },
        { type: 'section', label: 'OTHER INCOME & EXPENSES' },
        ...(pl.otherIncome.length || pl.otherExpenses.length
          ? [
              ...pl.otherIncome.map((r) => ({ type: 'item', label: r.name, amount: r.amount })),
              ...pl.otherExpenses.map((r) => ({
                type: 'item',
                label: r.name,
                amount: toFixed2(D(r.amount || 0).neg()),
              })),
            ]
          : [{ type: 'item', label: 'Other income / expenses', amount: '0.00' }]),
      ]
    : [];

  const printSpec = useMemo(() => {
    if (!pl) return null;
    return {
      title: 'Operating Profit & Loss',
      sheetName: 'Operating P&L',
      exportFilename: 'operating-profit-and-loss.xlsx',
      description:
        'Recognized operating revenue, direct costs, operating expenses, and net result · PKR',
      orientation: 'portrait',
      periodLabel: `${dateRange.from || 'All'} to ${dateRange.to} · PKR`,
      headers: ['Particulars', 'Amount (PKR)'],
      statementRows,
      totalsRow: ['Net Profit / Loss', Number(pl.netProfit || 0)],
      numericColumns: [1],
      moneyColumns: [1],
      footnote:
        'All figures derive strictly from recognized journal entries in the selected period. Trip costs and Saafi Bikri are recognized at trip closing. Opening balances, cash receipts, and internal transfers are excluded.',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pl, dateRange.from, dateRange.to]);

  return (
    <ReportPageShell
      title="Operating Profit & Loss"
      description="Recognized operating revenue, direct costs, operating expenses, and net result · PKR"
      dateRange={dateRange}
      onDateChange={setDateRange}
      printSpec={printSpec}
      footnote="All figures derive strictly from recognized journal entries in the selected period. Trip costs and Saafi Bikri are recognized at trip closing. Opening balances, cash receipts, and internal transfers are excluded."
    >
      {isLoading || !pl ? (
        <LoadingState label="Calculating Operating Profit & Loss..." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse tabular-nums">
            <thead>
              <tr className="bg-[#f5f7fa] text-[#526174]">
                <th className="px-4 py-2.5 text-left border-b border-[var(--erp-border)]">
                  Particulars
                </th>
                <th className="px-4 py-2.5 text-right border-b border-[var(--erp-border)]">
                  Amount (PKR)
                </th>
              </tr>
            </thead>
            <tbody>
              {statementRows.map((r, idx) => {
                if (r.type === 'section') {
                  return (
                    <tr
                      key={`${r.label}-${idx}`}
                      className="bg-[#f8fafc] border-b border-[var(--erp-border)]"
                    >
                      <td
                        colSpan={2}
                        className="px-4 py-2 text-[11px] font-semibold tracking-wider text-[var(--erp-muted)]"
                      >
                        {r.label}
                      </td>
                    </tr>
                  );
                }
                if (r.type === 'summary') {
                  return (
                    <tr
                      key={`${r.label}-${idx}`}
                      className="bg-[#f1f5f9] font-semibold border-b border-[var(--erp-border)]"
                    >
                      <td className="px-4 py-2.5">{r.label}</td>
                      <td className="px-4 py-2.5 text-right">{formatPkr(r.amount)}</td>
                    </tr>
                  );
                }
                return (
                  <tr key={`${r.label}-${idx}`} className="border-b border-[var(--erp-border)]">
                    <td className="px-4 py-2 pl-7">{r.label}</td>
                    <td className="px-4 py-2 text-right">{formatPkr(r.amount)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-[#edf2f7] font-semibold text-[13.5px]">
                <td className="px-4 py-3">Net Profit / Loss</td>
                <td className="px-4 py-3 text-right">{formatPkr(pl.netProfit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </ReportPageShell>
  );
}
