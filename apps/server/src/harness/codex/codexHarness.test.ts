import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnRequest } from "../harness.ts";
import { CodexHarness } from "./codexHarness.ts";

const FAKE_APP_SERVER = `#!/usr/bin/env bun
import { existsSync, realpathSync, appendFileSync } from "node:fs";
import { dirname, join } from "node:path";
const host = join(dirname(realpathSync(process.argv[1])), "codex-code-mode-host");
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let buffer = "";
for await (const chunk of process.stdin) {
  buffer += new TextDecoder().decode(chunk);
  let nl;
  while ((nl = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, nl);
    buffer = buffer.slice(nl + 1);
    const m = JSON.parse(line);
    appendFileSync(join(dirname(host), "requests.jsonl"), JSON.stringify(m) + "\\n");
    if (m.id === undefined) continue;
    if (m.method === "turn/start") {
      send({ id: m.id, result: { turn: { id: "turn-1" } } });
      const error = existsSync(host) ? null : { message: "failed to spawn code-mode host " + host };
      send({ method: "turn/completed", params: { threadId: m.params.threadId, turn: { status: error ? "failed" : "completed", error } } });
    } else if (m.method === "model/list") {
      const data = ["gpt-6.1-sol", "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-astra", "gpt-5.6-luna"].map((model) => ({ model }));
      send({ id: m.id, result: { data } });
    } else if (m.method === "thread/start" || m.method === "thread/resume") {
      const id = m.params.permissions;
      const known = id && m.params.config["permissions." + id];
      send({ id: m.id, result: { thread: { id: "thread-1" }, activePermissionProfile: known ? { id, extends: null } : null } });
    }
    else send({ id: m.id, result: {} });
  }
}
`;

const dirs: string[] = [];
const harnesses: CodexHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) await harness.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function install(root: string, version: string) {
  const bin = join(root, "Caskroom", "codex", version, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "codex"), FAKE_APP_SERVER);
  chmodSync(join(bin, "codex"), 0o755);
  writeFileSync(join(bin, "codex-code-mode-host"), "");
  mkdirSync(join(root, "bin"), { recursive: true });
  const link = join(root, "bin", "codex");
  try {
    unlinkSync(link);
  } catch {}
  symlinkSync(join(bin, "codex"), link);
}

const turn = (harness: CodexHarness, session: string | null, model?: TurnRequest["model"]) =>
  harness.run(
    {
      session,
      model,
      cwd: tmpdir(),
      instructions: "",
      text: "sign in to WebAssign",
      images: [],
      tools: { url: "http://127.0.0.1:1/mcp", token: "t", agent: "manager" },
      browser: null,
      signal: new AbortController().signal,
    },
    () => {},
  );

test("a turn after a Homebrew upgrade of Codex runs on the new version", async () => {
  const root = mkdtempSync(join(tmpdir(), "chitti-codex-upgrade-"));
  dirs.push(root);
  install(root, "0.164.0");
  const harness = new CodexHarness(() => {}, [join(root, "bin", "codex"), "app-server"]);
  harnesses.push(harness);

  const before = await turn(harness, null);
  expect(before).toEqual({ session: "thread-1", status: "completed", error: null });

  install(root, "0.166.0");
  rmSync(join(root, "Caskroom", "codex", "0.164.0"), { recursive: true });

  const after = await turn(harness, before.session);
  expect(after).toEqual({ session: "thread-1", status: "completed", error: null });
});

test("Codex starts Astra managers and keeps the default worker on Sol", async () => {
  const root = mkdtempSync(join(tmpdir(), "chitti-codex-model-"));
  dirs.push(root);
  install(root, "test");
  const harness = new CodexHarness(() => {}, [join(root, "bin", "codex"), "app-server"]);
  harnesses.push(harness);
  expect((await turn(harness, null, "astra")).status).toBe("completed");
  expect((await turn(harness, null)).status).toBe("completed");
  const calls = readFileSync(join(root, "Caskroom", "codex", "test", "bin", "requests.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(calls.filter((call) => call.method === "thread/start").map((call) => call.params.model)).toEqual([
    "gpt-6.3-astra",
    "gpt-6.2-sol",
  ]);
});

