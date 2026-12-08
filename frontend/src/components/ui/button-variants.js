import { cva } from 'class-variance-authority';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--erp-primary)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer',
  {
    variants: {
      variant: {
        default:
          'border border-[var(--erp-border)] bg-[var(--erp-surface)] text-[var(--erp-ink)] shadow-[var(--erp-shadow-sm)] hover:bg-[#f3f6f8] hover:border-[#c3d0de]',
        primary:
          'border border-[var(--erp-primary)] bg-[var(--erp-primary)] text-white shadow-[var(--erp-shadow-sm)] hover:bg-[var(--erp-primary-hover)] hover:border-[var(--erp-primary-hover)]',
        success:
          'border border-[var(--erp-success)] bg-[var(--erp-success)] text-white shadow-[var(--erp-shadow-sm)] hover:bg-[#166534]',
        destructive:
          'border border-[var(--erp-border)] bg-[var(--erp-surface)] text-[var(--erp-danger)] hover:bg-[var(--erp-danger-soft)] hover:border-[#f2d3d3]',
        ghost:
          'text-[var(--erp-ink)] hover:bg-[var(--erp-selection)] hover:text-[var(--erp-primary-hover)]',
      },
      size: {
        default: 'min-h-[35px] px-3 py-1.5',
        sm: 'min-h-[29px] px-2.5 py-1 text-[11px]',
        lg: 'min-h-[40px] px-4 py-2 text-[13px]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);
