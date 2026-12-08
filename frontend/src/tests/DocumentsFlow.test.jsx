import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { resetWorkspaceToEmpty } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { renderDocumentHtml } from '@/lib/documentHtml';
import { todayKarachi } from '@/domain/dates';

describe('Batch F13 — Canonical A4 & 80mm Thermal Document Engine', () => {
  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('resolves canonical DTOs for Trip, Bills, Saafi Bikri, POS, Expense, Voucher & Void matching source totals', async () => {
    seedDemoWorkspaceInStorage();

    // 1. Trip statement matches trips.get totals
    const trip = await erpService.trips.get('TRP-00001');
    const tripDoc = await erpService.documents.get('trip', 'TRP-00001');
    expect(tripDoc.title).toBe('Trip Statement');
    expect(tripDoc.summary.find((s) => s.label === 'Total Trip Cost').value).toContain(
      '572,900.00'
    );
    expect(tripDoc.summary.find((s) => s.label === 'Net Saafi Bikri').value).toContain(
      '685,000.00'
    );
    expect(trip.totals.tripCost).toBe('572900.00');

    // 2. Commodity purchase, brokerage & trip expense vouchers
    const goodsBill = await erpService.documents.get('auto', 'TRP-00001-G1');
    expect(goodsBill.title).toBe('Commodity Purchase Bill');
    expect(goodsBill.summary[0].value).toContain('480,000.00');

    const brokerBill = await erpService.documents.get('auto', 'TRP-00001-B1');
    expect(brokerBill.title).toBe('Brokerage Voucher');
    expect(brokerBill.summary[0].value).toContain('24,000.00');

    const expBill = await erpService.documents.get('auto', 'TRP-00001-E1');
    expect(expBill.title).toBe('Trip Expense Voucher');
    expect(expBill.summary[0].value).toContain('55,000.00');

    // 3. Saafi Bikri invoice
    const sbDoc = await erpService.documents.get('saafi-bikri', 'TRP-00001');
    expect(sbDoc.title).toBe('Saafi Bikri Invoice');

    // 4. Business expense voucher
    const bizExp = await erpService.documents.get('expense', 'EXP-001');
    expect(bizExp.title).toBe('Business Expense Voucher');
    expect(bizExp.summary[0].value).toContain('35,000.00');

    // 5. Bardana purchase & POS sale + void document
    const bPur = await erpService.documents.get('auto', 'BPUR-001');
    expect(bPur.title).toBe('Bardana Stock Purchase Bill');

    const sales = await erpService.inventory.listSalesInvoices();
    const firstInv = sales[0].invoice;
    const posDoc = await erpService.documents.get('bardana-sale', firstInv);
    expect(posDoc.title).toBe('Bardana POS Sale Invoice');

    // 6. Settlement voucher
    const vouchers = await erpService.trips.get('TRP-00001');
    const firstVoucher = vouchers.goods[0].payments[0].voucher;
    const vchDoc = await erpService.documents.get('voucher', firstVoucher);
    expect(vchDoc.title).toMatch(/Voucher/);

    // 7. Void credit note
    const voidRec = await erpService.inventory.voidSale({
      invoiceId: firstInv,
      date: todayKarachi(),
      cashBankAccount: 'Cash · Main Cash Till',
      narration: 'QA void document check',
      confirmPhysicalReturn: true,
    });
    const voidDoc = await erpService.documents.get('void', voidRec.id);
    expect(voidDoc.title).toBe('Bardana Sale Void Credit Note');
    expect(voidDoc.narration).toBe('QA void document check');
  });

  it('renders identical canonical values in A4 and 80mm HTML and escapes untrusted strings', async () => {
    seedDemoWorkspaceInStorage();
    await erpService.settings.updateProfile({
      name: 'Safe <script>alert(1)</script> Mandi',
      phone: '0300-1112233',
      address: 'Plot 10, Lahore',
    });

    const doc = await erpService.documents.get('trip', 'TRP-00001');
    const html80 = renderDocumentHtml(doc, '80mm', { preview: true });
    const htmlA4 = renderDocumentHtml(doc, 'A4', { preview: true });

    expect(html80).toContain('size:80mm');
    expect(html80).toContain('572,900.00');
    expect(html80).toContain('685,000.00');
    expect(html80).not.toContain('<script>alert(1)</script>');
    expect(html80).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    expect(htmlA4).toContain('size:A4;margin:12mm');
    expect(htmlA4).toContain('thead{display:table-header-group}');
    expect(htmlA4).toContain('572,900.00');
    expect(htmlA4).toContain('685,000.00');
    expect(htmlA4).toContain('Authorized signature');
  });
});
