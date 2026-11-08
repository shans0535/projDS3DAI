import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = {
  children: ReactNode;
  label: string;
  loading?: boolean;
};
type State = { error: Error | null };

export class LazyWorkspaceBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `Failed to load ${this.props.label}`,
      error,
      info.componentStack,
    );
  }

  render() {
    if (this.state.error) {
      return (
        <section
          className="workspace-load-state"
          role="alert"
          aria-live="assertive"
        >
          <strong>{this.props.label} could not be loaded.</strong>
          <span>{this.state.error.message}</span>
          <button onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </section>
      );
    }
    if (this.props.loading) {
      return (
        <div className="workspace-load-state" role="status" aria-live="polite">
          Loading {this.props.label}…
        </div>
      );
    }
    return this.props.children;
  }
}
