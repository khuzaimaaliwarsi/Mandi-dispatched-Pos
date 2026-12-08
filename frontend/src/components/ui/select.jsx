import * as React from 'react';
import { cn } from '@/lib/utils';

const Select = React.forwardRef(function Select({ className, children, ...props }, ref) {
  return (
    <select
      ref={ref}
      className={cn(
        'w-full min-h-[36px] rounded-[6px] border border-[var(--erp-border)] bg-[var(--erp-surface)] px-2.5 py-1.5 text-[13px] text-[var(--erp-ink)] focus:outline-none focus:border-[var(--erp-primary)] focus:ring-2 focus:ring-[#3569a8]/15 disabled:cursor-not-allowed disabled:bg-[#f5f7f8]',
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
});

export { Select };
