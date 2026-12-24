import { expect, test } from "bun:test";
import { hostedThreadLink, threadRefOf, threadTextParts, withThreadTitles } from "./t3Links.logic.ts";

const ID = "65fe5557-6e2f-4d39-9279-e7acae28ee22";

test.each([
  [`[Thread: Prompting vocabulary gaps; ref=thread_${ID}]`, { id: ID, title: "Prompting vocabulary gaps" }],
  [`thread_${ID}`, { id: ID }],
  [` mcp:t1 `, { id: "mcp:t1" }],
  [`t3-thread://v1/${ID}`, { id: ID }],
  [`[Fix login](t3-thread://v2/env-1/mcp%3At1)`, { id: "mcp:t1", machine: "env-1", title: "Fix login" }],
  [`https://app.t3.codes/threads/env-1/mcp%3At1`, { id: "mcp:t1", machine: "env-1" }],
  [`https://nightly.app.t3.codes/threads/env-1/${ID}`, { id: ID, machine: "env-1" }],
  [`look at https://app.t3.codes/threads/env-1/${ID}.`, { id: ID, machine: "env-1" }],
])("%s names one thread", (text, ref) => {
  expect(threadRefOf(text)).toEqual(ref);
});

test("a hosted link reads back as the same thread", () => {
  expect(threadRefOf(hostedThreadLink("env 1", "mcp:t/1"))).toEqual({ id: "mcp:t/1", machine: "env 1" });
});

test("a message keeps every word around its threads", () => {
  expect(
    threadTextParts(`Is [Thread: A; ref=thread_a1] done? See https://app.t3.codes/threads/env/b2, then stop.`),
  ).toEqual([
    { text: "Is " },
    { thread: { id: "a1", title: "A" } },
    { text: " done? See " },
    { thread: { id: "b2", machine: "env" } },
    { text: ", then stop." },
  ]);
  const plain = "No thread here: https://example.com/threads/a/b [Thread: half";
  expect(threadTextParts(plain)).toEqual([{ text: plain }]);
  expect(withThreadTitles("Stop [Thread: Login fix; ref=thread_a1] now")).toBe("Stop Login fix now");
});
