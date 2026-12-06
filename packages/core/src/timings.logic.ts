import type {
  Command,
  Live,
  Receipt,
  ReplyTiming,
  TimingClient,
  TimingRoute,
  TimingSample,
  TimingSpan,
} from "./protocol.ts";

export type TimingSummary = {
  days: 1 | 7;
  client: TimingClient;
  route: TimingRoute;
  span: TimingSpan;
  count: number;
  median: number;
  p90: number;
};

export type SyncWait = {
  phase: "open" | "resume";
  started: number;
  connecting?: number;
  opened?: number;
  hello?: number;
};

export function syncTimings(wait: SyncWait, received: number, applied: number): TimingSample[] {
  if (wait.hello === undefined) return [];
  const phase = wait.phase;
  const socket =
    wait.connecting !== undefined && wait.opened !== undefined
      ? [{ span: `${phase}.connect` as const, ms: wait.opened - wait.connecting }]
      : [];
  return [
    { span: phase, ms: applied - wait.started },
    ...(phase === "open" && wait.connecting !== undefined
      ? [{ span: "open.prepare" as const, ms: wait.connecting - wait.started }]
      : []),
    ...socket,
    { span: `${phase}.sync`, ms: received - wait.hello },
    { span: `${phase}.apply`, ms: applied - received },
  ];
}

type Send = { at: number; approvalId?: string };
type Approval = { shown?: number; answered?: number; closed?: number; received?: boolean };
type Reply = { sent?: number; drawn?: number; timing?: ReplyTiming };

function remember<T>(map: Map<string, T>, id: string, value: T) {
  if (map.size >= 128 && !map.has(id)) map.delete(map.keys().next().value!);
  map.set(id, value);
}

export function interactionTimings(now: () => number, report: (samples: TimingSample[]) => void) {
  const sends = new Map<string, Send>();
  const approvals = new Map<string, Approval>();
  const replies = new Map<string, Reply>();

  function replyReady(id: string, reply: Reply) {
    if (reply.sent === undefined || reply.drawn === undefined || !reply.timing) {
      remember(replies, id, reply);
      return;
    }
    const { queue, start, text } = reply.timing;
    replies.delete(id);
    report([
      { span: "reply", ms: reply.drawn - reply.sent },
      { span: "reply.queue", ms: queue },
      { span: "reply.start", ms: start },
      { span: "reply.text", ms: text },
    ]);
  }

  function approvalReady(id: string, approval: Approval) {
    if (approval.answered === undefined || approval.closed === undefined || !approval.received) return;
    approvals.delete(id);
    report([
      { span: "approval.close", ms: approval.closed - approval.answered },
      ...(approval.shown === undefined ? [] : [{ span: "approval" as const, ms: approval.closed - approval.shown }]),
    ]);
  }

  return {
    sent(id: string, command: Command, approvalCard: boolean) {
      const at = now();
      if (command.type === "chat.send") remember(sends, id, { at });
      if (command.type === "card.answer" && (command.answer.type === "approve" || command.answer.type === "decline")) {
        const approval = approvals.get(command.itemId);
        if (!approval && !approvalCard) return;
        remember(sends, id, { at, approvalId: command.itemId });
        remember(approvals, command.itemId, { shown: approval?.shown, answered: at });
      }
    },
    receipt(receipt: Receipt, at: number) {
      const send = sends.get(receipt.commandId);
      if (!send) return;
      sends.delete(receipt.commandId);
      if (send.approvalId !== undefined) {
        const approval = approvals.get(send.approvalId);
        if (!approval || approval.answered !== send.at) return;
        if (!receipt.ok) {
          remember(approvals, send.approvalId, { shown: approval.shown });
          return;
        }
        approval.received = true;
        report([
          { span: "approval.receipt", ms: at - send.at },
          ...(approval.shown === undefined ? [] : [{ span: "approval.decide" as const, ms: send.at - approval.shown }]),
        ]);
        approvalReady(send.approvalId, approval);
      } else if (receipt.ok) {
        report([{ span: "reply.receipt", ms: at - send.at }]);
        if (receipt.itemId) replyReady(receipt.itemId, { ...replies.get(receipt.itemId), sent: send.at });
      }
    },
    replyDrawn(live: Live) {
      const timing = live.timing;
      if (!timing) return;
      const reply = replies.get(timing.messageId);
      if (!reply && !sends.size) return;
      replyReady(timing.messageId, { ...reply, drawn: reply?.drawn ?? now(), timing });
    },
    approvalShown(id: string) {
      if (!approvals.has(id)) remember(approvals, id, { shown: now() });
    },
    approvalClosed(id: string) {
      const approval = approvals.get(id);
      if (!approval) return;
      if (approval.answered === undefined) {
        approvals.delete(id);
        return;
      }
      approval.closed ??= now();
      approvalReady(id, approval);
    },
  };
}

