import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { getAttachment, listAttachments, putAttachment } from '@/services/mock/attachmentsDb';
import { buildJournalEntries, getJournalTotalsCheck } from '@/domain/accounting';
import {
  buildCashAccountStatement,
  buildCashBook,
  buildTrialBalance,
  buildBalanceSheet,
} from '@/domain/finance';
import { buildPartyStatement } from '@/domain/parties';
import { ensureDisplayRefs, formatDisplayRef } from '@/domain/references';
import {
  getDetailedExpensesReport,
  getDetailedIncomeReport,
  getIncomeExpenseReport,
} from '@/domain/reports';
import { todayKarachi } from '@/domain/dates';

describe('Batch F19-J — Backup & Restore and Legacy Chronology Corrections', () => {
  const today = todayKarachi();

  beforeEach(async () => {
    resetWorkspaceToEmpty();
    await erpService.workspace.resetToEmpty({ confirmationPhrase: 'DELETE ALL DATA' });
  });

  it('1. Rejects malformed, incompatible, duplicate-ID, broken-ref, and unbalanced backups without mutating current workspace', async () => {
    const sup = await erpService.parties.create({ name: 'Keep Active Party', type: 'Supplier' });
    const validBackup = await erpService.workspace.exportBackup();

    await expect(erpService.workspace.restoreBackup('')).rejects.toThrow();
    await expect(erpService.workspace.restoreBackup('{bad json')).rejects.toThrow();
    await expect(
      erpService.workspace.restoreBackup(JSON.stringify({ ...validBackup, format: 'wrong-fmt' }))
    ).rejects.toThrow();
    await expect(
      erpService.workspace.restoreBackup(JSON.stringify({ ...validBackup, version: 999 }))
    ).rejects.toThrow();

    const dupPartiesBackup = JSON.parse(JSON.stringify(validBackup));
    dupPartiesBackup.workspace.parties.push({ ...dupPartiesBackup.workspace.parties[0] });
    await expect(
      erpService.workspace.restoreBackup(JSON.stringify(dupPartiesBackup))
    ).rejects.toThrow(/Duplicate ID/i);

    const brokenRefBackup = JSON.parse(JSON.stringify(validBackup));
    brokenRefBackup.workspace.returns.push({
      id: 'RET-BROKEN',
      purchaseId: 'NON-EXISTENT-PUR',
      date: today,
      amount: 100,
    });
    await expect(
      erpService.workspace.restoreBackup(JSON.stringify(brokenRefBackup))
    ).rejects.toThrow(/missing purchase/i);

    const unbalancedBackup = JSON.parse(JSON.stringify(validBackup));
    unbalancedBackup.workspace.manualJournals.push({
      id: 'JV-UNBAL',
      date: today,
      desc: 'Corrupt single-sided',
      lines: [{ account: 'OPEX', debit: '500.00', credit: '0.00' }],
    });
    await expect(
      erpService.workspace.restoreBackup(JSON.stringify(unbalancedBackup))
    ).rejects.toThrow(/out of balance/i);

    // Current workspace must remain untouched
    const current = loadWorkspace();
    expect(current.parties.map((p) => p.id)).toContain(sup.id);
    expect(current.parties).toHaveLength(1);
  });

  it('2. Atomic JSON backup/restore round-trip preserves transactions, settings, CoA, refs, counters, idempotency, attachments & creates safety backup', async () => {
    const logoDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    await erpService.settings.updateProfile({
      name: 'F19J Verified Agri Co',
      phone: '0300-7778899',
      email: 'ops@f19j.example',
      address: 'Fruit Market, Lahore',
      logo: logoDataUrl,
    });

    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Vault Cash',
      date: today,
      amount: '250000.00',
    });
    const customCoa = await erpService.finance.createChartAccount({
      name: 'Cold Storage Generator',
      kind: 'Asset',
      group: 'Fixed Assets',
    });
    const buyer = await erpService.parties.create({
      name: 'Multan Bardana Buyer',
      type: 'Bardana Customer',
      phone: '0321-1112233',
    });
    const sup = await erpService.parties.create({
      name: 'Kasur Bag Vendor',
      type: 'Bardana Vendor',
      phone: '0333-4445566',
    });

    const pur = await erpService.inventory.purchase({
      date: today,
      vendorId: sup.id,
      name: 'Super Sack 50KG',
      capacity: 50,
      qty: 100,
      cost: '100.00',
      retailPrice: '140.00',
      wholesalePrice: '130.00',
      policy: 'FIFO',
      payMode: 'credit',
    });

    const sale = await erpService.inventory.sale({
      date: today,
      customerId: buyer.id,
      priceType: 'Retail',
      lines: [{ itemId: pur.itemId, qty: 20, rate: '140.00' }],
      discount: '0.00',
      payMode: 'credit',
    });

    // Attach binary/base64 record in IndexedDB
    const attId = `ATT-${Date.now()}`;
    await putAttachment({
      id: attId,
      refId: sale.invoice,
      name: 'bilty-scan.png',
      mimeType: 'image/png',
      dataUrl: logoDataUrl,
    });

    const idempKey = 'f19j-idemp-settlement-1';
    const rct = await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'SINGLE', obligationId: sale.invoice },
      effectiveDate: today,
      cashBankAccount: `${acc.kind} · ${acc.name}`,
      amount: '1400.00',
      idempotencyKey: idempKey,
    });

    const beforeWs = loadWorkspace();
    const exported = await erpService.workspace.exportBackup();
    const rawJson = JSON.stringify(exported);

    const preview = await erpService.workspace.previewBackup(rawJson);
    expect(preview.summary.companyName).toBe('F19J Verified Agri Co');
    expect(preview.summary.balanced).toBe(true);
    expect(preview.summary.counts.parties).toBe(2);
    expect(preview.summary.counts.docs).toBe(2);
    expect(preview.summary.counts.attachments).toBe(1);
    expect(preview.summary.counts.idempotencyKeys).toBeGreaterThanOrEqual(1);

    // Mutate current workspace completely before restore to prove atomic replacement & safety backup capture
    await erpService.workspace.resetToEmpty({ confirmationPhrase: 'DELETE ALL DATA' });
    await erpService.parties.create({ name: 'Pre-Restore Scratch Party', type: 'Supplier' });

    const restoreResult = await erpService.workspace.restoreBackup(rawJson);
    expect(restoreResult.safetyBackup.workspace.parties[0].name).toBe('Pre-Restore Scratch Party');

    const afterWs = loadWorkspace();
    expect(afterWs.profile).toEqual(beforeWs.profile);
    expect(afterWs.parties).toEqual(beforeWs.parties);
    expect(afterWs.docs).toEqual(beforeWs.docs);
    expect(afterWs.coa).toEqual(beforeWs.coa);
    expect(afterWs.displayRefs).toEqual(beforeWs.displayRefs);
    expect(afterWs.refCounters).toEqual(beforeWs.refCounters);
    expect(afterWs.idempotencyKeys).toEqual(beforeWs.idempotencyKeys);
    expect(afterWs.coa.find((c) => c.id === customCoa.id)?.code).toBe(customCoa.code);

    const restoredAtts = await listAttachments();
    expect(restoredAtts).toHaveLength(1);
    expect((await getAttachment(attId))?.name).toBe('bilty-scan.png');

    // Idempotency key survives backup restore (retrying returns cached receipt without double-posting)
    const replayRct = await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'SINGLE', obligationId: sale.invoice },
      effectiveDate: today,
      cashBankAccount: `${acc.kind} · ${acc.name}`,
      amount: '1400.00',
      idempotencyKey: idempKey,
    });
    expect(replayRct.voucher).toBe(rct.voucher);

    // Accounting reconciliation checks out to zero after restore
    const journal = buildJournalEntries(afterWs);
    expect(getJournalTotalsCheck(journal).balanced).toBe(true);
    expect(getJournalTotalsCheck(journal).difference).toBe('0.00');
    expect(buildTrialBalance(afterWs).balanced).toBe(true);
    expect(buildBalanceSheet(afterWs).balanced).toBe(true);

    // Guarded reset rejects wrong phrase and clears cleanly on exact phrase
    await expect(
      erpService.workspace.resetToEmpty({ confirmationPhrase: 'WRONG' })
    ).rejects.toThrow();
    await erpService.workspace.resetToEmpty({ confirmationPhrase: 'DELETE ALL DATA' });
    expect(loadWorkspace().parties).toHaveLength(0);
    expect(await listAttachments()).toHaveLength(0);
  });

  it('3. Orders supplier returns before linked refund receipts across ledgers, reports & journal (even on legacy records)', () => {
    const supId = 'PTY-SUP-RET';
    const retId = 'RET-LEGACY-1';
    const rctId = 'RCT-LEGACY-REF';
    const rawState = {
      version: 1,
      mode: 'active',
      initialized: true,
      parties: [{ id: supId, name: 'Refund Vendor', type: 'Bardana Vendor' }],
      bankAccounts: [{ id: 'BA-1', kind: 'Cash', name: 'Till' }],
      items: [{ id: 'ITM-1', name: 'Bag', capacityKg: 50 }],
      docs: [
        {
          id: 'PUR-1',
          kind: 'Purchase',
          date: today,
          partyId: supId,
          party: 'Refund Vendor',
          itemId: 'ITM-1',
          itemName: 'Bag',
          qty: 100,
          rate: 50,
          total: 5000,
          payments: [
            {
              id: 'PAY-PUR-1',
              voucher: 'VCH-LEGACY-1',
              date: today,
              method: 'Cash · Till',
              amount: '5000.00',
            },
          ],
        },
      ],
      returns: [
        {
          id: retId,
          purchaseId: 'PUR-1',
          billRef: 'PUR-1',
          date: today,
          partyId: supId,
          party: 'Refund Vendor',
          itemId: 'ITM-1',
          itemName: 'Bag',
          qty: 40,
          rate: 50,
          amount: 2000,
          payableCredit: '0.00',
          refundDue: '2000.00',
          reason: 'Defective stitch',
          // Legacy return missing recordedAt/seq while refund payment has timestamp/id
          refundPayments: [
            {
              id: `PAY-${Date.now()}-9`,
              voucher: rctId,
              date: today,
              method: 'Cash · Till',
              amount: '2000.00',
            },
          ],
        },
      ],
      openStock: [],
      openParty: [],
      trips: [],
      issues: [],
      adjustments: [],
      voids: [],
      businessExpenses: [],
      transfers: [],
      manualJournals: [],
      coa: [],
    };

    const state = ensureDisplayRefs(rawState);
    const stmt = buildPartyStatement(state.parties[0], state, { from: today, to: today });
    const retIdx = stmt.events.findIndex((e) => e.id === `SRC-${retId}`);
    const refRctIdx = stmt.events.findIndex((e) => e.ref === rctId);
    expect(retIdx).toBeGreaterThan(-1);
    expect(refRctIdx).toBeGreaterThan(retIdx);

    const incExp = getIncomeExpenseReport(state, { from: today, to: today });
    const rptRetIdx = incExp.rows.findIndex(
      (r) => r.event === 'Purchase credit' && r.ref === retId
    );
    const rptRctIdx = incExp.rows.findIndex(
      (r) => r.kind === 'Supplier refund received' && r.ref === rctId
    );
    expect(rptRetIdx).toBeGreaterThan(-1);
    expect(rptRctIdx).toBeGreaterThan(rptRetIdx);

    const journal = buildJournalEntries(state);
    const jRetIdx = journal.findIndex((j) => j.ref === retId);
    const jRctIdx = journal.findIndex((j) => j.ref === rctId);
    expect(jRetIdx).toBeGreaterThan(-1);
    expect(jRctIdx).toBeGreaterThan(jRetIdx);
  });

  it('4. Consolidates multi-bill receipt allocations without misleading intermediate running balances and orders after Saafi Bikri / invoices', () => {
    const rdId = 'PTY-RD-MULTI';
    const s1Id = 'SALE-S1';
    const s2Id = 'SALE-S2';
    const multiVoucher = 'RCT-MULTI-01';
    const t0 = 1764756000000;
    const rawState = {
      version: 1,
      mode: 'active',
      initialized: true,
      parties: [{ id: rdId, name: 'Faisalabad RD', type: 'Receiver' }],
      bankAccounts: [{ id: 'BA-1', kind: 'Cash', name: 'Main Cash Till' }],
      items: [],
      trips: [
        {
          id: 'TRP-MULTI-1',
          date: today,
          status: 'Closed',
          closedAt: new Date(t0 + 2000).toISOString(),
          rd: { id: rdId, name: 'Faisalabad RD' },
          goods: [],
          expenses: [],
          sales: [
            {
              id: s1Id,
              saleDate: today,
              net: '10000.00',
              recordedAt: new Date(t0 + 1000).toISOString(),
              payments: [
                {
                  id: 'ALLOC-1',
                  voucher: multiVoucher,
                  date: today,
                  method: 'Cash · Main Cash Till',
                  amount: '10000.00',
                  // Legacy missing recordedAt on allocation while S2 is later on same date
                },
              ],
            },
            {
              id: s2Id,
              saleDate: today,
              net: '15000.00',
              recordedAt: new Date(t0 + 3000).toISOString(),
              payments: [
                {
                  id: 'ALLOC-2',
                  voucher: multiVoucher,
                  date: today,
                  method: 'Cash · Main Cash Till',
                  amount: '5000.00',
                },
              ],
            },
          ],
        },
      ],
      openStock: [],
      openParty: [],
      docs: [],
      issues: [],
      adjustments: [],
      returns: [],
      voids: [],
      businessExpenses: [],
      transfers: [],
      manualJournals: [],
      coa: [],
    };

    const state = ensureDisplayRefs(rawState);
    const stmt = buildPartyStatement(state.parties[0], state, { from: today, to: today });

    // Multi-bill receipt appears ONCE (after both S1 and S2) with combined 15,000 Cr and running balance 10,000.00
    const vchRows = stmt.events.filter((e) => e.ref === multiVoucher);
    expect(vchRows).toHaveLength(1);
    expect(vchRows[0].cr).toBe('15000.00');
    expect(vchRows[0].runningBalance).toBe('10000.00');
    expect(vchRows[0].displayDocRef).toContain(formatDisplayRef('TRP-MULTI-1-S1', state));
    expect(vchRows[0].displayDocRef).toContain(formatDisplayRef('TRP-MULTI-1-S2', state));

    const idxS1 = stmt.events.findIndex((e) => e.ref === 'TRP-MULTI-1-S1');
    const idxS2 = stmt.events.findIndex((e) => e.ref === 'TRP-MULTI-1-S2');
    const idxRct = stmt.events.findIndex((e) => e.ref === multiVoucher);
    expect(idxS2).toBeGreaterThan(idxS1);
    expect(idxRct).toBeGreaterThan(idxS2);

    // Cash Book and Cash Account Statement consolidate multi-bill voucher into 1 row without intermediate balance
    const cashBook = buildCashBook(state, { from: today, to: today });
    const cbVchRows = cashBook.rows.filter((r) => r.ref === multiVoucher);
    expect(cbVchRows).toHaveLength(1);
    expect(cbVchRows[0].debit).toBe('15000.00');
    expect(cbVchRows[0].running).toBe('15000.00');

    const accStmt = buildCashAccountStatement('L:Cash · Main Cash Till', state, {
      from: today,
      to: today,
    });
    const accVchRows = accStmt.rows.filter((r) => r.ref === multiVoucher);
    expect(accVchRows).toHaveLength(1);
    expect(accVchRows[0].debit).toBe('15000.00');
    expect(accVchRows[0].running).toBe('15000.00');
  });

  it('5. Legacy Trip Closing does not fabricate timestamps or assume subsequent settlements occurred before closing', () => {
    const t0 = 1764756000000;
    const postCloseRctId = 'RCT-POST-CLOSE';
    const rawState = {
      version: 1,
      mode: 'active',
      initialized: true,
      parties: [
        { id: 'P-SUP', name: 'Trip Supplier', type: 'Supplier' },
        { id: 'P-RD', name: 'Trip RD', type: 'Receiver' },
      ],
      bankAccounts: [{ id: 'BA-1', kind: 'Cash', name: 'Main Till' }],
      items: [],
      trips: [
        {
          id: 'TRP-LEGACY-NOCLOSE',
          date: today,
          status: 'Closed',
          closedDate: today,
          // NO closedAt / closeSeq (legacy trip)
          recordedAt: new Date(t0).toISOString(),
          rd: { id: 'P-RD', name: 'Trip RD' },
          goods: [
            {
              id: 'G-1',
              date: today,
              supplierId: 'P-SUP',
              supplier: 'Trip Supplier',
              commodity: 'Potato',
              entryQty: 100,
              kgPerUnit: 50,
              entryRate: '1000.00',
              recordedAt: new Date(t0 + 1000).toISOString(),
              payments: [],
            },
          ],
          expenses: [],
          sales: [
            {
              id: 'S-1',
              saleDate: today,
              net: '150000.00',
              recordedAt: new Date(t0 + 2000).toISOString(),
              payments: [
                {
                  id: 'PAY-LATE',
                  voucher: postCloseRctId,
                  date: today,
                  method: 'Cash · Main Till',
                  amount: '150000.00',
                  recordedAt: new Date(t0 + 5000).toISOString(),
                },
              ],
            },
          ],
        },
      ],
      openStock: [],
      openParty: [],
      docs: [],
      issues: [],
      adjustments: [],
      returns: [],
      voids: [],
      businessExpenses: [],
      transfers: [],
      manualJournals: [],
      coa: [],
    };

    const state = ensureDisplayRefs(rawState);
    expect(state.trips[0].closedAt).toBeUndefined();

    const incExp = getIncomeExpenseReport(state, { from: today, to: today });
    const detIn = getDetailedIncomeReport(state, { from: today, to: today });
    const detEx = getDetailedExpensesReport(state, { from: today, to: today });

    // Saafi Bikri (t0+2s) -> Trip Close causal fallback (t0+2s, phaseRank 60) -> Later settlement (t0+5s)
    const idxSaafi = incExp.rows.findIndex((r) => r.ref === 'TRP-LEGACY-NOCLOSE-S1');
    const idxClose = incExp.rows.findIndex(
      (r) =>
        r.ref === 'TRP-LEGACY-NOCLOSE' && r.event === 'Recognition / adjustment' && r.side === 'in'
    );
    const idxRct = incExp.rows.findIndex((r) => r.ref === postCloseRctId);
    expect(idxSaafi).toBeGreaterThan(-1);
    expect(idxClose).toBeGreaterThan(idxSaafi);
    expect(idxRct).toBeGreaterThan(idxClose);

    expect(detIn.rows.map((r) => r.ref)).toEqual([
      'TRP-LEGACY-NOCLOSE-S1',
      'TRP-LEGACY-NOCLOSE',
      postCloseRctId,
    ]);
    expect(
      detEx.rows.findIndex(
        (r) => r.ref === 'TRP-LEGACY-NOCLOSE' && r.event === 'Recognition / adjustment'
      )
    ).toBeGreaterThan(-1);
  });
});
