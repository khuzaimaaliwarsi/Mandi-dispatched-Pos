import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { sumBy, toFixed2 } from '@/domain/money';
import { Dialog } from '@/components/ui/dialog';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/formatters';

export function TripPaymentsDialog({ trip, totals, open, onOpenChange, onReceiveAll }) {
  const navigate = useNavigate();
  const { data: vouchers = [], isLoading, isError } = useQuery({
    queryKey: ['saafi', 'payments', trip?.id],
    queryFn: () => erpService.saafiBikri.getPayments(trip.id),
    enabled: Boolean(open && trip?.id),
  });

  if (!open || !trip) return null;

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'voucher',
      header: 'Voucher',
      cell: ({ row }) => row.original.displayVoucher || row.original.voucher,
    },
    { accessorKey: 'method', header: 'Account' },
    {
      id: 'allocations',
      header: 'Allocated to',
      cell: ({ row }) =>
        (Array.isArray(row.original.allocations) ? row.original.allocations : []).join(' · ') || '—',
    },
    {
      accessorKey: 'amount',
      header: 'Amount (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.amount} />,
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

  const totalAmount = formatPkr(toFixed2(sumBy(vouchers, (v) => v.amount)));
  const hasOutstanding = Number(totals?.tripReceivable || 0) > 0.005;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="All RD payments"
      subtitle={`${trip.code || trip.displayRef || trip.display_code || trip.id} · ${trip.rd?.name || '—'}`}
      className="max-w-[820px]"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="p-3 rounded-[6px] border border-[var(--erp-border)] bg-[var(--erp-surface)]">
            <div className="text-[11px] text-[var(--erp-muted)]">Total Saafi Bikri</div>
            <div className="text-[16px] font-semibold tabular-nums mt-0.5">
              Rs. {formatPkr(totals?.netSaafiBikri)}
            </div>
          </div>
          <div className="p-3 rounded-[6px] border border-[var(--erp-border)] bg-[var(--erp-surface)]">
            <div className="text-[11px] text-[var(--erp-muted)]">Net Received</div>
            <div className="text-[16px] font-semibold tabular-nums mt-0.5">
              Rs. {formatPkr(totals?.netRDReceived)}
            </div>
          </div>
          <div className="p-3 rounded-[6px] border border-[#f0e4ce] bg-[#fffaf2]">
            <div className="text-[11px] text-[var(--erp-muted)]">Outstanding</div>
            <div className="text-[16px] font-semibold tabular-nums mt-0.5">
              Rs. {formatPkr(totals?.tripReceivable)}
            </div>
          </div>
        </div>

        <div className="rounded-[8px] border border-[var(--erp-border)] bg-[var(--erp-surface)] overflow-hidden">
          {isLoading ? (
            <div className="p-6 text-center text-[12px] text-[var(--erp-muted)]">
              Loading payment history...
            </div>
          ) : isError ? (
            <div role="alert" className="p-6 text-center text-[12px] text-[var(--erp-danger)]">
              Unable to load RD payment history. Please close and reopen to retry.
            </div>
          ) : (
            <DataTable
              columns={columns}
              data={vouchers}
              totalsRow={vouchers.length ? { date: 'Total', amount: totalAmount } : null}
              emptyTitle="No RD receipts recorded yet"
              scrollLabel="RD payment history"
            />
          )}
        </div>

        {hasOutstanding && onReceiveAll && (
          <div className="flex justify-end">
            <Button
              variant="primary"
              onClick={() => {
                onOpenChange(false);
                onReceiveAll();
              }}
            >
              Receive All
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
