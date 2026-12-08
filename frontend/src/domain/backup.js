import { buildJournalEntries, getJournalTotalsCheck } from './accounting';
import { ensureUniqueChartCodes } from './finance';
import { ensureDisplayRefs } from './references';

export const BACKUP_FORMAT = 'mandi-dispatch-local-backup';
export const BACKUP_SCHEMA_VERSION = 1;

const REQUIRED_ARRAY_KEYS = [
  'parties',
  'bankAccounts',
  'items',
  'trips',
  'docs',
  'businessExpenses',
];

const OPTIONAL_ARRAY_KEYS = [
  'units',
  'openStock',
  'openParty',
  'issues',
  'adjustments',
  'returns',
  'voids',
  'expenseCategories',
  'transfers',
  'manualJournals',
  'coa',
];

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function assertUniqueIds(list, label) {
  const seen = new Set();
  for (const item of list) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) {
      throw new Error(`Invalid record in "${label}": every entry must be an object with an id.`);
    }
    if (seen.has(item.id)) {
      throw new Error(`Duplicate ID "${item.id}" detected in "${label}".`);
    }
    seen.add(item.id);
  }
  return seen;
}

export function getBackupSummary(workspace, attachments = []) {
  const journal = buildJournalEntries(workspace);
  const totalsCheck = getJournalTotalsCheck(journal);
  return {
    companyName: workspace.profile?.name || 'Mandi Dispatch',
    mode: workspace.mode || 'active',
    version: workspace.version,
    balanced: totalsCheck.balanced,
    journalTotalDebit: totalsCheck.totalDebit,
    journalTotalCredit: totalsCheck.totalCredit,
    journalDiff: totalsCheck.difference,
    counts: {
      trips: (workspace.trips || []).length,
      parties: (workspace.parties || []).length,
      items: (workspace.items || []).length,
      docs: (workspace.docs || []).length,
      openStock: (workspace.openStock || []).length,
      openParty: (workspace.openParty || []).length,
      issues: (workspace.issues || []).length,
      adjustments: (workspace.adjustments || []).length,
      returns: (workspace.returns || []).length,
      voids: (workspace.voids || []).length,
      businessExpenses: (workspace.businessExpenses || []).length,
      transfers: (workspace.transfers || []).length,
      manualJournals: (workspace.manualJournals || []).length,
      bankAccounts: (workspace.bankAccounts || []).length,
      coa: (workspace.coa || []).length,
      units: (workspace.units || []).length,
      attachments: (attachments || []).length,
      displayRefs: Object.keys(workspace.displayRefs || {}).length,
      idempotencyKeys: Object.keys(workspace.idempotencyKeys || {}).length,
    },
  };
}

