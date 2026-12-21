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
    shown?: string[];
    trusted?: boolean;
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
    for (const widgetHost of ["www.recaptcha.net", "recaptcha.example.test"])
      await page.route(`https://${widgetHost}/**`, (route) =>
        route.fulfill({ contentType: "text/html", body: "<p>widget</p>" }),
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
      options.shown ?? ["About: Engineer and designer"],
      undefined,
      options.trusted,
    ).then(
      ({ review }) => review,
      (error: Error) => error.message,
    );
  } finally {
    await page.close();
  }
}

async function approveSave(
  page: Page,
  chrome: ChittiChrome,
  mutate?: (page: Page) => Promise<void>,
  details = [
    { label: "Link", value: "https://example.test/" },
    { label: "Title", value: "Project" },
  ],
  incidentalChange?: (page: Page) => Promise<void>,
) {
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
      details,
      screen_action: { kind: "tab", origin, control: "Save" },
    }),
    ctx,
  );
  const { id: itemId, card } = Object.values(log.state().cards).at(-1)!;
  assert.equal(card.type, "approval");
  assert.deepEqual(card.rows, [
    ...details.map(({ label, value }) => [label, value]),
    ["Origin", origin],
    ["Control", "Save"],
  ]);
  const click = () => perform.run({ approval_id: itemId }, ctx);
  await assert.rejects(click(), /needs your approval/);
  log.commit(crypto.randomUUID(), (state) =>
    decide(state, { type: "card.answer", botId, itemId, answer: { type: "approve" } }, Date.now(), () =>
      crypto.randomUUID(),
    ),
  );
  await incidentalChange?.(page);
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

  const captchaBadge = (size: string, host = "www.recaptcha.net", page = "anchor") =>
    `<div style="position:fixed;right:-186px;bottom:14px"><iframe title="reCAPTCHA" src="https://${host}/recaptcha/enterprise/${page}?ar=1&size=${size}" style="width:256px;height:60px"></iframe></div>`;
  const linkedinButton = (size = "width:188px;height:32px", wrapper = "IN-widget") =>
    `<span class="${wrapper}"><iframe title="LinkedIn Embedded Content" src="about:blank" style="${size}"></iframe></span>`;
  assert.match(await review(`${linkedinButton()}${editForm}${captchaBadge("invisible")}`), /^[0-9a-f]{64}$/);
  for (const stillBlocks of [
    captchaBadge("normal"),
    captchaBadge("invisible", "www.recaptcha.net", "bframe"),
    captchaBadge("invisible", "recaptcha.example.test"),
    linkedinButton("width:400px;height:300px"),
    linkedinButton("width:188px;height:32px", "widget"),
  ])
    assert.equal(await review(stillBlocks + editForm), handOver("it shows an embedded frame Chitti cannot read"));
  const chatWidget = `<iframe src="${origin}/preload/" style="width: 400px; height: 300px"></iframe>`;
  const framedForm = editForm.replace("<button", `${chatWidget}<button`);
  assert.match(await review(chatWidget + editForm, { trusted: true }), /^[0-9a-f]{64}$/);
  assert.match(
    await review(`<canvas width="200" height="100"></canvas>${editForm}`, { trusted: true }),
    /^[0-9a-f]{64}$/,
  );
  assert.equal(await review(framedForm, { trusted: true }), handOver("it shows an embedded frame Chitti cannot read"));
  assert.equal(
    await review(`${chatWidget}<textarea>Engineer and designer</textarea><div role="button" tabindex="0">Save</div>`, {
      trusted: true,
    }),
    handOver("it shows an embedded frame Chitti cannot read"),
  );
  console.log(
    "ok: for a bot he lets submit forms, a frame or canvas outside the form does not block, while one inside the form or on a page with no form still does",
  );
  console.log(
    "ok: a job board's invisible reCAPTCHA badge and LinkedIn button do not block the review, while a captcha to tick, an open challenge, a look-alike host and a large or unwrapped frame still do",
  );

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
  assert.match(
    await review(`<form><input type=file></form>${editForm}`, {
      prepare: (page) =>
        page.setInputFiles("input", {
          name: "unrelated.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("demo"),
        }),
    }),
    /^[0-9a-f]{64}$/,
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
  for (const distraction of ["blank", "same-site"]) {
    assert.equal(
      await review(media, {
        prepare,
        exercise: async (page, chrome) => {
          const [target] = await chrome.pages();
          const blank = { ...target!, id: "startup", url: "about:blank" };
          const other = { ...target!, id: "other" };
          let reads = 0;
          const competing = {
            ...chrome,
            pages: async () => {
              reads++;
              return distraction === "blank" || reads === 1 ? [blank, target!] : [other, target!, blank];
            },
            activePage: async (pages) => pages[0] ?? null,
            connect: async (selected, ...args) => {
              assert.equal(selected.id, target!.id);
              return chrome.connect(selected, ...args);
            },
          } satisfies ChittiChrome;
          return approveSave(page, competing);
        },
      }),
      "saved",
    );
  }
  console.log("ok: Save stays on the reviewed tab beside a blank window or a second tab on the same site");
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

  const editor = `<div role="textbox" aria-label="About" contenteditable="true"><p>Engineer and <strong>designer</strong></p><p>Building <a href="/projects">tools</a></p></div>`;
  const profile = `<dialog><h2>Edit profile</h2><form><input value="Project">${editor}
    <button type="button" aria-labelledby="save" aria-label="Old name" onclick="document.querySelector('output').textContent+='saved'">
      <span id="save">Save<span hidden> changes</span></span>
    </button></form><output></output></dialog>`;
  const details = [
    { label: "Title", value: "Project" },
    { label: "About", value: "Engineer and designer\nBuilding tools" },
    { label: "Portfolio", value: `${origin}/projects` },
  ];
  const shown = details.map(({ value }) => value);
  const behind = `${ad}${background}<button onclick="document.querySelector('output').textContent+='wrong'">Save</button><button>Save</button>`;
  const openProfile = async (page: Page) => {
    await prepare(page);
    assert.equal(await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).count(), 1);
  };
  assert.equal(
    await review(behind + profile, {
      prepare: openProfile,
      exercise: (page, chrome) => approveSave(page, chrome, undefined, details),
    }),
    "saved",
  );
  assert.match(await review(behind + dialog, { prepare }), /^[0-9a-f]{64}$/);
  assert.equal(
    await review(behind + dialog.replace("Save", "Cancel"), { prepare }),
    'No visible, enabled control is labeled exactly "Save". Read the control\'s label on the screen and ask again with that exact text.',
  );
  assert.equal(
    await review(behind + dialog.replace("</dialog>", "<button>Save</button></dialog>"), { prepare }),
    handOver('more than one visible control is labeled exactly "Save"'),
  );
  assert.match(
    await review(behind + dialog.replace("Save", "Save<span hidden> draft</span>"), { prepare }),
    /^[0-9a-f]{64}$/,
  );
  assert.equal(
    await review(behind + profile.replace("<form>", '<form action="https://other.example.test/post">'), {
      prepare,
      shown,
    }),
    handOver("the control sends the form to a different site than the approval's origin"),
  );
  console.log("ok: only the focused native dialog can supply Save, and its accessible name matches Chrome");

  for (const incomplete of [
    [shown[0]!, shown[2]!],
    shown.slice(0, 2),
    [shown[0]!, "Engineer and designer", shown[2]!],
  ]) {
    assert.match(await review(profile, { prepare, shown: incomplete }), /rich text/);
  }
  assert.match(
    await review(profile.replace("<form>", '<input value="Unlisted"><form>'), { prepare, shown }),
    /visible field differs/,
  );
  assert.match(
    await review(
      profile.replace(
        "<form>",
        '<input type="checkbox" checked aria-labelledby="notify"><span id="notify">Notify network</span><form>',
      ),
      { prepare, shown: [...shown, "Notify network"] },
    ),
    /^[0-9a-f]{64}$/,
  );
  const wrapped = (label: string) =>
    profile.replace(
      "<form>",
      `<div role="checkbox" aria-checked="true"><div><input id="now" tabindex="-1" type="checkbox" checked><label for="now"></label></div><div>${label}</div></div><form>`,
    );
  const current = "I am currently working on this project";
  assert.match(await review(wrapped(current), { prepare, shown: [...shown, current] }), /^[0-9a-f]{64}$/);
  assert.match(await review(wrapped(current), { prepare, shown }), /checked choice label/);
  assert.match(
    await review(wrapped("Share with my network"), { prepare, shown: [...shown, current] }),
    /checked choice label/,
  );
  assert.match(
    await review(
      profile.replace("<form>", '<input id="bare" type="checkbox" checked><label for="bare"></label><form>'),
      {
        prepare,
        shown: [...shown, current],
      },
    ),
    /checked choice label/,
  );
  for (const extra of ["<img alt='Unreviewed'>", "<span hidden>Hidden</span>"]) {
    assert.equal(
      await review(profile.replace("</strong>", `</strong>${extra}`), { prepare, shown }),
      handOver("the editor contains media or text Chitti cannot verify"),
    );
  }
  assert.match(
    await review('<div contenteditable style="display:contents">Unlisted</div><button>Save</button>'),
    /rich text/,
  );
  for (const editable of ["true", "", "plaintext-only"]) {
    assert.match(
      await review(`<div contenteditable="${editable}"><b>Unlisted</b></div><button>Save</button>`),
      /rich text/,
    );
  }
  for (const mutate of [
    (p: Page) =>
      p.locator("strong").evaluate((node) => {
        node.textContent = "builder";
      }),
    (p: Page) => p.locator("a").evaluate((node) => node.setAttribute("href", "/changed")),
    (p: Page) => p.locator("strong").evaluate((node) => node.replaceWith(...node.childNodes)),
  ]) {
    assert.equal(
      await review(behind + profile, {
        prepare: openProfile,
        exercise: (page, chrome) => approveSave(page, chrome, mutate, details),
      }),
      "",
    );
  }
  console.log("ok: approval rows contain the complete rich text and link, and changing either cancels Save");

  assert.match(await review(`${editForm}<div style="position:fixed;inset:0"></div>`), /covered/);
  assert.match(await review(`<div style="height:1400px"></div>${editForm}`), /off screen/);
  const picker = `<div id="counts">Inbox 1</div><dialog><h2>Edit skill</h2>
  <input role="combobox" aria-expanded="false" value="Project">
  <button type="button" onclick="document.querySelector('output').textContent+='saved'">Save</button>
  <output></output></dialog>`;
  const options = { prepare, shown: ["Project"] };
  const editing = async (page: Page, chrome: ChittiChrome) =>
    approveSave(page, chrome, undefined, [{ label: "Skill", value: "Project" }]);
  assert.equal(
    await review(picker, {
      ...options,
      exercise: async (page, chrome) => {
        let reads = 0;
        return editing(page, {
          ...chrome,
          pages: async () => {
            if (++reads === 2)
              await page.locator("#counts").evaluate((el) => {
                el.textContent = "Inbox 2";
              });
            return chrome.pages();
          },
        });
      },
    }),
    "saved",
  );
  for (const [handler, observation] of [
    ["document.querySelector('dialog').close()", /dialog closed/],
    ["document.querySelector('input').setAttribute('aria-invalid','true')", /validation problem/],
    ["document.querySelector('output').textContent='private reply'", /new feedback/],
    ["document.querySelector('output').textContent='Choose a suggestion'", /choose an option/],
    ["setTimeout(()=>document.querySelector('dialog').close(),120)", /dialog closed/],
    ["void 0", /No immediate confirmation/],
  ] as const) {
    await review(picker.replace("document.querySelector('output').textContent+='saved'", handler), {
      prepare,
      exercise: editing,
    });
    const receipt = log.approvalRun(Object.values(log.state().cards).at(-1)!.id)?.result ?? "";
    assert.match(receipt, observation);
    assert.doesNotMatch(receipt, /private reply|Project/);
  }
  console.log(
    "ok: covered controls are blocked and click receipts distinguish validation, dismissal, feedback and uncertainty",
  );
  for (const [from, to] of [
    ["Profile 1", "Profile 2"],
    ["Amount 1", "Amount 2"],
    ["Inbox 1", "Sent 2"],
  ] as const) {
    assert.equal(
      await review(picker.replace("Inbox 1", from), {
        prepare,
        exercise: (page, chrome) =>
          approveSave(page, chrome, async (p) => {
            await p.locator("#counts").evaluate((el, next) => {
              el.textContent = next;
            }, to);
          }),
      }),
      "",
    );
  }
  assert.match(await review(picker.replace('aria-expanded="false"', 'aria-expanded="true"'), options), /suggestion/);
  assert.match(await review(picker.replace('aria-expanded="false"', 'aria-invalid="true"'), options), /invalid/);
  assert.match(
    await review(
      picker.replace('aria-expanded="false"', 'aria-expanded="true" aria-controls="list"') +
        '<div id="list" role="listbox"></div>',
      options,
    ),
    /suggestion/,
  );
  console.log("ok: modal review ignores an unrelated inbox counter, protects context and stops unresolved pickers");

  const custom =
    '<div role="dialog" aria-modal="true"><textarea>Engineer and designer</textarea><button>Save</button></div>';
  const focus = async (page: Page) => page.locator("textarea").focus();
  assert.match(await review(custom), /focus a field inside the dialog/i);
  assert.match(await review(custom.replace("<button>", "<button disabled>"), { prepare: focus }), /disabled/i);
  const customProfile = profile
    .replace("<dialog>", '<section role="dialog" aria-modal="true">')
    .replace("</dialog>", "</section>");
  assert.equal(
    await review(`<main inert><button>Save</button></main>${customProfile}`, {
      prepare: (page) => page.locator("input").focus(),
      exercise: (page, chrome) => approveSave(page, chrome, undefined, details),
    }),
    "saved",
  );
  assert.equal(
    await review(customProfile, {
      prepare: async (page) => {
        await page.locator("input").focus();
        await page.addStyleTag({ content: "button { position:fixed; bottom:-20px; height:32px; left:300px; }" });
      },
      exercise: (page, chrome) => approveSave(page, chrome, undefined, details),
    }),
    "saved",
  );
  for (const referenced of [false, true]) {
    const badge = '<main inert><span id="count">Inbox 1</span></main>';
    const body = referenced ? customProfile.replace("<section ", '<section aria-describedby="count" ') : customProfile;
    assert.equal(
      await review(badge + body, {
        prepare: (page) => page.locator("input").focus(),
        exercise: async (page, chrome) => {
          const update = (p: Page) =>
            p.locator("#count").evaluate((node) => {
              node.textContent = "Inbox 2";
            });
          return approveSave(page, chrome, referenced ? update : undefined, details, referenced ? undefined : update);
        },
      }),
      referenced ? "" : "saved",
    );
  }
  assert.match(await review(`<main inert><button>Save</button></main>${custom}`, { prepare: focus }), /^[0-9a-f]{64}$/);
  assert.equal(
    await review(ad + custom, { prepare: focus }),
    handOver("it shows an embedded frame Chitti cannot read"),
  );
  assert.equal(
    await review(`<button>Save</button>${custom}`, { prepare: focus }),
    handOver('more than one visible control is labeled exactly "Save"'),
  );
  assert.match(await review(custom), /No visible, enabled control/);
  assert.equal(
    await review(`<main aria-hidden="true"><button>Save</button></main>${custom}`, { prepare: focus }),
    handOver('more than one visible control is labeled exactly "Save"'),
  );
  assert.match(await review(background + custom, { prepare: focus }), /visible field differs/);
  assert.match(
    await review(custom, {
      prepare: async (page) => {
        await focus(page);
        await page.addStyleTag({ content: "body::after {content:''; position:fixed; inset:0; z-index:10;}" });
      },
    }),
    /No visible, enabled control/,
  );
  console.log("ok: custom dialogs require a reachable Save and retain whole-page frame, field and duplicate checks");
} finally {
  await browser.close();
  log.close();
}
