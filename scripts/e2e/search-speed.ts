import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItem, EventBody } from "@chitti/core/protocol";
import { createChitti } from "../../apps/server/src/app.ts";
import { openEventLog } from "../../apps/server/src/events/eventLog.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const BOTS = 10;
const ITEMS = 8_000;
const FILES = [400, 400, 70, 30, 30, 20, 10, 10, 5, 5];
const FILE_CHARS = 21_000;
const WORDS = 120_000;
const ROUNDS = 5;

if (process.argv[2] === "serve") {
  const chittiStarted = performance.now();
  const chitti = createChitti({
    home: process.argv[3]!,
    harnesses: { claude: new FakeHarness("claude", 5, 0), codex: new FakeHarness("codex", 5, 0) },
    toolsBaseUrl: "http://127.0.0.1:1",
  });
  const server = startHttp({
    port: 0,
    host: "127.0.0.1",
    version: "test",
    webDist: join(process.argv[3]!, "web"),
    chitti,
    whoIs: trustLocal,
  });
  const started = performance.now() - chittiStarted;
  await chitti.search.filesRead();
  const read = performance.now() - chittiStarted;
  console.log(JSON.stringify({ url: server.url.href, started, read, memory: process.memoryUsage().rss }));
} else {
  let seed = 7;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const syllables = "ba ce di fo gu ka le mi no pu ra se ti vo wu xa ye zi cho sha tre plo gri sta".split(" ");
  const vocabulary = Array.from({ length: WORDS }, (_, i) => {
    let word = "";
    for (let left = i + 30; left > 0; left = Math.floor(left / syllables.length))
      word += syllables[left % syllables.length];
    return word;
  });
  const word = () => vocabulary[Math.floor(WORDS ** random()) - 1] ?? vocabulary[0]!;
  const words = (count: number) => Array.from({ length: count }, () => (random() < 0.4 ? "the" : word())).join(" ");

  const home = mkdtempSync(join(tmpdir(), "chitti-search-speed-"));
  const log = openEventLog(join(home, "events.sqlite"));
  const ids = Array.from({ length: BOTS }, (_, i) => `bot-${String.fromCharCode(97 + i)}`);
  for (const id of ids)
    log.append({
      type: "bot.created",
      bot: { id, color: "teal", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 1 },
    });
  const at = (i: number) => Date.UTC(2026, 0, 1) + i * 3_600_000;
  log.importHistory(
    Array.from({ length: ITEMS }, (_, i): { at: number; body: EventBody } => {
      const base = { id: `item-${i}`, botId: ids[Math.floor(random() ** 2 * BOTS)]!, at: at(i) };
      const item: ChatItem =
        i % 3 === 0
          ? { ...base, kind: "user", text: words(20) }
          : i % 7 === 0
            ? {
                ...base,
                kind: "card",
                answer: { type: "approve" },
                card: { type: "approval", action: "pay", title: words(8), rows: [], confirm: "Pay", decline: "No" },
              }
            : { ...base, kind: "bot", harness: "claude", text: words(70) };
      return { at: at(i), body: { type: "item.added", item } };
    }),
  );
  log.close();
  let fileChars = 0;
  for (const [place, id] of ids.entries()) {
    const folder = join(home, "bots", id, "files");
    mkdirSync(folder, { recursive: true });
    for (let i = 0; i < FILES[place]!; i++) {
      let text = "";
      while (text.length < FILE_CHARS) text += `${words(90)}\n\n`;
      fileChars += text.length;
      writeFileSync(join(folder, `${word()}-${i}.md`), text);
    }
  }

  const child = Bun.spawn(["bun", import.meta.path, "serve", home], { stdout: "pipe", stderr: "inherit" });
  const { url, started, read, memory } = JSON.parse(
    new TextDecoder().decode((await child.stdout.getReader().read()).value),
  );
  const queries: string[] = [];
  for (let i = 0; i < 40; i++) {
    const picked = [word(), word()];
    const full = picked.join(" ");
    for (let end = 2; end <= full.length; end++) queries.push(full.slice(0, end));
    queries.push(full.replace(/(.)(.)$/, "$2$1"), "the", `approved ${picked[0]}`);
  }
  let bad = 0;
  let withHits = 0;
  const time = async (path: string) => {
    const from = performance.now();
    const response = await fetch(new URL(path, url));
    const body = await response.text();
    if (!response.ok) bad++;
    if (body.length > 2) withHits++;
    return performance.now() - from;
  };
  const summary = (times: number[]) => {
    const sorted = times.toSorted((a, b) => a - b);
    const part = (share: number) =>
      Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!.toFixed(1));
    return { p50: part(0.5), p95: part(0.95), max: part(1) };
  };
  const quiet: number[] = [];
  for (let i = 0; i < 200; i++) quiet.push(await time("/api/health"));
  withHits = 0;
  for (let round = 1; round <= ROUNDS; round++) {
    const times: number[] = [];
    for (const query of queries) times.push(await time(`/api/search?q=${encodeURIComponent(query)}`));
    console.log(`round ${round}`, summary(times), `load ${loadavg()[0]!.toFixed(1)} on ${cpus().length} cores`);
  }
  const found = withHits;
  let typing = true;
  const others: number[] = [];
  const probe = (async () => {
    while (typing) {
      others.push(await time("/api/health"));
      await Bun.sleep(5);
    }
  })();
  for (const query of queries.slice(0, 200)) {
    void time(`/api/search?q=${encodeURIComponent(query)}`);
    await Bun.sleep(100);
  }
  typing = false;
  await probe;
  console.log({
    items: ITEMS,
    files: FILES.reduce((sum, count) => sum + count, 0),
    fileMB: Number((fileChars / 1e6).toFixed(1)),
    requests: queries.length * ROUNDS,
    withHits: found,
    failed: bad,
    startMs: Math.round(started),
    filesReadMs: Math.round(read),
    memoryMB: Math.round(memory / 1e6),
    otherRequestsQuiet: summary(quiet),
    otherRequestsWhileTyping: summary(others),
  });
  child.kill();
  await child.exited;
  rmSync(home, { recursive: true, force: true });
}
