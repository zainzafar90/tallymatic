import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/button';
import { reportClientException } from './client-error-reporter';

export interface SectionErrorBoundaryProps {
  resetKey: string;
  children: ReactNode;
}

interface SectionErrorBoundaryState {
  error: Error | null;
}

export class SectionErrorBoundary extends Component<SectionErrorBoundaryProps, SectionErrorBoundaryState> {
  state: SectionErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): SectionErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: SectionErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportClientException({
      source: 'react_boundary',
      error,
      componentStack: info.componentStack ?? undefined,
    });
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="my-8 rounded-xl border border-rose-500/20 bg-rose-500/10 p-6 text-center">
        <p className="text-sm font-semibold text-rose-800 dark:text-rose-200">
          This view ran into a rendering issue
        </p>
        <p className="mt-1 text-xs text-rose-700/80 dark:text-rose-300/80">
          {this.state.error.message || 'Please retry or reload to refresh cached scripts.'}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button size="xs" variant="outline" onClick={() => this.setState({ error: null })}>
            <RefreshCw className="size-3.5" /> Retry View
          </Button>
          <Button size="xs" variant="primary" onClick={() => window.location.reload()}>
            Reload App
          </Button>
        </div>
      </div>
    );
  }
}
