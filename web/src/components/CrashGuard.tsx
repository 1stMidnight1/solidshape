import React from 'react';

/** The model lives on the server, so after a drawing error the page can simply be drawn again. */
export class CrashGuard extends React.Component<{ children: React.ReactNode }, { error: Error | null; tries: number }> {
  state = { error: null as Error | null, tries: 0 };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
    if (this.state.tries < 2) this.setState((s) => ({ error: null, tries: s.tries + 1 }));
  }

  render() {
    if (!this.state.error) return <React.Fragment key={this.state.tries}>{this.props.children}</React.Fragment>;
    return (
      <div className="ss-crash">
        <h1>The view stopped</h1>
        <p>Your model is safe on the server. {this.state.error.message}</p>
        <button type="button" className="ss-primary-btn" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
