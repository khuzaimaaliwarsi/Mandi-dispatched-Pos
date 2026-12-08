export function PageHeader({ title, description, actions }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
      <div className="min-w-0">
        <h1 className="text-[24px] md:text-[26px] font-semibold tracking-tight text-[var(--erp-ink)] leading-tight">
          {title}
        </h1>
        {description && <p className="text-[13px] text-[var(--erp-muted)] mt-1">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}