test("Astra gets high reasoning on both new and resumed Chitti threads", async () => {
  const root = mkdtempSync(join(tmpdir(), "chitti-astra-"));
  dirs.push(root);
  install(root, "test");
  const harness = new CodexHarness(() => {}, [join(root, "bin", "codex"), "app-server"]);
  harnesses.push(harness);
  await turn(harness, null, "astra");
  await turn(harness, "previous-thread", "astra");
  const entries = readFileSync(join(root, "Caskroom", "codex", "test", "bin", "requests.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(
    entries
      .filter(({ method }) => method === "thread/start" || method === "thread/resume")
      .map(({ method, params }) => [method, params.model, params.config.model_reasoning_effort]),
  ).toEqual([
    ["thread/start", "gpt-6.3-astra", "high"],
    ["thread/resume", "gpt-6.3-astra", "high"],
  ]);
});

test("an idle worker picks up Chrome in the same session without replaying the assignment", async () => {
  const root = mkdtempSync(join(tmpdir(), "chitti-late-chrome-"));
  dirs.push(root);
  install(root, "test");
  const harness = new CodexHarness(() => {}, [join(root, "bin", "codex"), "app-server"], {
    dir: root,
    home: root,
    computerUse: true,
    cuaRepl: { command: "cua-runtime" },
  });
  harnesses.push(harness);
  const first = await turn(harness, null);
  for (const text of ["Inspect the open form", "Verify the draft"]) {
    const next = await harness.run(
      {
        session: first.session,
        cwd: root,
        instructions: "",
        text,
        images: [],
        tools: { url: "http://127.0.0.1:1/mcp", token: "t", agent: "manager" },
        browser: { socket: "/tmp/worker.sock" },
        signal: new AbortController().signal,
      },
      () => {},
    );
    expect(next.session).toBe(first.session);
  }
  const calls = readFileSync(join(root, "Caskroom", "codex", "test", "bin", "requests.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(calls.filter((c) => /^(thread|turn)\//.test(c.method)).map((c) => c.method)).toEqual([
    "thread/start",
    "turn/start",
    "thread/unsubscribe",
    "thread/resume",
    "turn/start",
    "turn/start",
  ]);
  expect(calls.find((c) => c.method === "thread/resume").params).toMatchObject({
    threadId: first.session,
    config: { "mcp_servers.chitti_chrome": { env: { BROWSER_USE_BACKEND_PATHS: "/tmp/worker.sock" } } },
  });
});

test("Codex scripts write in his allowed folders too, stay offline, and a changed grant reloads the thread", async () => {
  const root = mkdtempSync(join(tmpdir(), "chitti-codex-scripts-"));
  dirs.push(root);
  install(root, "test");
  const harness = new CodexHarness(
    () => {},
    [join(root, "bin", "codex"), "app-server"],
    null,
    () => ["/Users/k/.ssh"],
  );
  harnesses.push(harness);
  const run = (session: string | null, scripts?: { internet: boolean; folders: string[] }) =>
    harness.run(
      {
        session,
        cwd: root,
        instructions: "",
        text: "Record the application",
        images: [],
        tools: { url: "http://127.0.0.1:1/mcp", token: "t", agent: "manager" },
        browser: null,
        ...(scripts ? { scripts } : {}),
        signal: new AbortController().signal,
      },
      () => {},
    );
  const first = await run(null);
  await run(first.session, { internet: true, folders: ["/Users/k/dev/career-ops"] });
  await run(first.session, { internet: true, folders: ["/Users/k/dev/career-ops"] });
  const calls = readFileSync(join(root, "Caskroom", "codex", "test", "bin", "requests.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(calls.filter((c) => /^(thread|turn)\//.test(c.method)).map((c) => c.method)).toEqual([
    "thread/start",
    "turn/start",
    "thread/unsubscribe",
    "thread/resume",
    "turn/start",
    "turn/start",
  ]);
  const rules = calls
    .filter((c) => c.method === "thread/start" || c.method === "thread/resume")
    .map(({ params }) => params.config[`permissions.${params.permissions}`]);
  const own = { ":root": "read", [root]: "write", "/Users/k/.ssh": "deny" };
  expect(rules).toEqual([
    { filesystem: own, network: { enabled: false } },
    { filesystem: { ...own, "/Users/k/dev/career-ops": "write" }, network: { enabled: false } },
  ]);
  expect(calls.filter((c) => "sandbox" in (c.params ?? {}) || "sandboxPolicy" in (c.params ?? {}))).toEqual([]);
});

test("a login added while Chitti runs is off limits on the next Codex turn", async () => {
  const root = mkdtempSync(join(tmpdir(), "chitti-codex-denials-"));
  dirs.push(root);
  install(root, "test");
  const denied = ["/Users/k/.ssh"];
  const harness = new CodexHarness(
    () => {},
    [join(root, "bin", "codex"), "app-server"],
    null,
    () => denied,
  );
  harnesses.push(harness);
  const { session } = await turn(harness, null);
  denied.push("/Users/k/.claude-2/.credentials.json");
  await turn(harness, session);
  const resumed = readFileSync(join(root, "Caskroom", "codex", "test", "bin", "requests.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((c) => c.method === "thread/resume");
  expect(resumed.params.config[`permissions.${resumed.params.permissions}`].filesystem).toMatchObject({
    "/Users/k/.ssh": "deny",
    "/Users/k/.claude-2/.credentials.json": "deny",
  });
});
