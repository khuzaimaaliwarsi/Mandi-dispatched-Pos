import { cn } from '@/lib/utils';

export function ErpIcon({ name = 'fi-rr-apps', className }) {
  return (
    <span
      className={cn('inline-flex items-center justify-center shrink-0', className)}
      aria-hidden="true"
    >
      <i className={cn('fi', name, 'leading-none text-[16px]')} />
    </span>
  );
}
