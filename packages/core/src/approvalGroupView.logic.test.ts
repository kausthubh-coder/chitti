import { expect, test } from "bun:test";
import { historyResult } from "./approvalGroupView.logic.ts";
import type { ApprovalRecord } from "./protocol.ts";

const record = (via: ApprovalRecord["via"], result: ApprovalRecord["result"], together?: number): ApprovalRecord => ({
  seq: 1,
  itemId: "card-1",
  botId: "career-ops",
  card: { type: "approval", action: "submit", title: "Submit?", rows: [], confirm: "Submit", decline: "Not now" },
  askedAt: 1,
  decidedAt: 2,
  result,
  via,
  ...(together ? { together } : {}),
});

test("the history says who decided: him, and where, or his Forms setting", () => {
  expect(historyResult(record("web", "approved"))).toBe("Approved");
  expect(historyResult(record("notification", "denied"))).toBe("Denied from a notification");
  expect(historyResult(record("call", "approved", 3))).toBe("Approved with 2 more on a call");
  expect(historyResult(record("chitti", "approved"))).toBe("Allowed by your Forms setting");
  expect(historyResult(record("chitti", "denied"))).toBe("Denied by Chitti");
});