export function screenTimings(opened: number, now: () => number, report: (sample: TimingSample) => void) {
  let first = true;
  let received = 0;
  let drawn = 0;
  let inputId = 0;
  const inputs = new Map<number, { at: number; after?: number }>();
  return {
    inputSent() {
      if (inputs.size >= 128) inputs.delete(inputs.keys().next().value!);
      const id = ++inputId;
      inputs.set(id, { at: now() });
      return id;
    },
    inputApplied(id: number) {
      const input = inputs.get(id);
      if (input) input.after = received;
    },
    frameReceived: () => ++received,
    frameDrawn(frame: number) {
      if (frame <= drawn) return;
      drawn = frame;
      const at = now();
      if (first) {
        first = false;
        report({ span: "screen", ms: at - opened });
      }
      for (const [id, input] of inputs) {
        if (at - input.at > 30_000) inputs.delete(id);
        else if (input.after !== undefined && frame > input.after) {
          inputs.delete(id);
          report({ span: "screen.input", ms: at - input.at });
        }
      }
    },
  };
}

export const timingLabels: Record<TimingSpan, string> = {
  open: "Open app",
  "open.prepare": "Before socket",
  "open.connect": "Socket connection",
  "open.sync": "Sync reply",
  "open.apply": "Apply state",
  resume: "Resume app",
  "resume.connect": "Socket connection",
  "resume.sync": "Sync reply",
  "resume.apply": "Apply state",
  reply: "First reply",
  "reply.receipt": "Message receipt",
  "reply.queue": "Queue wait",
  "reply.start": "Set up turn",
  "reply.text": "Wait for first text",
  screen: "First frame",
  "screen.input": "Input to next frame",
  approval: "Approval",
  "approval.decide": "Time to answer",
  "approval.receipt": "Answer receipt",
  "approval.close": "Answer to close",
};

export function timingGroups(summaries: TimingSummary[]) {
  const groups = new Map<string, { label: string; summaries: TimingSummary[] }>();
  for (const row of summaries) {
    const key = `${row.client}:${row.route}`;
    const group = groups.get(key);
    if (group) group.summaries.push(row);
    else {
      const client = row.client === "android" ? "Android" : "Web";
      const route = { local: "Local", tailscale: "Tailscale", access: "Access", public: "Public link" }[row.route];
      groups.set(key, { label: `${client} · ${route}`, summaries: [row] });
    }
  }
  return Array.from(groups, ([key, group]) => ({ key, ...group })).sort((a, b) => a.key.localeCompare(b.key));
}

export function timingRows(summaries: TimingSummary[], days: TimingSummary["days"]) {
  const bySpan = new Map(summaries.filter((row) => row.days === days).map((row) => [row.span, row]));
  return Object.entries(timingLabels).map(([key, label]) => {
    const span = key as TimingSpan;
    return { span, label, detail: span.includes("."), stats: bySpan.get(span) ?? null };
  });
}

export function timingDuration(ms: number | undefined) {
  if (ms === undefined) return "–";
  if (ms >= 60_000) return `${Number((ms / 60_000).toFixed(1))} min`;
  if (ms >= 1000) return `${Number((ms / 1000).toFixed(2))} s`;
  return `${Number(ms.toFixed(ms < 10 ? 1 : 0))} ms`;
}
