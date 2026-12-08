import * as React from 'react';
import { cn } from '@/lib/utils';

const Label = React.forwardRef(function Label({ className, ...props }, ref) {
  return (
    <label
      ref={ref}
      className={cn('block text-[12px] font-medium text-[#46545e] mb-1.5', className)}
      {...props}
    />
  );
});

export { Label };
