import { cn } from '@/lib/utils';

export function FilterBar({ children, className }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-end gap-3 px-4 py-3 bg-[#fafbfd] border-b border-[var(--erp-border)] no-print',
        className
      )}
    >
      {children}
    </div>
  );
}
