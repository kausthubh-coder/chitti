import type { CDPSession } from "playwright-core";
import { browserError } from "./document.ts";

const PICKER_MS = 6000;
export const noPicker = "That did not open a file picker.";

export class Pickers {
  private taker: ((backendNodeId: number) => void) | undefined;
  private closed = 0;
  private ready: Promise<void>;

  constructor(private session: CDPSession) {
    session.on("Page.fileChooserOpened", this.opened);
    this.ready = this.closeOnOpen();
  }

  get closedCount() {
    return this.closed;
  }

  async fill(open: () => Promise<void>, files: string[]) {
    await this.ready;
    const picker = Promise.withResolvers<number>();
    this.taker = picker.resolve;
    try {
      await this.session.send("Page.setInterceptFileChooserDialog", { enabled: true });
      await open();
      const backendNodeId = await Promise.race([picker.promise, Bun.sleep(PICKER_MS).then(() => undefined)]);
      if (backendNodeId === undefined) throw browserError(noPicker);
      await this.session.send("DOM.setFileInputFiles", { backendNodeId, files });
    } finally {
      this.taker = undefined;
      await this.closeOnOpen();
    }
  }

  dispose() {
    this.session.off("Page.fileChooserOpened", this.opened);
    void this.session.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {});
  }

  private opened = ({ backendNodeId }: { backendNodeId?: number }) => {
    const take = this.taker;
    this.taker = undefined;
    if (take && backendNodeId !== undefined) take(backendNodeId);
    else this.closed++;
  };

  private closeOnOpen() {
    return this.session
      .send("Page.setInterceptFileChooserDialog", { enabled: true, cancel: true })
      .then(() => {})
      .catch(() => {});
  }
}
