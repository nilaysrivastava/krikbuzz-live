import { Component, type ReactNode } from 'react';
import { Button } from './ui/button';

/** If the page itself breaks, offer a way back instead of a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="grid min-h-svh place-content-center justify-items-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-extrabold">Bad light stopped play</h1>
        <p className="max-w-80 text-mute">
          The page hit a problem. The match is still going, so loading it again should bring it
          back.
        </p>
        <Button onClick={() => location.reload()}>Load again</Button>
      </main>
    );
  }
}
