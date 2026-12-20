import { expect, test } from "bun:test";
import type { SharedSkill } from "./protocol.ts";
import { skillOptions, skillQuery, skillTitle } from "./skillMenu.logic.ts";

const skill = (name: string, description: string, bundledSkills: string[] = []): SharedSkill => ({
  name,
  description,
  typedOnly: false,
  bundledSkills,
});
const library = [
  skill("poteto-mode", "Poteto's pstack engineering style.", ["unslop", "tdd"]),
  skill("unslop", "Make prose sound human."),
  skill("no-comments", "Strip needless comments."),
];
const installed = ["calls", "memory", "no-comments", "poteto-mode", "unslop"];

test("the menu opens only for a slash and a skill-shaped name", () => {
  expect(skillQuery("/")).toBe("");
  expect(skillQuery("/po")).toBe("po");
  expect(skillQuery("/poteto-mode ")).toBeNull();
  expect(skillQuery("hi /po")).toBeNull();
  expect(skillQuery("")).toBeNull();
});

test("its library skills come first with what they do, then the built-in ones", () => {
  expect(skillOptions(installed, library, "")).toEqual([
    { name: "no-comments", description: "Strip needless comments.", bundled: 0, builtIn: false },
    { name: "poteto-mode", description: "Poteto's pstack engineering style.", bundled: 2, builtIn: false },
    { name: "unslop", description: "Make prose sound human.", bundled: 0, builtIn: false },
    { name: "calls", description: "", bundled: 0, builtIn: true },
    { name: "memory", description: "", bundled: 0, builtIn: true },
  ]);
});

test("names that start with the query rank above names that only contain it", () => {
  expect(skillOptions(installed, library, "p").map((o) => o.name)).toEqual(["poteto-mode", "unslop"]);
  expect(skillOptions(installed, library, "m").map((o) => o.name)).toEqual(["no-comments", "poteto-mode", "memory"]);
  expect(skillOptions(installed, library, "o").map((o) => o.name)).toEqual([
    "no-comments",
    "poteto-mode",
    "unslop",
    "memory",
  ]);
  expect(skillOptions(installed, library, "zzz")).toEqual([]);
});

test("a skill the library no longer has still shows, as built in", () => {
  expect(skillOptions(["gone"], [], "")).toEqual([{ name: "gone", description: "", bundled: 0, builtIn: true }]);
});

test("names can be read and searched without changing the command on disk", () => {
  expect(skillTitle("read-my_notes")).toBe("read my notes");
  expect(skillTitle("原稿_編集")).toBe("原稿 編集");
  expect(skillQuery("/పాఠాలు")).toBe("పాఠాలు");
  expect(skillOptions(["笔记", "cafe\u0301"], [], "café").map((v) => v.name)).toEqual(["cafe\u0301"]);
});

test("a saved display name stays searchable without changing the invocation", () => {
  const titles = [{ name: "poteto-mode", title: "నా గమనికలు" }];
  expect(skillTitle("poteto-mode", titles)).toBe("నా గమనికలు");
  expect(skillOptions(installed, library, "గమనికలు", titles)).toMatchObject([
    { name: "poteto-mode", title: "నా గమనికలు" },
  ]);
  expect(skillOptions(installed, library, "poteto", titles)[0]?.name).toBe("poteto-mode");
});
