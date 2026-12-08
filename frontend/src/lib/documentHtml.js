function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderBrandLogo(profile) {
  if (
    typeof profile?.logo === 'string' &&
    /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(profile.logo)
  ) {
    return `<img class="doc-logo" alt="Company logo" src="${escapeHtml(profile.logo)}" />`;
  }
  return `<svg class="doc-logo" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-label="Company icon">
    <rect x="2" y="2" width="60" height="60" rx="12" fill="none" stroke="currentColor" stroke-width="2"/>
    <path d="M12 18h27v24H12zM39 26h8l7 9v7H39M39 35h15" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="22" cy="44" r="5" fill="white" stroke="currentColor" stroke-width="3"/>
    <circle cx="46" cy="44" r="5" fill="white" stroke="currentColor" stroke-width="3"/>
  </svg>`;
}

const DOCUMENT_CSS = `
*{box-sizing:border-box}
html,body{margin:0;background:#fff;color:#111827;font:12px Arial,sans-serif;line-height:1.42}
.paper{margin:0 auto;background:#fff;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.thermal{width:72mm;padding:3mm 0;color:#111;font-size:11px}
.a4{width:186mm;max-width:100%;padding:2mm 0;font-size:12px}
.brandhead{display:flex;align-items:center;gap:14px;border-bottom:2px solid #3569a8;padding-bottom:14px}
.doc-logo{width:46px;height:46px;object-fit:contain;flex-shrink:0;color:#3569a8}
.business{font-size:21px;font-weight:750;letter-spacing:-.3px;line-height:1.15}
.contact{font-size:11px;color:#526176;margin-top:2px}
.currency{margin-left:auto;color:#526176;font-size:11px;font-weight:600}
.doctype{font-size:18px;font-weight:700;margin:16px 0 10px;color:#172b40;letter-spacing:.3px;display:flex;justify-content:space-between;align-items:center}
.docstatus{font-size:11px;padding:2px 8px;border:1px solid #d7e0ea;border-radius:4px;background:#f4f6f8;color:#172b40}
.voidbox{border:1px solid #e4b4b4;background:#fdf2f2;color:#9b1c1c;padding:8px 10px;border-radius:4px;margin-bottom:12px;font-size:11px}
.metadata{display:grid;grid-template-columns:1fr 1fr;gap:8px 18px;background:#f4f6f9;border:1px solid #dbe3ed;padding:12px;margin-bottom:14px}
.metadata div{display:flex;flex-direction:column;gap:2px;min-width:0}
.metadata span{font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:.35px}
.metadata b{font-size:12px}
.section-label{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#304762;margin:13px 0 6px}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th,td{text-align:left;vertical-align:top;padding:7px 8px;border-bottom:1px solid #e1e7ee;overflow-wrap:anywhere}
th{background:#e9eff6;color:#314c69;font-size:10px;text-transform:uppercase;letter-spacing:.2px}
td:last-child,th:last-child{text-align:right}
.items th:first-child{width:38%}
.items td:not(:first-child),.items th:not(:first-child){text-align:right}
.items small{display:block;margin-top:2px;font-size:10px;color:#526176}
.pairs td:first-child,.pairs th:first-child{width:58%}
.totals{margin:14px 0 0 auto;width:68%}
.totals td{padding:6px 8px}
.em td{font-weight:700;border-top:1px solid #adbdcf;background:#f0f4f9}
.paper footer{border-top:1px solid #cbd5e1;margin-top:18px;padding-top:8px;color:#64748b;font-size:10px}
.sign{display:flex;justify-content:space-between;margin-top:34px}
.sign span{border-top:1px solid #9aa8b8;width:36%;padding-top:5px}

.thermal .brandhead{display:block;text-align:center;border:0;padding:0 0 7px}
.thermal .doc-logo{width:40px;height:40px;color:#111;filter:grayscale(1);margin:0 auto}
.thermal .business{font-size:16px;line-height:1.2;margin:5px 0}
.thermal .contact{color:#111;font-size:10px}
.thermal .doctype{display:block;text-align:center;font-size:12px;color:#111;margin:6px 0;padding:6px 0;border-top:1px dashed #333;border-bottom:1px dashed #333}
.thermal .docstatus{display:inline-block;margin-left:6px;font-size:9.5px;border-color:#333;background:#fff}
.thermal .metadata{display:block;background:none;border:0;padding:0;margin:0 0 8px}
.thermal .metadata div{display:flex;flex-direction:row;justify-content:space-between;gap:7px;padding:2px 0}
.thermal .metadata span{font-size:10px;text-transform:none;color:#111;letter-spacing:0;flex:0 0 38%}
.thermal .metadata b{text-align:right;font-size:10.5px}
.thermal .section-label{font-size:10px;color:#111;margin:8px 0 3px}
.thermal th,.thermal td{padding:4px 0;border-bottom:1px dotted #a4a4a4;font-size:10.5px}
.thermal th{background:#fff;border-top:1px solid #333;border-bottom:1px solid #333;color:#111;font-size:9px}
.thermal th:first-child,.thermal td:first-child{padding-right:6px;width:64%}
.thermal .items small{color:#111;font-size:9px}
.thermal .totals{width:100%;margin-top:7px}
.thermal .em td{background:#fff;border-top:1px solid #333;font-size:11px}
.thermal footer{text-align:center;border-top:1px dashed #333;color:#111;margin-top:10px;font-size:9px}

/* MANDI_PRINT_READABILITY_V1 */
.a4{font-size:10.5pt;line-height:1.45;color:#111827}
.a4 .business{font-size:18pt;font-weight:700}
.a4 .contact,.a4 .currency{font-size:10pt;color:#334155}
.a4 .doctype{font-size:15pt}
.a4 .docstatus,.a4 .voidbox{font-size:10pt}
.a4 .metadata span{font-size:9pt;color:#334155;font-weight:600;letter-spacing:0}
.a4 .metadata b{font-size:10.5pt}
.a4 .section-label,.a4 th{font-size:9.5pt;color:#24364b}
.a4 td{font-size:10.5pt}
.a4 .items small,.a4 footer{font-size:9pt;color:#334155}
.a4 .sign span{font-size:9pt}
.thermal{font-size:9pt;line-height:1.35;color:#111}
.thermal .business{font-size:13pt}
.thermal .contact,.thermal .metadata span,.thermal .metadata b{font-size:8.5pt}
.thermal .doctype{font-size:10pt}
.thermal .docstatus,.thermal .section-label,.thermal th,.thermal .items small,.thermal footer{font-size:8pt}
.thermal td,.thermal .em td{font-size:9pt}
.thermal .voidbox{font-size:8.5pt}
.paper td,.paper .metadata b{overflow-wrap:anywhere}
@media print{.paper .section-label{break-after:avoid}.paper .sign{break-inside:avoid}.paper .docstatus{white-space:normal}}
.printtools{display:flex;justify-content:center;gap:8px;padding:12px;background:#edf2f7;margin-bottom:12px}
.printtools button{border:1px solid #bac8d9;background:#fff;color:#193e69;border-radius:5px;padding:8px 14px;font:600 12px Arial;cursor:pointer}
@media print{
  .printtools{display:none!important}
  body{background:#fff!important}
  .paper{margin:0 auto}
  .thermal{width:72mm}
  .a4{width:186mm}
  .paper tr{break-inside:avoid}
  .brandhead,.metadata{break-inside:avoid}
  thead{display:table-header-group}
  *{print-color-adjust:exact;-webkit-print-color-adjust:exact}
}
`;

