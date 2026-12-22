import { expect, test } from "bun:test";
import { createDrafts } from "./drafts.logic";

function phone(saved: string | null = null) {
  const state = { saved, mac: "home" };
  const open = () =>
    createDrafts({
      saved: state.saved,
      save: (rows) => {
        state.saved = rows;
      },
      mac: () => state.mac,
    });
  return { state, open };
}
const errands = { id: "errands", createdAt: 1 };
const school = { id: "school", createdAt: 1 };
const nothing = { text: "", paths: [] };

test("a half-typed message is still there after the app was closed or updated, each in its own chat", () => {
  const { open } = phone();
  const before = open();
  before.write(errands, { text: "Move the dentist" });
  before.write(errands, { text: "Move the dentist to", paths: ["files/card.png"] });
  before.write(school, { text: "Is it in?" });
  before.save();
  const after = open();
  expect(after.read(errands)).toMatchObject({ text: "Move the dentist to", paths: ["files/card.png"] });
  expect(after.read(school)).toMatchObject({ text: "Is it in?", paths: [] });
});

test("typing is saved on its own shortly after the last key, not on every key", async () => {
  let saves = 0;
  const typing = createDrafts({ saved: null, save: () => void saves++, mac: () => "home" });
  for (const text of ["H", "He", "Hey"]) typing.write(errands, { text });
  expect(saves).toBe(0);
  await Bun.sleep(500);
  expect(saves).toBe(1);
});

test("a sent message doesn't come back as a draft, even when the app closes right after", () => {
  const { open } = phone();
  const before = open();
  before.write(errands, { text: "Move the dentist" });
  before.write(school, { text: "Is it in?" });
  before.save();
  before.clear(errands);
  expect(before.read(errands)).toEqual(nothing);
  expect(open().read(errands)).toEqual(nothing);
  expect(open().read(school)).toMatchObject({ text: "Is it in?" });
});

test("a draft stays with its Mac and with the bot it was written to", () => {
  const { state, open } = phone();
  const drafts = open();
  drafts.write(errands, { text: "For home" });
  state.mac = "work";
  expect(drafts.read(errands)).toEqual(nothing);
  state.mac = "home";
  const again = { ...errands, createdAt: 2 };
  expect(drafts.read(again)).toEqual(nothing);
  drafts.write(again, { text: "For the new one" });
  expect(drafts.read(errands)).toEqual(nothing);
});

test("a draft nothing changed keeps its identity, so the chat doesn't redraw", () => {
  const drafts = phone().open();
  expect(drafts.read(errands)).toBe(drafts.read(errands));
  drafts.write(errands, { text: "Hey" });
  const written = drafts.read(errands);
  drafts.write(school, { text: "Hi" });
  expect(drafts.read(errands)).toBe(written);
});

test("saved drafts that can't be read are dropped", () => {
  expect(phone("{").open().read(errands)).toEqual(nothing);
  expect(phone('[{"text":1}]').open().read(errands)).toEqual(nothing);
});
