import React from 'react';
import { Button } from '@/components/ui/button';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 max-w-lg mx-auto mt-10 rounded-[8px] border border-[#f2d3d3] bg-[var(--erp-surface)]">
          <h2 className="text-[16px] font-semibold text-[var(--erp-danger)]">
            Something went wrong
          </h2>
          <p className="text-[12px] text-[var(--erp-muted)] mt-1">
            {this.state.error?.message || 'An unexpected rendering error occurred.'}
          </p>
          <Button
            variant="default"
            size="sm"
            className="mt-4"
            onClick={() => this.setState({ hasError: false, error: null })}
          >
            Try again
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}
