import { describe, expect, it } from 'vitest';
import {
  REPORT_PRINT_CSS,
  buildPageRuleCss,
  buildReportPrintBodyHtml,
  renderReportPrintHtml,
  resolveReportOrientation,
} from '@/lib/reportPrint';
import { buildXlsxUint8Array, exportPrintSpecXlsx } from '@/lib/exports';
import {
  getBardanaStockReport,
  getGeneralLedgerReport,
  getOperatingPLReport,
  getTripReport,
} from '@/domain/reports';
import { createDemoWorkspace } from '@/tests/fixtures/demoData';

describe('F19-I — Global Excel & Print/PDF Presentation Engine', () => {
  it('enforces minimum 9pt typography in CSS, selects proper A4 orientation, and generates corporate navy print/PDF headers', () => {
    const ptMatches = [...REPORT_PRINT_CSS.matchAll(/font-size:\s*([\d.]+)pt/gi)].map((m) =>
      Number(m[1])
    );
    expect(ptMatches.length).toBeGreaterThan(5);
    expect(Math.min(...ptMatches)).toBeGreaterThanOrEqual(9);
    expect(REPORT_PRINT_CSS).not.toContain('cols-ultra');
    expect(REPORT_PRINT_CSS).not.toContain('7.1px');

    const wideSpec = {
      title: 'General Ledger',
      headers: ['Party', 'Role', 'Phone', 'Opening', 'Billed', 'Paid', 'Outstanding'],
      rows: [['Bilal', 'Supplier', '0300', 0, 10000, 4000, '6,000.00 Payable']],
    };
    const narrowSpec = {
      title: 'Operating Profit & Loss',
      orientation: 'portrait',
      headers: ['Particulars', 'Amount (PKR)'],
      statementRows: [{ type: 'item', label: 'Saafi Bikri', amount: '100000.00' }],
    };

    expect(resolveReportOrientation(wideSpec)).toBe('landscape');
    expect(resolveReportOrientation(narrowSpec)).toBe('portrait');

    const pageCss = buildPageRuleCss(wideSpec, { name: 'Al-Rehman Traders' });
    expect(pageCss).toContain('size: A4 landscape;');
    expect(pageCss).toContain('font-size: 9pt;');
    expect(pageCss).toContain('@top-left { content: ""; }');
    expect(pageCss).toContain('@top-center { content: ""; }');
    expect(pageCss).toContain('@top-right { content: ""; }');
    expect(pageCss).toContain('Page " counter(page) " of " counter(pages)');
  });

  it('splits wide reports into logical sections in Print/PDF while preserving single-sheet AutoFilter, frozen panes & navy styling in Excel', () => {
    const profile = {
      name: 'Al-Rehman Mandi Co.',
      address: 'Sabzi Mandi, Lahore',
      phone: '0300-1234567',
      email: 'accounts@alrehman.pk',
      logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    };

    const state = createDemoWorkspace();
    const stockRep = getBardanaStockReport(state, { from: '', to: '2099-12-31' });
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
    const rows = stockRep.rows.map((r) => [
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
    const totalsRow = [
      'Total',
      Number(stockRep.totals.openingQty || 0),
      Number(stockRep.totals.openingValue || 0),
      Number(stockRep.totals.purchasedQty || 0),
      '',
      Number(stockRep.totals.purchaseValue || 0),
      Number(stockRep.totals.soldQty || 0),
      '',
      Number(stockRep.totals.netSaleValue || 0),
      Number(stockRep.totals.cogs || 0),
      Number(stockRep.totals.profit || 0),
      Number(stockRep.totals.tripUsedQty || 0),
      Number(stockRep.totals.tripUsedCost || 0),
      Number(stockRep.totals.supplierReturnQty || 0),
      Number(stockRep.totals.damageQty || 0),
      Number(stockRep.totals.damageValue || 0),
      Number(stockRep.totals.gainQty || 0),
      Number(stockRep.totals.gainValue || 0),
      Number(stockRep.totals.totalStockInQty || 0),
      Number(stockRep.totals.totalStockOutQty || 0),
      Number(stockRep.totals.availableQty || 0),
      Number(stockRep.totals.stockValue || 0),
    ];

    const spec = {
      title: 'Bardana Stock Report',
      sheetName: 'Bardana Stock',
      description: 'Item-wise stock position · PKR',
      orientation: 'landscape',
      periodLabel: 'All dates to 2099-12-31 · PKR',
      filters: [{ label: 'Item', value: 'All Items' }],
      headers,
      rows,
      totalsRow,
      numericColumns: Array.from({ length: 21 }, (_, i) => i + 1),
      moneyColumns: [2, 4, 5, 7, 8, 9, 10, 12, 15, 17, 21],
      printSections: [
        {
          title: 'Section 1 of 4 — Opening Stock & Purchases Summary',
          columns: [0, 1, 2, 3, 4, 5],
        },
        { title: 'Section 2 of 4 — Sales & Gross Profitability', columns: [0, 6, 7, 8, 9, 10] },
        {
          title: 'Section 3 of 4 — Trip Usage, Returns & Stock Adjustments',
          columns: [0, 11, 12, 13, 14, 15, 16, 17],
        },
        {
          title: 'Section 4 of 4 — Net Stock Movement & Closing Valuation',
          columns: [0, 18, 19, 20, 21],
        },
      ],
      footnote: 'FIFO / FEFO warehouse valuation.',
    };

    // 1. Verify Print HTML renders 4 logical section tables with navy corporate banner and GRAND TOTAL
    const html = renderReportPrintHtml(spec, profile);
    expect(html).toContain('<div class="rpt-banner">');
    expect(html).toContain('#0f294a');
    expect(html).toContain('Al-Rehman Mandi Co.');
    expect(html).toContain('Section 1 of 4 — Opening Stock &amp; Purchases Summary');
    expect(html).toContain('Section 4 of 4 — Net Stock Movement &amp; Closing Valuation');
    expect(html).toContain('GRAND TOTAL');
    expect(html).toContain('Net Stock In');
    expect(html).toContain('Net Stock Out');

    // 2. Verify XLSX binary XML contents (stored uncompressed in ZIP): banner, navy styles, freeze, AutoFilter, numeric formats, GRAND TOTAL
    const xlsxBytes = buildXlsxUint8Array({
      sheetName: 'Bardana Stock',
      title: spec.title,
      subtitle: spec.description,
      profile,
      periodLabel: spec.periodLabel,
      filters: spec.filters,
      footnote: spec.footnote,
      orientation: 'landscape',
      headers,
      rows,
      totalsRow,
      numericColumns: spec.numericColumns,
      moneyColumns: spec.moneyColumns,
    });
    const decodedXml = new TextDecoder('utf-8', { fatal: false }).decode(xlsxBytes);
    expect(decodedXml).toContain('Al-Rehman Mandi Co.');
    expect(decodedXml).toContain('BARDANA STOCK REPORT');
    expect(decodedXml).toContain('FF0F294A');
    expect(decodedXml).toContain('#,##0.00');
    expect(decodedXml).toContain('#,##0.##');
    expect(decodedXml).toContain('state="frozen"');
    expect(decodedXml).toContain('<autoFilter ref="A7:V');
    expect(decodedXml).toContain('wrapText="1"');
    expect(decodedXml).toContain('style="double"');
    expect(decodedXml).toContain('GRAND TOTAL');
    expect(decodedXml).toContain('orientation="landscape"');

    // Verify exportPrintSpecXlsx downloads & returns bytes too
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    URL.createObjectURL = () => 'blob:mock';
    URL.revokeObjectURL = () => {};
    try {
      const exported = exportPrintSpecXlsx(spec, { profile });
      expect(exported.length).toBeGreaterThan(2000);
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  it('reconciles printed report bodies with canonical domain reports (Trip, General Ledger, Operating P&L)', () => {
    const state = createDemoWorkspace();
    const tripReport = getTripReport(state, { from: '', to: '2099-12-31' });
    const tripBody = buildReportPrintBodyHtml(
      {
        title: 'Trip Report',
        headers: ['Trip ID', 'Purchase Cost', 'Total Cost', 'Saafi Bikri'],
        rows: tripReport.rows.map((r) => [
          r.id,
          Number(r.purchaseCost),
          Number(r.totalCost),
          Number(r.netSaafiBikri),
        ]),
        totalsRow: [
          'Total',
          Number(tripReport.totals.purchaseCost),
          Number(tripReport.totals.totalCost),
          Number(tripReport.totals.netSaafiBikri),
        ],
        numericColumns: [1, 2, 3],
        moneyColumns: [1, 2, 3],
      },
      state.profile
    );
    expect(tripBody).toContain('TRP-00001');
    expect(tripBody).toContain('GRAND TOTAL');

    const glReport = getGeneralLedgerReport(state, { from: '', to: '2099-12-31' });
    const glBody = buildReportPrintBodyHtml(
      {
        title: 'General Ledger',
        headers: ['Party', 'Receivable', 'Payable', 'Net Outstanding'],
        rows: glReport.rows.map((r) => [
          r.name,
          Number(r.receivable),
          Number(r.payable),
          r.outstandingLabel,
        ]),
        totalsRow: [
          'Total',
          Number(glReport.totals.receivable),
          Number(glReport.totals.payable),
          glReport.totals.outstandingLabel,
        ],
        numericColumns: [1, 2, 3],
        moneyColumns: [1, 2],
      },
      state.profile
    );
    expect(glBody).toContain(glReport.totals.outstandingLabel);

    const plReport = getOperatingPLReport(state, { from: '', to: '2099-12-31' });
    const plBody = buildReportPrintBodyHtml(
      {
        title: 'Operating Profit & Loss',
        orientation: 'portrait',
        headers: ['Particulars', 'Amount (PKR)'],
        statementRows: [
          { type: 'section', label: 'OPERATING REVENUE' },
          ...plReport.operatingRevenue.map((r) => ({
            type: 'item',
            label: r.name,
            amount: r.amount,
          })),
          { type: 'summary', label: 'Gross Profit / Loss', amount: plReport.grossProfit },
        ],
        totalsRow: ['Net Profit / Loss', Number(plReport.netProfit)],
      },
      state.profile
    );
    expect(plBody).toContain('Net Profit / Loss');
  });
});
