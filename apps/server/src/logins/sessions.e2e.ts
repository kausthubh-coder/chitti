import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBrowsers } from "../screen/browsers.ts";
import { savedCookies } from "./cookies.ts";
import { signedInSites } from "./sessions.logic.ts";

const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    if (new URL(request.url).pathname !== "/sign-in") return new Response(null, { status: 404 });
    return new Response("<h1>signed in</h1>", {
      headers: [
        ["content-type", "text/html"],
        ["set-cookie", "app_session=e2e; HttpOnly; Path=/; Max-Age=864000"],
        ["set-cookie", "theme=dark; Path=/; Max-Age=864000"],
      ],
    });
  },
});
const home = mkdtempSync(join(tmpdir(), "chitti-sessions-"));
const browsers = createBrowsers({ home, headless: true });
let failed = false;
const check = (ok: boolean, what: string) => {
  console.log(ok ? "ok  " : "FAIL", what);
  if (!ok) failed = true;
};

const chrome = await browsers.chromeFor("school");
const signIn = `http://localhost:${site.port}/sign-in`;
await chrome.open(signIn);
let names: string[] = [];
for (let i = 0; i < 40 && !names.includes("app_session"); i++) {
  await Bun.sleep(100);
  names = (await browsers.cookies("school")).map((c) => c.name);
}
const live = signedInSites(await browsers.cookies("school"), Date.now());
check(
  live.length === 1 && live[0]!.site === "localhost" && live[0]!.expiresAt! > Date.now(),
  `open Chrome: school is signed in to localhost (${JSON.stringify(live)})`,
);
const removed = await browsers.signOut("school", "localhost");
check(removed === 2, `Sign out removed both localhost cookies (${removed})`);
const after = (await browsers.cookies("school")).map((c) => c.name);
check(!after.includes("app_session") && !after.includes("theme"), `no localhost cookies left (${after})`);

await chrome.open(signIn);
await Bun.sleep(800);
await browsers.close();
const saved = signedInSites(savedCookies(join(home, "browsers", "school")), Date.now());
check(saved.length === 1 && saved[0]!.site === "localhost", `closed Chrome: the saved file shows the new sign-in`);

site.stop(true);
process.exit(failed ? 1 : 0);
