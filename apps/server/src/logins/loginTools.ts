import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { hostOf } from "./hosts.logic.ts";
import type { LoginSource } from "./onepassword.ts";
import type { PasskeyStore } from "./passkeys.ts";

const FIND_FIELDS = `(() => {
  const visible = (el) => el && el.offsetParent !== null && !el.disabled && !el.readOnly;
  const named = (i) => /user|email|login|loginfmt|unity|j_username/i.test(i.name + " " + i.id + " " + i.autocomplete);
  const password = [...document.querySelectorAll('input[type="password"]')].find(visible);
  const inputs = [...(password?.form ?? document).querySelectorAll("input")].filter(visible);
  const user = password
    ? inputs.slice(0, inputs.indexOf(password)).reverse().find((i) => /^(email|text|tel)$/.test(i.type) || named(i))
    : inputs.find((i) => i.type === "email" || (/^(text|tel)$/.test(i.type) && named(i)));
  if (!password && !user) return null;
  if (user) user.setAttribute("data-chitti", "user");
  if (password) password.setAttribute("data-chitti", "pass");
  return { user: Boolean(user), pass: Boolean(password), typed: Boolean(user && user.value) };
})()`;

const SUBMIT = `(() => {
  const field = document.querySelector('[data-chitti="pass"]') ?? document.querySelector('[data-chitti="user"]');
  const form = field?.form;
  const pick = (root) => [...root.querySelectorAll('button, input[type="submit"]')].find(
    (b) => b.offsetParent !== null && !b.disabled && (b.type === "submit" || /next|sign in|log ?in|continue|submit|proceed/i.test(b.textContent + " " + b.value)),
  );
  const button = pick(form ?? document);
  try {
    if (form) form.requestSubmit(button && button.form === form && button.type === "submit" ? button : undefined);
    else button?.click();
  } catch {
    button?.click();
  }
  document.querySelectorAll("[data-chitti]").forEach((el) => el.removeAttribute("data-chitti"));
})()`;

async function typeInto(cdp: Cdp, which: "user" | "pass", text: string) {
  await cdp.send("Runtime.evaluate", {
    expression: `(() => { const el = document.querySelector('[data-chitti="${which}"]'); el.focus(); el.select(); })()`,
  });
  await cdp.send("Input.insertText", { text });
}

export function loginTools(deps: {
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  logins: LoginSource;
  passkeys: PasskeyStore;
  log: EventLog;
}) {
  const open = defineTool({
    name: "open_sign_in",
    description:
      "Open a site's sign-in page in Chitti's own Chrome window on the Mac, with Chitti's passkey ready for that site. Then use fill_login to type the saved password, or let the site use the passkey. You can look at and click that window with computer use.",
    input: z.object({ url: z.string().url() }),
    async run({ url }, { botId }) {
      const chrome = await deps.chromeFor(botId);
      const host = hostOf(url);
      if (!host) return "That isn't a web address.";
      const target = await chrome.open(url);
      const cdp = await chrome.connect(target);
      await deps.passkeys.attach(cdp, host);
      const hasPasskey = (await deps.passkeys.sites()).some((s) => host.endsWith(s));
      return `Opened ${host} in Chitti's browser.${hasPasskey ? " Chitti has a passkey for this site; choose the passkey option if the page offers it." : ""}`;
    },
  });

  const fill = defineTool({
    name: "fill_login",
    description:
      "Type Kausthubh's saved username and password from 1Password into the sign-in form open in Chitti's browser (the chitti_chrome tab works), and submit it. You never see the password. On a two-step sign-in (username page, then password page) call it once per page. Answers 'filled' or why it failed.",
    input: z.object({
      site: z.string().describe("The sign-in page's address or host, e.g. 'shib.ncsu.edu'"),
      item: z
        .string()
        .optional()
        .describe("The 1Password item's title, when several logins match or the page needs a specific one"),
    }),
    async run({ site, item }, { botId }) {
      const chrome = await deps.chromeFor(botId);
      const host = hostOf(site);
      if (!host) return "failed: that isn't a site address";
      const target = await chrome.pageFor(host);
      if (!target) return `failed: ${host} isn't open in Chitti's browser; open it first`;
      const found = await deps.logins.secretFor(hostOf(target.url) ?? host, item ?? null);
      if ("error" in found) return `failed: ${found.error}`;
      const secret = found.secret;
      const cdp = await chrome.connect(target);
      try {
        const fields = await cdp.send<{ result: { value: { user: boolean; pass: boolean; typed: boolean } | null } }>(
          "Runtime.evaluate",
          { expression: FIND_FIELDS, returnByValue: true },
        );
        const page = fields.result.value;
        if (!page) return `failed: no sign-in field on the ${host} page`;
        if (page.user && secret.username) await typeInto(cdp, "user", secret.username);
        else if (page.user && !page.typed && !page.pass)
          return "failed: the saved login has no username; type the username or email yourself, then call fill_login on the password page";
        if (page.pass) await typeInto(cdp, "pass", secret.password);
        await cdp.send("Runtime.evaluate", { expression: SUBMIT });
        deps.log.append({
          type: "tool.used",
          use: {
            id: crypto.randomUUID(),
            botId,
            app: "1password",
            tool: `fill_login ${host}`,
            outcome: "allowed",
            at: Date.now(),
          },
        });
        if (!page.pass)
          return "filled the username; the next page should ask for the password, so call fill_login again once it shows";
        return page.user && secret.username ? "filled" : "filled (password only)";
      } finally {
        cdp.close();
      }
    },
  });

  return [open, fill];
}
