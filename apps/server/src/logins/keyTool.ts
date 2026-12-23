import { browserResource, CHAT_ORIGIN } from "@chitti/core/protocol";
import { z } from "zod";
import type { Approvals } from "../approvals/approvals.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type Leases, ScreenUnavailable } from "../leases/leases.ts";
import { defineTool } from "../tools/gateway.ts";
import type { ChittiChrome, Target } from "./chittiChrome.ts";
import { hostOf } from "./hosts.logic.ts";
import { keysShown, type ShownKey } from "./keyPage.ts";
import { KEY_SHAPES, type ServiceId } from "./serviceKeys.logic.ts";
import type { ServiceKey } from "./serviceKeys.ts";

const NOT_A_KEY = "not a key. Nothing was saved. Show the full key on the page, then call save_key again.";
const failed = (next: string) => `failed. Nothing was saved. ${next}`;

export function keyTool(deps: {
  services: readonly ServiceKey[];
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  leases: Leases;
  log: EventLog;
  approve: Approvals["ask"];
  report?: (line: string) => void;
}) {
  const { log } = deps;
  const saving = new Set<ServiceId>();
  const ids = deps.services.map(({ id }) => id) as [ServiceId, ...ServiceId[]];

  async function look(service: ServiceKey, botId: string, signal: AbortSignal) {
    const permit = await deps.leases.waitForScreen(browserResource(botId), botId, signal);
    try {
      const chrome = await deps.chromeFor(botId);
      const pages = (await chrome.pages()).filter((page) => service.hosts.includes(hostOf(page.url) ?? ""));
      const keys: (ShownKey & { page: Target })[] = [];
      for (const page of pages) {
        const cdp = await chrome.connect(page, permit.signal, permit.check);
        try {
          keys.push(...(await keysShown(cdp, service.hosts, permit.signal)).map((key) => ({ ...key, page })));
        } finally {
          cdp.close();
        }
      }
      return keys;
    } finally {
      permit.close();
    }
  }

  return defineTool({
    name: "save_key",
    description:
      "Set up or replace an API key Chitti itself uses: the Google Maps key behind its places cards, or its ElevenLabs key. First call it with only the service: it gives the steps for that service's site and what his request covers. When the site shows the new key, call it again the same way: it lists the places on the page that hold a key, with refs. Then name one as key. Chitti reads it from the page, tests it and puts it in the Mac's keychain. Pages, pictures and scripts show you every key as [key hidden by Chitti]. Never copy one, type one or ask for one in chat.",
    input: z.object({
      service: z.enum(ids),
      key: z.string().max(40).optional().describe("The ref of the place that holds the key, from the last call"),
    }),
    available: (botId) => log.state().bots[botId]?.bot.screenAccess?.browser !== false,
    async run({ service: id, key: ref }, { botId, signal, origin = CHAT_ORIGIN }) {
      const service = deps.services.find((entry) => entry.id === id)!;
      if (saving.has(id)) return failed(`Another call is saving the ${service.name} key right now.`);
      saving.add(id);
      let stage = "page";
      try {
        const shown = await look(service, botId, signal);
        if (!ref)
          return shown.length
            ? `Name the one that holds the new ${service.name} key as key:\n${shown.map(({ ref, label, page }) => `${ref} ${JSON.stringify(label)} on ${hostOf(page.url)}`).join("\n")}`
            : `No key shows on ${service.hosts[0]} yet. Steps:\n${service.steps}`;
        const found = shown.find((entry) => entry.ref === ref);
        if (!found) return failed("That key isn't on the page any more. Call save_key with only the service.");
        const { value, page } = found;
        if (!KEY_SHAPES[id].test(value)) return NOT_A_KEY;
        stage = "test";
        const test = await service.test(value);
        if (test === "no-answer") return failed(`${service.name} didn't answer. Try again in a minute.`);
        if (test === "refused")
          return failed(
            `${service.name} didn't accept the key. A new key, a newly enabled API or new billing can take 5 minutes to work. Do the other steps, then show the key and try again.`,
          );
        stage = "saved key";
        const saved = await service.saved();
        if (saved && saved !== value && (await service.test(saved)) !== "refused") {
          const yes = await deps.approve(
            botId,
            {
              action: "other",
              title: `Replace the ${service.name} key Chitti uses?`,
              site: new URL(page.url).origin,
              rows: [
                ["Now", "The saved key still works"],
                ["After", "Chitti uses the new key from this page"],
              ],
              confirm: "Replace",
            },
            origin,
            signal,
          );
          if (!yes)
            return failed(
              yes === false
                ? "He wants to keep the key he has. Don't try again unless he asks."
                : "He didn't answer the card. Tell him in one line; he can ask you to try again.",
            );
        }
        stage = "keychain";
        if (saved !== value) await service.keep(value);
        log.append({
          type: "item.added",
          item: {
            id: crypto.randomUUID(),
            botId,
            at: Date.now(),
            kind: "note",
            text: `Saved your ${service.name} key on this Mac`,
          },
        });
        return `saved. The ${service.name} key works and Chitti uses it from now on. Do the steps that are left, then tell him.`;
      } catch (error) {
        if (error instanceof ScreenUnavailable || signal.aborted) throw error;
        deps.report?.(`${new Date().toISOString()} save_key bot=${botId} service=${id} stage=${stage} outcome=failed`);
        return failed("Look at the page, then try once more.");
      } finally {
        saving.delete(id);
      }
    },
  });
}
