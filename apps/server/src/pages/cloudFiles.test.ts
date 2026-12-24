import { expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileInfo } from "@chitti/core/protocol";
import { uploadFile } from "@chitti/core/upload.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { afterConcurrentTest, reserveTestPort, concurrentTest as test } from "../testFixtures.ts";
import { type CloudAccess, createCloudFiles } from "./cloudFiles.ts";

function fakeR2() {
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    maxRequestBodySize: 1_000_000_000,
    async fetch(req) {
      const url = new URL(req.url);
      const key = decodeURIComponent(url.pathname.replace(/^\/files\/?/, ""));
      if (!url.searchParams.has("X-Amz-Signature") && !req.headers.has("authorization"))
        return new Response(null, { status: 403 });
      if (!key) {
        const prefix = url.searchParams.get("prefix") ?? "";
        const rows = [...objects.keys()].filter((name) => name.startsWith(prefix));
        return new Response(
          `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${rows.map((name) => `<Contents><Key>${name}</Key><Size>1</Size></Contents>`).join("")}</ListBucketResult>`,
          { headers: { "content-type": "application/xml" } },
        );
      }
      if (req.method === "PUT") {
        objects.set(key, await req.bytes());
        return new Response(null, { headers: { etag: '"x"' } });
      }
      if (req.method === "DELETE") {
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      const found = objects.get(key);
      if (!found) return new Response(null, { status: 404 });
      const disposition = url.searchParams.get("response-content-disposition");
      return new Response(req.method === "HEAD" ? null : found, {
        headers: {
          "content-length": String(found.byteLength),
          ...(disposition ? { "content-disposition": disposition } : {}),
        },
      });
    },
  });
  afterConcurrentTest(() => server.stop(true));
  const access: CloudAccess = {
    endpoint: `http://127.0.0.1:${server.port}`,
    bucket: "files",
    accessKeyId: "id",
    secretAccessKey: "secret",
  };
  return { objects, access };
}

async function bootWithBot(access: CloudAccess | null) {
  const home = mkdtempSync(join(tmpdir(), "chitti-cloud-"));
  const reservation = reserveTestPort();
  const { port } = reservation;
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    sharedSkills: join(home, "shared-skills"),
    harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
    cloudFiles: access,
  });
  reservation.stop();
  const http = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  afterConcurrentTest(async () => {
    http.stop(true);
    await chitti.close();
  });
  const base = `http://127.0.0.1:${port}`;
  const post = (path: string, body: object) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify(body),
    });
  const command = (body: object) => post("/api/commands", { commandId: crypto.randomUUID(), command: body });
  await command({ type: "bot.create", id: "study", job: "Exam prep.", apps: [] });
  const sent = { cloud: 0, mac: 0 };
  const upload = (name: string, bytes: Uint8Array<ArrayBuffer>) =>
    uploadFile(
      "study",
      { name, size: bytes.byteLength },
      {
        ask: post,
        async toCloud(url) {
          sent.cloud++;
          return (await fetch(url, { method: "PUT", body: bytes })).ok;
        },
        toMac(path) {
          sent.mac++;
          return fetch(`${base}${path}`, { method: "POST", headers: { "x-chitti": "1" }, body: bytes });
        },
      },
    );
  return { home, base, command, upload, sent, post };
}

const waitFor = async (ready: () => boolean) => {
  const end = Date.now() + 5000;
  while (!ready()) {
    if (Date.now() > end) throw new Error("waited too long");
    await Bun.sleep(10);
  }
};

test("a 130 MB video goes through R2 and lands whole in the bot's folder", async () => {
  const { objects, access } = fakeR2();
  const { home, upload, sent } = await bootWithBot(access);
  const video = new Uint8Array(130_000_000).fill(7);
  video[video.length - 1] = 9;
  expect(await upload("clip.mp4", video)).toBe("files/clip.mp4");
  expect(sent).toEqual({ cloud: 1, mac: 0 });
  const saved = await Bun.file(join(home, "bots/study/files/clip.mp4")).bytes();
  expect(Bun.SHA256.hash(saved, "hex")).toBe(Bun.SHA256.hash(video, "hex"));
  expect(objects.size).toBe(1);
  expect(await upload("clip.mp4", new Uint8Array([1]))).toBe("files/clip-2.mp4");
}, 60_000);

test("a file a bot made is copied to R2, downloads from there under its own name, and goes when the bot does", async () => {
  const { objects, access } = fakeR2();
  const { home, base, command } = await bootWithBot(access);
  await Bun.write(join(home, "bots/study/café notes.txt"), "week one");
  const file = `${base}/api/bots/study`;
  const info = FileInfo.parse(await (await fetch(`${file}/file-info/caf%C3%A9%20notes.txt`)).json());
  await waitFor(() => objects.size === 1);
  const direct = await fetch(info.cloudUrl!);
  expect(await direct.text()).toBe("week one");
  const named = `attachment; filename="caf_ notes.txt"; filename*=UTF-8''caf%C3%A9%20notes.txt`;
  expect(direct.headers.get("content-disposition")).toBe(named);

  const page = `${file}/page/caf%C3%A9%20notes.txt`;
  let moved = await fetch(`${page}?download=1`, { redirect: "manual" });
  for (let i = 0; i < 100 && moved.status !== 302; i++) {
    await Bun.sleep(10);
    moved = await fetch(`${page}?download=1`, { redirect: "manual" });
  }
  expect(moved.status).toBe(302);
  expect(moved.headers.get("location")).toStartWith(access.endpoint);
  expect((await fetch(page)).status).toBe(200);

  await command({ type: "bot.delete", botId: "study" });
  await waitFor(() => objects.size === 0);
});

test("with no R2 key saved, files go straight to the Mac and nothing offers a cloud link", async () => {
  const { base, upload, sent } = await bootWithBot(null);
  expect(await upload("notes.txt", new TextEncoder().encode("hi"))).toBe("files/notes.txt");
  expect(sent).toEqual({ cloud: 0, mac: 1 });
  const info = await (await fetch(`${base}/api/bots/study/file-info/files/notes.txt`)).json();
  expect(info).not.toHaveProperty("cloudUrl");
});

test("an upload that never reached R2 is refused, and finishing another bot's upload is too", async () => {
  const { access } = fakeR2();
  const { post, home } = await bootWithBot(access);
  const started = await (await post("/api/bots/study/uploads", { name: "clip.mp4", size: 10 })).json();
  expect(await (await post(`/api/bots/other/uploads/${started.id}`, {})).json()).toEqual({
    error: "This upload has expired.",
  });
  expect(await (await post(`/api/bots/study/uploads/${started.id}`, {})).json()).toEqual({
    error: "The Mac couldn't save it.",
  });
  expect(await Bun.file(join(home, "bots/study/files/clip.mp4")).exists()).toBe(false);
});

test("an upload that would fill the Mac's disk is refused before it starts", async () => {
  const { access } = fakeR2();
  const home = mkdtempSync(join(tmpdir(), "chitti-cloud-"));
  const files = createCloudFiles({
    access,
    home,
    folderOf: () => home,
    saved: () => {},
    report: () => {},
    freeBytes: async () => 2_000_000_000,
  });
  expect(await files.start("study", "film.mp4", 600_000_000)).toEqual({
    error: "The Mac only has room for 500 MB more.",
  });
  expect(await files.start("study", "film.mp4", 400_000_000)).toHaveProperty("url");
});
