import { formatKarachiDateTime } from '@/domain/dates';
import { formatPkr } from '@/lib/formatters';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCssText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n]+/g, ' ');
}

function renderBrandLogo(profile) {
  if (
    typeof profile?.logo === 'string' &&
    /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(profile.logo)
  ) {
    return `<div class="rpt-logo-wrap"><img class="rpt-logo" alt="Company logo" src="${escapeHtml(profile.logo)}" /></div>`;
  }
  return `<div class="rpt-logo-wrap"><svg class="rpt-logo" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-label="Company logo">
    <rect x="2" y="2" width="60" height="60" rx="12" fill="none" stroke="currentColor" stroke-width="2.5"/>
    <path d="M12 18h27v24H12zM39 26h8l7 9v7H39M39 35h15" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="22" cy="44" r="5" fill="#0F294A" stroke="currentColor" stroke-width="3"/>
    <circle cx="46" cy="44" r="5" fill="#0F294A" stroke="currentColor" stroke-width="3"/>
  </svg></div>`;
}

export function resolveReportOrientation(spec) {
  if (spec?.orientation === 'portrait' || spec?.orientation === 'landscape') {
    return spec.orientation;
  }
  const colCount = (spec?.headers || []).length;
  if (colCount >= 5 || (spec?.statementBlocks || []).length > 1) {
    return 'landscape';
  }
  return 'portrait';
}

export function buildPageRuleCss(spec, profile) {
  const orientation = resolveReportOrientation(spec);
  const companyName = profile?.name || 'Mandi Dispatch';
  const title = spec?.title || 'Financial Report';
  return `@page {
    size: A4 ${orientation};
    margin: 10mm 9mm 13mm 9mm;
    @top-left { content: ""; }
    @top-center { content: ""; }
    @top-right { content: ""; }
    @bottom-left {
      content: "${escapeCssText(companyName)} · ${escapeCssText(title)}";
      font-family: Arial, Helvetica, sans-serif;
      font-size: 9pt;
      color: #475569;
    }
    @bottom-center { content: ""; }
    @bottom-right {
      content: "Page " counter(page) " of " counter(pages);
      font-family: Arial, Helvetica, sans-serif;
      font-size: 9pt;
      color: #475569;
    }
  }`;
}

