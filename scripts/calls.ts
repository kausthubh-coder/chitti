import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import { ChittiEvent } from "@chitti/core/protocol";

const last = Number(process.argv[2] ?? 5);
const home = process.env.CHITTI_HOME ?? join(homedir(), ".chitti");
const db = new Database(join(home, "events.sqlite"), { readonly: true });
const rows = db
  .query<{ seq: number; at: number; payload: string }, []>(
    "SELECT seq, at, payload FROM events WHERE type LIKE 'call.%' ORDER BY seq",
  )
  .all();
const calls = Map.groupBy(
  rows.map(({ seq, at, payload }) => ChittiEvent.parse({ ...JSON.parse(payload), seq, at })),
  (event) => ("callId" in event ? event.callId : ""),
);

const words = (text: string) => `${text.trim().split(/\s+/).length} words`;

function line(event: ChittiEvent): string {
  switch (event.type) {
    case "call.started":
      return event.from === "you" ? "he called" : "the bot called him";
    case "call.answered":
      return `picked up${event.voice ? ` by ${event.voice}` : ""}${event.answeredMs === undefined ? "" : ` in ${event.answeredMs} ms`}`;
    case "call.said":
      return `${event.role === "you" ? "he" : "bot"} said ${words(event.text)}${event.tells ? " (a result)" : ""}`;
    case "call.did":
      return "finished a job";
    case "call.ended": {
      const { report } = event;
      return [
        `${event.status}${event.by ? `, by ${event.by}` : ""}${event.error ? `: ${event.error}` : ""}`,
        ...(report
          ? [
              `voices ${report.voices.map(({ voice, left }) => `${voice}${left ? ` (left: ${left})` : ""}`).join(" > ") || "none"}`,
              `skipped ${report.skipped.map(({ voice, why }) => `${voice} ${why}`).join(", ") || "none"}`,
              `replies ${report.repliesMs.map((ms) => `${ms} ms`).join(", ") || "none"}`,
            ]
          : []),
      ].join("; ");
    }
    default:
      return event.type;
  }
}

for (const events of [...calls.values()].slice(-last)) {
  const first = events[0]!;
  console.log(`\n${"botId" in first ? first.botId : ""} ${new Date(first.at).toLocaleString()}`);
  for (const event of events) console.log(`  +${((event.at - first.at) / 1000).toFixed(1)} s  ${line(event)}`);
}
