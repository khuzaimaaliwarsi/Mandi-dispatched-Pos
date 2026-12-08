export function LoadingState({ label = 'Loading records...' }) {
  return (
    <div className="py-10 px-4 text-center text-[12px] text-[var(--erp-muted)]" role="status">
      {label}
    </div>
  );
}
