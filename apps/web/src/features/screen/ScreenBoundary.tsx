import { Component, type ReactNode } from "react";
import { closeScreen } from "./screenStore";

export class ScreenBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="viewer" data-theme="dark" role="dialog" aria-label="Couldn't show the screen">
        <div className="vwait">
          <b>Couldn't show the screen</b>
          {this.state.error}
          <button
            type="button"
            className="cbtn"
            onClick={async () => {
              await closeScreen();
              this.setState({ error: null });
            }}
          >
            Close
          </button>
        </div>
      </div>
    );
  }
}
