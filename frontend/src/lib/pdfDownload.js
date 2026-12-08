import regularFont from '@fontsource/arimo/files/arimo-latin-400-normal.woff2?inline';
import semiboldFont from '@fontsource/arimo/files/arimo-latin-600-normal.woff2?inline';
import boldFont from '@fontsource/arimo/files/arimo-latin-700-normal.woff2?inline';

export function withPdfFonts(html) {
  const css = `<style id="mandi-pdf-fonts">
@font-face{font-family:MandiPrint;src:url('${regularFont}') format('woff2');font-weight:400;font-display:swap}
@font-face{font-family:MandiPrint;src:url('${semiboldFont}') format('woff2');font-weight:500 600;font-display:swap}
@font-face{font-family:MandiPrint;src:url('${boldFont}') format('woff2');font-weight:700 900;font-display:swap}
html,body,.paper,.paper *{font-family:MandiPrint,Arial,sans-serif!important}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
</style>`;
  return html.replace('</head>', `${css}</head>`);
}

export async function downloadPdf(html, filename, format) {
  const response = await fetch('/api/v1/pdf/render', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ html, format }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error?.message || `PDF download failed (${response.status})`);
  }
  if (!(response.headers.get('content-type') || '').startsWith('application/pdf')) {
    throw new Error('PDF service returned an unexpected response.');
  }
  const blob = await response.blob();
  if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('Invalid PDF response.');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(filename || 'document').replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/\.pdf$/i, '')}.pdf`;
  document.body.appendChild(a);
  try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}