export const REPORT_PRINT_CSS = `
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #0f172a;
  font-family: "Segoe UI", Arial, Helvetica, sans-serif;
  font-size: 10pt;
  line-height: 1.38;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.rpt-sheet {
  width: 100%;
  max-width: 100%;
  background: #ffffff;
  color: #0f172a;
  font-variant-numeric: tabular-nums;
  overflow: visible;
}
.rpt-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  background: #0f294a;
  color: #ffffff;
  padding: 9px 14px;
  border-radius: 3px 3px 0 0;
  break-inside: avoid;
}
.rpt-logo-wrap {
  width: 40px;
  height: 40px;
  border-radius: 5px;
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 3px;
  flex-shrink: 0;
}
.rpt-logo {
  width: 34px;
  height: 34px;
  object-fit: contain;
  color: #0f294a;
}
.rpt-company-block {
  min-width: 0;
  flex: 1;
}
.rpt-company-name {
  font-size: 13.5pt;
  font-weight: 700;
  line-height: 1.15;
  color: #ffffff;
}
.rpt-company-contact {
  font-size: 9pt;
  color: #dbe7f5;
  margin-top: 2px;
}
.rpt-head-right {
  text-align: right;
  font-size: 9pt;
  color: #dbe7f5;
  white-space: nowrap;
}
.rpt-currency-badge {
  display: inline-block;
  font-weight: 700;
  font-size: 9pt;
  color: #0f294a;
  background: #ffffff;
  border-radius: 3px;
  padding: 1.5px 7px;
  margin-bottom: 2px;
}
.rpt-titlebar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 12px;
  border-left: 1px solid #cbd5e1;
  border-right: 1px solid #cbd5e1;
  border-bottom: 1.5px solid #0f294a;
  background: #f8fafc;
  break-inside: avoid;
}
.rpt-title {
  font-size: 12.5pt;
  font-weight: 700;
  letter-spacing: 0.25px;
  text-transform: uppercase;
  color: #0f294a;
  margin: 0;
}
.rpt-desc {
  font-size: 9pt;
  color: #475569;
  margin: 1px 0 0;
}
.rpt-status-pill {
  font-size: 9pt;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 3px;
  border: 1px solid #0f294a;
  background: #ffffff;
  color: #0f294a;
  white-space: nowrap;
}
.rpt-metatable {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 9px;
  font-size: 9pt;
  break-inside: avoid;
}
.rpt-metatable td {
  border: 1px solid #cbd5e1;
  padding: 3.5px 7px;
  vertical-align: middle;
}
.rpt-meta-k {
  width: 14%;
  font-weight: 700;
  color: #334155;
  background: #f1f5f9;
  white-space: nowrap;
}
.rpt-meta-v {
  width: 36%;
  color: #0f172a;
  background: #ffffff;
  overflow-wrap: anywhere;
}
.rpt-summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 6px 10px;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  border-radius: 3px;
  padding: 6px 10px;
  margin-bottom: 9px;
  break-inside: avoid;
}
.rpt-meta-item { min-width: 0; }
.rpt-meta-label {
  display: block;
  font-size: 9pt;
  font-weight: 700;
  color: #475569;
}
.rpt-meta-val {
  display: block;
  font-size: 9.5pt;
  font-weight: 700;
  color: #0f294a;
  overflow-wrap: anywhere;
}
.rpt-section-block {
  margin-bottom: 12px;
}
.rpt-section-heading {
  font-size: 10pt;
  font-weight: 700;
  color: #0f294a;
  background: #e6eef7;
  border: 1px solid #b8c9dc;
  border-bottom: 0;
  padding: 4px 8px;
  break-after: avoid;
  page-break-after: avoid;
}
.rpt-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: auto;
  font-size: 9.5pt;
  font-variant-numeric: tabular-nums;
}
.rpt-table.wide-balanced {
  font-size: 9pt;
}
.rpt-table th,
.rpt-table td {
  border: 1px solid #cbd5e1;
  padding: 4.5px 6px;
  text-align: left;
  vertical-align: middle;
}
.rpt-table th {
  background: #0f294a;
  color: #ffffff;
  font-weight: 700;
  font-size: 9pt;
  text-align: center;
  white-space: normal;
  line-height: 1.2;
  border-color: #1e3a5f;
}
.rpt-table th.num,
.rpt-table td.num {
  text-align: right;
  white-space: nowrap;
}
.rpt-table th.num {
  text-align: center;
}
.rpt-table td.nowrap {
  white-space: nowrap;
}
.rpt-table td.wrap {
  overflow-wrap: anywhere;
  white-space: normal;
}
.rpt-table thead {
  display: table-header-group;
}
.rpt-table tfoot {
  display: table-row-group;
}
.rpt-table tr {
  break-inside: avoid;
  page-break-inside: avoid;
}
.rpt-table tbody tr:nth-child(even) {
  background: #f4f7fa;
}
.rpt-table tfoot tr {
  background: #e2e8f0 !important;
  color: #0f294a;
  font-weight: 700;
}
.rpt-table tfoot td {
  border-top: 1.5px solid #0f294a;
  border-bottom: 3px double #0f294a;
  white-space: nowrap;
}
.rpt-stmt-section td {
  background: #edf2f7 !important;
  font-weight: 700;
  font-size: 9pt;
  letter-spacing: 0.35px;
  text-transform: uppercase;
  color: #0f294a;
  padding-top: 6px;
  padding-bottom: 5px;
}
.rpt-stmt-summary td {
  background: #f1f5f9 !important;
  font-weight: 700;
  color: #0f294a;
  border-top: 1px solid #94a3b8;
}
.rpt-stmt-item td:first-child {
  padding-left: 16px;
}
.rpt-bs-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  align-items: start;
}
.rpt-bs-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rpt-bs-box {
  border: 1px solid #cbd5e1;
  overflow: hidden;
  break-inside: avoid;
}
.rpt-bs-proof {
  margin-top: 10px;
  border: 1px solid #0f294a;
  background: #e6eef7;
  padding: 6px 10px;
  display: flex;
  justify-content: space-between;
  font-size: 9.5pt;
  font-weight: 700;
  color: #0f294a;
  break-inside: avoid;
}
.rpt-footnote {
  margin-top: 8px;
  font-size: 9pt;
  font-style: italic;
  color: #475569;
  padding-top: 4px;
  break-inside: avoid;
}
.rpt-footer {
  margin-top: 10px;
  padding-top: 5px;
  border-top: 1px solid #cbd5e1;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 9pt;
  color: #475569;
  break-inside: avoid;
}
.rpt-empty {
  text-align: center;
  padding: 16px 8px;
  color: #475569;
  font-style: italic;
}
`;

