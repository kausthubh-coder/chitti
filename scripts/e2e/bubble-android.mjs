import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const { ad: AD, main: MAIN_APK, branch: BRANCH_APK, out = ".verify/bubble-android" } = args;
const serial = args.serial ?? "emulator-5580";
const rounds = Number(args.rounds ?? 5);
const only = args.only ? args.only.split(",") : ["start", "frames"];
const ADB = join(homedir(), "Library/Android/sdk/platform-tools/adb");
const PACKAGE = "dev.kausthubh.chitti";
mkdirSync(out, { recursive: true });

const sleep = (ms) => execFileSync("/bin/sleep", [String(ms / 1000)]);
const adb = (...a) => execFileSync(ADB, ["-s", serial, ...a], { encoding: "utf8", maxBuffer: 1 << 26 });
const ui = (...a) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return execFileSync(AD, a, { encoding: "utf8", maxBuffer: 1 << 26 });
    } catch (error) {
      if (attempt >= 2) throw error;
      execFileSync("/bin/sleep", ["2"]);
    }
  }
};
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const summary = (xs) => `${median(xs).toFixed(1)} [${Math.min(...xs).toFixed(1)}-${Math.max(...xs).toFixed(1)}]`;
const install = (apk) => adb("install", "-r", "-d", apk);
const route = (path) => {
  ui("open", PACKAGE, `chitti://${path}`);
  sleep(1600);
};
const relaunch = () => {
  ui("open", PACKAGE, "--relaunch");
  sleep(2500);
};
const choose = (glass) => {
  route("/settings");
  const line = ui("snapshot", "-i").match(/^(@e\d+) \[switch\] "Bubble glass" \[(checked|unchecked)\]/m);
  if (!line) throw new Error("no Bubble glass switch in Settings");
  if ((line[2] === "checked") !== (glass === "Bubble")) ui("press", line[1]);
  sleep(700);
};
const coldStart = () => {
  adb("shell", "am", "force-stop", PACKAGE);
  sleep(1200);
  const text = adb("shell", "am", "start", "-W", "-n", `${PACKAGE}/.MainActivity`);
  const total = Number(text.match(/TotalTime: (\d+)/)?.[1]);
  if (!total) throw new Error(`no start time: ${text}`);
  sleep(2500);
  return total;
};

if (only.includes("start")) {
  install(BRANCH_APK);
  relaunch();
  const times = { "main (Off)": [], "branch Off": [], "branch Bubble": [] };
  choose("Bubble");
  for (let round = 0; round < rounds; round++) {
    install(MAIN_APK);
    times["main (Off)"].push(coldStart());
    install(BRANCH_APK);
    times["branch Bubble"].push(coldStart());
  }
  choose("Off");
  for (let round = 0; round < rounds; round++) {
    install(MAIN_APK);
    coldStart();
    install(BRANCH_APK);
    times["branch Off"].push(coldStart());
  }
  writeFileSync(join(out, "start.json"), JSON.stringify(times, null, 1));
  for (const [side, xs] of Object.entries(times))
    console.log(`cold start ${side}: ${summary(xs)} ms (${xs.join(", ")})`);
}

if (only.includes("frames")) {
  install(BRANCH_APK);
  relaunch();
  const SCENARIOS = {
    rest: { path: "/b/inbox", run: () => sleep(5000) },
    press: {
      path: "/b/inbox",
      run: () => {
        for (let i = 0; i < 8; i++) {
          ui("longpress", "130", "2680", "160");
          sleep(250);
        }
      },
    },
    "switch-drag": {
      path: "/connections",
      prepare: () => {
        for (let i = 0; i < 6 && !/\[switch\]/.test(ui("snapshot", "-i")); i++) {
          ui("scroll", "down");
          sleep(500);
        }
      },
      run: () => {
        const ref = ui("snapshot", "-i").match(/^(@e\d+) \[switch\]/m)?.[1];
        if (!ref) throw new Error("no switch on screen");
        const [, x, y] = ui("press", ref).match(/\((\d+), (\d+)\)/) ?? [];
        sleep(500);
        const center = Number(x);
        ui(
          "swipe",
          String(center - 50),
          y,
          String(center + 50),
          y,
          "--count",
          "6",
          "--pause-ms",
          "150",
          "--pattern",
          "ping-pong",
        );
      },
    },
    scroll: {
      path: "/b/errands",
      run: () =>
        ui("swipe", "640", "2000", "640", "900", "--count", "8", "--pause-ms", "120", "--pattern", "ping-pong"),
    },
  };
  const results = [];
  for (let round = 0; round < rounds; round++)
    for (const [name, scenario] of Object.entries(SCENARIOS))
      for (const glass of round % 2 ? ["Bubble", "Off"] : ["Off", "Bubble"]) {
        choose(glass);
        relaunch();
        route(scenario.path);
        sleep(1200);
        scenario.prepare?.();
        adb("shell", "dumpsys", "gfxinfo", PACKAGE, "reset");
        const t0 = Date.now();
        scenario.run();
        const seconds = (Date.now() - t0) / 1000;
        const text = adb("shell", "dumpsys", "gfxinfo", PACKAGE);
        const memory = adb("shell", "dumpsys", "meminfo", PACKAGE);
        const get = (re) => Number(text.match(re)?.[1] ?? 0);
        results.push({
          round,
          scenario: name,
          glass,
          seconds,
          frames: get(/Total frames rendered: (\d+)/),
          janky: get(/Janky frames: (\d+)/),
          p50: get(/50th percentile: (\d+)ms/),
          p90: get(/90th percentile: (\d+)ms/),
          p99: get(/99th percentile: (\d+)ms/),
          pssMb: Number(memory.match(/TOTAL PSS:\s+(\d+)/)?.[1] ?? 0) / 1024,
        });
        writeFileSync(join(out, "frames.json"), JSON.stringify(results, null, 1));
        process.stderr.write(".");
      }
  console.log();
  for (const name of Object.keys(SCENARIOS))
    for (const glass of ["Off", "Bubble"]) {
      const rows = results.filter((r) => r.scenario === name && r.glass === glass);
      console.log(
        `${name.padEnd(12)} ${glass.padEnd(7)} fps ${summary(rows.map((r) => r.frames / r.seconds))}  frames ${summary(rows.map((r) => r.frames))}  janky% ${summary(rows.map((r) => (r.frames ? (100 * r.janky) / r.frames : 0)))}  p50 ${summary(rows.map((r) => r.p50))}ms  p90 ${summary(rows.map((r) => r.p90))}ms  p99 ${summary(rows.map((r) => r.p99))}ms  pss ${summary(rows.map((r) => r.pssMb))}MB`,
      );
    }
}
