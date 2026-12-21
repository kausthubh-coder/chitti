import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalGroups } from "@chitti/core/approvalGroup.logic";
import type { Command } from "@chitti/core/protocol";
import { chromium } from "playwright-core";
import { createChitti } from "../app.ts";
import { APPROVAL_ASKED } from "../cards/cards.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";

const home = await mkdtemp(join(tmpdir(), "chitti-files-"));
const botId = "jobs";
const origin = "https://composer.example.test";
const reports: string[] = [];
const app = createChitti({
  report: (line) => reports.push(line),
  home,
  sharedSkills: join(home, "skills"),
  toolsBaseUrl: "http://127.0.0.1:1",
  headlessChrome: true,
  harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
});
function send(command: Command) {
  const result = app.dispatch(crypto.randomUUID(), command);
  assert.ok(result.ok, JSON.stringify(result));
}
async function tool(name: string, args: object, bot = botId, signal?: AbortSignal) {
  const { url, token } = app.gateway.endpoint(bot, "worker");
  const response = await app.gateway.handle(
    new Request(url, {
      signal,
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const { result } = await response.json();
  if (name === "browser_computer" && result.content.length > 1) {
    assert.equal(result.content[1].mimeType, "image/jpeg");
    assert.equal(result.content[1].type, "image");
    assert.ok(result.content[1].data.startsWith("/9j/"));
  }
  const text = result.content[0].text;
  assert.doesNotMatch(text, /chitti-files-|files\/|%PDF/);
  if (result.isError) throw new Error(text);
  return text;
}
const act = (approval_id: string) => tool("perform_screen_approval", { approval_id });
const status = (approval_id: string) => tool("screen_action_status", { approval_id });
async function ask(control: string, id: string, step = "select", transfer = "immediate") {
  await tool("request_approval", {
    action: "submit",
    title: `${control}?`,
    confirm: control,
    details: [{ label: "When", value: "Dec 20, 9 AM ET" }],
    screen_action: { kind: "tab", origin, control, file: { id, step, transfer } },
  });
  const item = Object.values(app.log.state().cards).at(-1)!;
  assert.equal(item.card.type, "approval");
  assert.equal(item.card.rows[0]?.[0], "Attachment");
  assert.match(item.card.rows[2]![1], /SHA-256/);
  assert.doesNotMatch(JSON.stringify(item.card), /files\/|chitti-files-|%PDF/);
  await assert.rejects(act(item.id), /needs your approval/);
  return item.id;
}
function answer(itemId: string, type: "approve" | "decline" = "approve") {
  send({ type: "card.answer", itemId, botId, answer: { type } });
}
function newestRows() {
  const item = Object.values(app.log.state().cards).at(-1)!;
  if (item.card.type !== "approval") throw new Error("The newest card is not an approval");
  return item.card.rows;
}
function declineNewest() {
  answer(Object.values(app.log.state().cards).at(-1)!.id, "decline");
}
async function approved(control: string, id: string, step = "select", transfer = "immediate") {
  const card = await ask(control, id, step, transfer);
  answer(card);
  return card;
}
const video = Bun.spawnSync([
  "ffmpeg",
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=640x360:rate=25",
  "-t",
  "2",
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-movflags",
  "frag_keyframe+empty_moov",
  "-f",
  "mp4",
  "pipe:1",
]).stdout;
const pdf = Buffer.from("%PDF-1.4\nRésumé for the intended role\n%%EOF");
const other = Buffer.from(pdf);
other[10] = other[10]! ^ 1;
const composer = `<form action="/publish" method="post">
<label>Video<input required hidden type=file name=clip accept="video/*"></label>
<output role=status></output><input value="Dec 20, 9 AM ET">
<dialog id=review><button type=button onclick="review.close();final.showModal()">Confirm</button></dialog>
<dialog id=final><button type=button onclick="fetch('/schedule',{method:'POST'}); final.close()">Schedule</button></dialog>
</form><script>
document.querySelector("input").onchange=async e=>{
  const out=document.querySelector("output");
  out.textContent="Uploading";
  const response=await fetch("/media",{method:"POST",body:e.target.files[0]});
  out.textContent=response.ok?"Upload complete":"Upload failed";
};
</script>`;
const documentForm = `<form method=post enctype="multipart/form-data" action="/apply">
<label>Résumé<input type=file required name=resume accept=".pdf"></label><button>Apply</button></form>`;

try {
  assert.ok(video.length > 0);
  for (const id of [botId, "other"]) send({ type: "bot.create", id, about: "", apps: [] });
  const files = [];
  for (const [name, bytes] of [
    ["launch.mp4", video],
    ["first/resume.pdf", other],
    ["second/resume.pdf", pdf],
  ] as const) {
    const saved = await app.saveFile(botId, name, Uint8Array.from(bytes).buffer);
    assert.ok(saved);
    files.push(saved);
  }
  assert.equal(await tool("browser_attachments", {}), "[]");
  send({ type: "chat.send", botId, text: "Use the video and second résumé", attachments: files });
  assert.equal(await tool("browser_attachments", {}, "other"), "[]");
  const list = JSON.parse(await tool("browser_attachments", {}));
  assert.equal(list.length, 3);
  const [clip, wrong, resume] = list
    .sort((a: { position: number }, b: { position: number }) => a.position - b.position)
    .map((x: { id: string }) => x.id);
  assert.notEqual(resume, wrong);
  const chrome = await app.browsers.chromeFor(botId);
  const browser = await chromium.connectOverCDP(chrome.endpoint, { noDefaults: true });
  const page = browser.contexts()[0]!.pages()[0]!;
  let body = composer;
  let release = (_ok: boolean) => {};
  const media: Buffer[] = [];
  const documents: Buffer[] = [];
  let schedules = 0;
  const interrupted = new AbortController();
  const pictures: Buffer[] = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (!request.url().startsWith(`${origin}/`)) return route.abort();
    const path = new URL(request.url()).pathname;
    if (path === "/media") {
      media.push(request.postDataBuffer()!);
      const ok = await new Promise<boolean>((resolve) => {
        release = resolve;
      });
      return route.fulfill({ status: ok ? 200 : 400 });
    }
    if (path === "/schedule") {
      schedules++;
      return route.fulfill({ status: 200 });
    }
    if (path === "/picture") {
      pictures.push(request.postDataBuffer()!);
      interrupted.abort();
      return route.fulfill({ status: 200 });
    }
    if (path === "/apply") {
      documents.push(request.postDataBuffer()!);
      return route.fulfill({ body: "Received" });
    }
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><body>${body}` });
  });
  const open = async (html: string) => {
    body = html;
    await page.goto(`${origin}/edit`);
  };
  const visual = async (action: object, frame?: string) =>
    JSON.parse(await tool("browser_computer", { action, frame }));
  await open(
    `<input style="position:absolute;left:0;top:0;width:180px;height:40px"><button style="position:absolute;left:0;top:50px;width:120px;height:40px" onclick="this.textContent='Done'">Next</button><div style="height:2000px"></div>`,
  );
  const firstView = await visual({ type: "look" });
  assert.ok(firstView.frame && firstView.width && firstView.height);
  const focus = await visual({ type: "click", x: 40, y: 18 }, firstView.frame);
  await assert.rejects(visual({ type: "text", text: "stale" }, firstView.frame), /look again/);
  const typed = await visual({ type: "text", text: "draft" }, focus.frame);
  assert.equal(await page.locator("input").inputValue(), "draft");
  const clicked = await visual({ type: "click", x: 55, y: 70 }, typed.frame);
  assert.equal(await page.locator("button").textContent(), "Done");
  await visual({ type: "scroll", x: 100, y: 150, deltaY: 400 }, clicked.frame);
  await page.waitForFunction(() => scrollY > 0);
  const previous = await visual({ type: "look" });
  send({ type: "screen.take", botId, itemId: null, screen: "tab" });
  await assert.rejects(visual({ type: "look" }), /Kausthubh/);
  send({ type: "screen.give", botId, heldMs: 500, cancel: false });
  await assert.rejects(visual({ type: "click", x: 14, y: 14 }, previous.frame), /look again/);
  await open("<input type=password>");
  await assert.rejects(visual({ type: "look" }), /sign_in/);
  await assert.rejects(visual({ type: "click", x: 14, y: 14 }, previous.frame), /look again/);
  console.log(
    "ok: worker drove a live Chrome tab by screenshot without the extension and rejected stale input and private pages",
  );
  await open(`<label>Attach résumé<input type=file accept=".pdf"></label><output></output>
    <script>document.querySelector('input').onchange=async e=>{
      const bytes=await e.target.files[0].text();
      document.querySelector('output').textContent=bytes.startsWith('%PDF')?'Uploaded':'Upload failed';
    }</script>`);
  await assert.rejects(ask("Attach résumé", resume, "select", "form"), /does not match/);
  await page.locator("input").evaluate((node: HTMLInputElement) => {
    node.hidden = true;
  });
  await assert.rejects(ask("Attach résumé", resume), /does not match/);
  await page.locator("input").evaluate((node: HTMLInputElement) => {
    node.hidden = false;
  });
  const uploadView = await visual({ type: "look" });
  assert.equal(uploadView.uploads[0].control, "Attach résumé");
  await assert.rejects(visual({ type: "click", x: 131, y: 17 }, uploadView.frame), /request_approval/);
  const secondJob = await page.context().newPage();
  await secondJob.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: `<title>Other job</title>${body}` }),
  );
  await secondJob.goto(`${origin}/another-job`);
  const extraFocus = await page.context().newCDPSession(page);
  await extraFocus.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await assert.rejects(ask("Attach résumé", resume), /Multiple windows/);
  const listed = await visual({ type: "tabs" });
  assert.ok(listed.some((tab: { tabId: string }) => tab.tabId === uploadView.tabId));
  await visual({ type: "look", tabId: uploadView.tabId });
  await tool("request_approval", {
    action: "submit",
    title: "Attach résumé?",
    details: [],
    confirm: "Attach",
    screen_action: {
      kind: "tab",
      tabId: uploadView.tabId,
      origin,
      control: "Attach résumé",
      file: { id: resume, step: "select", transfer: "immediate" },
    },
  });
  const standalone = Object.values(app.log.state().cards).at(-1)!.id;
  await extraFocus.detach();
  await secondJob.bringToFront();
  assert.equal(await page.locator("input").inputValue(), "");
  answer(standalone);
  await act(standalone);
  await page.getByText("Uploaded", { exact: true }).waitFor({ timeout: 2500 });
  assert.equal(
    await page.locator("input").evaluate(async (input: HTMLInputElement) => await input.files?.[0]?.text()),
    pdf.toString(),
  );
  assert.equal(await secondJob.locator("input").inputValue(), "");
  await secondJob.close();
  console.log("ok: two visible job drafts, only the named tab received the approved résumé");
  const waitForManager = async () => {
    const deadline = Date.now() + 5000;
    while (app.log.state().bots[botId]!.turn) {
      assert.ok(Date.now() < deadline, "Manager did not finish processing the answer");
      await Bun.sleep(10);
    }
  };
  await waitForManager();
  const approveField = async (control: string, transfer = "immediate") => {
    const card = await approved(control, resume, "select", transfer);
    await waitForManager();
    return card;
  };
  const twoFields = `<form>
    <div role="group"><div>Resume/CV*</div><div><button type="button">Attach</button><label for="resume">Attach</label><input type=file id=resume hidden></div><output></output></div>
    <div role="group"><div>Cover Letter</div><div><button type="button">Attach</button><label for="cover">Attach</label><input type=file id=cover hidden></div><output></output></div>
    <iframe title="Unrelated widget" style="margin-top:200px"></iframe>
    </form>`;
  await open(twoFields + "<input type=password>");
  await assert.rejects(ask("Attach", resume), /password or one-time code/);
  await open(twoFields);
  await assert.rejects(ask("Attach", resume), /more than one.*Resume\/CV.*Cover Letter/);
  const { uploads } = await visual({ type: "look" });
  assert.equal(uploads.length, 2);
  assert.match(uploads[0].control, /Resume\/CV/);
  assert.match(uploads[1].control, /Cover Letter/);
  await open(twoFields.replace("Cover Letter", "Resume/CV*"));
  assert.deepEqual((await visual({ type: "look" })).uploads, []);
  await assert.rejects(ask(uploads[0].control, resume), /more than one/);
  await open(twoFields.replace("margin-top:200px", "position:fixed;inset:0"));
  answer(await ask(uploads[0].control, resume), "decline");
  send({ type: "chat.send", botId, text: "Attach the résumé again." });
  await waitForManager();
  await open(twoFields);
  await page.locator("#resume").evaluate((n) =>
    n.addEventListener("change", () => {
      document.querySelectorAll("output")[1]!.textContent = "Upload complete";
    }),
  );
  assert.match(await act(await approveField(uploads[0].control)), /unverified/);
  await open(twoFields);
  const swapped = await approveField(uploads[0].control);
  await page.locator("#resume").evaluate((n) => n.replaceWith(n.cloneNode()));
  await assert.rejects(act(swapped), /changed/);
  assert.equal(await page.locator("#resume").inputValue(), "");
  await open(twoFields);
  await page.locator("#resume").evaluate((n) =>
    n.addEventListener("change", () => {
      document.querySelector("output")!.textContent = "Upload complete";
    }),
  );
  const reviewed = await approveField(uploads[0].control);
  assert.equal(await page.locator("#resume").inputValue(), "");
  assert.match(await act(reviewed), /reports upload completion/);
  assert.equal(await page.locator("#cover").inputValue(), "");
  assert.equal(
    await page.locator("#resume").evaluate(async (n: HTMLInputElement) => n.files?.[0]?.text()),
    pdf.toString(),
  );
  await open(`<section><h3>Autofill from resume</h3><button>Upload File</button><input type=file hidden></section>
    <div><label for="doc">Resume</label><div><input hidden id="doc" type=file><button>Upload File</button></div><output></output></div>`);
  await assert.rejects(ask("Upload File", resume), /more than one.*Autofill.*Resume/);
  const fields = (await visual({ type: "look" })).uploads;
  assert.equal(fields[1].control, "Resume");
  await act(await approveField(fields[1].control));
  assert.equal(await page.locator("section input").inputValue(), "");
  assert.equal(
    await page.locator("#doc").evaluate(async (n: HTMLInputElement) => n.files?.[0]?.text()),
    pdf.toString(),
  );
  await open(`<form method=post enctype="multipart/form-data"><label><div>Resume/CV ✱</div>
    <div><a>ATTACH RESUME/CV<input type=file name=resume style="opacity:0"></a></div></label></form>`);
  const nested = (await visual({ type: "look" })).uploads[0];
  assert.match(nested.control, /Resume\/CV/);
  assert.equal(nested.transfer, "form");
  assert.match(await act(await approveField(nested.control, nested.transfer)), /File selected/);
  assert.equal(
    await page.locator("input").evaluate(async (n: HTMLInputElement) => n.files?.[0]?.text()),
    pdf.toString(),
  );
  console.log("ok: field discovery and review agree for repeated buttons, standalone sections and nested labels");
  const reviewSave = () =>
    tool("request_approval", {
      action: "submit",
      title: "Save contact info?",
      confirm: "Save",
      details: [
        { label: "Website", value: "https://portfolio.example.test/" },
        { label: "Website type", value: "Portfolio" },
      ],
      screen_action: { kind: "tab", origin, control: "Save" },
    });
  const contact = `<dialog><form>
    <input name="website" value="https://portfolio.example.test/">
    <select><option selected>Portfolio</option></select>
    <input type=email name="contact" value="owner@example.test">
    <button type=button onclick="document.querySelector('output').textContent+='saved'">Save</button>
    </form><output></output></dialog><script>document.querySelector('dialog').showModal()</script>`;
  await open(contact);
  const answerText = await reviewSave();
  assert.doesNotMatch(answerText, /owner@example/);
  const original = Object.values(app.log.state().cards).at(-1)!;
  assert.equal(original.card.type, "approval");
  assert.equal(original.card.reviewInChat, true);
  assert.ok(original.card.rows.some(([label, value]) => label === "contact" && value === "owner@example.test"));
  await reviewSave();
  assert.equal(Object.values(app.log.state().cards).at(-1)!.id, original.id);
  await assert.rejects(act(original.id), /needs your approval/);
  for (const via of ["notification", "call"] as const) {
    const result = app.dispatch(crypto.randomUUID(), {
      type: "card.answer",
      itemId: original.id,
      botId,
      via,
      answer: { type: "approve" },
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error, "Open the chat to review and approve this change.");
  }
  answer(original.id);
  assert.ok((await reviewSave()).includes(original.id));
  assert.equal(Object.values(app.log.state().cards).at(-1)!.id, original.id);
  await page.locator("input[type=email]").fill("other@example.test");
  await assert.rejects(act(original.id), /changed/);
  assert.equal(await page.locator("output").textContent(), "");
  await reviewSave();
  const fresh = Object.values(app.log.state().cards).at(-1)!;
  assert.notEqual(fresh.id, original.id);
  answer(fresh.id);
  const otherTab = await page.context().newPage();
  await otherTab.bringToFront();
  assert.equal(await page.evaluate(() => document.visibilityState), "hidden");
  assert.match(await act(fresh.id), /Clicked/);
  assert.equal(await page.locator("output").textContent(), "saved");
  await assert.rejects(act(fresh.id), /already used/);
  await otherTab.close();
  await open(contact.replace("type=email", 'type=text autocomplete="email"'));
  await reviewSave();
  const textInput = Object.values(app.log.state().cards).at(-1)!;
  assert.equal(textInput.card.type, "approval");
  assert.equal(textInput.card.reviewInChat, true);
  answer(textInput.id);
  send({ type: "chat.send", botId, text: "Review this again." });
  await reviewSave();
  const newRequest = Object.values(app.log.state().cards).at(-1)!;
  assert.notEqual(newRequest.id, textInput.id);
  answer(newRequest.id, "decline");
  await assert.rejects(act(newRequest.id), /needs your approval/);
  await open(contact.replace(">Portfolio<", ">Other<"));
  assert.match(await reviewSave(), /^Approval requested\./);
  assert.ok(newestRows().some(([label, value]) => label === "Field" && value === "Other"));
  declineNewest();
  assert.doesNotMatch(reports.join(" "), /owner@example|other@example|portfolio.example/);
  await open(contact.replace("type=email", "autocomplete=one-time-code"));
  await assert.rejects(reviewSave(), /password or one-time code/);
  await open(contact.replace("type=email", 'type=email autocomplete="section-login one-time-code"'));
  await assert.rejects(reviewSave(), /password or one-time code/);
  await open(contact.replace("type=email", "type=text").replace("owner@example.test", "other value"));
  assert.match(await reviewSave(), /^Approval requested\./);
  assert.ok(newestRows().some(([label, value]) => label === "contact" && value === "other value"));
  declineNewest();
  console.log(
    "ok: contact email stayed on the card, exact retries reused one decision, a changed email blocked Save and the reviewed tab returned to the front",
  );
  const profile = `${origin}/in/test-owner/`;
  const skills = ["Interaction Design", "Prototyping"];
  const staged = [page, await page.context().newPage()];
  let skillClicks = 0;
  const stageSkills = async () => {
    for (const [index, tab] of staged.entries()) {
      await tab.route(profile, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<dialog>
      <h2>Add skill</h2><label>Skill<input value="${skills[index]}"></label><input type=checkbox>
      <button type=button onclick="window.recordSave();this.closest('dialog').close()">Save</button>
      </dialog><script>document.querySelector('dialog').showModal()</script>`,
        }),
      );
      await tab.goto(profile);
    }
  };
  for (const tab of staged)
    await tab.exposeFunction("recordSave", () => {
      skillClicks++;
    });
  const askSkills = async () => {
    await tool("request_approval", {
      action: "submit",
      title: "Add skills?",
      confirm: "Save",
      details: [],
      screen_action: { kind: "tab", origin, control: "Save" },
      profile_skills: { profile, skills },
    });
    const batch = Object.values(app.log.state().cards).at(-1)!;
    assert.equal(batch.card.type, "approval");
    assert.equal(batch.card.reviewInChat, true);
    assert.deepEqual(batch.card.rows.slice(0, 3), [
      ["Profile", profile],
      ["Skill", skills[0]],
      ["Skill", skills[1]],
    ]);
    return batch.id;
  };
  await stageSkills();
  const declinedSkills = await askSkills();
  answer(declinedSkills, "decline");
  await assert.rejects(act(declinedSkills), /needs your approval/);
  await staged[1]!.locator("input").first().fill(skills[0]!);
  await assert.rejects(askSkills(), /staged twice/);
  await stageSkills();
  assert.equal(await askSkills(), declinedSkills);
  assert.equal(skillClicks, 0);
  send({ type: "chat.send", botId, text: "Let me review those two skills again." });
  const staleSkills = await askSkills();
  assert.notEqual(staleSkills, declinedSkills);
  await assert.rejects(act(staleSkills), /needs your approval/);
  answer(staleSkills);
  await staged[1]!.locator("input[type=checkbox]").evaluate((el) => {
    (el as HTMLInputElement).checked = true;
  });
  await assert.rejects(act(staleSkills), /changed/);
  await assert.rejects(askSkills());
  assert.equal(skillClicks, 0);
  await stageSkills();
  const saveSkills = await askSkills();
  answer(saveSkills);
  assert.match(await act(saveSkills), /2.*Save|Save.*2/);
  assert.equal(skillClicks, 2);
  await assert.rejects(act(saveSkills), /already used/);
  assert.equal(skillClicks, 2);
  await staged[1]!.close();
  console.log(
    "ok: one explicit profile review covered both staged skill tabs once, an altered option stopped both saves",
  );
  await open(composer);
  await assert.rejects(ask("Video", resume), /does not accept/);
  const denied = await ask("Video", clip);
  answer(denied, "decline");
  await assert.rejects(act(denied), /needs your approval/);
  assert.equal(media.length, 0);
  assert.equal(await ask("Video", clip), denied);
  assert.equal(media.length, 0);
  send({ type: "chat.send", botId, text: "Show me the upload details again." });
  const select = await approved("Video", clip);
  assert.notEqual(select, denied);
  assert.match(await act(select), /in progress/);
  assert.ok((await status(select)).includes(`screen_action.file with id ${clip} and transfer immediate`));
  await page.waitForFunction(() => document.querySelector("output")?.value === "Uploading");
  await page.evaluate(() => document.querySelector("dialog")!.showModal());
  await assert.rejects(ask("Confirm", clip, "confirm"), /in progress/);
  assert.deepEqual(media[0], video);
  release(true);
  await page.getByText("Upload complete").waitFor();
  await page.locator("output").evaluate((node) => (node.textContent = "Ready"));
  answer(await ask("Confirm", clip, "confirm"), "decline");
  send({ type: "chat.send", botId, text: "Check the video and confirm it." });
  await waitForManager();
  await page.locator("output").evaluate((node) => (node.textContent = "Upload complete"));
  await assert.rejects(act(select), /already used/);
  assert.equal(media.length, 1);
  assert.match(
    await tool("request_approval", {
      action: "submit",
      title: "Confirm?",
      confirm: "Confirm",
      details: [],
      screen_action: { kind: "tab", origin, control: "Confirm" },
    }),
    /^Approval requested\./,
  );
  assert.ok(newestRows().some(([label]) => label === "File"));
  declineNewest();
  await waitForManager();
  assert.match(await act(await approved("Confirm", clip, "confirm")), /dialog closed/);
  assert.equal(schedules, 0);
  await page.locator("input:not([type=file])").evaluate((node) => ((node as HTMLInputElement).value = "Tomorrow"));
  answer(await ask("Schedule", clip, "submit"), "decline");
  assert.ok(newestRows().some(([, value]) => value === "Tomorrow"));
  await waitForManager();
  await page
    .locator("input:not([type=file])")
    .evaluate((node) => ((node as HTMLInputElement).value = "Dec 20, 9 AM ET"));
  const schedule = await approved("Schedule", clip, "submit");
  const dispatch = act(schedule);
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  assert.match(await status(schedule), /Clicked|may have happened/);
  await assert.rejects(act(schedule), /already used|may have happened/);
  assert.match(await dispatch, /Clicked/);
  await assert.rejects(ask("Schedule", clip, "submit"));
  assert.equal(schedules, 1);
  console.log(
    "ok: Chrome sent the exact video once, waited for completion and separately approved Confirm and Schedule",
  );
  await open(composer);
  await act(await approved("Video", clip));
  await page.evaluate(() => document.querySelector("dialog")!.showModal());
  await assert.rejects(ask("Confirm", clip, "confirm"), /in progress/);
  release(false);
  await page.getByText("Upload failed").waitFor();
  await assert.rejects(ask("Confirm", clip, "confirm"), /upload error/);
  assert.equal(schedules, 1);
  await open(documentForm.replace("</form>", '<input type=file aria-label="Résumé"></form>'));
  await assert.rejects(ask("Résumé", resume, "select", "form"), /more than one/);
  await open(documentForm.replace("/apply", "https://elsewhere.example.test/apply"));
  await assert.rejects(ask("Résumé", resume, "select", "form"), /different site/);
  await open(documentForm);
  const replaced = await approved("Résumé", resume, "select", "form");
  await page.locator("input").evaluate((node) => node.replaceWith(node.cloneNode()));
  await assert.rejects(act(replaced), /changed/);
  assert.equal(await page.locator("input").inputValue(), "");
  const stale = await approved("Résumé", resume, "select", "form");
  await writeFile(join(home, "bots", botId, "second/resume.pdf"), other);
  await assert.rejects(act(stale), /changed/);
  await writeFile(join(home, "bots", botId, "second/resume.pdf"), pdf);
  await assert.rejects(act(stale), /changed/);
  await act(await approved("Résumé", resume, "select", "form"));
  await assert.rejects(ask("Apply", wrong, "submit", "form"), /does not match/);
  const apply = await approved("Apply", resume, "submit", "form");
  await page.setInputFiles("input", { name: "resume.pdf", mimeType: "application/pdf", buffer: other });
  await assert.rejects(act(apply), /changed/);
  await assert.rejects(ask("Apply", resume, "submit", "form"), /does not match/);
  assert.equal(documents.length, 0);
  console.log("ok: failure, ambiguous fields, cross-site forms, source edits and same-name swaps blocked");
  await open(documentForm);
  await act(await approved("Résumé", resume, "select", "form"));
  await page.locator("input").evaluate((node) => node.remove());
  await assert.rejects(ask("Apply", resume, "submit", "form"), /does not match/);
  assert.match(
    await tool("request_approval", {
      action: "submit",
      title: "Apply?",
      confirm: "Apply",
      details: [],
      screen_action: { kind: "tab", origin, control: "Apply" },
    }),
    /^Approval requested\./,
  );
  assert.ok(!newestRows().some(([label]) => label === "File"));
  declineNewest();
  await waitForManager();
  await open(documentForm);
  await act(await approved("Résumé", resume, "select", "form"));
  const submit = await approved("Apply", resume, "submit", "form");
  await act(submit).catch((error) => assert.match(error.message, /may have happened/));
  await page.waitForURL(`${origin}/apply`);
  await assert.rejects(act(submit), /already used|may have happened/);
  assert.equal(documents.length, 1);
  assert.ok(documents[0]!.includes(pdf) && !documents[0]!.includes(other));
  console.log("ok: native multipart form received only the approved PDF, once");
  const leverForm = (
    type = "button",
  ) => `<style>#btn-submit{text-transform:uppercase}iframe{position:fixed;inset:0;width:100%;height:100%;visibility:hidden}</style>
    <form id=application-form method=post enctype="multipart/form-data" action="/apply">
    <label for=resume-upload-input>Resume/CV</label>
    <a class=visible-resume-upload><input type=file name=resume id=resume-upload-input></a>
    <span class=resume-upload-success>Success!</span>
    <div id=h-captcha><iframe title="Widget containing checkbox for hCaptcha" srcdoc="<p>challenge</p>"></iframe></div>
    <button type=${type} id=btn-submit>Submit application</button></form>
    <script>document.getElementById("btn-submit").onclick = () => document.forms[0].submit()</script>`;
  await open(leverForm("reset"));
  await act(await approved("Resume/CV", resume, "select", "form"));
  await assert.rejects(ask("SUBMIT APPLICATION", resume, "submit", "form"), /does not match/);
  await open(leverForm());
  await act(await approved("Resume/CV", resume, "select", "form"));
  const leverSubmit = await approved("SUBMIT APPLICATION", resume, "submit", "form");
  await act(leverSubmit).catch((error) => assert.match(error.message, /may have happened/));
  await page.waitForURL(`${origin}/apply`);
  await assert.rejects(act(leverSubmit), /already used|may have happened/);
  assert.equal(documents.length, 2);
  assert.ok(documents[1]!.includes(pdf) && !documents[1]!.includes(other));
  console.log(
    "ok: a form whose Submit is a plain button that the site's script submits, as on Lever, sent only the approved PDF once, and a reset button was refused",
  );
  const jobBoard = (shown = "file.name") => `<form method="get" action="/edit" id="application-form">
    <label>First name<input name="first" value="Kausthubh"></label>
    ${["Resume/CV*", "Cover Letter"]
      .map(
        (title, i) => `<div role="group" aria-labelledby="upload-label-${i}"><div id="upload-label-${i}">${title}</div>
      <div class="wrapper"><div><button type="button">Attach</button><label for="upload-${i}">Attach</label><input id="upload-${i}" type="file" hidden accept=".pdf"></div></div></div>`,
      )
      .join("")}
    <button type="submit">Submit application</button><p id="received"></p></form>
    <script>
      for (const input of document.querySelectorAll("input[type=file]")) input.onchange = async (e) => {
        const file = e.target.files[0];
        const wrapper = e.target.closest(".wrapper");
        wrapper.innerHTML = '<div role="progressbar" aria-valuenow="10" aria-valuemin="0" aria-valuemax="100" style="width:120px;height:4px"></div>';
        const response = await fetch("/media", { method: "POST", body: file });
        wrapper.innerHTML = response.ok ? '<div><p></p><button type="button" aria-label="Remove file">x</button></div>' : '<p role="alert">Upload failed</p>';
        if (response.ok) wrapper.querySelector("p").textContent = ${shown};
      };
      document.forms[0].onsubmit = (e) => {
        e.preventDefault();
        fetch("/schedule", { method: "POST" });
        document.getElementById("received").textContent = "Application received";
      };
    </script>`;
  const submitApplication = (file?: { id: string; step: "submit"; transfer: "immediate" }) =>
    tool("request_approval", {
      action: "submit",
      title: "Submit the application?",
      confirm: "Submit",
      details: [{ label: "First name", value: "Kausthubh" }],
      screen_action: { kind: "tab", origin, control: "Submit application", ...(file ? { file } : {}) },
    });
  const newestCard = () => Object.values(app.log.state().cards).at(-1)!.id;
  const fileName = () => page.locator("form p:not(#received)").filter({ hasText: ".pdf" });
  const received = async (count: number) => {
    const deadline = Date.now() + 3000;
    while (media.length < count) {
      assert.ok(Date.now() < deadline, "The upload did not reach the site");
      await Bun.sleep(10);
    }
    assert.equal(media.length, count);
  };
  const submitted = (): number => schedules;
  const context = { id: resume, step: "submit", transfer: "immediate" } as const;
  await open(jobBoard());
  const board = (await visual({ type: "look" })).uploads;
  assert.equal(board.length, 2);
  const uploadsBefore: number = media.length;
  const submitsBefore = submitted();
  assert.match(await act(await approveField(board[0].control)), /in progress/);
  await received(uploadsBefore + 1);
  assert.deepEqual(media.at(-1), pdf);
  assert.equal(await page.locator("#upload-0").count(), 0);
  await assert.rejects(submitApplication(context), /in progress/);
  await assert.rejects(submitApplication(), /in progress/);
  release(true);
  await fileName().first().waitFor({ timeout: 3000 });
  await submitApplication(context);
  const withContext = newestCard();
  answer(withContext);
  await waitForManager();
  assert.match(await act(withContext), /Clicked "Submit application"/);
  await page.getByText("Application received").waitFor({ timeout: 3000 });
  assert.equal(submitted(), submitsBefore + 1);
  await open(jobBoard());
  await act(await approveField(board[0].control));
  await received(uploadsBefore + 2);
  release(true);
  await fileName().first().waitFor({ timeout: 3000 });
  const coverLetter = await approved(board[1].control, wrong);
  await waitForManager();
  assert.match(await act(coverLetter), /in progress/);
  await received(uploadsBefore + 3);
  assert.deepEqual(media.at(-1), other);
  release(true);
  await page.waitForFunction(() => document.querySelectorAll("[aria-label='Remove file']").length === 2);
  await submitApplication();
  const plain = newestCard();
  answer(plain);
  await waitForManager();
  assert.match(await act(plain), /Clicked "Submit application"/);
  assert.equal(submitted(), submitsBefore + 2);
  await open(jobBoard());
  await act(await approveField(board[0].control));
  await received(uploadsBefore + 4);
  release(false);
  await page.getByText("Upload failed").waitFor({ timeout: 3000 });
  await assert.rejects(submitApplication(), /upload error/);
  await assert.rejects(submitApplication(context), /upload error/);
  await open(jobBoard('"Done"'));
  await act(await approveField(board[0].control));
  await received(uploadsBefore + 5);
  release(true);
  await page.getByText("Done").waitFor({ timeout: 3000 });
  assert.match(await submitApplication(), /^Approval requested\./);
  declineNewest();
  send({ type: "chat.send", botId, text: "Submit the application when it is ready." });
  await waitForManager();
  assert.equal(submitted(), submitsBefore + 2);
  console.log(
    "ok: a job board that swaps the file field for a progress bar and the file name reported the upload and let the reviewed Submit through once",
  );
  const access = app.log.state().bots[botId]!.bot.screenAccess ?? { browser: true, mac: true, downloads: "allow" };
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "allow" } } });
  const answeredByHim = () => Object.values(app.log.state().cards).filter((card) => card.close?.by === "you").length;
  const tapsBefore = answeredByHim();
  const allowedId = (reply: string) => {
    const id = reply.match(/^Allowed by his Forms setting.* approval_id (\S+) once\./)?.[1];
    assert.ok(id, reply);
    assert.equal(app.log.state().cards[id]!.close?.by, "chitti");
    return id;
  };
  await open(jobBoard());
  const attach = await tool("request_approval", {
    action: "other",
    title: "Attach the résumé?",
    confirm: "Attach",
    details: [],
    screen_action: { kind: "tab", origin, control: board[0].control, file: { ...context, step: "select" } },
  });
  assert.match(await act(allowedId(attach)), /in progress/);
  await received(uploadsBefore + 6);
  assert.deepEqual(media.at(-1), pdf);
  release(true);
  await fileName().first().waitFor({ timeout: 3000 });
  assert.match(await act(allowedId(await submitApplication())), /Clicked "Submit application"/);
  await page.getByText("Application received").waitFor({ timeout: 3000 });
  assert.equal(submitted(), submitsBefore + 3);
  const withChatWidget = `${jobBoard()}<iframe title="Chat with us" srcdoc="chat" style="width:300px;height:200px"></iframe>`;
  await open(withChatWidget);
  assert.match(await act(allowedId(await submitApplication())), /Clicked "Submit application"/);
  await page.getByText("Application received").waitFor({ timeout: 3000 });
  assert.equal(submitted(), submitsBefore + 4);
  await open(`<form onsubmit="event.preventDefault();fetch('/schedule',{method:'POST'})">
    <label>First name<input value="Kausthubh"></label><button>Pay now</button></form>`);
  assert.match(
    await tool("request_approval", {
      action: "submit",
      title: "Pay for the application?",
      confirm: "Pay",
      details: [{ label: "First name", value: "Kausthubh" }],
      screen_action: { kind: "tab", origin, control: "Pay now" },
    }),
    /^Approval requested\. Do not act until he approves\./,
  );
  const payment = app.log.state().cards[newestCard()]!;
  assert.equal(payment.status, "open");
  await assert.rejects(act(payment.id), /needs your approval/);
  answer(payment.id, "decline");
  await waitForManager();
  assert.equal(submitted(), submitsBefore + 4);
  assert.equal(answeredByHim(), tapsBefore + 1);
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "ask" } } });
  await open(withChatWidget);
  assert.match(await submitApplication(), /^Approval requested\./);
  answer(newestCard(), "decline");
  await waitForManager();
  console.log(
    "ok: a bot he lets submit forms attached its résumé and submitted with no answer from him, also past a chat widget frame, while Pay now and a bot without the setting still asked or handed over",
  );
  const greenhouse = (values: { email?: string; phone?: string } = {}) => `<form id="application-form" novalidate>
    <div class="input-wrapper"><label for="first_name">First Name*</label>
      <input id="first_name" aria-required="true" aria-describedby="first_name-description first_name-error first_name-help" aria-errormessage="first_name-error" value="Kausthubh"></div>
    <div class="input-wrapper"><label for="email">Email*</label>
      <input id="email" type="email" aria-required="true" aria-describedby="email-error" aria-errormessage="email-error" value="${values.email ?? "k@example.test"}"></div>
    <div class="input-wrapper"><label for="phone">Phone*</label><input id="phone" aria-required="true" value="${values.phone ?? "555 0100"}"></div>
    <div class="input-wrapper"><label for="start">When could you start a 10-week internship?*</label><input id="start" aria-required="true"></div>
    <div class="select__container"><label id="german-label" for="german">Are you proficient in both German and English?*</label>
      <div class="select__control"><div class="select__value-container"><div class="select__placeholder" id="german-placeholder">Select...</div>
        <div class="select__input-container"><input id="german" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-required="true" aria-labelledby="german-label" aria-errormessage="german-error" aria-describedby="german-placeholder german-error" value=""></div></div></div>
      <input required tabindex="-1" aria-hidden="true" style="opacity:0;position:absolute;width:1px" value=""></div>
    <fieldset class="checkbox" id="categories" aria-required="true"><legend>Which categories have you planned media for?*</legend>
      ${["Retail banking", "Credit cards"].map((label, i) => `<div><input type="checkbox" id="category-${i}" name="categories[]" required aria-describedby="categories-error" aria-errormessage="categories-error" value="${i}"><label for="category-${i}">${label}</label></div>`).join("")}
    </fieldset>
    <button type="submit">Submit application</button><p id="received"></p></form>
    <script>
      function choose(value) {
        document.getElementById("german-placeholder").outerHTML = '<div class="select__single-value">' + value + '</div>';
      }
      function mark(field, wrapper, id, message) {
        field.setAttribute("aria-invalid", message ? "true" : "false");
        wrapper.querySelector(".helper-text--error")?.remove();
        if (message) wrapper.insertAdjacentHTML("beforeend", '<p id="' + id + '-error" class="helper-text helper-text--error" aria-live="polite">' + message + '</p>');
      }
      document.forms[0].onsubmit = (e) => {
        e.preventDefault();
        const rules = {
          first_name: (v) => (v ? "" : "First Name is required."),
          email: (v, f) => (!v ? "Email is required." : f.validity.valid ? "" : "Please enter a valid email address."),
          phone: (v) => (!v ? "Phone is required." : /^[0-9 +()-]+$/.test(v) ? "" : "Enter a valid phone number"),
          start: (v) => (v ? "" : "This field is required."),
          german: () => (document.querySelector(".select__single-value") ? "" : "This field is required."),
        };
        let errors = 0;
        for (const [id, rule] of Object.entries(rules)) {
          const field = document.getElementById(id);
          const message = rule(field.value.trim(), field);
          if (message) errors++;
          mark(field, field.closest(".input-wrapper,.select__container"), id, message);
        }
        const boxes = [...document.querySelectorAll("#categories input")];
        const none = boxes.every((box) => !box.checked) ? "This field is required." : "";
        if (none) errors++;
        for (const box of boxes) mark(box, document.getElementById("categories"), "categories", none);
        if (errors) return;
        fetch("/schedule", { method: "POST" });
        document.getElementById("received").textContent = "Application received";
      };
    </script>`;
  const greenhouseDetails = [
    { label: "First name", value: "Kausthubh" },
    { label: "Email", value: "k@example.test" },
    { label: "Phone", value: "555 0100" },
    { label: "Start", value: "N/A" },
    { label: "German and English", value: "No" },
    { label: "Categories", value: "Retail banking" },
  ];
  const submitGreenhouse = (details = greenhouseDetails) =>
    tool("request_approval", {
      action: "submit",
      title: "Submit the application?",
      confirm: "Submit",
      details,
      screen_action: { kind: "tab", origin, control: "Submit application" },
    });
  const failedSubmit = async (values?: { email?: string; phone?: string }) => {
    await open(greenhouse(values));
    await page.getByRole("button", { name: "Submit application" }).click();
    await page.locator("#start").fill("N/A");
    await page.evaluate("choose('No')");
    await page.locator("#category-0").check();
  };
  await failedSubmit();
  assert.equal(await page.locator("#start").getAttribute("aria-invalid"), "true");
  assert.equal(await page.locator("#start ~ .helper-text--error").textContent(), "This field is required.");
  assert.equal(await page.locator("#german").getAttribute("aria-invalid"), "true");
  assert.equal(await page.locator("#category-1").getAttribute("aria-invalid"), "true");
  assert.match(await submitGreenhouse(), /^Approval requested\./);
  const greenhouseCard = app.log.state().cards[newestCard()]!;
  assert.equal(greenhouseCard.status, "open");
  if (greenhouseCard.card.type !== "approval") throw new Error("The Greenhouse card is not an approval");
  for (const { label, value } of greenhouseDetails)
    assert.ok(greenhouseCard.card.rows.some(([l, v]) => l === label && v === value));
  answer(greenhouseCard.id, "decline");
  await waitForManager();
  await failedSubmit({ email: "not-an-email" });
  assert.match(await submitGreenhouse(), /^Approval requested\./);
  assert.ok(newestRows().some(([label, value]) => label === "Email*" && value === "not-an-email"));
  declineNewest();
  await waitForManager();
  assert.equal(submitted(), submitsBefore + 4);
  const tapsBeforeGreenhouse = answeredByHim();
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "allow" } } });
  send({ type: "chat.send", botId, text: "Fill in the start date and submit the application." });
  await waitForManager();
  await failedSubmit();
  assert.match(await act(allowedId(await submitGreenhouse())), /Clicked "Submit application"/);
  await page.getByText("Application received").waitFor({ timeout: 3000 });
  assert.equal(submitted(), submitsBefore + 5);
  assert.equal(answeredByHim(), tapsBeforeGreenhouse);
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "ask" } } });
  console.log(
    "ok: a Greenhouse form that keeps a field's required error after it was filled posted the card with every value and, under Forms Allow, submitted once with no answer from him, and a natively invalid email reached his card as a row",
  );
  const png = await page.screenshot();
  const paths = [
    "post01-intro",
    "banner",
    "cover-jaal",
    "cover-critly",
    "cover-kriyan",
    "cover-likh",
    "cover-amy",
    "cover-other",
  ].map((name) => `files/linkedin-upload/${name}.png`);
  const folder = join(home, "bots", botId);
  await mkdir(join(folder, "files/linkedin-upload"), { recursive: true });
  for (const path of paths) await writeFile(join(folder, path), png);
  const outputs = JSON.parse(await tool("browser_attachments", { paths }));
  assert.equal(new Set(outputs.map((entry: { id: string }) => entry.id)).size, paths.length);
  assert.equal(outputs[1].name, "banner.png");
  const banner = outputs[1].id;
  await open(composer.replace("Video", "Banner").replace("video/*", "image/*"));
  const edited = await approved("Banner", banner);
  await writeFile(join(folder, paths[1]!), Buffer.alloc(png.length));
  await assert.rejects(act(edited), /changed/);
  await writeFile(join(folder, paths[1]!), png);
  const upload = await ask("Banner", banner);
  const card = app.log.state().cards[upload]!.card;
  assert.equal(card.type, "approval");
  assert.deepEqual(card.rows[1], ["Source", "jobs workspace"]);
  const sent = media.length;
  answer(upload);
  await act(upload);
  await page.waitForFunction(() => document.querySelector("output")?.value === "Uploading");
  assert.equal(media.length, sent + 1);
  assert.deepEqual(media.at(-1), png);
  release(true);
  await page.getByText("Upload complete").waitFor();
  await assert.rejects(act(upload), /already used/);
  assert.equal(media.length, sent + 1);
  console.log(
    "ok: jobs prepared eight workspace images and uploaded the approved banner once without a chat attachment",
  );
  const beforeMenu: number = media.length;
  const projectFields = Array.from({ length: 22 }, (_, i) => [`Field ${i + 1}`, `Jaal value ${i + 1}`] as const);
  const project = (portal = false) => `<div role="dialog" aria-modal="true" aria-labelledby="title">
    <h2 id="title">Edit project</h2><form>
    ${projectFields.map(([label, value], i) => `<label>${label}<input name="f${i}" value="${value}"></label>`).join("")}
    <div><button type=button id=trigger aria-haspopup="true" aria-expanded="false"${portal ? ' aria-controls="media-menu"' : ""}>Add media</button>
    <input hidden type=file id=media accept="image/*"></div>
    <output role=status></output>
    <button type=button onclick="document.querySelector('output').textContent='Saved'">Save</button></form></div>
    <script>
      const trigger = () => document.getElementById("trigger");
      let menu = null;
      let timer;
      const close = () => { menu?.remove(); menu = null; trigger().setAttribute("aria-expanded", "false"); clearTimeout(timer); };
      trigger().onclick = () => {
        if (menu) return close();
        menu = document.createElement("div");
        ${portal ? 'menu.id = "media-menu"; document.body.append(menu);' : 'menu.setAttribute("role", "menu"); trigger().after(menu);'}
        menu.innerHTML = '<div role=menuitem tabindex=-1>Add a link</div><div role=menuitem tabindex=-1>Add an image</div>';
        trigger().setAttribute("aria-expanded", "true");
        menu.lastChild.onclick = () => { document.getElementById("media").click(); close(); };
        menu.addEventListener("focusout", (e) => { if (!menu?.contains(e.relatedTarget)) close(); });
        menu.firstChild.focus();
        timer = setTimeout(close, 1500);
      };
      document.getElementById("media").onchange = async (e) => {
        const out = document.querySelector("output");
        out.textContent = "Uploading";
        const r = await fetch("/media", { method: "POST", body: e.target.files[0] });
        out.textContent = r.ok ? "Upload complete" : "Upload failed";
      };
      document.querySelector("input").focus();
    </script>`;
  const menuClosed = () =>
    page.waitForFunction(() => !document.querySelector("[role=menuitem]"), null, { timeout: 3000 });
  const askMenu = (control = "Add an image", menu = "Add media") =>
    tool("request_approval", {
      action: "submit",
      title: "Add the Jaal cover?",
      confirm: "Share",
      details: [],
      screen_action: {
        kind: "tab",
        origin,
        control,
        menu,
        file: { id: banner, step: "select", transfer: "immediate" },
      },
    });
  const lastCard = () => Object.values(app.log.state().cards).at(-1)!;
  await open(project());
  await page.click("#trigger");
  await menuClosed();
  await assert.rejects(ask("Add an image", banner), /labeled exactly "Add an image".*screen_action\.menu/);
  await askMenu();
  const cover = lastCard();
  assert.equal(cover.card.type, "approval");
  assert.ok(cover.card.rows.some(([label, value]) => label === "Menu" && value === "Add media"));
  assert.equal(media.length, beforeMenu);
  await menuClosed();
  assert.equal(await askMenu(), APPROVAL_ASKED);
  assert.equal(lastCard().id, cover.id);
  answer(cover.id);
  await waitForManager();
  await menuClosed();
  assert.match(await askMenu(), new RegExp(`approval_id ${cover.id} once`));
  assert.equal(lastCard().id, cover.id);
  await menuClosed();
  assert.match(await act(cover.id), /in progress/);
  await page.getByText("Uploading").waitFor({ timeout: 3000 });
  assert.equal(media.length, beforeMenu + 1);
  assert.deepEqual(media.at(-1), png);
  assert.ok((await page.locator("#media").inputValue()).endsWith("banner.png"));
  release(true);
  await page.getByText("Upload complete").waitFor({ timeout: 3000 });
  await assert.rejects(act(cover.id), /already used/);
  assert.equal(media.length, beforeMenu + 1);
  await open(project(true));
  await askMenu();
  const portaled = lastCard().id;
  answer(portaled);
  await waitForManager();
  await menuClosed();
  assert.match(await act(portaled), /in progress/);
  await page.getByText("Uploading").waitFor({ timeout: 3000 });
  assert.equal(media.length, beforeMenu + 2);
  release(true);
  await page.getByText("Upload complete").waitFor({ timeout: 3000 });
  await open(project());
  await askMenu();
  const swappedMenu = lastCard().id;
  answer(swappedMenu);
  await waitForManager();
  await menuClosed();
  await page.locator("#trigger").evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.onclick = (el as HTMLElement).onclick;
    el.replaceWith(copy);
  });
  await assert.rejects(act(swappedMenu), /changed/);
  await assert.rejects(act(swappedMenu), /changed|already used/);
  assert.equal(await page.locator("#media").inputValue(), "");
  await open(project());
  await assert.rejects(askMenu("Add an image", "Add photos"), /No single visible, enabled menu button/);
  await assert.rejects(askMenu("Add a photo"), /opened "Add media".*no item labeled exactly "Add a photo"/);
  await assert.rejects(
    tool("request_approval", {
      action: "submit",
      title: "Save?",
      confirm: "Save",
      details: [],
      screen_action: { kind: "tab", origin, control: "Save", menu: "Add media" },
    }),
    /menu only to select a file/,
  );
  await open(project().replace('aria-haspopup="true" aria-expanded="false"', ""));
  await assert.rejects(askMenu(), /No single visible, enabled menu button/);
  await open(project().replace('menu.setAttribute("role", "menu");', ""));
  await assert.rejects(askMenu(), /no item labeled exactly "Add an image"/);
  await open(project().replace("<output", '<button type=button aria-haspopup="true">Add media</button><output'));
  await assert.rejects(askMenu(), /more than one visible menu button/);
  await open(project().replace("<button type=button id=trigger", "<button id=trigger"));
  await assert.rejects(askMenu(), /No single visible, enabled menu button/);
  await open(project().replace(">Add media</button>", ">Post options</button>"));
  await assert.rejects(askMenu("Add an image", "Post options"), /No single visible, enabled menu button/);
  assert.equal(await page.locator("#trigger").getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("[role=menuitem]").count(), 0);
  assert.equal(media.length, beforeMenu + 2);
  await open(project());
  await tool("request_approval", {
    action: "submit",
    title: "Save the Jaal project?",
    confirm: "Save",
    details: projectFields.map(([label, value]) => ({ label, value })),
    screen_action: { kind: "tab", origin, control: "Save" },
  });
  const saveProject = lastCard().id;
  answer(saveProject);
  await waitForManager();
  assert.match(await act(saveProject), /Clicked "Save"/);
  assert.equal(await page.locator("output").textContent(), "Saved");
  console.log(
    "ok: Chitti opened a self-closing LinkedIn-style menu for the approved cover once, reused the unused approval and saved a 22-field project",
  );
  const picker = (label: string) => `<dialog><form>
    <button type=button onclick="document.querySelector('input').click()"><span>${label}</span></button>
    <input hidden type=file accept="image/*">
    <output role=status></output>
    <button type=button onclick="this.closest('dialog').close()">Save</button></form></dialog>
    <script>document.querySelector("dialog").showModal();
      document.querySelector('form').onchange = async e => {
        const out = document.querySelector("output");
        out.textContent = 'Uploading';
        const r = await fetch("/media",{method:"POST",body:e.target.files[0]});
        out.textContent = r.ok ? 'Upload complete' : 'Upload failed';
      };
    </script>`;
  const linkedin = "https://www.linkedin.com";
  const stagedImages = [];
  for (const [index, label] of ["Upload single photo", "Add an image"].entries()) {
    const tab = await page.context().newPage();
    const address = `${linkedin}/in/test-profile/edit/${index}`;
    await tab.route("**/*", (route) =>
      route.request().url() === address
        ? route.fulfill({
            contentType: "text/html",
            body: picker(label).replace(
              "document.querySelector('input').click()",
              "this.classList.add('focused');document.querySelector('input').click()",
            ),
          })
        : route.request().url() === `${linkedin}/media`
          ? route.fulfill({ status: 200 })
          : route.abort(),
    );
    await tab.goto(address);
    const view = await visual({ type: "look" });
    await tool("request_approval", {
      action: "submit",
      title: "Add image?",
      confirm: "Share",
      details: [],
      screen_action: {
        kind: "tab",
        tabId: view.tabId,
        origin: linkedin,
        control: label,
        file: { id: outputs[index + 1].id, step: "select", transfer: "immediate" },
      },
    });
    stagedImages.push(tab);
  }
  const group = approvalGroups(app.log.state(), botId)[0]!;
  assert.equal(group.cards.length, 2);
  for (const tab of stagedImages) assert.equal(await tab.locator("input").inputValue(), "");
  send({ type: "card.answerGroup", botId, key: group.key, itemIds: group.cards.map((c) => c.id), answer: "approve" });
  for (const [index, tab] of stagedImages.entries()) {
    const approval = group.cards[index]!.id;
    assert.match(await act(approval), /progress|completion/);
    await tab.getByText("Upload complete").waitFor({ timeout: 2500 });
    assert.ok((await tab.locator("input").inputValue()).endsWith(outputs[index + 1].name));
    await assert.rejects(act(approval), /already used/);
    await tab.close();
  }
  console.log("ok: Jobs shared the banner and cover on their own staged tabs with one decision");
  for (const label of [
    "Upload single photo",
    "Add an image",
    "Upload from computer",
    "Add attachment",
    "Upload banner",
  ]) {
    await open(picker(label));
    const before: number = media.length;
    const pendingCard = await ask(label, banner);
    assert.equal(media.length, before);
    answer(pendingCard);
    assert.match(await act(pendingCard), /in progress/);
    await page.getByText("Uploading").waitFor({ timeout: 3000 });
    assert.equal(media.length, before + 1);
    assert.deepEqual(media.at(-1), png);
    release(true);
    await page.getByText("Upload complete").waitFor({ timeout: 3000 });
    await assert.rejects(act(pendingCard), /already used/);
    assert.match(await act(await approved("Save", banner, "submit")), /dialog closed/);
  }
  await open(
    picker("Add an image")
      .replace('<input hidden type=file accept="image/*">', "")
      .replace(
        "document.querySelector('input').click()",
        "const field=document.createElement('input');field.type='file';field.hidden=true;this.form.append(field);field.click()",
      ),
  );
  assert.match(await act(await approved("Add an image", banner)), /in progress/);
  await page.getByText("Uploading").waitFor({ timeout: 3000 });
  assert.deepEqual(media.at(-1), png);
  release(true);
  await page.getByText("Upload complete").waitFor({ timeout: 3000 });
  const coverDialog = (click: string) => `<dialog aria-label="Add a cover image">
    <button type=button id=upload><span>Upload single photo</span></button>
    <output role=status></output>
    <button type=button onclick="this.closest('dialog').close()">Save</button></dialog>
    <form id=elsewhere></form>
    <script>document.querySelector("dialog").showModal();
      const make = () => {
        const field = document.createElement("input");
        field.type = "file";
        field.accept = "image/jpeg,image/png,image/gif";
        field.style.display = "none";
        field.onchange = async () => {
          const out = document.querySelector("output");
          out.textContent = "Uploading";
          const r = await fetch("/media", { method: "POST", body: field.files[0] });
          out.textContent = r.ok ? "Upload complete" : "Upload failed";
        };
        document.body.append(field);
        return field;
      };
      document.getElementById("upload").onclick = () => { ${click} };
    </script>`;
  for (const [html, leftover] of [
    [coverDialog("make().click()"), false],
    [coverDialog('(document.querySelector("body > input") ?? make()).click()'), false],
    [`${coverDialog("make().click()")}<script>make()</script>`, true],
  ] as const) {
    await open(html);
    const sent: number = media.length;
    const cover = await approved("Upload single photo", banner);
    assert.match(await act(cover), /in progress/);
    await page.getByText("Uploading").waitFor({ timeout: 3000 });
    assert.equal(media.length, sent + 1);
    assert.deepEqual(media.at(-1), png);
    release(true);
    await page.getByText("Upload complete").waitFor({ timeout: 3000 });
    await assert.rejects(act(cover), /already used/);
    if (leftover) answer(await ask("Save", banner, "submit"), "decline");
    else assert.match(await act(await approved("Save", banner, "submit")), /dialog closed/);
  }
  const imageEditor = (onPick = "", afterApply = "") => `<div id=root><dialog id=cover aria-label="Add a cover image">
    <label><input type=radio name=stock value=1><span>Stock image 1</span></label>
    <canvas id=old hidden width=200 height=100></canvas>
    <button type=button id=upload><span>Upload single photo</span></button>
    <button type=button id=save disabled>Save</button></dialog></div>
    <script>
      const cover = document.getElementById("cover");
      const save = document.getElementById("save");
      cover.showModal();
      let chosen;
      const edit = () => {
        const editor = document.createElement("dialog");
        editor.innerHTML = '<h2>Edit image</h2><div role=application><canvas width=440 height=194></canvas>' +
          '<canvas width=440 height=194></canvas></div>' +
          '<label>Zoom<input type=range min=1 max=3 step=0.1 value=1></label><output>1</output>' +
          '<label>Rotate<input type=range min=-45 max=45 value=0></label><output>0</output>' +
          '<button type=submit id=apply>Save changes</button>';
        document.getElementById("root").append(editor);
        editor.showModal();
        editor.querySelector("#apply").onclick = () => {
          editor.remove();
          ${afterApply}
          save.disabled = false;
          save.focus();
        };
      };
      document.getElementById("upload").onclick = () => {
        const field = document.createElement("input");
        field.type = "file";
        field.accept = "image/jpeg,image/png,image/gif";
        field.style.display = "none";
        field.onchange = () => { chosen = field.files[0]; ${onPick} edit(); };
        document.body.append(field);
        field.click();
      };
      save.onclick = () => { fetch("/media", { method: "POST", body: chosen }); cover.close(); };
    </script>`;
  const editorStep = (control: string, step: string, details: { label: string; value: string }[] = [], menu?: string) =>
    tool("request_approval", {
      action: "submit",
      title: `${control}?`,
      confirm: control,
      details,
      screen_action: {
        kind: "tab",
        origin,
        control,
        ...(menu ? { menu } : {}),
        file: { id: banner, step, transfer: "immediate" },
      },
    });
  const tapped = async (reply: Promise<string>) => {
    assert.match(await reply, /^Approval requested\./);
    const id = newestCard();
    answer(id);
    return id;
  };
  const sliders = [
    { label: "Zoom", value: "1" },
    { label: "Rotate", value: "0" },
  ];
  const stockChoice = [{ label: "Picture", value: "Stock image 1" }];
  const chooseStock = 'cover.querySelector("input").checked = true;';
  await open(imageEditor());
  const savedBefore: number = media.length;
  assert.match(await act(await tapped(editorStep("Upload single photo", "select"))), /reports upload completion/);
  assert.match(await editorStep("Save changes", "confirm"), /^Approval requested\./);
  assert.ok(newestRows().some(([label, value]) => label === "Zoom" && value === "1"));
  assert.ok(newestRows().some(([label, value]) => label === "Rotate" && value === "0"));
  declineNewest();
  send({ type: "chat.send", botId, text: "Put the slider values on the card." });
  await waitForManager();
  assert.match(
    await act(await tapped(editorStep("Save changes", "confirm", sliders))),
    /Clicked "Save changes".*dialog closed/,
  );
  assert.equal(media.length, savedBefore);
  assert.match(await act(await tapped(editorStep("Save", "submit"))), /Clicked "Save".*dialog closed/);
  await received(savedBefore + 1);
  assert.deepEqual(media.at(-1), png);
  release(true);
  await open(imageEditor('document.getElementById("old").hidden = false;'));
  await act(await tapped(editorStep("Upload single photo", "select")));
  assert.match(await editorStep("Save changes", "confirm", sliders), /^Approval requested\./);
  declineNewest();
  send({ type: "chat.send", botId, text: "Start the cover again." });
  await waitForManager();
  await open(imageEditor("", chooseStock));
  await act(await tapped(editorStep("Upload single photo", "select")));
  await act(await tapped(editorStep("Save changes", "confirm", sliders)));
  assert.match(await editorStep("Save", "submit", stockChoice), /^Approval requested\./);
  assert.ok(newestRows().some(([label, value]) => label === "Picture" && value === "Stock image 1"));
  declineNewest();
  send({ type: "chat.send", botId, text: "Save the cover." });
  await waitForManager();
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "allow" } } });
  const tapsBeforeEditor = answeredByHim();
  await open(imageEditor("", chooseStock));
  await act(allowedId(await editorStep("Upload single photo", "select")));
  await act(allowedId(await editorStep("Save changes", "confirm", sliders)));
  assert.match(await act(allowedId(await editorStep("Save", "submit", stockChoice))), /Clicked "Save".*dialog closed/);
  await received(savedBefore + 2);
  assert.deepEqual(media.at(-1), png);
  release(true);
  assert.equal(answeredByHim(), tapsBeforeEditor);
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "ask" } } });
  console.log(
    "ok: an approved image went into a site's own editor and the reviewed Save changes and Save sent it once, with no answer from him for a bot he lets submit forms, while slider values the bot left out and a choice the site changed after Save changes went on his card",
  );
  const projectWizard = (
    afterTitle = "editView()",
    fields = "",
  ) => `<div id=root><dialog id=box aria-labelledby=dialog-header></dialog></div>
    <script>
      const box = document.getElementById("box");
      let chosen, number = 1, menu = null;
      const closeMenu = () => { menu?.remove(); menu = null; };
      const openMenu = () => {
        if (menu) return closeMenu();
        menu = document.createElement("div");
        menu.setAttribute("role", "menu");
        document.getElementById("trigger").after(menu);
        menu.innerHTML = '<div role=menuitem tabindex=-1>Add a link</div><div role=menuitem tabindex=-1>Add an image</div>';
        menu.lastChild.onclick = () => {
          const field = document.createElement("input");
          field.type = "file";
          field.accept = "image/jpeg,image/png,image/gif";
          field.style.display = "none";
          field.onchange = () => { chosen = field.files[0]; mediaView(); };
          document.body.append(field);
          field.click();
          closeMenu();
        };
        menu.firstChild.focus();
        setTimeout(closeMenu, 1500);
      };
      const editView = () => {
        box.innerHTML = '<h2 id=dialog-header>Edit project</h2><label>Project name<input id=name value="Project ' + number + '"></label>' +
          ${JSON.stringify(fields)} +
          '<div><button type=button id=trigger aria-haspopup=true aria-expanded=false>Add media</button></div>' +
          '<button type=button id=save>Save</button>';
        document.getElementById("trigger").onclick = openMenu;
        document.getElementById("save").onclick = () => {
          fetch("/media", { method: "POST", body: chosen ?? "no file" });
          chosen = undefined;
          box.close();
          number++;
          setTimeout(() => { editView(); box.showModal(); }, 100);
        };
        document.getElementById("name").focus();
      };
      const mediaView = () => {
        box.innerHTML = '<h2 id=dialog-header>Add media</h2><img alt="" width=273 height=143 src="' + URL.createObjectURL(chosen) + '">' +
          '<label>Title<input id=title value=Cover></label><button type=button id=apply>Save</button>';
        document.getElementById("apply").onclick = () => { ${afterTitle} };
        document.getElementById("title").focus();
      };
      editView();
      box.showModal();
    </script>`;
  const mediaTitle = [{ label: "Title", value: "Cover" }];
  const projectName = (number: number) => [{ label: "Project name", value: `Project ${number}` }];
  const projectsBefore: number = media.length;
  await open(projectWizard());
  for (const number of [1, 2]) {
    await page
      .locator("#name")
      .and(page.locator(`[value="Project ${number}"]`))
      .waitFor({ timeout: 3000 });
    assert.match(
      await act(await tapped(editorStep("Add an image", "select", [], "Add media"))),
      /reports upload completion/,
    );
    assert.match(await editorStep("Save", "confirm"), /^Approval requested\./);
    assert.ok(newestRows().some(([, value]) => value === "Cover"));
    declineNewest();
    send({ type: "chat.send", botId, text: "Put the title on the card." });
    await waitForManager();
    await act(await tapped(editorStep("Save", "confirm", mediaTitle)));
    await page.getByText("Edit project").waitFor({ timeout: 3000 });
    assert.match(await act(await tapped(editorStep("Save", "submit", projectName(number)))), /dialog closed/);
    await received(projectsBefore + number);
    assert.deepEqual(media.at(-1), png);
    release(true);
  }
  await page.locator('#name[value="Project 3"]').waitFor({ timeout: 3000 });
  assert.match(
    await tool("request_approval", {
      action: "submit",
      title: "Save the project?",
      confirm: "Save",
      details: projectName(3),
      screen_action: { kind: "tab", origin, control: "Save" },
    }),
    /^Approval requested\./,
  );
  answer(newestCard(), "decline");
  await waitForManager();
  await open(projectWizard(""));
  await act(await tapped(editorStep("Add an image", "select", [], "Add media")));
  await act(await tapped(editorStep("Save", "confirm", mediaTitle)));
  await assert.rejects(editorStep("Save", "submit", mediaTitle), /does not match the approved selection/);
  assert.equal(media.length, projectsBefore + 2);
  console.log(
    "ok: two project covers in a row went through a site's Add media step and its second Save on one page load, and a plain Save was reviewed after them, while a second Save on an unchanged step was refused",
  );
  const about = "Dictation for any Windows app, written in Rust. It idles at about 14 MB of RAM and 0% CPU.";
  const current = "I am currently working on this project";
  const linkedInFields = `<p aria-live=polite>9/255</p><label for=about>Description</label><textarea id=about aria-label="Description, maximum 2,000 characters">${about}</textarea><p aria-live=polite>${about.length}/2,000</p><div role=checkbox aria-checked=true tabindex=0><div><input id=now tabindex=-1 type=checkbox checked><label for=now></label></div><div>${current}</div></div><label for=month>Month</label><select id=month><option value="">Month</option><option value=11>November</option></select><label for=year>Year</label><select id=year><option value="">Year</option><option value=2026 selected>2026</option></select><label for=with>Associated with</label><select id=with><option value="">Please select</option><option value=1>A school</option></select><button type=button>Add skill</button><button type=button>Add contributor</button><button type=button>Delete project</button><div role=status aria-live=assertive></div>`;
  const projectCard = (choice = current) => [
    { label: "Project name", value: "Project 1" },
    { label: "Description", value: about },
    { label: "Currently working", value: choice },
    { label: "Start date month", value: "Month" },
    { label: "Start date year", value: "2026" },
    { label: "Associated with", value: "Please select" },
  ];
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "allow" } } });
  const tapsBeforeProject = answeredByHim();
  await open(projectWizard("editView()", linkedInFields));
  await act(allowedId(await editorStep("Add an image", "select", [], "Add media")));
  await act(allowedId(await editorStep("Save", "confirm", mediaTitle)));
  await page.getByText("Edit project").waitFor({ timeout: 3000 });
  await editorStep("Save", "submit", projectCard("Currently working"));
  assert.ok(newestRows().some(([, value]) => value === current));
  assert.match(await act(allowedId(await editorStep("Save", "submit", projectCard()))), /dialog closed/);
  await received(projectsBefore + 3);
  assert.deepEqual(media.at(-1), png);
  release(true);
  assert.equal(answeredByHim(), tapsBeforeProject);
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "ask" } } });
  console.log(
    "ok: a project form with a description, a checked box in a role wrapper and unset date menus was saved with its cover from the card Jobs wrote, with no answer from him",
  );
  const postText = "This year I built a browser that runs at 300 FPS.";
  const postBox = (
    separate = false,
  ) => `<div id=root><dialog id=box aria-labelledby=dialog-header></dialog><dialog id=stage aria-labelledby=stage-header></dialog></div>
    <script>
      const box = document.getElementById("box");
      const stage = ${separate} ? document.getElementById("stage") : box;
      const heading = ${separate} ? "stage-header" : "dialog-header";
      let chosen;
      const show = (next) => {
        const other = next === box ? stage : box;
        if (other !== next && other.open) other.close();
        if (!next.open) next.showModal();
      };
      const compose = () => {
        show(box);
        box.innerHTML = '<h2 id=dialog-header>Create a post</h2><div role=textbox contenteditable=true aria-label="Text editor"><p>${postText}</p></div>' +
          (chosen ? '<img alt="" width=200 height=120 src="' + URL.createObjectURL(chosen) + '">' : "") +
          '<button type=button id=media aria-label=Media aria-expanded=false><svg width=24 height=24></svg></button>' +
          '<button type=button id=celebrate aria-label=Celebration><svg width=24 height=24></svg></button>' +
          '<button type=button id=post>Post</button><div role=status aria-live=polite></div>';
        document.getElementById("media").onclick = editor;
        document.getElementById("post").onclick = () => { fetch("/media", { method: "POST", body: chosen ?? "no file" }); box.close(); };
        box.querySelector("[role=textbox]").focus();
      };
      const editor = () => {
        show(stage);
        stage.innerHTML = '<h2 id=' + heading + '>Editor</h2><p>Select files to begin</p><button type=button id=pick disabled>Loading</button>';
        const pick = document.getElementById("pick");
        const field = document.createElement("input");
        field.type = "file";
        field.accept = "image/*,video/*";
        field.style.display = "none";
        field.onchange = () => { chosen = field.files[0]; field.remove(); preview(); };
        field.addEventListener("cancel", () => { field.remove(); pick.disabled = false; pick.textContent = "Upload from computer"; pick.focus(); });
        pick.onclick = () => { pick.disabled = true; pick.textContent = "Loading"; document.body.append(field); field.click(); };
        document.body.append(field);
        field.click();
      };
      const preview = () => {
        stage.innerHTML = '<h2 id=' + heading + '>Editor</h2><img alt="" width=400 height=240 src="' + URL.createObjectURL(chosen) + '"><button type=button id=next>Next</button>';
        document.getElementById("next").onclick = compose;
        document.getElementById("next").focus();
      };
      compose();
    </script>`;
  const askPost = () =>
    tool("request_approval", {
      action: "submit",
      title: "Post this on LinkedIn?",
      confirm: "Post",
      details: [{ label: "Post", value: postText }],
      screen_action: {
        kind: "tab",
        origin,
        control: "Post",
        file: { id: banner, step: "submit", transfer: "immediate" },
      },
    });
  let posts: number = media.length;
  for (const separate of [false, true]) {
    await open(postBox(separate));
    await page.locator("#media").waitFor({ timeout: 3000 });
    await act(await tapped(editorStep("Media", "select")));
    await page.locator("#next").waitFor({ timeout: 3000 });
    if (separate) await page.locator("#next").click();
    else assert.match(await act(await tapped(editorStep("Next", "confirm"))), /Clicked "Next"/);
    await page.locator("#post").waitFor({ timeout: 3000 });
    assert.match(await act(await tapped(askPost())), /Clicked "Post"/);
    await received(++posts);
    assert.deepEqual(media.at(-1), png);
    release(true);
  }
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "allow" } } });
  const tapsBeforePost = answeredByHim();
  await open(postBox());
  await page.locator("#media").waitFor({ timeout: 3000 });
  await assert.rejects(editorStep("Celebration", "select"), /needs an upload name/);
  const postView = await visual({ type: "look" });
  const mediaButton = postView.controls.find((control: { name: string }) => control.name === "Media");
  assert.match(
    await tool("browser_computer", { action: { type: "click", ref: mediaButton.ref }, frame: postView.frame }),
    /^No file selected/,
  );
  await page.getByRole("button", { name: "Upload from computer" }).waitFor({ timeout: 3000 });
  await act(allowedId(await editorStep("Upload from computer", "select")));
  await page.locator("#next").waitFor({ timeout: 3000 });
  await page.locator("#next").click();
  await page.locator("#post").waitFor({ timeout: 3000 });
  assert.equal(answeredByHim(), tapsBeforePost);
  assert.match(await act(await tapped(askPost())), /Clicked "Post"/);
  await received(++posts);
  assert.deepEqual(media.at(-1), png);
  release(true);
  assert.equal(answeredByHim(), tapsBeforePost + 1);
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "ask" } } });
  console.log(
    "ok: an icon-only Media button opened the site's editor and its file picker for the approved image, also when the editor is a second dialog, a stray click on Media left the editor usable, and Post still waited for him on a bot he lets submit forms",
  );
  const before: number = media.length;
  for (const click of [
    "const field = make(); field.style.display = ''; field.click()",
    "const field = make(); field.setAttribute('form', 'elsewhere'); field.click()",
    "const field = make(); document.getElementById('elsewhere').append(field); field.click()",
  ]) {
    await open(coverDialog(click));
    const refused = reports.length;
    await assert.rejects(act(await approved("Upload single photo", banner)), /changed/);
    assert.deepEqual(reports.slice(refused), ["chrome bot=jobs stage=dispatch outcome=picker-changed-place"]);
    assert.equal(await page.locator("input").evaluate((el) => (el as HTMLInputElement).files?.length), 0);
  }
  await open(picker("Add an image"));
  const swappedButton = await approved("Add an image", banner);
  await page
    .locator("button")
    .first()
    .evaluate((el) => el.replaceWith(el.cloneNode(true)));
  await assert.rejects(act(swappedButton), /changed/);
  await open(picker("Add an image"));
  const pickerCard = await approved("Add an image", banner);
  await page.locator("input").evaluate((el) => el.replaceWith(el.cloneNode()));
  await assert.rejects(act(pickerCard), /changed/);
  await open(picker("Add an image").replace("<output", "<input hidden type=file><output"));
  await assert.rejects(ask("Add an image", banner), /more than one|does not match/);
  await open(picker("Upload from computer").replace("image/*", "video/*"));
  await assert.rejects(ask("Upload from computer", banner), /does not accept/);
  await open(picker("Add an image").replace("type=button", "type=submit"));
  await assert.rejects(ask("Add an image", banner));
  await open(
    picker("Add an image").replace("document.querySelector('input').click()", "document.forms[1].other.click()") +
      "<form><input type=file hidden name=other></form>",
  );
  await assert.rejects(act(await approved("Add an image", banner)), /changed/);
  assert.equal(await page.locator("input[name=other]").evaluate((el) => (el as HTMLInputElement).files?.length), 0);
  assert.equal(media.length, before);
  console.log(
    "ok: upload buttons opened the reviewed picker, also a hidden one the site put on the page body outside the dialog, while changed, ambiguous, submit, incompatible, visible and other-form targets were blocked",
  );
  const picture = await app.saveFile(botId, "portrait.png", Uint8Array.from(png).buffer);
  assert.ok(picture);
  send({ type: "chat.send", botId, text: "Use this picture", attachments: [picture] });
  await waitForManager();
  const image = JSON.parse(await tool("browser_attachments", {}))[0].id;
  await open(`<form method=post enctype="multipart/form-data" action="/picture">
    <input type=file name=photo accept="image/*">
    <button>Save</button></form>
    <script>document.forms[0].onsubmit=e=>{e.preventDefault();fetch('/picture',{method:'POST',body:e.target.photo.files[0]});alert('Saving')}</script>`);
  await act(await approved("photo", image, "select", "form"));
  const save = await approved("Save", image, "submit", "form");
  const prompt = page.waitForEvent("dialog");
  const pending = tool("perform_screen_approval", { approval_id: save }, botId, interrupted.signal);
  await assert.rejects(pending, /may have happened/);
  await (await prompt).dismiss();
  assert.match(await status(save), /may have happened/);
  await assert.rejects(act(save), /may have happened/);
  await assert.rejects(ask("Save", image, "submit", "form"), /does not match/);
  assert.match(
    await tool("request_approval", {
      action: "submit",
      title: "Save the picture?",
      confirm: "Save",
      details: [],
      screen_action: { kind: "tab", origin, control: "Save" },
    }),
    /^Approval requested\./,
  );
  assert.ok(newestRows().some(([label]) => label === "File"));
  declineNewest();
  assert.deepEqual(pictures, [png]);
  console.log(
    "ok: interrupted image submission stayed uncertain, status and retries sent no second request, and a plain Save on the form that still holds the file showed that file on his card",
  );
  await browser.close();
} finally {
  await app.close();
  await rm(home, { recursive: true, force: true });
}

process.exit(0);