function formatCellValue(cell, { isMoney = false } = {}) {
  if (cell === null || cell === undefined || cell === '') return '—';
  if (typeof cell === 'number') {
    return isMoney ? formatPkr(cell) : String(cell);
  }
  return String(cell);
}

function isNowrapHeader(label) {
  return /^(date|effective date|registered|dispatch date|arrival date|trip id|reference|voucher|ref|original bill|bill|invoice|code|phone)/i.test(
    String(label || '').trim()
  );
}

function renderMetadataSection(spec, profile, generatedAt) {
  const filters = (spec.filters || []).filter(
    (f) => f && f.value !== '' && f.value !== undefined && f.value !== null
  );
  const filterSummary = filters.length
    ? filters.map((f) => `${f.label}: ${f.value}`).join(' · ')
    : 'All records (no extra filters)';
  const generatedBy =
    spec.generatedBy || profile?.preparedBy || `${profile?.name || 'Mandi Dispatch'} Operator`;

  const recordCount = Array.isArray(spec.rows)
    ? spec.rows.length
    : Array.isArray(spec.statementRows)
      ? spec.statementRows.filter((r) => r.type === 'item').length
      : null;

  return `<table class="rpt-metatable" aria-label="Report metadata">
    <tbody>
      <tr>
        <td class="rpt-meta-k">Reporting Period</td>
        <td class="rpt-meta-v">${escapeHtml(spec.periodLabel || 'All dates · PKR')}</td>
        <td class="rpt-meta-k">Applied Filters</td>
        <td class="rpt-meta-v">${escapeHtml(filterSummary)}</td>
      </tr>
      <tr>
        <td class="rpt-meta-k">Generated By</td>
        <td class="rpt-meta-v">${escapeHtml(generatedBy)}</td>
        <td class="rpt-meta-k">Generated At${recordCount !== null ? ' · Rows' : ''}</td>
        <td class="rpt-meta-v">${escapeHtml(generatedAt)}${recordCount !== null ? ` · ${recordCount} rows` : ''}</td>
      </tr>
    </tbody>
  </table>`;
}

