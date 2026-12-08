import { parse, serialize } from 'parse5';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AppError, ValidationError } from '../utils/errors.js';

const tags = new Set('html head body title style article header footer section div span b strong small br p h1 h2 h3 table thead tbody tfoot tr th td colgroup col img svg rect path circle line g'.split(' '));
const attributes = new Set('class id style lang colspan rowspan width height alt viewBox xmlns aria-label role x y x1 x2 y1 y2 rx ry cx cy r d fill stroke stroke-width stroke-linejoin stroke-linecap preserveAspectRatio'.split(' '));
const safeImage = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const formats = new Set(['A4', '80mm', 'report']);

// Only inert printable markup is accepted. No scripts, navigation, remote images or frames.
export function preparePdfHtml(html, format) {
  if (typeof html !== 'string' || html.length < 20 || Buffer.byteLength(html, 'utf8') > 950_000 || !formats.has(format)) {
    throw new ValidationError('Invalid PDF template or paper format.');
  }
  const tree = parse(html);
  let count = 0;
  function clean(parent, depth = 0) {
    if (depth > 80) throw new ValidationError('PDF template is too deeply nested.');
    parent.childNodes = (parent.childNodes || []).filter((node) => {
      if (++count > 60_000) throw new ValidationError('PDF template is too large.');
      if (node.nodeName === '#text' || node.nodeName === '#documentType') return true;
      if (!tags.has(node.tagName)) return false;
      node.attrs = (node.attrs || []).filter((attr) => {
        if (attr.prefix) return false;
        if (attr.name === 'src') return node.tagName === 'img' && safeImage.test(attr.value);
        return attributes.has(attr.name);
      });
      clean(node, depth + 1);
      return true;
    });
  }
  clean(tree);
  const result = serialize(tree).replace('<head>', `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">`);
  if (format !== 'report' && !/class="[^"]*\bpaper\b/.test(result)) throw new ValidationError('Missing printable document.');
  return result;
}

function localBrowserPath() {
  const candidates = [process.env.PDF_CHROME_PATH];
  if (process.platform === 'win32') {
    for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) {
      if (base) candidates.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'), join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    candidates.push('/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser');
  }
  return candidates.find((p) => p && existsSync(p));
}

let active = 0;
export async function renderPdf(html, format) {
  const safeHtml = preparePdfHtml(html, format);
  if (active >= 2) throw new AppError(429, 'PDF_BUSY', 'PDF service is busy. Try again.');
  active++;
  let browser;
  try {
    const { default: puppeteer } = await import('puppeteer-core');
    const local = process.env.VERCEL ? undefined : localBrowserPath();
    let options;
    if (local) {
      options = { executablePath: local, headless: true, args: ['--disable-dev-shm-usage', '--disable-gpu'] };
    } else if (process.platform === 'linux') {
      const { default: chromium } = await import('@sparticuz/chromium');
      options = { executablePath: await chromium.executablePath(), args: chromium.args, headless: 'shell' };
    } else {
      throw new AppError(503, 'PDF_BROWSER_UNAVAILABLE', 'Install Chrome or configure PDF_CHROME_PATH on the server.');
    }
    browser = await puppeteer.launch({ ...options, timeout: 20_000, protocolTimeout: 25_000 });
    const page = await browser.newPage();
    // Sanitizer removes script elements and event handlers; CSP blocks page scripts.
    // Keep DevTools evaluation enabled for font readiness and thermal measurement.
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = req.url();
      void (url.startsWith('data:') || url === 'about:blank' ? req.continue() : req.abort()).catch(() => {});
    });
    const width = format === '80mm' ? 302 : format === 'report' ? 1123 : 794;
    await page.setViewport({ width, height: 1123, deviceScaleFactor: 1 });
    // Screen layout is the source of truth; CSS page breaks still apply during PDF generation.
    await page.emulateMediaType('screen');
    await page.setContent(safeHtml, { waitUntil: 'load', timeout: 15_000 });
    await page.evaluate(async () => {
      await Promise.race([document.fonts.ready, new Promise((_, reject) => setTimeout(() => reject(new Error('PDF font loading timed out')), 8000))]);
    });
    if (format === '80mm') {
      const height = await page.$eval('.paper', (el) => Math.ceil(el.getBoundingClientRect().height * 25.4 / 96 + 4));
      await page.addStyleTag({ content: `@page{size:80mm ${Math.max(45, Math.min(1000, height))}mm;margin:0}` });
    } else if (format === 'A4') {
      await page.addStyleTag({ content: '@page{size:A4;margin:12mm}' });
    }
    await page.addStyleTag({ content: '.printtools{display:none!important} tr,.brandhead,.metadata,.sign{break-inside:avoid} thead{display:table-header-group} .section-label{break-after:avoid} *{print-color-adjust:exact;-webkit-print-color-adjust:exact}' });
    const bytes = Buffer.from(await page.pdf({ printBackground: true, displayHeaderFooter: false, preferCSSPageSize: true, scale: 1, timeout: 25_000 }));
    if (bytes.length > 4_000_000) throw new AppError(413, 'PDF_TOO_LARGE', 'PDF exceeds the download limit. Use a smaller report date range.');
    return bytes;
  } finally {
    try { if (browser) await browser.close(); } finally { active--; }
  }
}
