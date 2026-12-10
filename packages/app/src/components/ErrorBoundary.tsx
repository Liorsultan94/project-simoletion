import { Component, type ReactNode } from 'react';
import { t } from '../i18n';

interface State { error: Error | null }

/** Never leave a blank page: show what broke and a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="page" role="alert" data-testid="screen-error">
        <div className="card crash-card">
          <h2>{t('crash.title')}</h2>
          <p className="hint">{t('crash.body')}</p>
          <pre className="code-hint">{error.message}</pre>
          <div className="row-btns">
            <button type="button" className="btn primary" onClick={() => this.setState({ error: null })}>
              {t('crash.retry')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                try {
                  localStorage.setItem('fm.map.view', '2d');
                } catch {
                  /* ignore */
                }
                location.reload();
              }}
            >
              {t('crash.reload')}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
