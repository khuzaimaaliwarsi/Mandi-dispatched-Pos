import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparePdfHtml, renderPdf } from '../src/services/pdfRender.js';
const html = '<!doctype html><html><head><style>.paper{color:black}</style></head><body><article class="paper"><b>VOID-00002</b><script>alert(1)</script><img src="https://example.com/leak" onerror="alert(1)"><iframe src="file:///etc/passwd"></iframe><svg viewBox="0 0 64 64"><path d="M1 1L2 2"/></svg></article></body></html>';
test('PDF rendering retains printable values and CSS, strips active markup', () => {
  const out = preparePdfHtml(html,'A4');
  assert.match(out,/VOID-00002/); assert.match(out,/\.paper\{color:black\}/);
  assert.match(out,/Content-Security-Policy/); assert.doesNotMatch(out,/<script|<iframe|onerror=|https:\/\/example|file:\/\//);
  assert.match(out,/viewBox="0 0 64 64"/);
});
test('rejects invalid format and oversized requests', () => {
  assert.throws(()=>preparePdfHtml(html,'Letter'));
  assert.throws(()=>preparePdfHtml('x'.repeat(950001),'A4'));
});
test('report markup is supported and document markup requires paper', () => {
  assert.match(preparePdfHtml('<html><body><table><tr><td>935,490</td></tr></table></body></html>','report'),/935,490/);
  assert.throws(()=>preparePdfHtml('<html><body>No paper</body></html>','80mm'));
});

// Run explicitly during installation; routine suite stays independent of Chromium.
test('real browser can generate both PDF formats', { skip: process.env.MANDI_PDF_SMOKE !== '1', timeout: 120000 }, async () => {
  for (const format of ['A4','80mm']) {
    const bytes = await renderPdf(html, format);
    assert.equal(bytes.subarray(0,5).toString(), '%PDF-');
    assert.ok(bytes.length > 1000);
  }
});
