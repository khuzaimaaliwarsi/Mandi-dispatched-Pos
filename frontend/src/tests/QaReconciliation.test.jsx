import { beforeEach, describe, expect, it } from 'vitest';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { todayKarachi } from '@/domain/dates';
import { D, toFixed2 } from '@/domain/money';
import {
  buildJournalEntries,
  getAccountBalance,
  getJournalTotalsCheck,
  getLiquidityKeys,
  getObligationTotalsByDirection,
} from '@/domain/accounting';
import { getTotalInventoryValuation } from '@/domain/inventory';
import { buildBalanceSheet, buildCashBook, buildTrialBalance } from '@/domain/finance';
import {
  getDashboardMetrics,
  getDetailedExpensesReport,
  getDetailedIncomeReport,
  getGeneralLedgerReport,
  getIncomeExpenseReport,
  getOperatingPLReport,
} from '@/domain/reports';

describe('Batch F14 — Complete Demo Workspace Cross-Module Financial Reconciliation', () => {
  const today = todayKarachi();

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('reconciles Demo Workspace across Dashboard, Journal, TB, BS, AR/AP, Inventory, Cash Book, and Reports', async () => {
    seedDemoWorkspaceInStorage();
    const state = loadWorkspace();
    const journal = buildJournalEntries(state);

    // 1. Journal balance
    const jCheck = getJournalTotalsCheck(journal);
    expect(jCheck.balanced).toBe(true);
    expect(jCheck.difference).toBe('0.00');

    // 2. Trial Balance
    const tb = buildTrialBalance(state, { from: '', to: today });
    expect(tb.balanced).toBe(true);
    expect(tb.closingDiff).toBe('0.00');
    expect(tb.totals.closingDr).toBe(tb.totals.closingCr);

    // 3. Balance Sheet
    const bs = buildBalanceSheet(state, today);
    expect(bs.balanced).toBe(true);
    expect(bs.difference).toBe('0.00');
    expect(bs.totalAssets).toBe(toFixed2(D(bs.totalLiabilities).plus(bs.totalEquity)));

    // 4. AR / AP vs General Ledger & Obligations
    const obs = getObligationTotalsByDirection(state, today);
    const gl = getGeneralLedgerReport(state, { from: '', to: today });
    const arBal = toFixed2(getAccountBalance(journal, 'AR', today));
    const apBal = toFixed2(getAccountBalance(journal, 'AP', today).neg());
    expect(arBal).toBe(obs.receivableDue);
    expect(apBal).toBe(obs.payableDue);
    expect(gl.totals.receivable).toBe(obs.receivableDue);
    expect(gl.totals.payable).toBe(obs.payableDue);

    // 5. Inventory Valuation vs STOCK / SITE
    const invVal = getTotalInventoryValuation(state, today);
    expect(toFixed2(getAccountBalance(journal, 'STOCK', today))).toBe(invVal.warehouseValue);
    expect(toFixed2(getAccountBalance(journal, 'SITE', today))).toBe(invVal.siteValue);

    // 6. Cash Book vs Dashboard Liquidity
    const cashBook = buildCashBook(state, { from: '', to: today });
    const dash = getDashboardMetrics(state, today);
    const liqSum = getLiquidityKeys(state, journal).reduce(
      (acc, k) => acc.plus(getAccountBalance(journal, k, today)),
      D(0)
    );
    expect(toFixed2(liqSum)).toBe(dash.kpis.liquidityTotal);
    expect(cashBook.closing).toBe(dash.kpis.liquidityTotal);

    // 7. Operating P&L vs Detailed Income/Expenses vs Income & Expense vs Dashboard Profit
    const pl = getOperatingPLReport(state, { from: '', to: today });
    const detIn = getDetailedIncomeReport(state, { from: '', to: today });
    const detOut = getDetailedExpensesReport(state, { from: '', to: today });
    const incExp = getIncomeExpenseReport(state, { from: '', to: today });

    expect(incExp.totals.recognizedIncome).toBe(detIn.totals.recognizedIncome);
    expect(incExp.totals.recognizedExpense).toBe(detOut.totals.recognizedExpense);
    expect(toFixed2(D(detIn.totals.recognizedIncome).minus(detOut.totals.recognizedExpense))).toBe(
      pl.netProfit
    );
    expect(dash.kpis.recognizedProfit).toBe(pl.netProfit);

    console.info(
      'F14_DEMO_RECONCILIATION',
      JSON.stringify({
        journalTotalDebit: jCheck.totalDebit,
        journalTotalCredit: jCheck.totalCredit,
        journalDiff: jCheck.difference,
        tbClosingDr: tb.totals.closingDr,
        tbClosingCr: tb.totals.closingCr,
        tbDiff: tb.closingDiff,
        bsAssets: bs.totalAssets,
        bsLiabilities: bs.totalLiabilities,
        bsEquity: bs.totalEquity,
        bsDiff: bs.difference,
        arControl: arBal,
        apControl: apBal,
        glReceivable: gl.totals.receivable,
        glPayable: gl.totals.payable,
        stockControl: toFixed2(getAccountBalance(journal, 'STOCK', today)),
        warehouseVal: invVal.warehouseValue,
        siteControl: toFixed2(getAccountBalance(journal, 'SITE', today)),
        siteVal: invVal.siteValue,
        liquidityTotal: dash.kpis.liquidityTotal,
        cashBookClosing: cashBook.closing,
        plRevenue: pl.totalOperatingRevenue,
        plDirectCost: pl.totalDirectCosts,
        plGrossProfit: pl.grossProfit,
        plOpex: pl.totalOperatingExpenses,
        plNetProfit: pl.netProfit,
      })
    );
  });
});
