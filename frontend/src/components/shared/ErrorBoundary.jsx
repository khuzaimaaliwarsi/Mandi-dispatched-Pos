import React from 'react';
import { Button } from '@/components/ui/button';

export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(
    msg
  );
}

export function reloadOnceForNewBuild() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('_r')) return false;
    url.searchParams.set('_r', '1');
    window.location.replace(url.toString());
    return true;
  } catch {
    return false;
  }
}

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error) {
    if (isChunkLoadError(error)) {
      reloadOnceForNewBuild();
    }
  }

  render() {
    if (this.state.hasError) {
      const chunkError = isChunkLoadError(this.state.error);
      return (
        <div className="p-6 max-w-lg mx-auto mt-10 rounded-[8px] border border-[#f2d3d3] bg-[var(--erp-surface)]">
          <h2 className="text-[16px] font-semibold text-[var(--erp-danger)]">
            {chunkError ? 'New version available' : 'Something went wrong'}
          </h2>
          <p className="text-[12px] text-[var(--erp-muted)] mt-1">
            {chunkError
              ? 'The app was updated. Reload the page to load the latest version.'
              : this.state.error?.message || 'An unexpected rendering error occurred.'}
          </p>
          <Button
            variant="default"
            size="sm"
            className="mt-4"
            onClick={() => {
              if (chunkError) {
                window.location.reload();
              } else {
                this.setState({ hasError: false, error: null });
              }
            }}
          >
            {chunkError ? 'Reload page' : 'Try again'}
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}