function renderSingleTable(colIndices, spec, { sectionTitle = '' } = {}) {
  const allHeaders = spec.headers || [];
  const allRows = spec.rows || [];
  const allTotalsRow = spec.totalsRow || null;
  const numericSet = new Set(spec.numericColumns || []);
  const moneySet = new Set(spec.moneyColumns || []);

  const colMeta = colIndices.map((origIdx) => {
    const h = allHeaders[origIdx];
    if (h && typeof h === 'object') {
      const isNum = Boolean(h.numeric || h.align === 'right' || numericSet.has(origIdx));
      return {
        origIdx,
        label: h.label || '',
        numeric: isNum,
        money: Boolean(h.money ?? (isNum && !/qty/i.test(h.label || ''))),
        nowrap: Boolean(h.nowrap || isNowrapHeader(h.label)),
      };
    }
    const label = String(h ?? '');
    const isNum = numericSet.has(origIdx);
    const isMoney = moneySet.has(origIdx);
    return {
      origIdx,
      label,
      numeric: isNum,
      money: isMoney,
      nowrap: isNowrapHeader(label),
    };
  });

  const theadHtml = `<thead><tr>${colMeta
    .map((c) => `<th class="${c.numeric ? 'num' : ''}">${escapeHtml(c.label)}</th>`)
    .join('')}</tr></thead>`;

  const tbodyHtml =
    allRows.length === 0
      ? `<tbody><tr><td colspan="${Math.max(1, colMeta.length)}" class="rpt-empty">${escapeHtml(spec.emptyMessage || 'No matching records for the selected filters.')}</td></tr></tbody>`
      : `<tbody>${allRows
          .map(
            (r) =>
              `<tr>${colMeta
                .map((c) => {
                  const raw = Array.isArray(r) ? r[c.origIdx] : r?.[c.origIdx];
                  const cls = c.numeric ? 'num' : c.nowrap ? 'nowrap' : 'wrap';
                  const formatted = formatCellValue(raw, { isMoney: c.money });
                  return `<td class="${cls}">${escapeHtml(formatted)}</td>`;
                })
                .join('')}</tr>`
          )
          .join('')}</tbody>`;

  const tfootHtml =
    allTotalsRow && allTotalsRow.length
      ? `<tfoot><tr>${colMeta
          .map((c, localIdx) => {
            const raw = allTotalsRow[c.origIdx];
            const cls = c.numeric ? 'num' : '';
            const formatted =
              localIdx === 0 &&
              (raw === '' ||
                raw === null ||
                raw === undefined ||
                String(raw).toLowerCase() === 'total')
                ? 'GRAND TOTAL'
                : raw === '' || raw === null || raw === undefined
                  ? ''
                  : formatCellValue(raw, { isMoney: c.money });
            return `<td class="${cls}">${escapeHtml(formatted)}</td>`;
          })
          .join('')}</tr></tfoot>`
      : '';

  const sizeClass = colMeta.length >= 8 ? 'wide-balanced' : '';
  const headingHtml = sectionTitle
    ? `<div class="rpt-section-heading">${escapeHtml(sectionTitle)}</div>`
    : '';

  return `<div class="rpt-section-block">${headingHtml}<table class="rpt-table ${sizeClass}">${theadHtml}${tbodyHtml}${tfootHtml}</table></div>`;
}

function resolveLogicalSections(spec) {
  const headers = spec.headers || [];
  if (Array.isArray(spec.printSections) && spec.printSections.length) {
    return spec.printSections.map((sec, idx) => ({
      title: sec.title || `Section ${idx + 1} of ${spec.printSections.length}`,
      columns: sec.columns,
    }));
  }

  const maxColsPerSection = 9;
  if (headers.length <= maxColsPerSection) {
    return [{ title: '', columns: headers.map((_, i) => i) }];
  }

  // Automatic fallback splitter repeating column 0 (and column 1 if date+ref pair)
  const anchorCols = /date/i.test(String(headers[0])) && headers.length > 2 ? [0, 1] : [0];
  const anchorSet = new Set(anchorCols);
  const remaining = headers.map((_, i) => i).filter((i) => !anchorSet.has(i));
  const chunkSize = Math.max(4, maxColsPerSection - anchorCols.length);
  const sections = [];
  for (let i = 0; i < remaining.length; i += chunkSize) {
    const partNum = sections.length + 1;
    const totalParts = Math.ceil(remaining.length / chunkSize);
    sections.push({
      title: `Section ${partNum} of ${totalParts}`,
      columns: [...anchorCols, ...remaining.slice(i, i + chunkSize)],
    });
  }
  return sections;
}

function renderTabularBody(spec) {
  const sections = resolveLogicalSections(spec);
  return sections
    .map((sec) => renderSingleTable(sec.columns, spec, { sectionTitle: sec.title }))
    .join('');
}

