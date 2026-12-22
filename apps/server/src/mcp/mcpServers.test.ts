import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MCP_CALLBACK } from "@chitti/core/mcp.logic";
import { LAB_CLIENT, LAB_KEY, startLabMcp } from "../seed/labMcp.ts";
import { createMcpServers } from "./mcpServers.ts";

const ORIGIN = "https://chitti.example.test";
const COMMAND = join(import.meta.dir, "../seed/labMcpCommand.ts");

function setup() {
  const home = mkdtempSync(join(tmpdir(), "chitti-mcp-"));
  const lab = startLabMcp();
  const connected: string[] = [];
  const open = () =>
    createMcpServers({
      home,
      key: async () => Buffer.alloc(32, 7),
      changed: () => {},
      connected: (id, card) => connected.push(`${id} ${card}`),
    });
  let mcp = open();
  onTestFinished(async () => {
    await mcp.close();
    await lab.stop();
    rmSync(home, { recursive: true, force: true });
  });
  return {
    home,
    lab,
    connected,
    get mcp() {
      return mcp;
    },
    async restart() {
      await mcp.close();
      mcp = open();
    },
    link: (area: string) => ({ type: "url" as const, url: `${lab.url}/${area}/mcp` }),
  };
}

const plain = { secrets: [], oauthClient: null };

async function signIn(url: string) {
  const back = await fetch(url, { redirect: "manual" });
  const to = new URL(back.headers.get("location")!);
  expect(to.origin + to.pathname).toBe(ORIGIN + MCP_CALLBACK);
  return [to.searchParams.get("state"), to.searchParams.get("code"), to.searchParams.get("error")] as const;
}

test("a plain link connects and sorts its tools into reads and changes", async () => {
  const { mcp, link, connected } = setup();
  const { server, url, error } = await mcp.save(
    { name: "My notes", link: link("notes"), ...plain, card: "c1" },
    ORIGIN,
  );
  expect({ url, error }).toEqual({ url: undefined, error: undefined });
  expect(server).toMatchObject({ id: "my-notes", name: "My notes", status: "working", problem: null, secrets: [] });
  expect(server?.tools.map(({ title, changes }) => [title, changes])).toEqual([
    ["Search notes", false],
    ["Read note", false],
    ["Add note", true],
    ["Delete note", true],
  ]);
  expect(connected).toEqual(["my-notes c1"]);
  let dispatched = 0;
  expect(await mcp.call("my-notes", "search_notes", { word: "tent" }, undefined, () => dispatched++)).toMatchObject({
    text: "Trip: pack the blue tent",
    isError: false,
  });
  expect(dispatched).toBe(1);
  expect((await mcp.call("my-notes", "nope", {}, undefined, () => dispatched++)).isError).toBe(true);
  expect(dispatched).toBe(1);
});

