import { cn } from '@/lib/utils';
import { formatPkr } from '@/lib/formatters';

export function MoneyCell({ value, prefix = false, className }) {
  const num = Number(value);
  const isNegative = Number.isFinite(num) && num < 0;
  return (
    <span
      className={cn(
        'tabular-nums whitespace-nowrap',
        isNegative && 'text-[var(--erp-danger)]',
        className
      )}
    >
      {formatPkr(value, { prefix })}
    </span>
  );
}
