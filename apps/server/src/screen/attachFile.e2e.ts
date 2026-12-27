import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SCREEN_ACCESS } from "@chitti/core/protocol";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { attachFileTool } from "./attachFile.ts";
import { createBrowsers } from "./browsers.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "chitti-attach-e2e-")));
const chittiHome = join(home, ".chitti");
const folder = join(chittiHome, "bots", "jobs");
const career = join(home, "dev", "career-ops");
for (const dir of [join(folder, "files"), career, join(home, "Documents")]) mkdirSync(dir, { recursive: true });
writeFileSync(join(folder, "files", "resume.pdf"), "resume");
writeFileSync(join(folder, "files", "letter.pdf"), "letter");
writeFileSync(join(career, "cv.pdf"), "career cv");
writeFileSync(join(home, "Documents", "taxes.pdf"), "SECRET");
symlinkSync(join(home, "Documents", "taxes.pdf"), join(folder, "files", "linked.pdf"));
symlinkSync(join(home, "Documents"), join(folder, "files", "documents"));
symlinkSync("resume.pdf", join(folder, "files", "current.pdf"));
linkSync(join(home, "Documents", "taxes.pdf"), join(folder, "files", "hard.pdf"));

const sent: string[] = [];
const FORM = (inside: string) =>
  `<form method="post" enctype="multipart/form-data"><h3>Application</h3>${inside}<button type="submit">Submit</button></form>`;
const PAGES: Record<string, string> = {
  "/plain": FORM(`<label>Résumé <input type="file" name="f" accept=".pdf"></label>`),
  "/several": FORM(`<label>Papers <input type="file" name="f" multiple></label>`),
  "/hidden": FORM(
    `<div>Résumé/CV <label for="cv">Attach</label><input id="cv" name="f" type="file" style="display:none"></div>
     <div>Cover letter <label for="cl">Attach</label><input id="cl" name="g" type="file" style="display:none"></div>`,
  ),
  "/button": FORM(
    `<input name="f" type="file" hidden disabled><button type="button" id="b">Upload résumé</button>
     <script>b.onclick = () => { const field = document.querySelector("[name=f]"); field.disabled = false; field.click(); }</script>`,
  ),
  "/made": `<button id="b">Add attachment</button><p id="out"></p><script>
    b.onclick = () => { const field = document.createElement("input"); field.type = "file"; field.multiple = true;
      field.onchange = async () => { const form = new FormData(); for (const file of field.files) form.append("f", file);
        out.textContent = [...field.files].map((file) => file.name).join(); field.value = ""; await fetch("/made", { method: "POST", body: form }); };
      field.click(); };</script>`,
  "/menu": `<button id="b">Attach</button><ul id="menu" hidden></ul><p id="out"></p><script>
    b.onclick = () => { menu.hidden = false; menu.innerHTML = "<li>From your device</li>";
      menu.firstChild.addEventListener("mousedown", () => { const field = document.createElement("input"); field.type = "file";
        field.onchange = () => { const form = new FormData(); form.append("f", field.files[0]); fetch("/menu", { method: "POST", body: form }); };
        field.click(); }); };</script>`,
  "/shadow": `<div id="host"></div><script>
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = '<label>Portfolio <input type="file"></label>';
    root.querySelector("input").onchange = (event) => { const form = new FormData(); form.append("f", event.target.files[0]); fetch("/shadow", { method: "POST", body: form }); };</script>`,
  "/picker": `<button id="b">Open a document</button><script>b.onclick = () => showOpenFilePicker().catch(() => {});</script>`,
};
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    if (request.method === "POST") {
      const files = [...(await request.formData()).values()] as unknown as File[];
      for (const file of files) if (file.name) sent.push(`${pathname} ${file.name}=${await file.text()}`);
      return new Response("<p>Thanks</p>", { headers: { "content-type": "text/html" } });
    }
    const page: string | undefined = searchParams.has("in")
      ? `<h1>Careers</h1><iframe width="600" height="300" src="http://${searchParams.get("in")}:${site.port}${pathname}"></iframe>`
      : PAGES[pathname];
    return new Response(`<!doctype html><meta charset="utf-8"><title>${pathname}</title>${page ?? ""}`, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});
const base = `http://localhost:${site.port}`;

const browsers = createBrowsers({ home: chittiHome, headless: true });
const chrome = await browsers.chromeFor("jobs");
const log = openEventLog(join(home, "events.sqlite"));
const newId = () => crypto.randomUUID();
log.append(...decide(log.state(), { type: "bot.create", id: "jobs", job: "", apps: [] }, Date.now(), newId));
const allow = (folders: string[]) =>
  log.append({
    type: "bot.updated",
    botId: "jobs",
    patch: { screenAccess: { ...DEFAULT_SCREEN_ACCESS, ...(folders.length ? { scripts: { folders } } : {}) } },
  });
