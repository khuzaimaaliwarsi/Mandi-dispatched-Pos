export function EmptyState({ title = 'No records found', description, action }) {
  return (
    <div className="py-10 px-4 text-center">
      <div className="text-[13px] font-medium text-[var(--erp-ink)]">{title}</div>
      {description && (
        <p className="text-[12px] text-[var(--erp-muted)] mt-1 max-w-md mx-auto">{description}</p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
