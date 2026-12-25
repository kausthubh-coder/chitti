import { expect, test } from "bun:test";
import { createOriginals } from "./originals.logic";

function phone() {
  let saved: string | null = null;
  const state = { online: true, gone: "" };
  const uploaded: string[] = [];
  const open = () =>
    createOriginals({
      saved,
      save: (originals) => {
        saved = originals;
      },
      mac: () => "home",
      exists: (uri) => uri !== state.gone,
      async upload({ botId, name }) {
        if (!state.online) throw new Error("offline");
        uploaded.push(`${botId}:${name}`);
      },
    });
  return { state, uploaded, open };
}
const recording = (name: string) => ({ name, uri: `file:///${name}` });
const settle = () => Bun.sleep(0);

test("full recordings go one by one, once each", async () => {
  const { uploaded, open } = phone();
  const originals = open();
  originals.add("errands", recording("a.wav"));
  originals.add("school", recording("b.wav"));
  await settle();
  await originals.run();
  await open().run();
  expect(uploaded).toEqual(["errands:a.wav", "school:b.wav"]);
});

test("a full recording that can't go waits, also after closing the app, and a deleted one is let go", async () => {
  const { state, uploaded, open } = phone();
  state.online = false;
  const before = open();
  before.add("errands", recording("a.wav"));
  await settle();
  before.add("errands", recording("b.wav"));
  await settle();
  expect(uploaded).toEqual([]);
  Object.assign(state, { online: true, gone: "file:///a.wav" });
  await open().run();
  expect(uploaded).toEqual(["errands:b.wav"]);
});
