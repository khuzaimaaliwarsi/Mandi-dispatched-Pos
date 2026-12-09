import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { sumBy, toFixed2 } from '@/domain/money';
import { Dialog } from '@/components/ui/dialog';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/formatters';

export function PartyPaymentsDialog({ party, open, onOpenChange }) {
  const navigate = useNavigate();
  const { data: vouchers = [], isLoading, isError, error } = useQuery({
    queryKey: ['parties', 'payments', party?.id],
    queryFn: () => erpService.parties.getPaymentHistory(party.id),
    enabled: Boolean(open && party?.id),
  });

  if (!open || !party) return null;

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'voucher',
      header: 'Voucher',
      cell: ({ row }) => row.original.displayVoucher || row.original.voucher,
    },
    { accessorKey: 'account', header: 'Account' },
    {
      id: 'bills',
      header: 'Allocated bills',
      cell: ({ row }) =>
        (Array.isArray(row.original.bills) ? row.original.bills : []).join(' · ') || '—',
    },
    {
      accessorKey: 'paid',
      header: 'Paid (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.paid} />,
    },
    {
      accessorKey: 'received',
      header: 'Received (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.received} />,
    },
    {
      id: 'actions',
      header: 'Voucher',
      cell: ({ row }) =>
        row.original.voucher ? (
          <Button
            size="sm"
            onClick={() => {
              onOpenChange(false);
              navigate(`/documents/voucher/${encodeURIComponent(row.original.voucher)}`);
            }}
          >
            View / Print
          </Button>
        ) : (
          <span className="text-[var(--erp-muted)]">—</span>
        ),
    },
  ];

  const totals = {
    date: 'Total',
    paid: formatPkr(toFixed2(sumBy(vouchers, (v) => v.paid))),
    received: formatPkr(toFixed2(sumBy(vouchers, (v) => v.received))),
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="All payments & receipts"
      subtitle={`${party.name} · ${party.type}`}
      className="max-w-[840px]"
    >
      {isError ? (
        <p className="p-4 text-red-700">Unable to load payment history: {error?.message}</p>
      ) : isLoading ? (
        <div className="p-6 text-center text-[12px] text-[var(--erp-muted)]">
          Loading payment history...
        </div>
      ) : (
        <div className="rounded-[8px] border border-[var(--erp-border)] bg-[var(--erp-surface)] overflow-hidden">
          <DataTable
            columns={columns}
            data={vouchers}
            totalsRow={vouchers.length ? totals : null}
            emptyTitle="No payments or receipts recorded for this party"
            scrollLabel="Party payment history"
          />
        </div>
      )}
    </Dialog>
  );
}
