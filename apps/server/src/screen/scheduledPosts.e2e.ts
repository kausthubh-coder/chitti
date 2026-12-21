import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { chromium, type Page } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";

const home = await mkdtemp(join(tmpdir(), "chitti-posts-"));
const botId = "jobs";
const linkedin = "https://www.linkedin.com";
const app = createChitti({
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
async function tool(name: string, args: object) {
  const { url, token } = app.gateway.endpoint(botId, "worker");
  const response = await app.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const { result } = await response.json();
  const text: string = result.content[0].text;
  if (result.isError) throw new Error(text);
  return text;
}
const act = (approval_id: string) => tool("perform_screen_approval", { approval_id });
const visual = async (action: object, frame?: string) => JSON.parse(await tool("browser_computer", { action, frame }));
const cards = () => Object.values(app.log.state().cards);
const answeredByHim = () => cards().filter((card) => card.close?.by === "you").length;

const composer = (
  number: number,
  text: string,
  round: string,
) => `<!doctype html><title>Draft ${number} round ${round}</title><body>
<div class=application-outlet>
  <div class=artdeco-modal-overlay>
    <div id=share role=dialog aria-modal=true aria-labelledby=share-header class="artdeco-modal share-box">
      <div class=artdeco-modal__header><h2 id=share-header>Create a post</h2></div>
      <div class=artdeco-modal__content>
        <div role=textbox contenteditable=true aria-multiline=true aria-label="Text editor for creating content"><p id=words></p></div>
        <img hidden id=preview alt="" width=200 height=120>
        <div role=status aria-live=polite></div>
      </div>
      <div class=share-box__footer>
        <button type=button id=photo aria-label="Add a photo"><svg width=24 height=24></svg></button>
        <input hidden type=file accept="image/*">
        <button type=button id=clock aria-label="Schedule post"><svg width=24 height=24></svg></button>
        <p id=at></p>
        <button type=button id=post class=artdeco-button--primary><span class=artdeco-button__text>Post</span></button>
      </div>
    </div>
  </div>
  <div hidden class=artdeco-modal-layer><button type=button><span>Confirm</span></button></div>
</div>
<div id=interop-outlet></div>
<script>
  const share = document.getElementById("share");
  const editor = share.querySelector("[role=textbox]");
  const field = share.querySelector("input[type=file]");
  const status = share.querySelector("[role=status]");
  const post = document.getElementById("post");
  const outlet = document.getElementById("interop-outlet").attachShadow({ mode: "open" });
  document.getElementById("words").textContent = ${JSON.stringify(text)};
  let scheduled = "";
  document.getElementById("photo").onclick = () => field.click();
  field.onchange = async () => {
    status.textContent = "Uploading";
    const response = await fetch("/media", { method: "POST", body: field.files[0] });
    status.textContent = response.ok ? "Upload complete" : "Upload failed";
    const preview = document.getElementById("preview");
    preview.src = URL.createObjectURL(field.files[0]);
    preview.hidden = false;
  };
  document.getElementById("clock").onclick = () => {
    share.setAttribute("aria-hidden", "true");
    outlet.innerHTML = '<div class=artdeco-modal-overlay><div role=dialog aria-modal=true aria-labelledby=schedule-header class=artdeco-modal>' +
      '<div class=artdeco-modal__header><h2 id=schedule-header>Schedule post</h2></div>' +
      '<div class=artdeco-modal__content><label for=date>Date</label><input id=date required>' +
      '<label for=time>Time</label><select id=time required><option value="">Select</option><option>9:30 AM</option><option>11:00 AM</option></select>' +
      '<p>Kolkata, India (GMT+5:30) based on your location</p></div>' +
      '<div class=artdeco-modal__actionbar><button type=button id=back>Back</button>' +
      '<button type=button id=confirm class=artdeco-button--primary><span class=artdeco-button__text>Confirm</span></button></div></div></div>';
    outlet.getElementById("date").focus();
    outlet.getElementById("confirm").onclick = () => {
      const day = new Date(outlet.getElementById("date").value + " 12:00");
      scheduled = day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + ", " + outlet.getElementById("time").value;
      outlet.innerHTML = "";
      share.removeAttribute("aria-hidden");
      document.getElementById("at").textContent = "Scheduled for " + scheduled;
      post.querySelector("span").textContent = "Schedule";
      editor.focus();
    };
  };
  post.onclick = () => {
    fetch("/schedule", { method: "POST", body: JSON.stringify({ post: ${number}, text: editor.innerText, at: scheduled }) });
    share.closest(".artdeco-modal-overlay").remove();
  };
  editor.focus();
</script>`;

const videoComposer = `<!doctype html><title>Video draft</title><body>
<div id=share role=dialog aria-modal=true aria-labelledby=share-header class=artdeco-modal>
  <h2 id=share-header>Create a post</h2>
  <div role=textbox contenteditable=true aria-label="Text editor for creating content"><p>A minute of Jaal rendering.</p></div>
  <button type=button id=media aria-label="Add a video"><svg width=24 height=24></svg></button>
  <button type=button id=post>Post</button>
</div>
<div id=layer></div>
<script>
  const share = document.getElementById("share");
  const layer = document.getElementById("layer");
  document.getElementById("media").onclick = () => {
    share.style.display = "none";
    layer.innerHTML = '<div id=editor role=dialog aria-modal=true aria-labelledby=editor-header class=artdeco-modal><h2 id=editor-header>Editor</h2><p>Select files to begin</p><button type=button id=pick disabled>Loading</button></div>';
    const editor = document.getElementById("editor");
    const field = document.createElement("input");
    field.type = "file";
    field.accept = "image/*,video/*";
    field.style.display = "none";
    field.onchange = async () => {
      const chosen = field.files[0];
      field.remove();
      editor.innerHTML = '<h2 id=editor-header>Editor</h2><div role=progressbar aria-label="Uploading video" aria-valuenow=10 aria-valuemin=0 aria-valuemax=100 style="display:block;width:240px;height:4px;background:#0a66c2"></div><div class=preview></div><button type=button id=back>Back</button><button type=button id=next>Next</button>';
      document.getElementById("next").focus();
      document.getElementById("next").onclick = () => { layer.innerHTML = ""; share.style.display = ""; };
      const response = await fetch("/video", { method: "POST", body: chosen });
      if (!response.ok) return;
      editor.querySelector("[role=progressbar]").remove();
      const video = document.createElement("video");
      video.muted = true;
      video.width = 320;
      video.height = 180;
      video.src = URL.createObjectURL(chosen);
      editor.querySelector(".preview").append(video);
      document.getElementById("next").focus();
    };
    document.body.append(field);
    field.click();
  };
  share.querySelector("[role=textbox]").focus();
</script>`;

try {
  send({ type: "bot.create", id: botId, about: "", apps: [] });
  const access = app.log.state().bots[botId]!.bot.screenAccess ?? { browser: true, mac: true, downloads: "allow" };
  send({ type: "bot.update", botId, patch: { screenAccess: { ...access, forms: "allow" } } });
  const chrome = await app.browsers.chromeFor(botId);
  const browser = await chromium.connectOverCDP(chrome.endpoint, { noDefaults: true });
  const context = browser.contexts()[0]!;
  const folder = join(home, "bots", botId, "files/posts");
  await mkdir(folder, { recursive: true });
  const blank = context.pages()[0]!;
  await blank.setContent("<p>image</p>");
  const paths: string[] = [];
  for (const number of [1, 2, 3]) {
    await blank.setContent(`<h1 style="color:hsl(${number * 90} 70% 40%)">Post ${number}</h1>`);
    await writeFile(join(folder, `post${number}.png`), await blank.screenshot());
    paths.push(`files/posts/post${number}.png`);
  }
  const images: { id: string; name: string }[] = JSON.parse(await tool("browser_attachments", { paths }));
  assert.equal(images.length, 3);
  const texts = [
    "Post one: I built a browser that runs at 300 FPS, and here is what broke on the way.",
    "Post two: Kriyan grew from a weekend sketch into a tool my friends use every day.",
    "Post three: the Jaal bake-off, where four engines raced on the same page.",
  ];
  const days = [
    ["12/22/2026", "11:00 AM", "Tue, Dec 22, 11:00 AM"],
    ["12/23/2026", "11:00 AM", "Wed, Dec 23, 11:00 AM"],
    ["12/24/2026", "9:30 AM", "Thu, Dec 24, 9:30 AM"],
  ] as const;
  const schedules: { post: number; text: string; at: string }[] = [];
  const uploads: Buffer[] = [];
  const videos: Buffer[] = [];
  let finishVideo = () => {};
  const videoDone = new Promise<void>((resolve) => {
    finishVideo = resolve;
  });
  await context.route(`${linkedin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/media") {
      uploads.push(request.postDataBuffer()!);
      return route.fulfill({ status: 200 });
    }
    if (url.pathname === "/video") {
      videos.push(request.postDataBuffer()!);
      await videoDone;
      return route.fulfill({ status: 200 });
    }
    if (url.pathname === "/schedule") {
      schedules.push(JSON.parse(request.postData() ?? "{}"));
      return route.fulfill({ status: 200 });
    }
    if (url.pathname === "/video-post")
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: videoComposer });
    const number = Number(url.searchParams.get("draft"));
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: composer(number, texts[number - 1]!, url.searchParams.get("round") ?? ""),
    });
  });

  const scheduledCount = async (count: number) => {
    const deadline = Date.now() + 3000;
    while (schedules.length < count && Date.now() < deadline) await Bun.sleep(10);
    await Bun.sleep(100);
    assert.equal(schedules.length, count);
  };
  const tabIdOf = async (page: Page) => {
    const tabs: { tabId: string; title: string }[] = await visual({ type: "tabs" });
    const title = await page.title();
    const tab = tabs.find((entry) => entry.title === title);
    assert.ok(tab, JSON.stringify(tabs));
    return tab.tabId;
  };
  const allowedId = (reply: string) => {
    const id = reply.match(/^Allowed by his Forms setting.* approval_id (\S+) once\./)?.[1];
    assert.ok(id, reply);
    return id;
  };
  const stage = async (round: number) => {
    const staged: { page: Page; tabId: string }[] = [];
    for (const number of [1, 2, 3]) {
      const page = await context.newPage();
      await page.goto(`${linkedin}/feed/?draft=${number}&round=${round}`);
      await page.locator("#photo").waitFor();
      const tabId = await tabIdOf(page);
      await visual({ type: "look", tabId });
      const attach = await tool("request_approval", {
        action: "submit",
        title: "Add the image?",
        confirm: "Add",
        details: [],
        screen_action: {
          kind: "tab",
          tabId,
          origin: linkedin,
          control: "Add a photo",
          file: { id: images[number - 1]!.id, step: "select", transfer: "immediate" },
        },
      });
      assert.match(await act(allowedId(attach)), /completion|progress|unverified/);
      await page.getByText("Upload complete").waitFor({ timeout: 3000 });
      let view = await visual({ type: "look", tabId });
      const clock = view.controls.find((control: { name: string }) => control.name === "Schedule post");
      assert.ok(clock && !clock.review, JSON.stringify(clock));
      await visual({ type: "click", ref: clock.ref }, view.frame);
      view = await visual({ type: "look", tabId });
      const ref = (name: string) => view.controls.find((control: { name: string }) => control.name === name)?.ref;
      const [date, time] = days[number - 1]!;
      view = await visual(
        {
          type: "form",
          fields: [
            { type: "fill", ref: ref("Date"), text: date },
            { type: "select", ref: ref("Time"), option: time },
          ],
        },
        view.frame,
      );
      view = await visual({ type: "look", tabId });
      const confirm = view.controls.find((control: { name: string }) => control.name === "Confirm");
      assert.ok(confirm && !confirm.review, JSON.stringify(confirm));
      await visual({ type: "click", ref: confirm.ref }, view.frame);
      await page.getByText(`Scheduled for ${days[number - 1]![2]}`).waitFor({ timeout: 3000 });
      staged.push({ page, tabId });
    }
    return staged;
  };
  const askBatch = (staged: { tabId: string }[], when = days.map((day) => day[2] as string)) =>
    tool("request_approval", {
      action: "send",
      title: "Schedule these posts?",
      confirm: "Schedule",
      details: [],
      screen_action: { kind: "tab", origin: linkedin, control: "Schedule" },
      scheduled_posts: staged.map(({ tabId }, index) => ({
        tab_id: tabId,
        file_id: images[index]!.id,
        when: when[index],
      })),
    });

  const tapsBefore = answeredByHim();
  const cardsBefore = cards().length;
  const first = await stage(1);
  assert.equal(answeredByHim(), tapsBefore);
  assert.ok(
    cards()
      .slice(cardsBefore)
      .every((card) => card.close?.by === "chitti"),
  );
  assert.equal(uploads.length, 3);
  console.log(
    "ok: Jobs staged three posts in their own tabs, attached each image and clicked Confirm on a second Schedule post layer in a shadow root, next to a hidden Confirm and with the image attached, with no card for him",
  );

  await assert.rejects(askBatch(first, ["Fri, Dec 25, 8:00 AM", days[1][2], days[2][2]]), /Post 1: .*scheduled time/);
  await assert.rejects(
    tool("request_approval", {
      action: "submit",
      title: "Schedule?",
      confirm: "Schedule",
      details: [{ label: "Text", value: texts[0]! }],
      screen_action: { kind: "tab", origin: linkedin, control: "Schedule" },
      scheduled_posts: first.map(({ tabId }, index) => ({
        tab_id: tabId,
        file_id: images[index]!.id,
        when: days[index]![2],
      })),
    }),
    /only for staged posts/,
  );
  assert.equal(cards().length, cardsBefore + 3);
  assert.match(await askBatch(first), /^Approval requested\./);
  const batch = cards().at(-1)!;
  assert.equal(cards().length, cardsBefore + 4);
  const batchCard = batch.card;
  if (batchCard.type !== "approval") throw new Error(batchCard.type);
  assert.equal(batchCard.title, "Schedule these 3 posts?");
  assert.equal(batchCard.confirm, "Schedule 3 posts");
  assert.equal(batchCard.reviewInChat, true);
  assert.equal(batchCard.stagedPosts?.length, 3);
  for (const [index, image] of images.entries()) {
    const number = index + 1;
    const row = (label: string): string | undefined =>
      batchCard.rows.find(([key]) => key === `${label} ${number}`)?.[1];
    assert.equal(row("Post"), days[index]![2]);
    assert.equal(row("Text"), texts[index]);
    assert.match(row("Image") ?? "", new RegExp(`^${image.name} · SHA-256 [0-9a-f]{16}$`));
  }
  await assert.rejects(act(batch.id), /needs your approval/);
  assert.equal(schedules.length, 0);
  send({ type: "card.answer", itemId: batch.id, botId, answer: { type: "approve" } });
  const receipt = await act(batch.id);
  assert.match(receipt, /^Clicked Schedule on 3 of 3 posts/);
  await scheduledCount(3);
  assert.deepEqual(
    schedules.map(({ post, at }) => [post, at]),
    [
      [1, days[0][2]],
      [2, days[1][2]],
      [3, days[2][2]],
    ],
  );
  assert.deepEqual(
    schedules.map(({ text }) => text.trim()),
    texts,
  );
  await assert.rejects(act(batch.id), /already used/);
  assert.equal(schedules.length, 3);
  assert.equal(answeredByHim(), tapsBefore + 1);
  for (const { page } of first) await page.close();
  console.log("ok: one card covered three staged posts, one approve clicked Schedule once on each tab");

  const second = await stage(2);
  assert.match(await askBatch(second), /^Approval requested\./);
  const again = cards().at(-1)!;
  send({ type: "card.answer", itemId: again.id, botId, answer: { type: "approve" } });
  await second[1]!.page.locator("#words").evaluate((node) => {
    node.textContent = "Post two, edited after he looked.";
  });
  const partial = await act(again.id);
  assert.match(partial, /^Clicked Schedule on 2 of 3 posts/);
  assert.match(partial, /Stopped post 2:/);
  await scheduledCount(5);
  assert.deepEqual(
    schedules.slice(3).map(({ post }) => post),
    [1, 3],
  );
  assert.equal(await second[1]!.page.locator("#share").isVisible(), true);
  await assert.rejects(act(again.id), /already used/);
  assert.equal(schedules.length, 5);
  assert.equal(answeredByHim(), tapsBefore + 2);
  console.log("ok: a post edited after his review was stopped while the other two staged posts were scheduled");

  const third = await stage(3);
  assert.match(await askBatch(third), /^Approval requested\./);
  const stale = cards().at(-1)!;
  send({ type: "card.answer", itemId: stale.id, botId, answer: { type: "approve" } });
  for (const { page } of third) await page.locator("#words").evaluate((node) => node.append(" Changed."));
  await assert.rejects(act(stale.id), /changed/);
  await scheduledCount(5);
  console.log("ok: when every staged post changed after his review, no Schedule was clicked");
  const clip = Bun.spawnSync([
    "ffmpeg",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=25",
    "-t",
    "1",
    "-c:v",
    "libvpx",
    "-f",
    "webm",
    "pipe:1",
  ]).stdout;
  assert.ok(clip.length > 0);
  await writeFile(join(folder, "jaal.webm"), clip);
  const [movie] = JSON.parse(await tool("browser_attachments", { paths: ["files/posts/jaal.webm"] }));
  const videoTab = await context.newPage();
  await videoTab.goto(`${linkedin}/video-post`);
  const videoTabId = await tabIdOf(videoTab);
  await visual({ type: "look", tabId: videoTabId });
  const videoStep = (control: string, step: string) =>
    tool("request_approval", {
      action: "submit",
      title: `${control}?`,
      confirm: control,
      details: [],
      screen_action: {
        kind: "tab",
        tabId: videoTabId,
        origin: linkedin,
        control,
        file: { id: movie.id, step, transfer: "immediate" },
      },
    });
  const videoTaps = answeredByHim();
  assert.match(await act(allowedId(await videoStep("Add a video", "select"))), /in progress/);
  await videoTab.getByRole("progressbar").waitFor({ timeout: 3000 });
  await assert.rejects(videoStep("Next", "confirm"), /in progress/);
  finishVideo();
  await videoTab.waitForFunction(() => (document.querySelector("video")?.duration ?? 0) > 0, undefined, {
    timeout: 5000,
  });
  assert.match(await act(allowedId(await videoStep("Next", "confirm"))), /Clicked "Next"/);
  await videoTab.locator("#share").waitFor({ state: "visible", timeout: 3000 });
  assert.equal(videos.length, 1);
  assert.deepEqual(videos[0], clip);
  assert.equal(answeredByHim(), videoTaps);
  console.log(
    "ok: Next in a video editor waited while the upload showed progress, then went through once the preview video had a duration, with no card for him",
  );
  await browser.close();
} finally {
  await app.close();
  await rm(home, { recursive: true, force: true });
}

process.exit(0);
