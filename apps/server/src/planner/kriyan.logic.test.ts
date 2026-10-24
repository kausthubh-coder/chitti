import { expect, test } from "bun:test";
import { findExisting, type KriyanTask, patchFor, spaceFor } from "./kriyan.logic.ts";

const spaces = [
  {
    _id: "s0",
    name: "School",
    children: [
      { _id: "s230", name: "CSC230 002" },
      { _id: "s370", name: "ST370 005" },
    ],
  },
];

const task = (t: Partial<KriyanTask>): KriyanTask => ({
  _id: "t",
  title: "",
  spaceId: "s230",
  date: null,
  time: null,
  length: null,
  deadline: null,
  ...t,
});

test("a course finds its kriyan space however the section is written", () => {
  expect(spaceFor(spaces, "CSC 230-002")?._id).toBe("s230");
  expect(spaceFor(spaces, "ST 370-005")?._id).toBe("s370");
  expect(spaceFor(spaces, "CSC 316-002")).toBeNull();
});

test("an existing class is found by its slot, an assignment by its title without the cutoff", () => {
  const open = [
    task({ _id: "c1", title: "CSC 230 lecture", date: "2026-10-27", time: 900, event: true }),
    task({ _id: "a1", title: "Exercise 15 Structs (due Oct 26 11:59 PM)", date: "2026-10-25", deadline: "2026-10-26" }),
  ];
  const cls = {
    key: "k",
    course: "CSC 230-002",
    kind: "class" as const,
    title: "CSC 230",
    date: "2026-10-27",
    time: 900,
  };
  expect(findExisting(cls, open)?._id).toBe("c1");
  expect(findExisting({ ...cls, time: 990 }, open)).toBeNull();
  const ex = {
    key: "e",
    course: "CSC 230-002",
    kind: "assignment" as const,
    title: "Exercise 15 Structs (due Oct 26, 11:59 PM)",
    date: "2026-10-26",
  };
  expect(findExisting(ex, open)?._id).toBe("a1");
  expect(findExisting({ ...ex, title: "Exercise 16 Debugging (due Oct 26 11:59 PM)" }, open)).toBeNull();
});

test("only fields that changed are patched", () => {
  const have = task({
    title: "HW17 (due Oct 26 11:59 PM)",
    date: "2026-10-26",
    deadline: "2026-10-26",
    note: "",
    event: false,
  });
  const item = {
    key: "h",
    course: "ST 370-005",
    kind: "assignment" as const,
    title: "HW17 (due Oct 26 11:59 PM)",
    date: "2026-10-26",
    deadline: "2026-10-26",
  };
  expect(patchFor(item, "s230", have)).toEqual({});
  expect(patchFor({ ...item, deadline: "2026-10-27", title: "HW17 (due Oct 27 11:59 PM)" }, "s230", have)).toEqual({
    deadline: "2026-10-27",
    title: "HW17 (due Oct 27 11:59 PM)",
  });
});
