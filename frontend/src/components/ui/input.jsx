import * as React from 'react';
import { cn } from '@/lib/utils';

const Input = React.forwardRef(function Input({ className, type = 'text', ...props }, ref) {
  return (
    <input
      ref={ref}
      type={type}
      className={cn(
        'w-full min-h-[36px] rounded-[6px] border border-[var(--erp-border)] bg-[var(--erp-surface)] px-2.5 py-1.5 text-[13px] text-[var(--erp-ink)] placeholder:text-[#9aa6ad] focus:outline-none focus:border-[var(--erp-primary)] focus:ring-2 focus:ring-[#3569a8]/15 disabled:cursor-not-allowed disabled:bg-[#f5f7f8] disabled:text-[#65747d] read-only:bg-[#f5f7f8] read-only:text-[#65747d]',
        className
      )}
      {...props}
    />
  );
});

export { Input };