function renderStatementRowsBody(spec) {
  const rows = spec.statementRows || [];
  const totalsRow = spec.totalsRow || null;
  return `<table class="rpt-table">
    <thead>
      <tr>
        <th style="text-align:left">${escapeHtml(spec.headers?.[0] || 'Particulars')}</th>
        <th class="num" style="text-align:right">${escapeHtml(spec.headers?.[1] || 'Amount (PKR)')}</th>
      </tr>
    </thead>
    <tbody>
      ${rows
        .map((r) => {
          if (r.type === 'section') {
            return `<tr class="rpt-stmt-section"><td colspan="2">${escapeHtml(r.label)}</td></tr>`;
          }
          if (r.type === 'summary') {
            return `<tr class="rpt-stmt-summary"><td>${escapeHtml(r.label)}</td><td class="num">${escapeHtml(formatPkr(r.amount))}</td></tr>`;
          }
          return `<tr class="rpt-stmt-item"><td>${escapeHtml(r.label)}</td><td class="num">${escapeHtml(formatPkr(r.amount))}</td></tr>`;
        })
        .join('')}
    </tbody>
    ${
      totalsRow
        ? `<tfoot><tr><td>${escapeHtml(totalsRow[0])}</td><td class="num">${escapeHtml(formatPkr(totalsRow[1]))}</td></tr></tfoot>`
        : ''
    }
  </table>`;
}

function renderBalanceSheetBlock(block) {
  const rows = block.rows || [];
  return `<div class="rpt-bs-box">
    <table class="rpt-table">
      <thead>
        <tr>
          <th style="text-align:left">${escapeHtml(block.title)}</th>
          <th class="num" style="text-align:right">Amount (PKR)</th>
        </tr>
      </thead>
      <tbody>
        ${
          rows.length === 0
            ? `<tr><td colspan="2" class="rpt-empty">No balances</td></tr>`
            : rows
                .map(
                  (r) =>
                    `<tr><td>${escapeHtml(r.name)}</td><td class="num">${escapeHtml(formatPkr(r.amount))}</td></tr>`
                )
                .join('')
        }
      </tbody>
      <tfoot>
        <tr>
          <td>${escapeHtml(block.totalLabel)}</td>
          <td class="num">${escapeHtml(formatPkr(block.totalAmount))}</td>
        </tr>
      </tfoot>
    </table>
  </div>`;
}

function renderStatementBlocksBody(spec) {
  const blocks = spec.statementBlocks || [];
  const leftBlocks = blocks.filter((b) => b.column === 'left');
  const rightBlocks = blocks.filter((b) => b.column !== 'left');

  const gridHtml = `<div class="rpt-bs-grid">
    <div class="rpt-bs-col">${leftBlocks.map(renderBalanceSheetBlock).join('')}</div>
    <div class="rpt-bs-col">${rightBlocks.map(renderBalanceSheetBlock).join('')}</div>
  </div>`;

  const proofHtml = spec.proofBar
    ? `<div class="rpt-bs-proof">
        <span>${escapeHtml(spec.proofBar.left)}</span>
        <span>${escapeHtml(spec.proofBar.right)}</span>
      </div>`
    : '';

  return `${gridHtml}${proofHtml}`;
}

