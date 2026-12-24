import { formatKarachiDateTime } from '@/domain/dates';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeSpreadsheetText(value) {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function colLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function formatNumberDisplayLen(num, isInt) {
  if (!Number.isFinite(num)) return 4;
  return (
    Math.abs(num).toLocaleString('en-US', {
      minimumFractionDigits: isInt ? 0 : 2,
      maximumFractionDigits: isInt ? 2 : 2,
    }).length + (num < 0 ? 1 : 0)
  );
}

function isQtyLikeHeader(label) {
  return (
    /\bqty\b|stock in|stock out/i.test(String(label || '')) &&
    !/rate|cost|value|avg/i.test(String(label || ''))
  );
}

function normalizeHeadersList(headers = []) {
  return headers.map((h) => (h && typeof h === 'object' ? String(h.label || '') : String(h ?? '')));
}

function buildWorksheetXml({
  title = '',
  subtitle = '',
  profile = null,
  periodLabel = '',
  filters = [],
  generatedBy = '',
  footnote = '',
  orientation = '',
  headers = [],
  rows = [],
  totalsRow = null,
  moneyColumns = [],
  numericColumns = [],
  statementRows = null,
  statementBlocks = null,
  proofBar = null,
}) {
  // Normalize Statement Rows / Balance Sheet Blocks into tabular rows when present
  let effectiveHeaders = normalizeHeadersList(headers);
  let effectiveRows = rows;
  let effectiveTotals = totalsRow;
  const effectiveRowKinds = [];

  if (Array.isArray(statementBlocks) && statementBlocks.length) {
    effectiveHeaders = ['Section / Account', 'Category', 'Amount (PKR)'];
    effectiveRows = [];
    for (const blk of statementBlocks) {
      effectiveRowKinds.push('section');
      effectiveRows.push([String(blk.title || '').toUpperCase(), '', '']);
      if (!blk.rows?.length) {
        effectiveRowKinds.push('data');
        effectiveRows.push(['No balances', blk.title || '', 0]);
      } else {
        for (const item of blk.rows) {
          effectiveRowKinds.push('data');
          effectiveRows.push([item.name, blk.title || '', Number(item.amount || 0)]);
        }
      }
      effectiveRowKinds.push('subtotal');
      effectiveRows.push([blk.totalLabel, blk.title || '', Number(blk.totalAmount || 0)]);
    }
    if (proofBar) {
      effectiveTotals = [proofBar.left, proofBar.right, ''];
    }
  } else if (Array.isArray(statementRows) && statementRows.length) {
    effectiveHeaders = effectiveHeaders.length ? effectiveHeaders : ['Particulars', 'Amount (PKR)'];
    effectiveRows = statementRows.map((r) => {
      if (r.type === 'section') {
        effectiveRowKinds.push('section');
        return [r.label, ''];
      }
      if (r.type === 'summary') {
        effectiveRowKinds.push('subtotal');
        return [r.label, Number(r.amount || 0)];
      }
      effectiveRowKinds.push('data');
      return [`   ${r.label}`, Number(r.amount || 0)];
    });
  }

  const colCount = Math.max(1, effectiveHeaders.length);
  const lastCol = colLetter(colCount - 1);
  const effectiveOrientation =
    orientation === 'portrait' || orientation === 'landscape'
      ? orientation
      : colCount >= 5
        ? 'landscape'
        : 'portrait';

  const companyName = profile?.name || 'Mandi Dispatch';
  const contactLine =
    [profile?.address, profile?.phone, profile?.email].filter(Boolean).join(' · ') ||
    'Wholesale Mandi Operations & Financial Ledger';
  const activeFilters = (filters || []).filter(
    (f) => f && f.value !== '' && f.value !== undefined && f.value !== null
  );
  const filterSummary = activeFilters.length
    ? activeFilters.map((f) => `${f.label}: ${f.value}`).join(' | ')
    : 'All records (no extra filters)';
  const periodText = periodLabel || subtitle || 'All dates · PKR';
  const genAt = formatKarachiDateTime(new Date().toISOString());
  const genBy = generatedBy || profile?.preparedBy || `${companyName} Operator`;

  // Style IDs (must match buildXlsxUint8Array cellXfs indices):
  // 0: Normal wrapped text left, bordered (even data row)
  // 1: Zebra wrapped text left, bordered (odd data row)
  // 2: Money #,##0.00 right, bordered (even)
  // 3: Money #,##0.00 right, bordered (odd)
  // 4: Qty #,##0.## right, bordered (even)
  // 5: Qty #,##0.## right, bordered (odd)
  // 6: Navy Company Banner (white bold 13pt, fill #0F294A, center/center)
  // 7: Report Title (navy bold 12pt, center/center)
  // 8: Meta Label (bold muted #475569 9.5pt, light fill #F8FAFC, left/center, border)
  // 9: Meta Value (ink #0F172A 9.5pt, left/center, border)
  // 10: Navy Table Header (white bold 10pt, fill #0F294A, wrapped center/center, border)
  // 11: Grand Total Text (navy bold 10pt, fill #E2E8F0, left/center, top thin + bottom double)
  // 12: Grand Total Money #,##0.00 (navy bold 10pt, fill #E2E8F0, right/center, top thin + bottom double)
  // 13: Grand Total Qty #,##0.## (navy bold 10pt, fill #E2E8F0, right/center, top thin + bottom double)
  // 14: Footnote (italic muted 9pt, left/center)
  // 15: Statement Section Header (bold navy 10pt, fill #EDF2F7, left/center, border)
  // 16: Statement Subtotal Text (bold navy 10pt, fill #F1F5F9, left/center, border)
  // 17: Statement Subtotal Money (bold navy 10pt, fill #F1F5F9, right/center, #,##0.00, border)
  // 18: Transparent spacer

  const allRows = [];
  const merges = [];

  const addFullMergedRow = (text, styleId, height) => {
    const rowNum = allRows.length + 1;
    const cells = [];
    for (let c = 0; c < colCount; c += 1) {
      cells.push({ type: 'text', value: c === 0 ? text : '', style: styleId });
    }
    allRows.push({ cells, height });
    if (colCount > 1) {
      merges.push(`A${rowNum}:${lastCol}${rowNum}`);
    }
    return rowNum;
  };

  // Row 1: Branded Navy Banner
  addFullMergedRow(`${companyName} — Mandi Dispatch & Financial ERP`, 6, 30);
  // Row 2: Clear Report Title
  addFullMergedRow(String(title || 'FINANCIAL REPORT').toUpperCase(), 7, 24);

  // Compact metadata grid: label, value, label, value on the same row.
  const metaAreas = [];
  const addMetaPairRow = (lLabel, lVal, rLabel, rVal) => {
    const rowNum = allRows.length + 1;
    const cells = Array.from({ length: colCount }, () => ({ type: 'text', value: '', style: 9 }));
    const putArea = (start, end, value, style) => {
      cells[start] = { type: 'text', value: String(value ?? ''), style };
      if (end - start > 1) merges.push(`${colLetter(start)}${rowNum}:${colLetter(end - 1)}${rowNum}`);
      return { start, end, value: String(value ?? '') };
    };
    let areas;
    if (colCount >= 4) {
      const split = Math.floor(colCount / 2);
      areas = [putArea(0, 1, lLabel, 8), putArea(1, split, lVal, 9),
        putArea(split, split + 1, rLabel, 8), putArea(split + 1, colCount, rVal, 9)];
    } else if (colCount >= 2) {
      const split = Math.floor(colCount / 2);
      areas = [putArea(0, split, `${lLabel}: ${lVal ?? ''}`, 9),
        putArea(split, colCount, `${rLabel}: ${rVal ?? ''}`, 9)];
    } else {
      areas = [putArea(0, 1, `${lLabel}: ${lVal ?? ''}\n${rLabel}: ${rVal ?? ''}`, 9)];
    }
    const row = { cells, height: 19 };
    allRows.push(row);
    metaAreas.push({ row, areas });
  };

  addMetaPairRow('Reporting Period', periodText, 'Applied Filters', filterSummary);
  addMetaPairRow('Business Contact', contactLine, 'Generated At', `${genAt} (PKT)`);
  addMetaPairRow('Generated By', genBy, 'Currency / Basis', 'PKR · Audited ERP Records');

  // Row 6: Spacer
  allRows.push({ cells: [], height: 8 });

  // Row 7: Table Header Row (Dark Navy + Bold White Wrapped)
  const headerRowNum = allRows.length + 1;
  const maxHeaderWordsHeight = effectiveHeaders.some((h) => String(h).length > 14) ? 32 : 26;
  allRows.push({
    cells: effectiveHeaders.map((h) => ({ type: 'text', value: h, style: 10 })),
    height: maxHeaderWordsHeight,
  });

  // Determine numeric / qty columns for width and format detection
  const moneySet = new Set(moneyColumns || []);
  const numericSet = new Set(numericColumns || []);
  const colIntFlags = effectiveHeaders.map((h, idx) => {
    if (moneySet.has(idx)) return false;
    if (isQtyLikeHeader(h)) return true;
    return false;
  });

  // Track Column Max Character Widths
  const colWidths = effectiveHeaders.map((h, idx) => {
    const words = String(h || '')
      .split(/\s+/)
      .filter(Boolean);
    const longestWord = words.reduce((m, w) => Math.max(m, w.length), 0);
    const targetTwoLine = Math.ceil(String(h || '').length / 2);
    let w = Math.max(longestWord + 4, Math.min(22, targetTwoLine + 4));
    if (numericSet.has(idx) || moneySet.has(idx)) w = Math.max(w, 13);
    if (/date/i.test(String(h))) w = Math.max(w, 12.5);
    if (/particulars|account|description|narration|lines|name/i.test(String(h)))
      w = Math.max(w, 24);
    return w;
  });

  // Data Rows
  const firstDataRowNum = allRows.length + 1;
  effectiveRows.forEach((row, rIdx) => {
    const rowKind = effectiveRowKinds[rIdx] || 'data';
    const isOdd = rIdx % 2 === 1;
    let rowMaxLines = 1;

    const cells = effectiveHeaders.map((_, cIdx) => {
      const raw = Array.isArray(row) ? row[cIdx] : row?.[cIdx];
      if (rowKind === 'section') {
        return { type: 'text', value: cIdx === 0 ? String(raw ?? '') : '', style: 15 };
      }
      if (rowKind === 'subtotal') {
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          const len = formatNumberDisplayLen(raw, colIntFlags[cIdx]);
          colWidths[cIdx] = Math.max(colWidths[cIdx], len + 3);
          return { type: 'number', value: raw, style: 17 };
        }
        const txt = String(raw ?? '');
        colWidths[cIdx] = Math.max(colWidths[cIdx], Math.min(40, txt.length + 3));
        return { type: 'text', value: txt, style: 16 };
      }

      if (raw && typeof raw === 'object' && 'value' in raw) {
        return raw;
      }
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        const isInt = colIntFlags[cIdx];
        const len = formatNumberDisplayLen(raw, isInt);
        colWidths[cIdx] = Math.max(colWidths[cIdx], len + 3);
        const style = isInt ? (isOdd ? 5 : 4) : isOdd ? 3 : 2;
        return { type: 'number', value: raw, style };
      }
      const txt = String(raw ?? '');
      const approxColW = colWidths[cIdx];
      const wrappedLines = Math.max(1, Math.ceil(txt.length / Math.max(18, approxColW)));
      if (wrappedLines > rowMaxLines) rowMaxLines = Math.min(4, wrappedLines);
      colWidths[cIdx] = Math.max(colWidths[cIdx], Math.min(38, txt.length + 2.5));
      return { type: 'text', value: txt, style: isOdd ? 1 : 0 };
    });

    if (rowKind === 'section' && colCount > 1) {
      const rNum = allRows.length + 1;
      merges.push(`A${rNum}:${lastCol}${rNum}`);
    }
    allRows.push({
      cells,
      height:
        rowKind === 'section' || rowKind === 'subtotal' ? 21 : Math.max(19, rowMaxLines * 14 + 5),
    });
  });

  const lastDataRowNum = Math.max(headerRowNum, allRows.length);

  // Totals Row (Grand Total with double bottom border)
  if (effectiveTotals && effectiveTotals.length) {
    const totalsCells = effectiveHeaders.map((_, cIdx) => {
      const cell = effectiveTotals[cIdx];
      if (cell && typeof cell === 'object' && 'value' in cell) {
        return { ...cell, style: cell.type === 'number' ? 12 : 11 };
      }
      if (typeof cell === 'number' && Number.isFinite(cell)) {
        const isInt = colIntFlags[cIdx];
        const len = formatNumberDisplayLen(cell, isInt);
        colWidths[cIdx] = Math.max(colWidths[cIdx], len + 3);
        return { type: 'number', value: cell, style: isInt ? 13 : 12 };
      }
      const label =
        cIdx === 0 && String(cell ?? '').toLowerCase() === 'total' ? 'GRAND TOTAL' : (cell ?? '');
      return { type: 'text', value: label, style: 11 };
    });
    allRows.push({ cells: totalsCells, height: 22 });
  }

  // Footnote row
  if (footnote) {
    allRows.push({ cells: [], height: 8 });
    addFullMergedRow(`Accounting Note: ${footnote}`, 14, 24);
  }

  // Give label columns enough width without doubling the header spacing.
  if (colCount >= 4) {
    colWidths[0] = Math.max(colWidths[0], 20);
    const split = Math.floor(colCount / 2);
    colWidths[split] = Math.max(colWidths[split], 20);
  }
  const widthAt = (i) => Math.min(42, Math.max(11, colWidths[i] || 11));
  for (const { row, areas } of metaAreas) {
    const lines = Math.max(...areas.map(({ start, end, value }) => {
      const width = Array.from({ length: end - start }, (_, i) => widthAt(start + i)).reduce((a, b) => a + b, 0);
      return value.split('\n').reduce((n, line) =>
        n + Math.max(1, Math.ceil(line.length / Math.max(6, width - 3))), 0);
    }));
    row.height = Math.min(400, Math.max(19, lines * 13 + 5));
  }

  // Clamp final column widths cleanly
  const colsXml = `<cols>${colWidths
    .map((w, i) => {
      const clamped = Math.min(42, Math.max(11, Number(w.toFixed(1))));
      return `<col min="${i + 1}" max="${i + 1}" width="${clamped}" customWidth="1" bestFit="1"/>`;
    })
    .join('')}</cols>`;

  const rowXml = allRows
    .map((r, rIdx) => {
      const rNum = rIdx + 1;
      const htAttr = r.height ? ` ht="${r.height}" customHeight="1"` : '';
      if (!r.cells.length) return `<row r="${rNum}"${htAttr}/>`;
      const cellsXml = r.cells
        .map((c, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          const sAttr = c.style !== undefined && c.style !== null ? ` s="${c.style}"` : '';
          if (c.type === 'number') {
            const num = Number(c.value);
            if (!Number.isFinite(num)) {
              return `<c r="${ref}" t="inlineStr"${sAttr}><is><t>—</t></is></c>`;
            }
            return `<c r="${ref}" t="n"${sAttr}><v>${num}</v></c>`;
          }
          const safe = escapeXml(sanitizeSpreadsheetText(c.value));
          return `<c r="${ref}" t="inlineStr"${sAttr}><is><t>${safe}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}"${htAttr}>${cellsXml}</row>`;
    })
    .join('');

  // AutoFilter on header + data rows (skipping statement-only layouts where column sorting makes no sense)
  const isTabular =
    !(Array.isArray(statementRows) && statementRows.length) &&
    !(Array.isArray(statementBlocks) && statementBlocks.length);
  const autoFilterXml =
    isTabular && effectiveRows.length > 0 && lastDataRowNum >= firstDataRowNum
      ? `<autoFilter ref="A${headerRowNum}:${lastCol}${lastDataRowNum}"/>`
      : isTabular
        ? `<autoFilter ref="A${headerRowNum}:${lastCol}${headerRowNum}"/>`
        : '';

  const mergeCellsXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="${headerRowNum}" topLeftCell="A${headerRowNum + 1}" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="19"/>
  ${colsXml}
  <sheetData>${rowXml}</sheetData>
  ${autoFilterXml}
  ${mergeCellsXml}
  <pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
  <pageSetup orientation="${effectiveOrientation}" paperSize="9" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

function buildZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + endRecord.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(endRecord, pos);
  return out;
}

export function buildXlsxUint8Array(options = {}) {
  const { sheetName = 'Report' } = options;
  const safeSheet =
    escapeXml(
      String(sheetName)
        .slice(0, 31)
        .replace(/[\\/*?:[\]]/g, '_')
    ) || 'Report';

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const thinDataBorder =
    '<left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/>';
  const navyHeaderBorder =
    '<left style="thin"><color rgb="FF1E3A5F"/></left><right style="thin"><color rgb="FF1E3A5F"/></right><top style="thin"><color rgb="FF0F294A"/></top><bottom style="medium"><color rgb="FF0F294A"/></bottom><diagonal/>';
  const grandTotalBorder =
    '<left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FF0F294A"/></top><bottom style="double"><color rgb="FF0F294A"/></bottom><diagonal/>';

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0.##"/>
  </numFmts>
  <fonts count="9">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><color rgb="FF0F294A"/><name val="Calibri"/></font>
    <font><b/><sz val="9.5"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><sz val="9.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F294A"/><name val="Calibri"/></font>
    <font><i/><sz val="9"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E3A5F"/><name val="Calibri"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F294A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF4F7FA"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEDF2F7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="4">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>${thinDataBorder}</border>
    <border>${navyHeaderBorder}</border>
    <border>${grandTotalBorder}</border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="19">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="6" fillId="5" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="6" fillId="5" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="5" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="6" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  </cellXfs>
</styleSheet>`;

  const sheet1 = buildWorksheetXml(options);

  return buildZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/_rels/workbook.xml.rels', content: wbRels },
    { name: 'xl/styles.xml', content: styles },
    { name: 'xl/worksheets/sheet1.xml', content: sheet1 },
  ]);
}

export function exportReportXlsx({
  filename = 'report.xlsx',
  sheetName = 'Report',
  title = '',
  subtitle = '',
  profile = null,
  periodLabel = '',
  filters = [],
  generatedBy = '',
  footnote = '',
  orientation = '',
  headers = [],
  rows = [],
  totalsRow = null,
  moneyColumns = [],
  numericColumns = [],
  statementRows = null,
  statementBlocks = null,
  proofBar = null,
}) {
  const bytes = buildXlsxUint8Array({
    sheetName,
    title,
    subtitle,
    profile,
    periodLabel,
    filters,
    generatedBy,
    footnote,
    orientation,
    headers,
    rows,
    totalsRow,
    moneyColumns,
    numericColumns,
    statementRows,
    statementBlocks,
    proofBar,
  });
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return bytes;
}

export function exportPrintSpecXlsx(spec, { filename, sheetName, profile = null } = {}) {
  if (!spec) return null;
  const resolvedName =
    filename ||
    `${String(spec.title || 'report')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}.xlsx`;
  return exportReportXlsx({
    filename: resolvedName,
    sheetName: sheetName || spec.sheetName || spec.title || 'Report',
    title: spec.title,
    subtitle: spec.description,
    profile: profile || spec.profile || null,
    periodLabel: spec.periodLabel,
    filters: spec.filters || [],
    generatedBy: spec.generatedBy || '',
    footnote: spec.footnote || '',
    orientation: spec.orientation || '',
    headers: spec.headers || [],
    rows: spec.rows || [],
    totalsRow: spec.totalsRow || null,
    moneyColumns: spec.moneyColumns || [],
    numericColumns: spec.numericColumns || [],
    statementRows: spec.statementRows || null,
    statementBlocks: spec.statementBlocks || null,
    proofBar: spec.proofBar || null,
  });
}

export function printCurrentReport() {
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
  }
}