const tool = attachFileTool({
  log,
  leases: createLeases(log),
  botsHome: chittiHome,
  userHome: home,
  chromeFor: async () => chrome,
});
const attach = (input: { site: string; files?: string[]; field?: string }) =>
  tool
    .run(tool.input.parse(input), { botId: "jobs", signal: new AbortController().signal })
    .catch((error: Error) => `threw: ${error.message}`);

let failed = 0;
function check(ok: unknown, label: string, seen?: unknown) {
  console.log(`${ok ? "ok" : "FAILED"}: ${label}${ok ? "" : ` — ${JSON.stringify(seen)}`}`);
  if (!ok) failed++;
}
const tab = await chrome.open("about:blank");
async function evaluate(expression: string) {
  const cdp = await chrome.connect(tab);
  try {
    const { result } = await cdp.send<{ result: { value?: unknown } }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    return result.value;
  } finally {
    cdp.close();
  }
}
async function go(path: string) {
  sent.length = 0;
  const cdp = await chrome.connect(tab);
  await cdp.send("Page.navigate", { url: base + path });
  cdp.close();
  for (let n = 0; n < 100; n++) {
    if (await evaluate(`location.href === ${JSON.stringify(base + path)} && document.readyState === "complete"`)) break;
    await Bun.sleep(50);
  }
  await Bun.sleep(200);
  return base + path;
}
const refOf = (listing: string, words: string) =>
  listing
    .split("\n")
    .find((line) => line.includes(words))
    ?.split(" ")[0];
async function arrives(count = 1) {
  for (let n = 0; n < 60 && sent.length < count; n++) await Bun.sleep(50);
  return sent.join(" | ");
}
const submitted = async (frame = "") => {
  await evaluate(`${frame || "document"}.querySelector("form").submit()`);
  return arrives();
};

