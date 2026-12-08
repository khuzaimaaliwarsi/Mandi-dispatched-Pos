import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { LoadingState } from '@/components/shared/LoadingState';
import { SettlementDialog } from '@/features/parties/SettlementDialog';
import { VoidSaleDialog } from './VoidSaleDialog';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/formatters';

export function BardanaInvoicePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);

  const { data: invoice, isLoading } = useQuery({
    queryKey: ['inventory', 'saleInvoice', id],
    queryFn: () => erpService.inventory.getSaleInvoice(id),
  });

  if (isLoading) return <LoadingState label="Loading invoice..." />;

  if (!invoice) {
    return (
      <SectionPanel title="Invoice not found">
        <Button onClick={() => navigate('/bardana/pos')}>Back to POS &amp; Sales</Button>
      </SectionPanel>
    );
  }

  const lineColumns = [
    { accessorKey: 'itemName', header: 'Item' },
    { accessorKey: 'qty', header: 'Qty (pcs)', meta: { numeric: true } },
    {
      accessorKey: 'rate',
      header: 'Rate',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.rate} />,
    },
    {
      accessorKey: 'discount',
      header: 'Discount',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.discount || 0} />,
    },
    {
      accessorKey: 'total',
      header: 'Line Net',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.total} />,
    },
    {
      accessorKey: 'cogs',
      header: 'Allocated COGS',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.cogs} />,
    },
  ];

  const paymentColumns = [
    { accessorKey: 'date', header: 'Date' },
    { accessorKey: 'voucher', header: 'Voucher' },
    { accessorKey: 'method', header: 'Account' },
    { accessorKey: 'kind', header: 'Type' },
    {
      accessorKey: 'amount',
      header: 'Amount (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.amount} />,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Invoice ${invoice.invoice}`}
        description={`${invoice.party} · ${invoice.date} · ${invoice.priceMode}`}
        actions={
          <>
            <Button onClick={() => navigate('/bardana/pos')}>Back to POS &amp; Sales</Button>
            <Button onClick={() => navigate(`/documents/bardana-sale/${invoice.id}`)}>
              Print / 80mm &amp; A4
            </Button>
            {!invoice.voided && !invoice.voidRec && !invoice.walkIn && Number(invoice.outstanding) > 0.005 && (
              <Button variant="primary" onClick={() => setSettlementOpen(true)}>
                Receive Payment
              </Button>
            )}
            {!invoice.voided && !invoice.voidRec && (
              <Button variant="destructive" onClick={() => setVoidOpen(true)}>
                Return / Void
              </Button>
            )}
          </>
        }
      />

      {invoice.voidRec && (
        <div className="rounded-[6px] border border-[#f2d3d3] bg-[var(--erp-danger-soft)] px-4 py-3 text-[12.5px] text-[var(--erp-danger)]">
          <strong>Voided {invoice.voidRec.date}</strong> · Refunded Rs.{' '}
          {formatPkr(invoice.voidRec.refund)} · Credit cancelled Rs.{' '}
          {formatPkr(invoice.voidRec.cancelled)} · {invoice.voidRec.reason} (Actor:{' '}
          {invoice.voidRec.actor})
        </div>
      )}

      <SectionPanel title="Invoice summary" actions={<StatusLabel status={invoice.status} />}>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-[12.5px]">
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Original Invoice Net</div>
            <div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.invoiceNet)}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Original COGS (FIFO/FEFO)</div>
            <div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.cogs)}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Net Sale Profit</div>
            <div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.grossProfit)}</div>
          </div>
          <div><div className="text-[11px] text-[var(--erp-muted)]">Received (Before Refund)</div><div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.grossReceived)}</div></div>
          <div><div className="text-[11px] text-[var(--erp-muted)]">Refund</div><div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.refund)}</div></div>
          <div><div className="text-[11px] text-[var(--erp-muted)]">Net Sales</div><div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.activeNet)}</div></div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Net Received</div>
            <div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.netReceived)}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Outstanding</div>
            <div className="font-semibold tabular-nums">Rs. {formatPkr(invoice.outstanding)}</div>
          </div>
        </div>
      </SectionPanel>

      <div className="flex flex-wrap gap-4 text-[12.5px]">
        <span>Subtotal after line discounts: <strong>Rs. {formatPkr(invoice.lineNetTotal)}</strong></span>
        <span>Invoice discount: <strong>Rs. {formatPkr(invoice.invoiceDiscount)}</strong></span>
        <span>Original invoice net: <strong>Rs. {formatPkr(invoice.invoiceNet)}</strong></span>
      </div>
      <SectionPanel title="Line items" bodyClassName="p-0">
        <DataTable columns={lineColumns} data={invoice.lines} scrollLabel="Invoice lines" />
      </SectionPanel>

      <SectionPanel title="Receipt / Refund history" bodyClassName="p-0">
        <DataTable
          columns={paymentColumns}
          data={invoice.payments}
          emptyTitle="No receipts recorded for this invoice"
          scrollLabel="Invoice receipts"
        />
      </SectionPanel>

      <SettlementDialog
        open={settlementOpen}
        onOpenChange={setSettlementOpen}
        direction="RECEIPT"
        scope={{ type: 'SINGLE', sourceDocumentId: invoice.id, partyId: invoice.customerPartyId }}
        title={`Receive Payment — ${invoice.invoice}`}
        subtitle={`${invoice.party} · Bardana POS Invoice`}
      />

      <VoidSaleDialog invoice={invoice} open={voidOpen} onOpenChange={setVoidOpen} />
    </div>
  );
}
