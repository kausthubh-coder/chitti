import { execFileSync } from "node:child_process";

const [agentDevice, serial, opens = "17"] = process.argv.slice(2);
if (!agentDevice || !serial) {
  console.error("usage: node scripts/e2e/assistant-sheet.mjs <agent-device command> <adb serial> [opens]");
  process.exit(2);
}
const APP = "dev.kausthubh.chitti";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => execFileSync("adb", ["-s", serial, ...args], { encoding: "utf8" });
const drive = (...args) => execFileSync(agentDevice, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const fastJavaScript = adb("shell", `run-as ${APP} cat shared_prefs/${APP}_preferences.xml`).includes(
  'name="js_dev_mode_debug" value="false"',
);
if (!fastJavaScript) {
  console.error("Set js_dev_mode_debug to false first. Development JavaScript is too slow to show a sheet race.");
  process.exit(2);
}

let live = 0;
for (let open = 1; open <= Number(opens); open++) {
  drive("home");
  await wait(1000);
  adb("logcat", "-c");
  drive("gesture", "pan", "8", "2850", "700", "-800", "300");
  await wait(4000);
  const log = adb("logcat", "-d", "-s", "ChittiVoice");
  const reached = ["sheet created", "voice armed", "mic open"].filter((step) => log.includes(step));
  if (drive("snapshot", "-i").includes("Keep talking in the background")) reached.push("background button");
  if (reached.length === 4) live++;
  console.log(`${open}: ${reached.join(", ") || "no sheet"}`);
}
console.log(`a new sheet with voice and its button in ${live} of ${opens} opens`);
process.exit(live === Number(opens) ? 0 : 1);