export function renderDocumentBody(doc, format = '80mm') {
  const isA4 = format === 'A4';
  const p = doc.profile || {};

  const metaHtml = [
    { label: 'Reference', value: doc.ref },
    { label: 'Date', value: doc.date || '—' },
    { label: 'Party / Account', value: doc.partyName || '—' },
    ...(doc.partyMeta ? [{ label: 'Party Details', value: doc.partyMeta }] : []),
    ...(doc.metadata || []),
  ]
    .map(
      (m) => `<div><span>${escapeHtml(m.label)}</span><b>${escapeHtml(m.value || '—')}</b></div>`
    )
    .join('');

  const settlementsHtml =
    doc.kind === 'voucher' && (doc.settlements || []).length
      ? `<div class="section-label">${isA4 ? 'Bill-Wise Settlement Details' : 'Bill-Wise Settlement'}</div>
       <table class="items">
         <thead>
           <tr>${
             isA4
               ? `<th>Bill Reference</th><th>Original Amount</th><th>Previously ${doc.isReceipt ? 'Received' : 'Paid'}</th><th>Current ${doc.isReceipt ? 'Receipt' : 'Payment'}</th><th>Remaining</th>`
               : `<th>Bill / Settlement Breakdown</th><th>${doc.isReceipt ? 'Received' : 'Paid'}</th>`
           }</tr>
         </thead>
         <tbody>
           ${doc.settlements
             .map((st) =>
               isA4
                 ? `<tr><td><b>${escapeHtml(st.billRef)}</b><small>${escapeHtml(st.desc)}</small></td><td style="white-space:nowrap">${escapeHtml(st.originalAmount)}</td><td style="white-space:nowrap">${escapeHtml(st.previouslySettled)}</td><td style="white-space:nowrap"><b>${escapeHtml(st.currentPayment)}</b></td><td style="white-space:nowrap">${escapeHtml(st.remainingOutstanding)}</td></tr>`
                 : `<tr><td><b>${escapeHtml(st.billRef)}</b><small>${escapeHtml(st.desc)}<br/>Orig: Rs. ${escapeHtml(st.originalAmount)} · Prev: Rs. ${escapeHtml(st.previouslySettled)} · Rem: Rs. ${escapeHtml(st.remainingOutstanding)}</small></td><td style="white-space:nowrap"><b>${escapeHtml(st.currentPayment)}</b></td></tr>`
             )
             .join('')}
         </tbody>
       </table>`
      : '';

  const itemsHtml = (doc.items || []).length
    ? `<div class="section-label">Line Items</div>
       <table class="items">
         <thead>
           <tr>${
             isA4
               ? '<th>Item / Particulars</th><th>Qty</th><th>Rate</th><th>Discount</th><th>Amount</th>'
               : '<th>Item / Qty × Rate</th><th>Amount</th>'
           }</tr>
         </thead>
         <tbody>
           ${doc.items
             .map((it) =>
               isA4
                 ? `<tr><td>${escapeHtml(it.name)}</td><td>${escapeHtml(it.qty)}</td><td>${escapeHtml(it.rate)}</td><td>${escapeHtml(it.discount)}</td><td>${escapeHtml(it.total)}</td></tr>`
                 : `<tr><td><b>${escapeHtml(it.name)}</b><small>${escapeHtml(it.qty)} × ${escapeHtml(it.rate)}${it.discount && it.discount !== '0.00' ? ` · Disc ${escapeHtml(it.discount)}` : ''}</small></td><td>${escapeHtml(it.total)}</td></tr>`
             )
             .join('')}
         </tbody>
       </table>`
    : '';

  const detailsHtml = (doc.details || []).length
    ? `<div class="section-label">Additional Details</div>
       <table class="pairs">
         <thead><tr><th>Particulars</th><th>Details</th></tr></thead>
         <tbody>
           ${doc.details
             .map(
               (d) =>
                 `<tr><td>${escapeHtml(d.label)}</td><td>${escapeHtml(d.value || '—')}</td></tr>`
             )
             .join('')}
         </tbody>
       </table>`
    : '';

  const paymentsHtml = (doc.payments || []).length
    ? `<div class="section-label">Subsequent Payments / Receipts</div>
       <table class="pairs">
         <thead><tr><th>Date · Voucher · Account</th><th>Amount (PKR)</th></tr></thead>
         <tbody>
           ${doc.payments
             .map(
               (pm) =>
                 `<tr><td>${escapeHtml(pm.date)} · ${escapeHtml(pm.voucher)} · ${escapeHtml(pm.account)}</td><td>${escapeHtml(pm.amount)}</td></tr>`
             )
             .join('')}
         </tbody>
       </table>`
    : '';

  const summaryHtml = (doc.summary || []).length
    ? `<section class="totals">
         <div class="section-label">Financial Summary</div>
         <table class="pairs">
           <tbody>
             ${doc.summary
               .map(
                 (s) =>
                   `<tr class="${s.emphasize ? 'em' : ''}"><td>${escapeHtml(s.label)}</td><td>${escapeHtml(s.value || '—')}</td></tr>`
               )
               .join('')}
           </tbody>
         </table>
       </section>`
    : '';

  const voidHtml = doc.voidNotice
    ? `<div class="voidbox">
         <strong>Voided / Reversed (${escapeHtml(doc.voidNotice.date)})</strong> ·
         Refund: Rs. ${escapeHtml(doc.voidNotice.refund)} ·
         Cancelled: Rs. ${escapeHtml(doc.voidNotice.cancelled)} ·
         Reason: ${escapeHtml(doc.voidNotice.reason)}
         ${doc.voidNotice.actor ? ` · Actor: ${escapeHtml(doc.voidNotice.actor)}` : ''}
       </div>`
    : '';

  return `<article class="paper ${isA4 ? 'a4' : 'thermal'}">
    <header class="brandhead">
      ${renderBrandLogo(p)}
      <div>
        <div class="business">${escapeHtml(p.name || 'Mandi Dispatch')}</div>
        ${p.address ? `<div class="contact">${escapeHtml(p.address)}</div>` : ''}
        ${p.phone ? `<div class="contact">${escapeHtml(p.phone)}</div>` : ''}
        ${p.email ? `<div class="contact">${escapeHtml(p.email)}</div>` : ''}
      </div>
      ${isA4 ? '<div class="currency">PKR</div>' : ''}
    </header>
    <div class="doctype">
      <span>${escapeHtml(doc.title)}</span>
      ${doc.status ? `<span class="docstatus">${escapeHtml(doc.status)}</span>` : ''}
    </div>
    ${voidHtml}
    <section class="metadata">${metaHtml}</section>
    ${settlementsHtml}
    ${itemsHtml}
    ${detailsHtml}
    ${paymentsHtml}
    ${summaryHtml}
    <footer>
      <div>All amounts in PKR · Recorded by: ${escapeHtml(doc.actor || 'System')} · Generated: ${escapeHtml(doc.generatedAt || '')}</div>
      ${isA4 ? '<div class="sign"><span>Prepared by</span><span>Authorized signature</span></div>' : ''}
      <div style="text-align:center;font-weight:600;margin-top:6px;color:#111">Powered by iSysware</div>
    </footer>
  </article>`;
}

