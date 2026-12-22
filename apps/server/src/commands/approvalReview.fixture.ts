import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalCard, Command, Receipt } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { postCard } from "../cards/ledger.ts";
import type { Accounts } from "../connections/accounts.ts";
import { labComposio } from "../connections/labComposio.ts";
import type { EventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";

export const sender = "inbox@example.test";
export const botId = "inbox";

export async function answeredRequest(log: EventLog, asked: string) {
  const id = /^Approval card shown.*request_id "([^"]+)"/s.exec(asked)?.[1];
  const waiting = () =>
    Object.values(log.state().cards).some(
      ({ card, status }) => status === "open" && card.type === "approval" && card.execution?.request?.id === id,
    );
  while (id && waiting()) await Bun.sleep(1);
  return id;
}

export function boot(accounts?: Accounts, home = mkdtempSync(join(tmpdir(), "chitti-approval-review-"))) {
  const reservation = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = reservation.port;
  const base = `http://127.0.0.1:${port}`;
  const chitti = createChitti({
    home,
    toolsBaseUrl: base,
    accounts,
    harnesses: { claude: new FakeHarness("claude", 5, 0) },
  });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(import.meta.dir, "../../../web/dist"),
    version: "review",
    chitti,
    whoIs: trustLocal,
  });
  async function command(command: Command): Promise<Receipt> {
    const response = await fetch(`${base}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commandId: crypto.randomUUID(), command }),
    });
    return response.json();
  }
  async function mcp(method: string, params: Record<string, unknown>) {
    const { url, token } = chitti.gateway.endpoint(botId);
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return response.json();
  }
  async function useAccount(tool: string, args: Record<string, unknown>, requestId?: string) {
    const use = (more: object) =>
      mcp("tools/call", { name: "use_account", arguments: { tool, why: "Review this change", ...more } });
    const first = await use({ arguments: args, request_id: requestId });
    const id = await answeredRequest(chitti.log, first.result.content[0].text);
    return id ? use({ request_id: id }) : first;
  }
  function post(id: string, card: ApprovalCard) {
    postCard(chitti.log, botId, id, card, { kind: "message" });
  }
  return {
    chitti,
    base,
    home,
    command,
    useAccount,
    mcp,
    post,
    async startBot(apps: string[] = []) {
      const result = await command({ type: "bot.create", id: botId, about: "", apps });
      if (!result.ok) throw new Error(result.error);
      await command({ type: "bot.update", botId, patch: { paused: true } });
    },
    async close(keepHome = false) {
      await server.stop(true);
      await chitti.close();
      if (!keepHome) rmSync(home, { recursive: true, force: true });
    },
  };
}

export function emailCard(title: string, body: string): ApprovalCard {
  return {
    type: "approval",
    action: "send",
    title,
    rows: [],
    about: { kind: "email", email: { from: sender, to: ["reader@example.test"], cc: [], subject: title, body } },
    confirm: "Send",
    decline: "Don't send",
  };
}

export function fakeProvider() {
  const sent: { path: string; args: unknown }[] = [];
  const accounts = labComposio();
  accounts.connections = async (requested) =>
    [
      {
        id: "stripe_work",
        name: "work",
        integration: "stripe",
        identityLabel: "work",
        lastHealth: { status: "active" },
      },
      {
        id: "github_work",
        name: "work",
        integration: "github",
        identityLabel: "work",
        lastHealth: { status: "active" },
      },
      {
        id: "gmail_school",
        name: "school",
        integration: "gmail",
        identityLabel: sender,
        lastHealth: { status: "active" },
      },
    ].filter(({ integration }) => !requested || integration === requested);
  accounts.call = async (path, args, signal, beforeDispatch) => {
    const [app, name] = path.split("/");
    const connected = (await accounts.connections(app)).find((entry) => entry.name === name)!;
    signal?.throwIfAborted();
    beforeDispatch?.(connected);
    sent.push({ path, args });
    return { text: "recorded by fake provider", isError: false };
  };
  return { accounts, sent };
}

export async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 3_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Expected review fixture event did not arrive");
    await Bun.sleep(10);
  }
}
