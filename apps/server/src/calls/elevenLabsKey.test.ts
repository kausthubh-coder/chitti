import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { elevenLabsKey } from "./elevenLabsKey.ts";

const GOOD = "sk_fixture_key_that_works_1234";
const NO_VOICES = "sk_fixture_key_without_voices";
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

function boot() {
  const eleven = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const key = req.headers.get("xi-api-key");
      const allowed = key === GOOD || (key === NO_VOICES && new URL(req.url).pathname !== "/v1/voices");
      return allowed ? Response.json({ agents: [], voices: [] }) : new Response("no", { status: 401 });
    },
  });
  let kept: string | null = null;
  const store = {
    read: async () => kept,
    write: async (secret: string) => {
      kept = secret;
    },
    clear: async () => {
      kept = null;
    },
  };
  const chitti = createChitti({
    home: mkdtempSync(join(tmpdir(), "chitti-call-key-")),
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: new FakeHarness("claude", 1) },
    callKey: elevenLabsKey(store, `http://127.0.0.1:${eleven.port}`),
  });
  const server = startHttp({ port: 0, host: "127.0.0.1", webDist: "", version: "test", chitti, whoIs: trustLocal });
  closing.push(() => {
    server.stop(true);
    eleven.stop(true);
    void chitti.close();
  });
  const url = `http://127.0.0.1:${server.port}/api/calls/key`;
  return {
    kept: () => kept,
    log: chitti.log,
    service: elevenLabsKey(store, `http://127.0.0.1:${eleven.port}`).service,
    view: async () => (await fetch(url)).json(),
    post: async (path: string, body: unknown, headers: Record<string, string> = { "x-chitti": "1" }) => {
      const res = await fetch(url + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
      return { status: res.status, text: await res.text() };
    },
  };
}

test("a working key is saved and replaced from Settings, never sent back, and can be removed", async () => {
  const app = boot();
  expect(await app.view()).toEqual({ saved: false, voices: [] });
  expect(await app.post("", { key: GOOD })).toEqual({ status: 200, text: '{"ok":true}' });
  expect(app.kept()).toBe(GOOD);
  expect(await app.view()).toEqual({ saved: true, voices: [] });
  expect(JSON.stringify(app.log.since(0))).not.toContain(GOOD);
  const refused = await app.post("", { key: "sk_fixture_key_that_is_wrong" });
  expect(refused.status).toBe(409);
  expect(refused.text).toContain("ElevenLabs didn't accept the key.");
  expect(refused.text).not.toContain("sk_fixture");
  expect(app.kept()).toBe(GOOD);
  const noVoices = await app.post("", { key: NO_VOICES });
  expect(noVoices.status).toBe(409);
  expect(noVoices.text).toContain("The key needs Voices read.");
  expect(app.kept()).toBe(GOOD);
  expect((await app.post("", { key: "short" })).status).toBe(400);
  expect((await app.post("", { key: GOOD }, {})).status).toBe(403);
  expect((await app.post("/forget", {})).status).toBe(200);
  expect(await app.view()).toEqual({ saved: false, voices: [] });
});

test("a bot's save_key checks an ElevenLabs key with the same access Settings needs", async () => {
  const { service, kept } = boot();
  expect(await service.test(GOOD)).toBe("works");
  expect(await service.test(NO_VOICES)).toBe("refused");
  expect(await service.saved()).toBeNull();
  await service.keep(GOOD);
  expect(kept()).toBe(GOOD);
});
