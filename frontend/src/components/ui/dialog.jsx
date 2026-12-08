import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './button';

export function Dialog({ open, onOpenChange, title, subtitle, children, footer, className }) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onOpenChange?.(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  if (!open) return null;

  const content = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#172b40]/40 backdrop-blur-[1px] p-3 md:p-6 no-print"
      onClick={() => onOpenChange?.(false)}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={cn(
          'w-full max-w-[920px] max-h-[92vh] flex flex-col rounded-[10px] border border-[var(--erp-border)] bg-[var(--erp-canvas)] shadow-2xl overflow-hidden',
          className
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[var(--erp-surface)] border-b border-[var(--erp-border)] px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-[var(--erp-ink)] truncate">{title}</h2>
            {subtitle && (
              <p className="text-[12px] text-[var(--erp-muted)] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => onOpenChange?.(false)}
            aria-label="Close dialog"
          >
            <X className="h-3.5 w-3.5" />
            <span>Close</span>
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">{children}</div>

        {footer && (
          <div className="bg-[var(--erp-surface)] border-t border-[var(--erp-border)] px-5 py-3 flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