export function buildReportPrintBodyHtml(spec, profile = {}) {
  const generatedAt = formatKarachiDateTime(new Date().toISOString());
  const companyName = profile?.name || 'Mandi Dispatch';
  const contactLine = [profile?.address, profile?.phone, profile?.email]
    .filter(Boolean)
    .join(' · ');
  const generatedBy = spec?.generatedBy || profile?.preparedBy || `${companyName} Operator`;

  const summaryHtml = (spec?.summaryItems || []).length
    ? `<div class="rpt-summary-grid">${spec.summaryItems
        .map(
          (item) =>
            `<div class="rpt-meta-item"><span class="rpt-meta-label">${escapeHtml(item.label)}</span><span class="rpt-meta-val">${escapeHtml(item.value)}</span></div>`
        )
        .join('')}</div>`
    : '';

  let contentHtml;
  if ((spec?.statementBlocks || []).length) {
    contentHtml = renderStatementBlocksBody(spec);
  } else if ((spec?.statementRows || []).length) {
    contentHtml = renderStatementRowsBody(spec);
  } else {
    contentHtml = renderTabularBody(spec || {});
  }

  const footnoteHtml = spec?.footnote
    ? `<div class="rpt-footnote">Accounting Note: ${escapeHtml(spec.footnote)}</div>`
    : '';

  return `<div class="rpt-sheet" data-report-title="${escapeHtml(spec?.title || '')}" data-orientation="${resolveReportOrientation(spec)}">
    <div class="rpt-banner">
      ${renderBrandLogo(profile)}
      <div class="rpt-company-block">
        <div class="rpt-company-name">${escapeHtml(companyName)}</div>
        <div class="rpt-company-contact">${escapeHtml(contactLine || 'Wholesale Mandi Operations & Financial Ledger')}</div>
      </div>
      <div class="rpt-head-right">
        <div class="rpt-currency-badge">PKR</div>
        <div>${escapeHtml(generatedAt)}</div>
      </div>
    </div>

    <div class="rpt-titlebar">
      <div>
        <h1 class="rpt-title">${escapeHtml(spec?.title || 'Report')}</h1>
        ${spec?.description ? `<p class="rpt-desc">${escapeHtml(spec.description)}</p>` : ''}
      </div>
      ${spec?.statusLabel ? `<div class="rpt-status-pill">${escapeHtml(spec.statusLabel)}</div>` : ''}
    </div>

    ${renderMetadataSection(spec || {}, profile, generatedAt)}
    ${summaryHtml}
    ${contentHtml}
    ${footnoteHtml}

    <div class="rpt-footer">
      <span>Generated by ${escapeHtml(generatedBy)} · ${escapeHtml(companyName)} · All figures in PKR</span>
      <span>Computer-generated corporate report</span>
    </div>
  </div>`;
}

export function renderReportPrintHtml(spec, profile = {}) {
  const pageCss = buildPageRuleCss(spec, profile);
  const bodyHtml = buildReportPrintBodyHtml(spec, profile);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(spec?.title || 'Report')} — ${escapeHtml(profile?.name || 'Mandi Dispatch')}</title>
  <style>${REPORT_PRINT_CSS}</style>
  <style id="report-page-rule">${pageCss}</style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

let activePrintSpec = null;
const printListeners = new Set();

export function setActivePrintSpec(spec) {
  activePrintSpec = spec;
  for (const fn of printListeners) {
    fn(activePrintSpec);
  }
}

export function getActivePrintSpec() {
  return activePrintSpec;
}

export function subscribeActivePrintSpec(fn) {
  printListeners.add(fn);
  fn(activePrintSpec);
  return () => printListeners.delete(fn);
}

export function printReport(spec, profile = null) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (spec) {
    setActivePrintSpec(spec);
  }
  const effectiveSpec = spec || activePrintSpec;
  if (!effectiveSpec) {
    if (typeof window.print === 'function') window.print();
    return false;
  }

  const resolvedProfile = profile || effectiveSpec.profile || {};
  const html = renderReportPrintHtml(effectiveSpec, resolvedProfile);

  try {
    const existing = document.getElementById('erp-report-print-iframe');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'erp-report-print-iframe';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (frameDoc && iframe.contentWindow && typeof iframe.contentWindow.print === 'function') {
      frameDoc.open();
      frameDoc.write(html);
      frameDoc.close();

      let printed = false;
      const runFramePrint = () => {
        if (printed) return;
        printed = true;
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } catch {
          if (typeof window.print === 'function') window.print();
        }
      };

      iframe.onload = () => setTimeout(runFramePrint, 60);
      setTimeout(runFramePrint, 180);
      return true;
    }
    iframe.remove();
  } catch {
    // Fallback to portal + window.print below
  }

  if (typeof window.print === 'function') {
    window.print();
    return true;
  }
  return false;
}
