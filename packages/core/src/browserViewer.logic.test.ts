import { expect, test } from "bun:test";
import { browserViewer } from "./browserViewer.logic.ts";
import type { BrowserInput } from "./protocol.ts";
import { screenTimings } from "./timings.logic.ts";

test("only the displayed control picture accepts input, and a late image load cannot restore a previous tab", () => {
  const messages: (BrowserInput | { type: "frame.received" })[] = [];
  const viewer = browserViewer(
    (m) => messages.push(m),
    screenTimings(
      0,
      () => 0,
      () => {},
    ),
  );
  const frame = {
    type: "frame" as const,
    data: "jpeg",
    targetId: "a",
    title: "",
    url: "",
    height: 1,
    width: 1,
    acknowledge: true as const,
  };
  const click = { type: "click" as const, x: 0.2, y: 0.3 };
  const watch = viewer.frame(frame);
  viewer.hold({ epoch: 1, takeoverSeq: 123, claimId: "web" });
  watch();
  viewer.input(click);
  const first = viewer.frame({ ...frame, viewId: "one" });
  viewer.input(click);
  first();
  viewer.input({ type: "tab", targetId: "b" });
  first();
  viewer.input(click);
  const second = viewer.frame({ ...frame, viewId: "two", targetId: "b" });
  second();
  first();
  viewer.input(click);
  viewer.reset();
  second();
  viewer.input(click);
  expect(messages).toEqual([
    { type: "hold", epoch: 1, takeoverSeq: 123, claimId: "web" },
    { type: "frame.received" },
    { type: "frame.received" },
    { type: "tab", targetId: "b", viewId: "one", timingId: 1 },
    { type: "frame.received" },
    { ...click, targetId: "b", viewId: "two", timingId: 2 },
  ]);
});
test("drawing only the newest image returns both receipts once, even across a status reset", () => {
  const sent: unknown[] = [];
  const viewer = browserViewer(
    (m) => sent.push(m),
    screenTimings(
      0,
      () => 0,
      () => {},
    ),
  );
  const frame = {
    type: "frame" as const,
    data: "jpeg",
    targetId: "a",
    title: "",
    url: "",
    height: 1,
    width: 1,
    acknowledge: true as const,
  };
  const old = viewer.frame(frame);
  const latest = viewer.frame(frame);
  expect(sent).toEqual([]);
  latest();
  old();
  latest();
  expect(sent).toEqual([{ type: "frame.received" }, { type: "frame.received" }]);
  viewer.frame(frame);
  viewer.reset();
  expect(sent).toHaveLength(3);
});
