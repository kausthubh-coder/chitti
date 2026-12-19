import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { reviewTab, screenApprovalTool } from "./screenApproval.ts";

const origin = "https://www.profile.example.test";
const botId = "jobs";
const handOver = (why: string) => `Chitti cannot verify this page: ${why}. Use need_you to hand over the final action.`;
const editForm = `<form><textarea name="about">Engineer and designer</textarea><button type="button">Save</button></form>`;
const hiddenPreloadFrame = `<div><iframe src="${origin}/preload/" tabindex="-1" style="opacity: 0; z-index: -1; width: 100vw; height: 100vh; position: absolute; top: 0px;"></iframe></div>`;

const log = openEventLog(":memory:");
const leases = createLeases(log);
log.commit(crypto.randomUUID(), (state) =>
  decide(state, { type: "bot.create", id: botId, about: "", apps: [] }, Date.now(), () => crypto.randomUUID()),
);
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function review(
  body: string,
  options: {
    origin?: string;
    prepare?: (page: Page) => Promise<void>;
    exercise?: (page: Page, chrome: ChittiChrome) => Promise<string>;
  } = {},
) {
  const pageOrigin = options.origin ?? origin;
  const page: Page = await browser.newPage({ viewport: { width: 1280, height: 713 } });
  try {
    await page.route(`${pageOrigin}/**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: route.request().url().endsWith("/preload/") ? "<p>preload</p>" : `<!doctype html><body>${body}</body>`,
      }),
    );
    await page.goto(`${pageOrigin}/in/someone/edit/about/`);
    await page.waitForLoadState("load");
    await options.prepare?.(page);
    const session = await page.context().newCDPSession(page);
    const target = { id: "profile", url: page.url() };
    const chrome = {
      pages: async () => [target],
      activePage: async () => target,
      connect: async () => ({
        send: (method: "Runtime.evaluate", params: Parameters<typeof session.send<"Runtime.evaluate">>[1]) =>
          session.send(method, params),
        close() {},
      }),
    } as unknown as ChittiChrome;
    if (options.exercise) return await options.exercise(page, chrome);
    return await reviewTab(
      leases,
      async () => chrome,
      botId,
      { kind: "tab", origin: pageOrigin, control: "Save" },
      new AbortController().signal,
      ["About: Engineer and designer"],
    ).then(
      (digest) => digest,
      (error: Error) => error.message,
    );
  } finally {
    await page.close();
  }
}

async function approveSave(page: Page, chrome: ChittiChrome, mutate?: (page: Page) => Promise<void>) {
  const cards = createCards(log, () => crypto.randomUUID(), undefined, {
    leaving: async () => null,
    review: (...args) => reviewTab(leases, async () => chrome, ...args),
  });
  const request = cards.tools.find((tool) => tool.name === "request_approval")!;
  const perform = screenApprovalTool(log, leases, async () => chrome);
  const ctx = { botId, signal: new AbortController().signal };
  await request.run(
    request.input.parse({
      action: "submit",
      title: "Save profile?",
      confirm: "Save",
      details: [
        { label: "Link", value: "https://example.test/" },
        { label: "Title", value: "Project" },
      ],
      screen_action: { kind: "tab", origin, control: "Save" },
    }),
    ctx,
  );
  const itemId = Object.values(log.state().cards).at(-1)!.id;
  const click = () => perform.run({ approval_id: itemId }, ctx);
  await assert.rejects(click(), /needs your approval/);
  log.commit(crypto.randomUUID(), (state) =>
    decide(state, { type: "card.answer", botId, itemId, answer: { type: "approve" } }, Date.now(), () =>
      crypto.randomUUID(),
    ),
  );
  if (mutate) {
    await mutate(page);
    await assert.rejects(click(), /details changed after approval/);
  } else {
    assert.match(await click(), /Clicked "Save"/);
    await assert.rejects(click(), /already used/);
  }
  return (await page.locator("output").textContent()) ?? "";
}

try {
  assert.match(await review(`${hiddenPreloadFrame}${editForm}`), /^[0-9a-f]{64}$/);
  console.log("ok: a transparent preload frame behind the page does not block the Save review");

  assert.match(
    await review(`<div style="opacity: 0"><iframe src="${origin}/preload/"></iframe></div>${editForm}`),
    /^[0-9a-f]{64}$/,
  );
  console.log("ok: a frame inside a transparent wrapper does not block the Save review");

  assert.equal(
    await review(`<iframe src="${origin}/preload/" style="width: 400px; height: 300px"></iframe>${editForm}`),
    handOver("it shows an embedded frame Chitti cannot read"),
  );
  console.log("ok: a frame he can see blocks the Save review and says it was a frame");

  assert.equal(
    await review(`<canvas width="200" height="100"></canvas>${editForm}`),
    handOver("it shows a canvas Chitti cannot read"),
  );
  console.log("ok: a canvas he can see blocks the Save review and says it was a canvas");

  const passwordRefusal = await review(
    `<form><input type="password" name="pw" value="hunter2-secret"><button type="button">Save</button></form>`,
  );
  assert.equal(passwordRefusal, handOver("it has a password or one-time code field"));
  assert.doesNotMatch(passwordRefusal, /hunter2/);
  console.log("ok: a password field blocks the review without putting its value in the reason");

  assert.equal(
    await review(`<form><input name="code" autocomplete="one-time-code" value="482913"><button>Save</button></form>`),
    handOver("it has a password or one-time code field"),
  );
  console.log("ok: a one-time code field blocks the review as a sensitive field");

  assert.equal(
    await review(`<form><input type="file" name="resume"><button type="button">Save</button></form>`, {
      prepare: (page) =>
        page.setInputFiles("input[type=file]", {
          name: "resume.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.4"),
        }),
    }),
    handOver("it has a file chosen for upload"),
  );
  console.log("ok: a chosen upload blocks the review and says a file is attached");

  assert.equal(
    await review(
      `<form action="https://collector.example.test/save" method="post"><textarea name="about">Engineer and designer</textarea><button>Save</button></form>`,
    ),
    handOver("the control sends the form to a different site than the approval's origin"),
  );
  console.log("ok: a form posting to another site blocks the review and names the cause");

  assert.equal(
    await review(`${editForm}<button type="button">Save</button>`),
    handOver('more than one visible control is labeled exactly "Save"'),
  );
  console.log("ok: two Save buttons block the review as ambiguous");

  assert.equal(
    await review(
      `<form><textarea name="about">Engineer and designer</textarea><button type="button">Save changes</button></form>`,
    ),
    'No visible, enabled control is labeled exactly "Save". Read the control\'s label on the screen and ask again with that exact text.',
  );
  console.log("ok: a missing Save button tells the worker to read the exact label");

  assert.equal(
    await review(`<form><textarea name="about">Founder</textarea><button type="button">Save</button></form>`),
    "A visible field differs from the card. Review the page and put each exact value in its own detail. Use need_you if the values are sensitive.",
  );
  console.log("ok: a field the card does not show still asks for each exact value");

  assert.equal(
    await review(editForm, { origin: "http://www.profile.example.test" }),
    handOver("it is not a secure HTTPS page"),
  );
  console.log("ok: a plain HTTP page blocks the review and says it is not secure");

  const frame = `<iframe style="position:absolute;top:2028px" src="${origin}/preload/"></iframe>`;
  const background = "<select><option>Other</option></select>";
  const dialog = `<dialog><textarea>Engineer and designer</textarea><button type="button">Save</button></dialog>`;
  const prepare = async (page: Page) => {
    await page.locator("dialog").evaluate((node) => (node as HTMLDialogElement).showModal());
  };
  assert.match(await review(frame + background + dialog, { prepare }), /^[0-9a-f]{64}$/);
  console.log("ok: a native modal can be reviewed above an unrelated select and a frame below the viewport");
  assert.equal(
    await review(dialog.replace("</dialog>", "<input value='Extra'></dialog>"), { prepare }),
    "A visible field differs from the card. Review the page and put each exact value in its own detail. Use need_you if the values are sensitive.",
  );
  assert.equal(
    await review(dialog.replace("</dialog>", `${frame}</dialog>`), { prepare }),
    handOver("it shows an embedded frame Chitti cannot read"),
  );
  assert.equal(
    await review(dialog.replace("</dialog>", `${frame.replace("2028px", "10px")}</dialog>`), { prepare }),
    handOver("it shows an embedded frame Chitti cannot read"),
  );
  assert.equal(await review(frame + editForm), handOver("it shows an embedded frame Chitti cannot read"));
  assert.equal(
    await review(frame + dialog.replace("<dialog>", "<dialog open>")),
    handOver("it shows an embedded frame Chitti cannot read"),
  );
  assert.equal(
    await review(`<input form="edit" value="Extra"><dialog><form id="edit"><button>Save</button></form></dialog>`, {
      prepare,
    }),
    "A visible field differs from the card. Review the page and put each exact value in its own detail. Use need_you if the values are sensitive.",
  );
  assert.equal(
    await review(dialog, {
      prepare: async (page) => {
        await prepare(page);
        await page.addStyleTag({ content: "dialog::after {content:''; position:fixed; inset:0; z-index:10;}" });
      },
    }),
    'No visible, enabled control is labeled exactly "Save". Read the control\'s label on the screen and ask again with that exact text.',
  );
  console.log("ok: extra dialog fields and unreadable content in scope still block Save");
  const ad = '<iframe style="position:absolute;left:893px;top:385px;width:300px;height:250px" srcdoc="ad"></iframe>';
  assert.match(await review(ad + background + dialog, { prepare }), /^[0-9a-f]{64}$/);
  console.log("ok: an inert ad behind a native modal does not block approval");
  assert.equal(
    await review(ad + dialog.replace("Engineer and designer", "Other description"), { prepare }),
    "The dialog has a text area missing from the card. Put its full public text in a separate detail, even if it appears inside a longer preview, then request approval again. Use need_you if it is sensitive.",
  );
  assert.equal(
    await review(ad + dialog.replace("<dialog>", '<dialog open aria-modal="true">')),
    handOver("it shows an embedded frame Chitti cannot read"),
  );
  const media =
    frame +
    background +
    `<dialog><input value="https://example.test/"><input id="title" value="Project"><textarea></textarea><button type="button" onclick="document.querySelector('output').textContent+='saved'">Save</button><output></output></dialog>`;
  assert.equal(await review(media, { prepare, exercise: approveSave }), "saved");
  assert.equal(
    await review(media, {
      prepare,
      exercise: (page, chrome) => approveSave(page, chrome, (p) => p.fill("#title", "Different")),
    }),
    "",
  );
  assert.equal(
    await review(media, {
      prepare,
      exercise: (page, chrome) =>
        approveSave(page, chrome, (p) =>
          p.locator("dialog").evaluate((node) => node.append(document.querySelector("select")!)),
        ),
    }),
    "",
  );
  console.log("ok: approved Save clicked once, and changes to the title or dialog fields prevented the click");
} finally {
  await browser.close();
  log.close();
}