try {
  const plain = await go("/plain");
  const listing = await attach({ site: plain });
  check(/^File fields:\n\S+ "Résumé", .*takes \.pdf, one file/.test(listing), "a file field is listed", listing);
  const field = refOf(listing, "Résumé")!;
  const done = await attach({ site: plain, files: ["files/resume.pdf"], field });
  check(done.startsWith('Attached resume.pdf (1 KB) to "Résumé" on localhost.'), "a file field takes the file", done);
  check(Object.keys(log.state().cards).length === 0, "with no card");
  check((await submitted()) === "/plain resume.pdf=resume", "and the form sends it", sent);

  for (const [path, why] of [
    ["~/Documents/taxes.pdf", "a path outside the folder"],
    ["../../../Documents/taxes.pdf", "a relative path out of the folder"],
    ["files/linked.pdf", "a link out of the folder"],
    ["files/documents/taxes.pdf", "a linked folder out of the folder"],
    ["~/dev/career-ops/cv.pdf", "a folder he hasn't allowed"],
  ] as const) {
    const url = await go("/plain");
    const refused = await attach({ site: url, files: [path], field: refOf(await attach({ site: url }), "Résumé")! });
    check(
      /There's no file at .* in your folder\./.test(refused) &&
        refused.includes("request_script_access") &&
        (await evaluate(`document.querySelector("input").files.length`)) === 0,
      `${why} is refused, says what to do, and nothing is attached`,
      refused,
    );
  }
  const hard = await attach({ site: plain, files: ["files/hard.pdf"] });
  check(hard.includes("it's a hard link"), "a hard link is refused", hard);
  const current = await go("/plain");
  await attach({
    site: current,
    files: ["files/current.pdf"],
    field: refOf(await attach({ site: current }), "Résumé")!,
  });
  check((await submitted()) === "/plain current.pdf=resume", "a link to a file in the folder works", sent);

  allow([career]);
  const granted = await go("/plain");
  const cv = refOf(await attach({ site: granted }), "Résumé")!;
  await attach({ site: granted, files: ["~/dev/career-ops/cv.pdf"], field: cv });
  check((await submitted()) === "/plain cv.pdf=career cv", "a folder he allowed for scripts works", sent);
  allow([]);
  const revoked = await attach({ site: base, files: ["~/dev/career-ops/cv.pdf"] });
  check(revoked.includes("There's no file at"), "and stops when he takes it away", revoked);

  const swap = await go("/plain");
  await attach({ site: swap, files: ["files/letter.pdf"], field: refOf(await attach({ site: swap }), "Résumé")! });
  rmSync(join(folder, "files", "letter.pdf"));
  symlinkSync(join(home, "Documents", "taxes.pdf"), join(folder, "files", "letter.pdf"));
  check(
    (await submitted()) === "/plain letter.pdf=letter",
    "a file swapped for a link after the check is not sent",
    sent,
  );
  rmSync(join(folder, "files", "letter.pdf"));
  writeFileSync(join(folder, "files", "letter.pdf"), "letter");

  const several = await go("/several");
  const both = ["files/resume.pdf", "files/letter.pdf"];
  await attach({ site: several, files: both, field: refOf(await attach({ site: several }), "Papers")! });
  await evaluate(`document.querySelector("form").submit()`);
  check(
    (await arrives(2)) === "/several resume.pdf=resume | /several letter.pdf=letter",
    "several files at once",
    sent,
  );
  const single = await go("/plain");
  const two = await attach({ site: single, files: both, field: refOf(await attach({ site: single }), "Résumé")! });
  check(two.includes("takes one file at a time"), "a field for one file refuses two", two);

  const hidden = await go("/hidden");
  const twins = await attach({ site: hidden });
  await attach({ site: hidden, files: ["files/letter.pdf"], field: refOf(twins, 'near "Cover letter')! });
  check((await submitted()) === "/hidden letter.pdf=letter", "hidden fields with the same label tell apart", twins);
  check(
    (await attach({ site: hidden, files: ["files/letter.pdf"], field: "0000AAAA-12" })).includes(
      "isn't on the page now",
    ),
    "an old ref attaches nothing",
  );

  const button = await go("/button");
  const pressed = refOf(await attach({ site: button }), "Upload résumé")!;
  const byButton = await attach({ site: button, files: ["files/resume.pdf"], field: pressed });
  check((await submitted()) === "/button resume.pdf=resume", "a button that opens a file chooser", byButton);

  const made = await go("/made");
  const taken = await attach({ site: made, files: both, field: "Add attachment" });
  await arrives(2);
  check(
    sent.length === 2 && taken.includes("takes the file right away"),
    "a field the button makes, on a site that uploads at once",
    [taken, sent],
  );

  const menu = await go("/menu");
  const none = await attach({ site: menu, files: ["files/resume.pdf"], field: "Attach" });
  check(none.includes("opened no file chooser"), "a button that opens a menu says so", none);
  const item = await attach({ site: menu, files: ["files/resume.pdf"], field: "From your device" });
  check((await arrives()) === "/menu resume.pdf=resume", "and the plain menu item is pressed by its words", item);

  const shadow = await go("/shadow");
  const portfolio = refOf(await attach({ site: shadow }), "Portfolio")!;
  await attach({ site: shadow, files: ["files/resume.pdf"], field: portfolio });
  check((await arrives()) === "/shadow resume.pdf=resume", "a field in a closed shadow root", sent);

  for (const [host, what] of [
    ["localhost", "a frame on the same site"],
    ["127.0.0.1", "a frame on another site"],
  ] as const) {
    const framed = await go(`/plain?in=${host}`);
    const inside = await attach({ site: framed });
    const inFrame = await attach({ site: framed, files: ["files/resume.pdf"], field: refOf(inside, "Résumé")! });
    check(inFrame.startsWith("Attached resume.pdf"), `a file field in ${what}`, [inside, inFrame]);
    if (host === "localhost")
      check(
        (await submitted("frames[0].document")) === "/plain resume.pdf=resume",
        "and the frame's form sends it",
        sent,
      );
    else check(inside.includes("in a frame on 127.0.0.1"), "and the list names the other site", inside);
    const framedButton = await go(`/made?in=${host}`);
    const viaButton = await attach({ site: framedButton, files: ["files/resume.pdf"], field: "Add attachment" });
    check((await arrives()) === "/made resume.pdf=resume", `a chooser button in ${what}`, viaButton);
  }

  const picker = await go("/picker");
  const unfillable = await attach({ site: picker, files: ["files/resume.pdf"], field: "Open a document" });
  check(
    /^Nothing was attached: .*(need_you|no file chooser)/.test(unfillable),
    "a chooser with no field is reported",
    unfillable,
  );

  const behind = await go("/made");
  const front = await chrome.open(`${base}/plain?front`);
  await Bun.sleep(300);
  await attach({ site: behind, files: ["files/resume.pdf"], field: "Add attachment" });
  check((await arrives()) === "/made resume.pdf=resume", "a tab behind another one", sent);
  await chrome.close(front);

  const copies = join(chittiHome, "uploads");
  const kept = existsSync(copies) ? readdirSync(copies).length : 0;
  await attach({ site: base, files: ["~/Documents/taxes.pdf"] });
  await attach({ site: base, files: ["files/resume.pdf"] });
  check(readdirSync(copies).length === kept, "a call that attaches nothing leaves no copy behind");
} finally {
  await browsers.close();
  site.stop(true);
  log.close();
  rmSync(home, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log("All attach checks passed.");