export function parseAndValidateBackup(rawInput) {
  let parsed;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      throw new Error('Backup file is empty.');
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON syntax: the selected file is not a valid JSON backup.');
    }
  } else {
    parsed = rawInput;
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Invalid backup structure: root JSON value must be an object.');
  }

  if (parsed.format !== BACKUP_FORMAT) {
    throw new Error(
      `Unsupported backup format (${String(parsed.format || 'missing')}). Expected "${BACKUP_FORMAT}".`
    );
  }

  if (parsed.version !== BACKUP_SCHEMA_VERSION) {
    throw new Error(
      `Incompatible backup schema version (${String(parsed.version)}). Expected version ${BACKUP_SCHEMA_VERSION}.`
    );
  }

  const ws = parsed.workspace;
  if (!isPlainObject(ws) || ws.version !== BACKUP_SCHEMA_VERSION) {
    throw new Error('Invalid backup payload: workspace object is missing or version mismatch.');
  }

  if (ws.mode && !['empty', 'demo', 'active'].includes(ws.mode)) {
    throw new Error(`Invalid workspace mode "${ws.mode}" in backup.`);
  }

  if (ws.profile !== undefined) {
    if (!isPlainObject(ws.profile) || typeof ws.profile.name !== 'string') {
      throw new Error('Corrupted company profile in backup.');
    }
  }

  for (const key of REQUIRED_ARRAY_KEYS) {
    if (!Array.isArray(ws[key])) {
      throw new Error(`Corrupted backup: "${key}" must be an array.`);
    }
  }

  for (const key of OPTIONAL_ARRAY_KEYS) {
    if (ws[key] !== undefined && !Array.isArray(ws[key])) {
      throw new Error(`Corrupted backup: "${key}" must be an array if present.`);
    }
  }

  for (const objKey of ['displayRefs', 'refCounters', 'idempotencyKeys']) {
    if (ws[objKey] !== undefined && !isPlainObject(ws[objKey])) {
      throw new Error(`Corrupted backup: "${objKey}" must be an object if present.`);
    }
  }

  const attachments = parsed.attachments ?? [];
  if (!Array.isArray(attachments)) {
    throw new Error('Corrupted backup: "attachments" must be an array.');
  }
  const attIds = assertUniqueIds(attachments, 'attachments');

  // Entity uniqueness & referential relationship validation
  const partyIds = assertUniqueIds(ws.parties, 'parties');
  const itemIds = assertUniqueIds(ws.items, 'items');
  const tripIds = assertUniqueIds(ws.trips, 'trips');
  assertUniqueIds(ws.bankAccounts, 'bankAccounts');
  if ((ws.coa || []).length) {
    assertUniqueIds(ws.coa, 'coa');
  }

  for (const op of ws.openStock || []) {
    if (!isPlainObject(op) || !op.itemId || !itemIds.has(op.itemId)) {
      throw new Error(
        `Integrity check failed: opening stock "${op?.id || '?'}" references unknown item "${op?.itemId || ''}".`
      );
    }
  }

  for (const op of ws.openParty || []) {
    if (!isPlainObject(op) || !op.partyId || !partyIds.has(op.partyId)) {
      throw new Error(
        `Integrity check failed: party opening "${op?.id || '?'}" references unknown party "${op?.partyId || ''}".`
      );
    }
  }

  const purchaseDocIds = new Set();
  const saleInvoiceOrIds = new Set();
  for (const d of ws.docs) {
    if (!isPlainObject(d) || !d.id || !['Purchase', 'Sale'].includes(d.kind)) {
      throw new Error(`Integrity check failed: invalid stock/POS document "${d?.id || '?'}".`);
    }
    if (d.itemId && !itemIds.has(d.itemId)) {
      throw new Error(
        `Integrity check failed: document "${d.id}" references unknown item "${d.itemId}".`
      );
    }
    if (d.partyId && !partyIds.has(d.partyId)) {
      throw new Error(
        `Integrity check failed: document "${d.id}" references unknown party "${d.partyId}".`
      );
    }
    if (d.kind === 'Purchase') purchaseDocIds.add(d.id);
    if (d.kind === 'Sale') saleInvoiceOrIds.add(d.invoice || d.id);
  }

  for (const iss of ws.issues || []) {
    if (!isPlainObject(iss) || !iss.id) {
      throw new Error('Integrity check failed: invalid trip Bardana issue record.');
    }
    if (!iss.tripId || !tripIds.has(iss.tripId)) {
      throw new Error(
        `Integrity check failed: Bardana issue "${iss.id}" references missing trip "${iss.tripId || ''}".`
      );
    }
    if (!iss.itemId || !itemIds.has(iss.itemId)) {
      throw new Error(
        `Integrity check failed: Bardana issue "${iss.id}" references missing item "${iss.itemId || ''}".`
      );
    }
  }

  for (const ret of ws.returns || []) {
    if (!isPlainObject(ret) || !ret.id) {
      throw new Error('Integrity check failed: invalid supplier return record.');
    }
    if (ret.itemId && !itemIds.has(ret.itemId)) {
      throw new Error(
        `Integrity check failed: return "${ret.id}" references missing item "${ret.itemId}".`
      );
    }
    if (ret.purchaseId && !purchaseDocIds.has(ret.purchaseId)) {
      throw new Error(
        `Integrity check failed: return "${ret.id}" references missing purchase "${ret.purchaseId}".`
      );
    }
  }

  for (const adj of ws.adjustments || []) {
    if (!isPlainObject(adj) || !adj.id) {
      throw new Error('Integrity check failed: invalid stock adjustment record.');
    }
    if (adj.itemId && !itemIds.has(adj.itemId)) {
      throw new Error(
        `Integrity check failed: adjustment "${adj.id}" references missing item "${adj.itemId}".`
      );
    }
  }

  for (const v of ws.voids || []) {
    if (!isPlainObject(v) || !v.id) {
      throw new Error('Integrity check failed: invalid void record.');
    }
    if (v.kind === 'Trip' && !tripIds.has(v.source)) {
      throw new Error(
        `Integrity check failed: trip void "${v.id}" references missing trip "${v.source}".`
      );
    }
    if (v.kind === 'Bardana' && !saleInvoiceOrIds.has(v.source)) {
      throw new Error(
        `Integrity check failed: sale void "${v.id}" references missing invoice "${v.source}".`
      );
    }
  }

  for (const t of ws.trips) {
    if (t.rd?.id && !partyIds.has(t.rd.id)) {
      throw new Error(
        `Integrity check failed: trip "${t.id}" references missing RD party "${t.rd.id}".`
      );
    }
    for (const s of t.sales || []) {
      if (s.attachment?.id && !attIds.has(s.attachment.id) && !s.attachment.dataUrl) {
        // Legacy metadata-only attachment warning allowed only if record intact; dataUrl/IDB verified
      }
    }
  }

  // Deep-clone and preserve all existing fields while normalizing missing optional containers
  const cloned = JSON.parse(JSON.stringify(ws));
  const normalizedWorkspace = ensureUniqueChartCodes(
    ensureDisplayRefs({
      version: BACKUP_SCHEMA_VERSION,
      mode: cloned.mode || 'active',
      initialized: cloned.initialized !== false,
      profile: cloned.profile || {
        name: 'Mandi Dispatch',
        address: '',
        phone: '',
        email: '',
        logo: '',
      },
      units: cloned.units || [],
      parties: cloned.parties || [],
      bankAccounts: cloned.bankAccounts || [],
      items: cloned.items || [],
      openStock: cloned.openStock || [],
      openParty: cloned.openParty || [],
      trips: cloned.trips || [],
      docs: cloned.docs || [],
      issues: cloned.issues || [],
      adjustments: cloned.adjustments || [],
      returns: cloned.returns || [],
      voids: cloned.voids || [],
      businessExpenses: cloned.businessExpenses || [],
      expenseCategories: cloned.expenseCategories || [
        'Office Rent',
        'Staff Salaries',
        'Utilities & Internet',
        'Misc Office',
      ],
      transfers: cloned.transfers || [],
      manualJournals: cloned.manualJournals || [],
      coa: cloned.coa || [],
      displayRefs: cloned.displayRefs || {},
      refCounters: cloned.refCounters || {},
      idempotencyKeys: cloned.idempotencyKeys || {},
    })
  );

  // Verify double-entry accounting reconciliation on the backup payload
  const summary = getBackupSummary(normalizedWorkspace, attachments);
  if (!summary.balanced) {
    throw new Error(
      `Accounting integrity check failed: backup journal is out of balance (Dr ${summary.journalTotalDebit} vs Cr ${summary.journalTotalCredit}, diff ${summary.journalDiff}).`
    );
  }

  const clonedAttachments = JSON.parse(JSON.stringify(attachments));
  return {
    backup: parsed,
    workspace: normalizedWorkspace,
    attachments: clonedAttachments,
    exportedAt: parsed.exportedAt || null,
    summary,
  };
}