export function renderDocumentHtml(doc, format = '80mm', { preview = false } = {}) {
  const isA4 = format === 'A4';
  const autoHeightScript = isA4
    ? ''
    : `<script>
        function sizePage() {
          var el = document.querySelector('.paper');
          if (!el) return;
          var h = Math.ceil(el.getBoundingClientRect().height * 25.4 / 96 + 4);
          document.getElementById('page-size').textContent = '@page{size:80mm ' + Math.max(45, Math.min(297, h)) + 'mm;margin:0}';
        }
        window.addEventListener('load', sizePage);
        window.addEventListener('beforeprint', sizePage);
      </script>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(doc.title)} — ${escapeHtml(doc.ref)}</title>
  <style>${DOCUMENT_CSS}</style>
  <style id="page-size">@page{size:${isA4 ? 'A4' : '80mm 297mm'};margin:${isA4 ? '12mm' : '0'}}</style>
</head>
<body>
  ${preview ? '' : '<div class="printtools"><button onclick="window.print()">Print / Save PDF</button></div>'}
  ${renderDocumentBody(doc, format)}
  ${autoHeightScript}
</body>
</html>`;
}

export function downloadDocumentHtml(doc, format = '80mm') {
  const html = renderDocumentHtml(doc, format, { preview: false });
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(doc.ref || 'document').replace(/[^a-zA-Z0-9_-]/g, '_')}-${format}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return html;
}

export function openDocumentPrintWindow(doc, format = '80mm') {
  const html = renderDocumentHtml(doc, format, { preview: false });
  const w = window.open(
    '',
    '_blank',
    format === 'A4' ? 'width=920,height=860' : 'width=460,height=760'
  );
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  return true;
}
