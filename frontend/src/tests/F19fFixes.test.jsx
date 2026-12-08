import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { addDaysIso, todayKarachi } from '@/domain/dates';
import { resolveCanonicalDocument } from '@/domain/documents';
import { renderDocumentHtml } from '@/lib/documentHtml';

describe('Batch F19-F — Receipt & Payment Voucher UI Correction', () => {
  const today = todayKarachi();
  const d5 = addDaysIso(today, -5);

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('renders bill-wise settlement details on Payment Vouchers and preserves historical snapshots after later payments', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: d5,
      amount: '100000.00',
    });
    const accountLabel = `${acc.kind} · ${acc.name}`;
    const bsup = await erpService.parties.create({
      name: 'Bilal Ahmed',
      type: 'Bardana Vendor',
      phone: '0300-1112233',
    });

    const pur = await erpService.inventory.purchase({
      date: d5,
      vendorId: bsup.id,
      name: 'Mesh Bag',
      capacity: 50,
      qty: 200,
      cost: '50.00',
      retailPrice: '70.00',
      wholesalePrice: '65.00',
      policy: 'FIFO',
      payMode: 'partial',
      paidAmount: '4000.00',
      paymentAccount: accountLabel,
    });

    const firstVchId = loadWorkspace().docs.find((d) => d.id === pur.id).payments[0].voucher;
    const vch1Before = resolveCanonicalDocument('voucher', firstVchId, loadWorkspace());
    expect(vch1Before.title).toBe('Payment Voucher');
    expect(vch1Before.settlements.length).toBe(1);
    expect(vch1Before.settlements[0].billRef).toBe('BPUR-00001');
    expect(vch1Before.settlements[0].originalAmount).toBe('10,000.00');
    expect(vch1Before.settlements[0].previouslySettled).toBe('0.00');
    expect(vch1Before.settlements[0].currentPayment).toBe('4,000.00');
    expect(vch1Before.settlements[0].remainingOutstanding).toBe('6,000.00');
    expect(vch1Before.summary.find((s) => s.label === 'Total Payment Paid').value).toBe(
      'Rs. 4,000.00'
    );

    // Later payment of 2,500
    const secondPay = await erpService.settlements.post({
      direction: 'PAY',
      scope: { type: 'SINGLE', obligationId: pur.id },
      amount: '2500.00',
      effectiveDate: today,
      cashBankAccount: accountLabel,
    });

    const stateAfter = loadWorkspace();
    const vch2 = resolveCanonicalDocument('voucher', secondPay.voucher, stateAfter);
    expect(vch2.settlements[0].previouslySettled).toBe('4,000.00');
    expect(vch2.settlements[0].currentPayment).toBe('2,500.00');
    expect(vch2.settlements[0].remainingOutstanding).toBe('3,500.00');

    // Historical snapshot of VCH-00001 MUST NOT change after VCH-00002
    const vch1After = resolveCanonicalDocument('voucher', firstVchId, stateAfter);
    expect(vch1After.settlements[0].previouslySettled).toBe('0.00');
    expect(vch1After.settlements[0].currentPayment).toBe('4,000.00');
    expect(vch1After.settlements[0].remainingOutstanding).toBe('6,000.00');

    const a4Html = renderDocumentHtml(vch2, 'A4');
    expect(a4Html).toContain('Bill-Wise Settlement Details');
    expect(a4Html).toContain('BPUR-00001');
    expect(a4Html).toContain('Total Payment Paid');
    expect(a4Html).not.toContain('<th>Qty</th>');
    expect(a4Html).not.toContain('<th>Discount</th>');
    expect(a4Html).not.toContain('Line Items');

    const thermalHtml = renderDocumentHtml(vch2, '80mm');
    expect(thermalHtml).toContain('Bill-Wise Settlement');
    expect(thermalHtml).toContain('Orig: Rs. 10,000.00');
    expect(thermalHtml).toContain('Prev: Rs. 4,000.00');
    expect(thermalHtml).toContain('Rem: Rs. 3,500.00');
    expect(thermalHtml).not.toContain('Line Items');
  });

  it('supports multi-bill Receipt Vouchers with Total Payment Received', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: d5,
      amount: '50000.00',
    });
    const accountLabel = `${acc.kind} · ${acc.name}`;
    const bsup = await erpService.parties.create({
      name: 'Bag Vendor',
      type: 'Bardana Vendor',
      phone: '0300-1112233',
    });
    const client = await erpService.parties.create({
      name: 'Hassan Ali',
      type: 'Bardana Customer',
      phone: '0321-4445566',
    });

    const pur = await erpService.inventory.purchase({
      date: d5,
      vendorId: bsup.id,
      name: 'Jute Bag',
      capacity: 50,
      qty: 200,
      cost: '40.00',
      retailPrice: '50.00',
      wholesalePrice: '45.00',
      policy: 'FIFO',
      payMode: 'unpaid',
    });

    await erpService.inventory.sale({
      date: d5,
      walkIn: false,
      customerId: client.id,
      priceType: 'Retail',
      lines: [{ itemId: pur.itemId, qty: 40, rate: '50.00' }],
      payMode: 'unpaid',
    });
    await erpService.inventory.sale({
      date: today,
      walkIn: false,
      customerId: client.id,
      priceType: 'Retail',
      lines: [{ itemId: pur.itemId, qty: 60, rate: '50.00' }],
      payMode: 'unpaid',
    });

    const rcpt = await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'PARTY', partyId: client.id },
      mode: 'OLDEST_FIRST',
      amount: '3500.00',
      effectiveDate: today,
      cashBankAccount: accountLabel,
    });

    const doc = resolveCanonicalDocument('voucher', rcpt.voucher, loadWorkspace());
    expect(doc.title).toBe('Receipt Voucher');
    expect(doc.settlements.length).toBe(2);
    expect(doc.settlements[0].billRef).toBe('BINV-00001');
    expect(doc.settlements[0].currentPayment).toBe('2,000.00');
    expect(doc.settlements[0].remainingOutstanding).toBe('0.00');
    expect(doc.settlements[1].billRef).toBe('BINV-00002');
    expect(doc.settlements[1].currentPayment).toBe('1,500.00');
    expect(doc.settlements[1].remainingOutstanding).toBe('1,500.00');
    expect(doc.summary.find((s) => s.label === 'Total Payment Received').value).toBe(
      'Rs. 3,500.00'
    );
  });
});
