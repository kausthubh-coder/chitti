import type { HarnessName } from "@chitti/core/protocol";
import type { Account, Harness, HarnessEvent, Limits, SignIn, TurnRequest, TurnResult } from "./harness.ts";

const HOLDS_MS = 60_000;
const STALLS_MS = 24 * 60 * 60_000;
const TRIED_BEFORE = /The previous attempt may have started this request|Check what already happened before continuing/;

class TurnedAway extends Error {}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });

async function whenAllowed<T>(request: TurnRequest, tool: string, call: () => Promise<T>): Promise<T> {
  const id = crypto.randomUUID();
  if (request.calls && !(await request.calls.start(id, tool))) throw new TurnedAway(request.calls.refusal());
  return call().finally(() => request.calls?.ended(id));
}

const callTool = (request: TurnRequest, name: string, args: unknown) =>
  whenAllowed(request, name, () => sendCall(request, name, args));

async function sendCall(request: TurnRequest, name: string, args: unknown) {
  const res = await fetch(request.tools.url, {
    method: "POST",
    headers: { authorization: `Bearer ${request.tools.token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    signal: request.signal,
  });
  const body = (await res.json()) as { result: { content: { text: string }[] } };
  return body.result.content[0]?.text ?? "";
}

async function startWork(request: TurnRequest, args: { brief: string; helper?: string }) {
  const result = await callTool(request, "work", args);
  if (result.includes("Its report comes back to you")) return "I'm on it.";
  return result;
}

const TAG = /^\[msg (\w+)(?:, [^\]]*)?\] /m;

const RECORDS = [
  /\n\[Now: [^\n]*\]/,
  /\n\nThis chat goes on in a fresh session\.[\s\S]*?Use search for anything older\./,
  /\n\nYour standing instructions changed\.[\s\S]*?(?:If you are asked to summarize this conversation:|End with a short report for the manager)[^\n]*/,
  /\n\[Chitti's count for the job list [^\n]*\]/g,
  /\n\[Other bots working right now:[^\n]*\]/g,
  /\n\[He still sees your card from [^\n]*\]/g,
  /\n\nKausthubh dealt with your T3 threads himself\.[^\n]*(\n- [^\n]*)+/,
];

function withoutRecords(raw: string) {
  const records: string[] = [];
  let text = raw;
  for (const pattern of RECORDS)
    text = text.replace(pattern, (record) => {
      records.push(record);
      return "";
    });
  return { text, records: records.join("") };
}

const heardText = (raw: string) =>
  raw
    .split("\n")
    .filter(
      (line) =>
        !line.startsWith("Kausthubh reacted ") &&
        !line.startsWith("Claude stopped during this request.") &&
        !line.startsWith("The previous attempt may have started this request.") &&
        !line.startsWith("Chitti restarted for an update and stopped you between two calls."),
    )
    .join("\n")
    .replace(/^\[msg \w+(?:, [^\]]*)?\] (?:Kausthubh replied to .*?": )?/m, "")
    .replace(/^\[(?:Sol|Opus worker)(?: \d+)?\] On /gm, "On ")
    .replace(/(?:Sol|Opus worker)(?: \d+)? on (?=")/g, "a worker on ");

const sawImages = (images: string[]) =>
  images.length ? ` (saw ${images.length} ${images.length === 1 ? "image" : "images"})` : "";

export class FakeHarness implements Harness {
  private counter = 0;
  readonly heard: string[] = [];
  readonly images: string[][] = [];
  readonly instructions: string[] = [];
  readonly records: string[] = [];
  private steered = new Map<string, { heard: string[]; emit: (event: HarnessEvent) => void }>();
  limitsValue: Limits | null = null;
  accountValue: Account = { signedIn: true, name: null, plan: null };
  contextTokens = 0;
  quickAnswer: ((text: string) => string) | null = null;
  compactMs = 15;

  constructor(
    readonly name: HarnessName,
    private readonly delayMs = 15,
    private readonly stopMs = 0,
  ) {}

  async quick({ text }: { text: string }) {
    if (!this.quickAnswer) throw new Error("No quick answer was set.");
    return this.quickAnswer(text);
  }

  async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    const result = await this.turn(request, emit).catch((error) => {
      if (!request.signal.aborted && !(error instanceof TurnedAway)) throw error;
      return { session: request.session ?? "", status: "interrupted" as const, error: null };
    });
    if (request.signal.aborted && this.stopMs) await new Promise((r) => setTimeout(r, this.stopMs));
    return result;
  }

  private async turn(given: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    const { text: said, records } = withoutRecords(given.text);
    const request = { ...given, text: said };
    const session = request.session ?? `${this.name}-session-${++this.counter}`;
    if (!request.session) emit({ type: "session", session });
    if (request.text.startsWith("/compact ")) {
      this.heard.push("/compact");
      await pause(this.compactMs, request.signal);
      return { session, status: request.signal.aborted ? "interrupted" : "completed", error: null };
    }
    this.steered.set(session, { heard: [], emit });
    const turn = ++this.counter;
    emit({ type: "step", itemId: `step-${turn}`, step: { kind: "think", title: `Thought it over` } });
    await pause(this.delayMs, request.signal);

    this.heard.push(request.text);
    if (request.answerId) emit({ type: "accepted" });
    this.instructions.push(request.instructions);
    this.records.push(records);
    if (request.images.length) this.images.push(request.images);
    const tagged = TAG.exec(request.text);
    const text = heardText(request.text);
    let reply: string | null = `Got it: ${text}${sawImages(request.images)}`;
    const ask = /^ask:\s*(.+?)\s*\|\s*(.+)$/im.exec(text);
    const showCard = /^card:\s*(\{[\s\S]*\})\s*$/im.exec(text);
    const approve = /^approve:\s*(.+)$/im.exec(text);
    const manage = /^manage_chitti: *(\{[^\n]+\}) *$/m.exec(text);
    const remember = /^remember:\s*(.+)$/im.exec(text);
    const blocked = /^blocked:\s*(.+)$/im.exec(text);
    const submit = /^submit:\s*(.+?)\s*\|\s*([\s\S]+)$/i.exec(text);
    const work = /^work:\s*(.+)$/im.exec(text);
    const split = /^split:\s*(.+)$/im.exec(text);
    const draft = /^draft:\s*(.+)$/im.exec(text);
    const callMe = /^call me:\s*(.+)$/im.exec(text);
    const sendIt = /^send:\s*(.+)$/im.exec(text);
    const email = /^email:\s*(.+?)\s*\|\s*(.+?)\s*\|\s*([\s\S]+)$/i.exec(text);
    const browse = /^browse:\s*(\d+)s$/im.exec(text);
    const accountTools = /^account_tools: *(\{[^\n]*\}) *$/m.exec(text);
    const account = /^use_account: *(\{[^\n]+\}) *$/m.exec(text);
    const phone = /^phone:\s*(phone_[a-z]+)\s+(\{[\s\S]*\})\s*$/im.exec(text);
    const stall = /^stall: *(once|always)$/im.exec(text);
    const tool = /^tool:\s*(need_you|confirm_action)\s+(\{[\s\S]*\})\s*$/im.exec(text);
    const react = /^react\s+(\S+)\s*([\s\S]*)$/i.exec(text);
    const replyTo = /^reply:\s*([\s\S]+)$/i.exec(text);
    const handoff = /^handoff:\s*(\S+)\s*\|\s*(.+)$/im.exec(text);
    const handedTo = /^\[from (\S+), handoff (\S+)\] (.+)$/m.exec(text);
    const nudged = /^You haven't answered handoff (\S+) from (\S+) yet \("(.*?)"\)/m.exec(text);
    const wondering = /^Kausthubh reacted (❓|👎)/u.exec(request.text);
    const signal = text.startsWith("[Signal]") ? /^- (.+)$/m.exec(text) : null;
    if (signal && !phone && !account && !accountTools) {
      reply = /^- .*\bpromo/im.test(text) ? "[quiet]" : `Heads up: ${signal[1]}`;
    } else if (react && tagged) {
      await callTool(request, "react", { message: tagged[1], emoji: react[1] });
      reply = react[2] ? `On it: ${react[2]}` : null;
    } else if (replyTo && tagged) {
      await callTool(request, "reply", { message: tagged[1], text: `${replyTo[1]}` });
      reply = null;
    } else if (wondering) {
      reply =
        wondering[1] === "❓"
          ? `Sorry, that was unclear. In short: it's done.`
          : `Sorry about that. Tell me what to change.`;
    } else if (handoff) {
      reply = await callTool(request, "ask_bot", { bot: handoff[1], task: handoff[2] });
    } else if (handedTo && /^holding:/.test(handedTo[3]!)) {
      await pause(HOLDS_MS, request.signal);
    } else if (handedTo && /^(silent|late):/.test(handedTo[3]!)) {
      reply = `Looking into it.`;
    } else if (nudged && /^silent:/.test(nudged[3]!)) {
      reply = `Still looking.`;
    } else if (nudged) {
      await callTool(request, "reply_bot", { handoff: nudged[1], answer: `Done late: ${nudged[3]}` });
      reply = `Sent ${nudged[2]} the answer.`;
    } else if (handedTo) {
      await callTool(request, "reply_bot", { handoff: handedTo[2], answer: `Done: ${handedTo[3]}` });
      reply = `Sent ${handedTo[1]} the answer.`;
    } else if (ask) {
      reply = await callTool(request, "ask_question", { question: ask[1], options: ask[2]!.split(/\s*,\s*/) });
    } else if (showCard) {
      reply = await callTool(request, "show_card", JSON.parse(showCard[1]!));
    } else if (blocked) {
      emit({ type: "step", itemId: `mac-${turn}`, step: { kind: "browse", title: "Used the Mac" } });
      const [reason, url] = blocked[1]!.split(/\s+\|\s+/);
      reply = await callTool(request, "need_you", {
        reason,
        where: "tab",
        site: "moodle.school.edu",
        ...(url ? { link: { label: "Open in your browser", url } } : {}),
      });
    } else if (stall && (/always/i.test(stall[1]!) || !TRIED_BEFORE.test(request.text))) {
      await pause(STALLS_MS, request.signal);
    } else if (browse) {
      emit({ type: "step", itemId: `chrome-${turn}`, step: { kind: "browse", title: "Used Chrome" } });
      await whenAllowed(request, "browse", () => pause(Number(browse[1]) * 1000, request.signal));
      reply = "Done browsing.";
    } else if (tool) {
      reply = await callTool(request, tool[1]!, JSON.parse(tool[2]!));
    } else if (phone) {
      reply = await callTool(request, phone[1]!, JSON.parse(phone[2]!));
    } else if (accountTools) {
      reply = await callTool(request, "account_tools", JSON.parse(accountTools[1]!));
    } else if (account) {
      reply = await callTool(request, "use_account", JSON.parse(account[1]!));
    } else if (manage) {
      reply = await callTool(request, "manage_chitti", JSON.parse(manage[1]!));
    } else if (remember) {
      reply = await callTool(request, "remember", { text: remember[1], source: "he said", quote: remember[1] });
    } else if (submit) {
      reply = await callTool(request, "confirm_action", {
        action: "submit",
        title: submit[1],
        site: "https://moodle.example.test",
        details: [{ label: "Where", value: "Moodle" }],
        preview: submit[2],
      });
    } else if (split) {
      const said: string[] = [];
      for (const task of split[1]!.split(/\s*\|\s*/)) said.push(await startWork(request, { brief: task }));
      reply = said.join("\n");
    } else if (draft) {
      reply = await startWork(request, { brief: draft[1]!, helper: "opus" });
    } else if (work) {
      reply = await startWork(request, { brief: work[1]! });
    } else if (callMe) {
      reply = await callTool(request, "call_me", { reason: callMe[1] });
    } else if (email) {
      reply = await callTool(request, "confirm_action", {
        action: "send",
        title: `Send "${email[1]}"?`,
        site: "https://mail.google.com",
        email: { to: email[2]!.split(/\s*,\s*/), subject: email[1], body: email[3] },
      });
    } else if (sendIt) {
      reply = await callTool(request, "confirm_action", {
        action: "send",
        title: sendIt[1],
        site: "https://mail.google.com",
        details: [{ label: "To", value: "Professor Lee" }],
      });
    } else if (approve) {
      reply = await callTool(request, "confirm_action", {
        action: "pay",
        title: approve[1],
        site: "https://dash.cloudflare.com",
        payment: { amount: /[$€£]\d[\d.,]*/.exec(approve[1]!)?.[0] ?? "$12.20", card: "Visa ending 4242" },
      });
    }
    if (request.signal.aborted) return { session, status: "interrupted", error: null };
    if (reply === null) return { session, status: "completed", error: null };

    const itemId = `msg-${turn}`;
    const words = reply.split(" ");
    for (let i = 1; i <= words.length; i++) {
      emit({ type: "text", itemId, text: words.slice(0, i).join(" "), done: false });
      await pause(this.delayMs / 3, request.signal);
      if (request.signal.aborted) return { session, status: "interrupted", error: null };
    }
    emit({ type: "text", itemId, text: reply, done: true });
    for (const extra of this.steered.get(session)?.heard ?? []) {
      emit({
        type: "text",
        itemId: `${itemId}-steer-${extra.length}`,
        text: `Also noted: ${extra}`,
        done: true,
      });
    }
    this.steered.delete(session);
    if (this.limitsValue) emit({ type: "limits", limits: this.limitsValue });
    if (this.contextTokens) emit({ type: "context", usedTokens: this.contextTokens, windowTokens: 1_000_000 });
    return { session, status: "completed", error: null };
  }

  async steer(session: string, text: string, images: string[], id?: string) {
    const turn = this.steered.get(session);
    if (!turn) return false;
    if (images.length) this.images.push(images);
    this.heard.push(text);
    turn.heard.push(heardText(text) + sawImages(images));
    if (id) turn.emit({ type: "read", id });
    return true;
  }

  async account() {
    return this.accountValue;
  }

  async signIn(): Promise<SignIn> {
    const signedIn = Promise.withResolvers<void>();
    return {
      url: "https://example.test/sign-in",
      ...(this.name === "codex" ? { code: "FAKE-CODE" } : {}),
      done: signedIn.promise,
      finish: async () => {
        this.accountValue = { ...this.accountValue, signedIn: true };
        signedIn.resolve();
      },
    };
  }

  async limits() {
    return this.limitsValue;
  }

  async close() {}
}
