import { expect, test } from "bun:test";
import { plainMarkdown } from "@chitti/core/markdown.logic";
import { pullRequest, speechClips } from "./reply.logic";

test("reading uses the visible reply without syntax or hidden link targets", () => {
  const text = plainMarkdown(
    "## On Monday\nYou have **two** classes.\n\n- [History](https://example.org/private)\n- Maths",
  );
  expect(speechClips(text)).toEqual(["On Monday\nYou have two classes.\nHistory\nMaths"]);
  expect(speechClips("  ")).toEqual([]);
});

test("the first clip is short and a family emoji or accent stays in one piece across cuts", () => {
  const family = "👨‍👩‍👦";
  const text = `${"a".repeat(279) + family + "b".repeat(1499 - family.length)}e\u0301${"z".repeat(8400)}`;
  const parts = speechClips(text);
  expect(parts[0]).toBe("a".repeat(279));
  expect(parts[1]?.startsWith(family)).toBe(true);
  expect(parts[2]?.startsWith("e\u0301")).toBe(true);
  expect(parts.every((p) => p.length <= 1500)).toBe(true);
  expect(parts.join("")).toBe(text);
});

test("a card requires exactly one HTTPS GitHub pull request", () => {
  const url = "https://github.com/chitti-labs/math.ipynb/pull/24";
  expect(pullRequest(`  ${url}\n`)).toEqual({ href: url, repository: "chitti-labs/math.ipynb", number: "24" });
  for (const rejected of [
    `Please see ${url}`,
    `${url}?body=extra`,
    `${url}\n${url}`,
    url.replace("github.com", "github.com.example"),
    url.replace("/pull/", "/issues/"),
    url.replace("https:", "http:"),
    url.replace("math.ipynb", ".."),
  ])
    expect(pullRequest(rejected)).toBeNull();
});
