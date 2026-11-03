import { Component, type ReactNode } from "react";
import { Bubble } from "../../ui/bubbles";
import { giveBack } from "./screenStore";

export class ScreenBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="take" role="dialog" aria-label="Couldn't show the screen">
        <div className="tbar">
          <b>Couldn't show the screen</b>
          <span className="meta">{this.state.error}</span>
          <span className="grow" />
          <Bubble
            type="button"
            className="btn press"
            onClick={async () => {
              await giveBack(true);
              this.setState({ error: null });
            }}
          >
            Close
          </Bubble>
        </div>
      </div>
    );
  }
}