test("a header key goes only to its own server, and never leaves the encrypted file", async () => {
  const world = setup();
  const { mcp, link, lab, home } = world;
  const save = (value: string | null, id?: string, to = link("tracker")) =>
    mcp.save({ id, name: "Tracker", link: to, secrets: [{ name: "X-Api-Key", value }], oauthClient: null }, ORIGIN);
  const wrong = await save("not-the-key");
  expect(wrong.server).toMatchObject({ status: "failing", secrets: ["X-Api-Key"] });
  expect(wrong.server?.problem).toMatch(/didn't accept X-Api-Key/);
  const right = await save(LAB_KEY, "tracker");
  expect(right.server).toMatchObject({ id: "tracker", status: "working", problem: null });
  expect((await save(null, "tracker")).server?.status).toBe("working");
  expect(JSON.stringify([wrong, right, mcp.list()])).not.toContain(LAB_KEY);
  for (const file of ["mcp-servers.json", "mcp-secrets.enc"])
    expect(readFileSync(join(home, file), "latin1")).not.toContain(LAB_KEY);
  const moved = await save(null, "tracker", { type: "url", url: "https://elsewhere.example.test/mcp" });
  expect(moved).toEqual({ error: "The address changed, so enter X-Api-Key again." });
  expect(lab.seen.filter(({ path }) => path !== "/tracker/mcp")).toEqual([]);
  await world.restart();
  expect(world.mcp.list()[0]).toMatchObject({ name: "Tracker", status: "working" });
  expect((await world.mcp.call("tracker", "read_note", { title: "groceries" }, undefined, () => {})).text).toBe(
    "Groceries: oat milk, eggs",
  );
});

test("a key never follows a redirect to another address, and does follow one on the same server", async () => {
  const { mcp, lab, link } = setup();
  const secrets = [
    { name: "X-Api-Key", value: LAB_KEY },
    { name: "Authorization", value: "Bearer lab" },
  ];
  const away = await mcp.save({ name: "Away", link: link("elsewhere"), secrets, oauthClient: null }, ORIGIN);
  expect(away.server?.status).toBe("failing");
  expect(away.server?.problem).toMatch(
    /^127\.0\.0\.1:\d+ sends Chitti on to 127\.0\.0\.1:\d+\. Use that link instead\.$/,
  );
  expect(lab.strayKeys).toEqual([]);
  const moved = await mcp.save({ name: "Moved", link: link("moved"), secrets, oauthClient: null }, ORIGIN);
  expect(moved.server?.status).toBe("working");
});

test("trying a card again changes the server it already saved instead of adding another", async () => {
  const { mcp, link, connected } = setup();
  const request = { name: "Tracker", link: link("tracker"), oauthClient: null, card: "c1" };
  expect((await mcp.save({ ...request, secrets: [] }, ORIGIN)).server?.status).toBe("failing");
  const again = await mcp.save({ ...request, secrets: [{ name: "X-Api-Key", value: LAB_KEY }] }, ORIGIN);
  expect(again.server).toMatchObject({ id: "tracker", status: "working" });
  expect(mcp.list().map(({ id }) => id)).toEqual(["tracker"]);
  expect(connected).toEqual(["tracker c1"]);
});

test("a server that only takes a key asks for a key, not for a client", async () => {
  const { mcp, link } = setup();
  const { server } = await mcp.save({ name: "Tracker", link: link("tracker"), ...plain }, ORIGIN);
  expect(server?.status).toBe("failing");
  expect(server?.problem).toEndWith("said no. It may need a key, which you can add as a header.");
});

test("a server with its own sign-in opens it, connects, renews by itself and asks again when it must", async () => {
  const world = setup();
  const { mcp, link, lab, connected } = world;
  const saved = await mcp.save({ name: "Photos", link: link("photos"), ...plain, card: "c2" }, ORIGIN);
  expect(saved.server).toMatchObject({ status: "signin", problem: null });
  expect(connected).toEqual([]);
  expect(await mcp.finishSignIn("made-up", "code", null)).toEqual({
    problem: "This sign-in link has expired. Start again from Chitti.",
  });
  const answer = await signIn(saved.url!);
  expect(await mcp.finishSignIn(...answer)).toEqual({ id: "photos", name: "Photos", problem: null });
  expect(mcp.get("photos")).toMatchObject({ status: "working", problem: null });
  expect(connected).toEqual(["photos c2"]);
  expect((await mcp.finishSignIn(...answer)).problem).toMatch(/expired/);
  lab.forgetTokens();
  await world.restart();
  expect((await world.mcp.call("photos", "search_notes", { word: "tent" }, undefined, () => {})).isError).toBe(false);
  lab.forgetTokens(true);
  await world.restart();
  await expect(world.mcp.call("photos", "search_notes", { word: "tent" }, undefined, () => {})).rejects.toThrow(
    "sign in again",
  );
  expect(world.mcp.get("photos")).toMatchObject({ status: "signin", problem: "It needs you to sign in again." });
  expect((await world.mcp.connect("photos", ORIGIN)).url).toMatch(/authorize/);
});

test("saying no on the sign-in page leaves it waiting for a sign-in", async () => {
  const { mcp, link } = setup();
  const { url } = await mcp.save({ name: "Photos", link: link("photos"), ...plain }, ORIGIN);
  expect(await mcp.finishSignIn(...(await signIn(`${url}&deny=1`)))).toMatchObject({
    problem: "The sign-in wasn't finished.",
  });
  expect(mcp.get("photos")?.status).toBe("signin");
});

test("a server that needs its own client says so, then signs in with the client he enters", async () => {
  const { mcp, link } = setup();
  const first = await mcp.save({ name: "Private", link: link("private"), ...plain }, ORIGIN);
  expect(first).toMatchObject({ server: { status: "needs-client", oauthClientId: null } });
  expect(first.server?.problem).toMatch(/client ID/);
  const oauthClient = { id: LAB_CLIENT.id, secret: LAB_CLIENT.secret };
  const second = await mcp.save(
    { id: "private", name: "Private", link: link("private"), secrets: [], oauthClient },
    ORIGIN,
  );
  expect(second.server).toMatchObject({ status: "signin", oauthClientId: LAB_CLIENT.id });
  expect(JSON.stringify(second)).not.toContain(LAB_CLIENT.secret);
  expect(await mcp.finishSignIn(...(await signIn(second.url!)))).toMatchObject({ problem: null });
  expect(mcp.get("private")?.status).toBe("working");
});

test("a server that is down says why, and Try again brings it back", async () => {
  const { mcp, link, lab } = setup();
  const { server } = await mcp.save({ name: "Weather", link: link("weather"), ...plain }, ORIGIN);
  expect(server).toMatchObject({ status: "failing", tools: [] });
  expect(server?.problem).toMatch(/^127\.0\.0\.1:\d+ is having trouble right now \(error 503\)\.$/);
  lab.recover();
  expect((await mcp.connect("weather", ORIGIN)).server).toMatchObject({ status: "working", problem: null });
  const gone = await mcp.save({ name: "Gone", link: { type: "url", url: "http://127.0.0.1:9/mcp" }, ...plain }, ORIGIN);
  expect(gone.server?.problem).toMatch(/127\.0\.0\.1:9/);
  expect((await mcp.save({ name: "Wrong", link: link("nowhere"), ...plain }, ORIGIN)).server?.problem).toMatch(
    /no MCP server at that address/,
  );
});

test("a command runs with its own variables and says what it printed when it stops", async () => {
  const { mcp } = setup();
  const link = { type: "command" as const, command: process.execPath, args: [COMMAND] };
  const missing = await mcp.save({ name: "Local notes", link, ...plain }, ORIGIN);
  expect(missing.server).toMatchObject({ status: "failing" });
  expect(missing.server?.problem).toBe("The command stopped right away. It said: Error: NOTES_KEY is missing");
  const secrets = [{ name: "NOTES_KEY", value: "a-secret-value" }];
  const working = await mcp.save({ id: "local-notes", name: "Local notes", link, secrets, oauthClient: null }, ORIGIN);
  expect(working.server).toMatchObject({ status: "working", problem: null, secrets: ["NOTES_KEY"] });
  expect((await mcp.call("local-notes", "read_note", { title: "trip" }, undefined, () => {})).text).toMatch(/tent/);
  const typo = await mcp.save(
    { name: "Typo", link: { type: "command", command: "no-such-program", args: [] }, ...plain },
    ORIGIN,
  );
  expect(typo.server?.status).toBe("failing");
  if (process.platform !== "win32")
    expect(typo.server?.problem).toBe('This Mac has no command called "no-such-program". Check the spelling.');
  await mcp.remove("local-notes");
  expect(mcp.list().map(({ id }) => id)).toEqual(["typo"]);
});
