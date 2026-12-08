import { cn } from '@/lib/utils';

export function SectionPanel({ title, subtitle, actions, children, className, bodyClassName }) {
  return (
    <section
      className={cn(
        'rounded-[8px] border border-[var(--erp-border)] bg-[var(--erp-surface)] overflow-hidden mb-4',
        className
      )}
    >
      {(title || actions) && (
        <div className="px-4 py-3.5 border-b border-[var(--erp-border)] flex flex-wrap items-center justify-between gap-2 bg-[var(--erp-surface)]">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[15px] font-semibold text-[var(--erp-ink)] leading-snug">
                {title}
              </h2>
            )}
            {subtitle && <p className="text-[12px] text-[var(--erp-muted)] mt-0.5">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      <div className={cn('p-4', bodyClassName)}>{children}</div>
    </section>
  );
}
