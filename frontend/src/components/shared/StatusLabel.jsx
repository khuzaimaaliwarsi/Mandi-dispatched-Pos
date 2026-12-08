import { cn } from '@/lib/utils';

const STATUS_STYLES = {
  open: 'bg-[var(--erp-selection)] text-[var(--erp-primary-hover)] border-[#c9d9ed]',
  holding: 'bg-[var(--erp-warning-soft)] text-[var(--erp-warning)] border-[#f3deb3]',
  'at store': 'bg-[var(--erp-warning-soft)] text-[var(--erp-warning)] border-[#f3deb3]',
  dispatched: 'bg-[#eef2ff] text-[#3730a3] border-[#c7d2fe]',
  arrived: 'bg-[var(--erp-selection)] text-[var(--erp-primary-hover)] border-[#c9d9ed]',
  closed: 'bg-[var(--erp-success-soft)] text-[var(--erp-success)] border-[#bce5cb]',
  received: 'bg-[var(--erp-success-soft)] text-[var(--erp-success)] border-[#bce5cb]',
  paid: 'bg-[var(--erp-success-soft)] text-[var(--erp-success)] border-[#bce5cb]',
  partial: 'bg-[var(--erp-warning-soft)] text-[var(--erp-warning)] border-[#f3deb3]',
  unpaid: 'bg-[var(--erp-danger-soft)] text-[var(--erp-danger)] border-[#f2d3d3]',
  voided: 'bg-[var(--erp-danger-soft)] text-[var(--erp-danger)] border-[#f2d3d3]',
  pending: 'bg-[#f1f5f9] text-[#475569] border-[var(--erp-border)]',
};

export function StatusLabel({ status, className }) {
  const key = String(status || '').toLowerCase();
  const style = STATUS_STYLES[key] || STATUS_STYLES.pending;
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 rounded-[5px] border text-[11px] font-medium whitespace-nowrap',
        style,
        className
      )}
    >
      {status}
    </span>
  );
}
