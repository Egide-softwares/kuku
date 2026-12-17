import { Component, type ErrorInfo, type ReactNode } from 'react';
import i18n from '@/i18n';
import { noteError } from '@/lib/monitor';
import { Button } from './ui';

/** Records are in the database before a screen can fail, so starting again loses nothing. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    error.stack = `${error.stack ?? ''}\n${info.componentStack ?? ''}`;
    noteError(error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid min-h-dvh place-content-center justify-items-center gap-4 p-6 text-center" role="alert">
        <h1 className="text-2xl font-bold">{i18n.t('crash.title')}</h1>
        <p className="max-w-sm text-soft">{i18n.t('crash.text')}</p>
        <Button size="lg" onClick={() => location.assign('/')}>{i18n.t('crash.again')}</Button>
      </div>
    );
  }
}
