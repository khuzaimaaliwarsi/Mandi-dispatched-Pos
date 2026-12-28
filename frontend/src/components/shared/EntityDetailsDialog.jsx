import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { Dialog } from '@/components/ui/dialog';
import { formatPkr } from '@/lib/formatters';
import { formatKg } from '@/domain/storeLedger.mjs';
import { D, toFixed2 } from '@/domain/money';
import { calcPurchaseLine } from '@/domain/trips';
import { isManualBrokerage } from '@/domain/tripBrokerage.mjs';

export function getEntityRoleTooltip(type) {
  switch (type) {
    case 'Supplier':
      return 'View Supplier';
    case 'Broker':
      return 'View Broker';
    case 'RD':
      return 'View RD';
    case 'Store':
      return 'View Store';
    default:
      return 'View Party';
  }
}

export function EntityDetailsDialog({ entity, onClose }) {
  const tripId = entity?.tripId || null;
  const {
    data: trip,
    isLoading: tripLoading,
    isError: tripError,
  } = useQuery({
    queryKey: ['trips', 'detail', tripId],
    queryFn: () => erpService.trips.get(tripId),
    enabled: Boolean(tripId),
  });

  if (!entity) return null;
  const isStore = entity.entityKind === 'store' || entity.type === 'Store';
  const title = isStore
    ? 'Store Details'
    : entity.type
      ? `${entity.type} Details`
      : 'Party Details';

  const sumPaid = (list) =>
    (Array.isArray(list) ? list : []).reduce(
      (acc, p) => acc.plus(D(p?.amount || 0)),
      D(0)
    );

  const partyLines = [];
  if (trip && entity.id) {
    for (const g of trip.goods || []) {
      if (g.supplierId === entity.id || g.supplier_party_id === entity.id) {
        const calc = calcPurchaseLine(g);
        const amt = D(calc.purchaseAmount || 0);
        const paid = Array.isArray(g.payments) ? sumPaid(g.payments) : D(g.paid || 0);
        const qtyLabel = Number(g.entryQty || calc.weightKg).toLocaleString('en-US', { maximumFractionDigits: 2 });
        partyLines.push({
          category: 'Supplier',
          particulars: `${g.commodity} — ${qtyLabel} × ${g.entryUnit || 'KG'} (${formatKg(calc.weightKg)})`,
          amount: toFixed2(amt),
          paid: toFixed2(paid),
          outstanding: toFixed2(amt.minus(paid)),
        });
      }
      if (g.brokerId === entity.id || g.broker_party_id === entity.id) {
        const calc = calcPurchaseLine(g);
        const amt = D(calc.brokerageAmount || 0);
        const paid = Array.isArray(g.bpay) ? sumPaid(g.bpay) : D(g.brokerPaid || 0);
        partyLines.push({
          category: 'Broker',
          particulars: isManualBrokerage(g)
            ? 'Brokerage · Manual Amount'
            : `Brokerage · ${formatKg(calc.weightKg)}`,
          amount: toFixed2(amt),
          paid: toFixed2(paid),
          outstanding: toFixed2(amt.minus(paid)),
        });
      }
    }
    for (const ex of trip.expenses || []) {
      if (ex.partyId === entity.id || ex.party_id === entity.id) {
        const amt = D(ex.amount || 0);
        const paid = Array.isArray(ex.payments) ? sumPaid(ex.payments) : D(ex.paid || 0);
        partyLines.push({
          category: ex.type || ex.expense_type || entity.type,
          particulars: ex.details || ex.type || 'Trip Expense',
          amount: toFixed2(amt),
          paid: toFixed2(paid),
          outstanding: toFixed2(amt.minus(paid)),
        });
      }
    }
    for (const s of trip.sales || []) {
      if (
        s.rdPartyId === entity.id ||
        s.rd_party_id === entity.id ||
        trip.rd?.id === entity.id
      ) {
        const amt = D(s.netAmount || s.net_amount || s.amount || 0);
        const rec = Array.isArray(s.payments) ? sumPaid(s.payments) : D(s.received || 0);
        const saleDate = s.saleDate || s.date || '';
        partyLines.push({
          category: 'RD (Saafi Bikri)',
          particulars: saleDate
            ? `${formatKg(s.soldKg || s.sold_kg || 0)} · ${saleDate}`
            : formatKg(s.soldKg || s.sold_kg || 0),
          amount: toFixed2(amt),
          paid: toFixed2(rec),
          outstanding: toFixed2(amt.minus(rec)),
        });
      }
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      subtitle={entity.name || '—'}
      className="max-w-[720px]"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Name</div>
            <div className="font-medium text-[var(--erp-ink)]">{entity.name || '—'}</div>
          </div>
          {isStore ? (
            <div>
              <div className="text-[11px] text-[var(--erp-muted)]">Owner</div>
              <div className="font-medium text-[var(--erp-ink)]">{entity.owner_name || '—'}</div>
            </div>
          ) : (
            <div>
              <div className="text-[11px] text-[var(--erp-muted)]">Business</div>
              <div className="font-medium text-[var(--erp-ink)]">{entity.business || '—'}</div>
            </div>
          )}
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">Phone</div>
            <div className="font-medium text-[var(--erp-ink)]">{entity.phone || '—'}</div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--erp-muted)]">
              {isStore ? 'Location' : 'Address'}
            </div>
            <div className="font-medium text-[var(--erp-ink)]">
              {isStore ? entity.location || '—' : entity.address || '—'}
            </div>
          </div>
        </div>

        {tripId && (
          <div className="border-t border-[var(--erp-border)] pt-3">
            {tripLoading ? (
              <div className="text-[12px] text-[var(--erp-muted)]">
                Loading trip details...
              </div>
            ) : tripError ? (
              <div className="text-[12px] text-[var(--erp-danger)]">
                Unable to load trip details.
              </div>
            ) : trip ? (
              <div className="space-y-2">
                <div className="text-[12px] font-semibold text-[var(--erp-ink)]">
                  Trip {trip.code || trip.display_code || entity.docRef || ''} · {trip.truck || ''} (
                  {trip.from || ''} → {trip.to || ''})
                </div>
                {partyLines.length > 0 ? (
                  <div className="overflow-x-auto rounded-[6px] border border-[var(--erp-border)]">
                    <table className="w-full text-[12px]">
                      <thead className="bg-[#f8fafc] text-[var(--erp-muted)]">
                        <tr>
                          <th className="px-2.5 py-1.5 text-left font-medium whitespace-nowrap">Category</th>
                          <th className="px-2.5 py-1.5 text-left font-medium whitespace-nowrap">Particulars</th>
                          <th className="px-2.5 py-1.5 text-right font-medium whitespace-nowrap">Amount</th>
                          <th className="px-2.5 py-1.5 text-right font-medium whitespace-nowrap">Paid / Rec</th>
                          <th className="px-2.5 py-1.5 text-right font-medium whitespace-nowrap">Outstanding</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--erp-border)]">
                        {partyLines.map((ln, idx) => (
                          <tr key={idx}>
                            <td className="px-2.5 py-1.5 whitespace-nowrap">{ln.category}</td>
                            <td className="px-2.5 py-1.5 whitespace-nowrap">{ln.particulars}</td>
                            <td className="px-2.5 py-1.5 text-right whitespace-nowrap">{formatPkr(ln.amount)}</td>
                            <td className="px-2.5 py-1.5 text-right whitespace-nowrap">{formatPkr(ln.paid)}</td>
                            <td className="px-2.5 py-1.5 text-right font-semibold whitespace-nowrap">
                              {formatPkr(ln.outstanding)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-[12px] text-[var(--erp-muted)]">
                    No matching party lines found on this trip.
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Dialog>
  );
}
