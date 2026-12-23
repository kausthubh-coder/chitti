import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimDeploy, prepareVersion, pruneVersions, waitForSafePoint } from "./release.mjs";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
function folder() {
  const path = mkdtempSync(join(tmpdir(), "chitti-release-"));
  folders.push(path);
  return path;
}

function remote() {
  const path = folder();
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: path }).toString();
  git("init", "-q", "-b", "main");
  return {
    path,
    commit(text: string) {
      writeFileSync(join(path, "version.txt"), text);
      git("add", ".");
      git("commit", "-qm", text);
      return git("rev-parse", "--short", "HEAD").trim();
    },
  };
}

const build: [string, string[]][] = [["sh", ["-c", "cat version.txt >> built.txt"]]];
const always = () => {};
const sleep = (ms: number) => Bun.sleep(Math.min(ms, 5));

test("preparing a version leaves the files of the running one alone", () => {
  const home = folder();
  const origin = remote();
  const one = origin.commit("one");
  const first = prepareVersion(home, origin.path, "origin/main", always, build);
  expect(first.sha).toBe(one);
  const two = origin.commit("two");
  const second = prepareVersion(home, origin.path, "origin/main", always, build);
  expect(second.sha).toBe(two);
  expect(readFileSync(join(first.folder, "version.txt"), "utf8")).toBe("one");
  expect(readFileSync(join(second.folder, "version.txt"), "utf8")).toBe("two");
  prepareVersion(home, origin.path, one, always, build);
  expect(readFileSync(join(first.folder, "built.txt"), "utf8")).toBe("one");
  origin.commit("three");
  const third = prepareVersion(home, origin.path, "origin/main", always, build);
  pruneVersions(home, [third.sha, two]);
  expect(readdirSync(join(home, "versions")).sort()).toEqual([third.sha, two].sort());
});

test("a version whose build broke is built again", () => {
  const home = folder();
  const origin = remote();
  origin.commit("one");
  const broken: [string, string[]][] = [["sh", ["-c", "touch half.txt; exit 1"]]];
  expect(() => prepareVersion(home, origin.path, "origin/main", always, broken)).toThrow("failed");
  const fixed = prepareVersion(home, origin.path, "origin/main", always, build);
  expect(existsSync(join(fixed.folder, "half.txt"))).toBe(false);
});

test("a second deploy takes over from one that still waits, and starts once that one is gone", async () => {
  const home = folder();
  const other = Bun.spawn(["sleep", "30"]);
  const first = await claimDeploy(home, "one", { pid: other.pid, sleep });
  const said: string[] = [];
  const waiting = waitForSafePoint({
    ask: async () => ({ ready: false, waitingFor: ["school is thinking"] }),
    stillMine: first.stillMine,
    say: (line: string) => said.push(line),
    sleep,
  }).catch((error: Error) => error.message);
  await Bun.sleep(20);
  let started = false;
  const second = claimDeploy(home, "two", { sleep }).then((claim) => {
    started = true;
    return claim;
  });
  expect(await waiting).toBe("a newer deploy took over; this one stopped");
  expect(said).toEqual(["waiting: school is thinking"]);
  first.release();
  expect(started).toBe(false);
  other.kill();
  await other.exited;
  const { stillMine, release } = await second;
  stillMine();
  release();
  expect(existsSync(join(home, "deploying"))).toBe(false);
});

test("a deploy that finds no safe point in 30 minutes gives up and says what was in the way", async () => {
  let at = 0;
  const wait = waitForSafePoint({
    ask: async () => ({ ready: false, waitingFor: ["he has Take over"] }),
    stillMine: always,
    say: always,
    now: () => at,
    sleep: async (ms: number) => {
      at += ms;
    },
  });
  await expect(wait).rejects.toThrow("no safe point in 30 minutes: he has Take over");
  expect(at).toBe(30 * 60_000);
});

test("a server that is down for a minute has nothing to wait for", async () => {
  let at = 0;
  const sleep = async (ms: number) => {
    at += ms;
  };
  const clock = { stillMine: always, say: always, now: () => at, sleep };
  await waitForSafePoint({ ...clock, ask: async () => null });
  expect(at).toBe(60_000);
});

test.each([
  [401, /401.*token/, /too old|before safe points/],
  [403, /403.*access rules/, null],
  [404, /404.*before safe points.*--now/, null],
  [500, /500.*log/, /--now/],
] as const)("a server that answers %i stops the deploy and says what happened", async (refused, says, neverSays) => {
  let asked = 0;
  const wait = waitForSafePoint({
    stillMine: always,
    say: always,
    now: () => 0,
    sleep: async () => {},
    ask: async () => {
      asked++;
      return { refused };
    },
  });
  const { message } = await wait.then(
    () => new Error("it went on"),
    (error: Error) => error,
  );
  expect(message).toMatch(says);
  if (neverSays) expect(message).not.toMatch(neverSays);
  expect(asked).toBe(1);
});
