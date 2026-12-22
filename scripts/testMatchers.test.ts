import { expect, test } from "bun:test";

test("toMatchObject leaves the object it checks unchanged", async () => {
  const card = { blocks: [{ type: "text", text: "hello" }], about: { count: 3 } };
  const matching = {
    blocks: [{ type: "text", text: expect.stringContaining("hel") }],
    about: { count: expect.any(Number) },
  };
  expect(card).toMatchObject(matching);
  await expect(Promise.resolve(card)).resolves.toMatchObject(matching);
  expect(JSON.stringify(card)).toBe('{"blocks":[{"type":"text","text":"hello"}],"about":{"count":3}}');
});

test("toMatchObject still fails on a difference and says what it was", () => {
  const card = { blocks: [{ type: "text", text: "hello" }] };
  expect(card).not.toMatchObject({ blocks: [{ text: expect.stringContaining("bye") }] });
  expect(() => expect(card).toMatchObject({ blocks: [{ text: "bye" }] })).toThrow('"text": "hello"');
  expect(() => expect(card).not.toMatchObject({ blocks: [{ type: "text" }] })).toThrow("not to match");
});
