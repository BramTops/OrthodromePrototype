import { Analytics } from '@vercel/analytics/react';
import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { listenForClicks } from './ui/sound';
import { listenForTooltips } from './ui/tooltip';
import './ui/styles.css';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error: (error instanceof Error ? error.message : String(error)) || 'Unknown error' };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="gameover" role="alertdialog" aria-label="Something went wrong">
        <div className="glass">
          <h1>Something went wrong</h1>
          <p>The game ran into an unexpected error. Reload to return to the menu and resume your latest autosave.</p>
          <p className="dim">{this.state.error}</p>
          <button autoFocus className="btn primary big" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}

listenForClicks();
listenForTooltips();
createRoot(document.getElementById('root')!).render(
  <>
    <ErrorBoundary><App /></ErrorBoundary>
    <Analytics />
  </>,
);
