export function LoadingState({ label = 'Loading records...' }) {
  return (
    <div
      className="min-h-[60vh] px-4 flex items-center justify-center"
      role="status"
      aria-label={label}
    >
      <span className="h-7 w-7 rounded-full border-2 border-[var(--erp-border)] border-t-[var(--erp-primary)] animate-spin [animation-duration:550ms]" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
