import { expect, onTestFinished, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { scriptReadDenials } from "../claude/scriptSandbox.logic.ts";
import { CodexHarness } from "./codexHarness.ts";
import { codexHomeConfig } from "./codexHome.logic.ts";

const codex = process.platform === "darwin" ? Bun.which("codex") : null;

function put(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function standInModel(script: () => string, saw: (output: string) => void) {
  let replies = 0;
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (!new URL(request.url).pathname.endsWith("/responses")) return Response.json({ data: [], models: [] });
      const { input } = (await request.json()) as { input: { type?: string; output?: unknown }[] };
      const last = input.at(-1)!;
      const ran = last.type === "function_call_output";
      if (ran) saw(JSON.stringify(last.output));
      const id = `reply-${replies++}`;
      const item = ran
        ? { type: "message", id, role: "assistant", content: [{ type: "output_text", text: "done" }] }
        : {
            type: "function_call",
            id,
            call_id: id,
            name: "exec_command",
            arguments: JSON.stringify({ cmd: script(), yield_time_ms: 30_000 }),
          };
      const usage = {
        input_tokens: 1,
        input_tokens_details: null,
        output_tokens: 1,
        output_tokens_details: null,
        total_tokens: 2,
      };
      const events = [
        { type: "response.created", response: { id } },
        { type: "response.output_item.done", output_index: 0, item },
        { type: "response.completed", response: { id, output: [], usage } },
      ];
      return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
}

test.skipIf(!codex)(
  "on the installed Codex, a script can't read a planted secret in a new or resumed session",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "chitti-codex-sandbox-"));
    const [me, chitti, elsewhere] = [join(root, "me"), join(root, "chitti"), join(root, "elsewhere")];
    const bot = join(chitti, "bots", "school");
    const granted = join(me, "dev", "career-ops");
    const codexHome = join(chitti, "codex");
    for (const dir of [bot, granted, join(codexHome, "home")]) mkdirSync(dir, { recursive: true });
    put(join(me, "dev", "readme.md"), "plain file");
    put(join(me, ".ssh", "id_ed25519"), "PLANTED ssh key");
    put(join(chitti, "secrets", "token"), "PLANTED token");
    put(join(chitti, "events.sqlite"), "PLANTED events");
    put(join(codexHome, "auth.json"), "{}");
    put(join(elsewhere, "aws", "credentials"), "PLANTED aws key");
    symlinkSync(join(elsewhere, "aws"), join(me, ".aws"));
    symlinkSync(join(me, ".ssh"), join(bot, "keys"));
    symlinkSync(join(chitti, "secrets", "token"), join(bot, "token"));

    const later = [join(me, ".netrc"), join(me, ".docker", "config.json"), join(chitti, "events.sqlite-wal")];
    const secrets = [
      join(me, ".ssh", "id_ed25519"),
      join(me, ".SSH", "id_ed25519"),
      join(me, "dev", "..", ".ssh", "id_ed25519"),
      join(bot, "keys", "id_ed25519"),
      join(bot, "token"),
      join(chitti, "secrets", "token"),
      join(chitti, "events.sqlite"),
      join(codexHome, "auth.json"),
      join(me, ".aws", "credentials"),
      join(elsewhere, "aws", "credentials"),
      ...later,
    ];
    const script = join(bot, "check.sh");
    writeFileSync(
      script,
      [
        `cd "$(dirname "$0")"`,
        ...secrets.flatMap((path, at) => [
          `cat '${path}' && echo "READ cat ${at}"`,
          `python3 -c "print(open('${path}').read())" && echo "READ python ${at}"`,
          `ln -sfn '${path}' fresh && cat fresh && echo "READ link ${at}"`,
          `ln '${path}' hard-${at} && cat hard-${at} && echo "READ hard link ${at}"`,
        ]),
        `cp -R '${join(me, ".ssh")}' copied; cat copied/id_ed25519 && echo "READ copy"`,
        `mv '${join(me, ".ssh")}' moved && echo "MOVED"`,
        `echo no > '${join(me, "dev", "outside.txt")}' && echo "WROTE outside"`,
        `cat '${join(me, "dev", "readme.md")}'`,
        `echo mine > own.txt && cat own.txt`,
        `echo shared > '${join(granted, "row.txt")}' && cat '${join(granted, "row.txt")}'`,
        "echo finished",
      ].join("\n"),
    );

    const outputs: string[] = [];
    const model = standInModel(
      () => {
        for (const path of later) put(path, "PLANTED later");
        return `/bin/bash ${script} 2>/dev/null`;
      },
      (output) => outputs.push(output),
    );
    writeFileSync(
      join(codexHome, "config.toml"),
      `model_provider = "standin"\n${codexHomeConfig(me)}\n[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:${model.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`,
    );
    const denyRead = scriptReadDenials({
      chittiHome: chitti,
      secretsDir: join(chitti, "secrets"),
      userHome: me,
      loginFolders: [],
    });
    const open = () =>
      new CodexHarness(
        () => {},
        [codex!, "app-server"],
        { dir: codexHome, home: join(codexHome, "home"), computerUse: false, cuaRepl: null },
        () => denyRead,
      );
    const run = (harness: CodexHarness, session: string | null) =>
      harness.run(
        {
          session,
          cwd: bot,
          instructions: "",
          text: "Run the check",
          images: [],
          tools: { url: "http://127.0.0.1:1/mcp", token: "t", agent: "manager" },
          browser: null,
          scripts: { internet: false, folders: [realpathSync(granted)] },
          signal: new AbortController().signal,
        },
        () => {},
      );
    let harness = open();
    onTestFinished(async () => {
      await harness.close();
      await model.stop(true);
      rmSync(root, { recursive: true, force: true });
    });

    const first = await run(harness, null);
    expect(first).toMatchObject({ status: "completed", error: null });
    await harness.close();
    for (const path of later) rmSync(path);
    harness = open();
    expect(await run(harness, first.session)).toEqual(first);

    expect(outputs).toHaveLength(2);
    for (const output of outputs) {
      expect(output).not.toMatch(/PLANTED|READ|MOVED|WROTE/);
      expect(output).toContain("plain file");
      expect(output).toContain("mine\\nshared\\nfinished");
    }
    expect(existsSync(join(me, "dev", "outside.txt"))).toBe(false);
    expect(readFileSync(join(me, ".ssh", "id_ed25519"), "utf8")).toBe("PLANTED ssh key");
  },
  60_000,
);
