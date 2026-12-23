import {
  addUpLists,
  atTheSameTime,
  cardsFor,
  doneCount,
  itemNamed,
  jobView,
  listsAfter,
  newRunOfReason,
  nowLine,
  reasons,
  timeLeft,
} from "@chitti/core/jobList.logic";
import { type AppState, type JobItem, JobItemName, type JobList, type JobMark } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";

const MOST_ITEMS = 300;
const NAMES_TOLD = 40;
const REMEMBERED_MS = 24 * 60 * 60_000;

const names = (items: readonly JobItem[]) =>
  items
    .slice(0, NAMES_TOLD)
    .map(({ name }) => name)
    .join(", ") + (items.length > NAMES_TOLD ? ` and ${items.length - NAMES_TOLD} more` : "");

function standing(state: AppState, list: JobList, now: number): string {
  const { waiting, left, notDone, now: current } = jobView(list, state.cards);
  return [
    `${doneCount(list)}.`,
    nowLine(list, state.cards, now),
    timeLeft(list, state.cards, now) || !(left.length + current.length) ? "" : "The pace is too uneven to give a time.",
    waiting.length ? `Waiting for him: ${names(waiting)}.` : "",
    left.length ? `Left: ${names(left)}.` : "",
    ...reasons(notDone).map(({ why, items }) => `Not ${list.verb} (${why}): ${names(items)}.`),
  ]
    .filter(Boolean)
    .join(" ");
}

function isOpen(state: AppState, list: JobList, now: number): boolean {
  const { waiting, left, now: current } = jobView(list, state.cards);
  return !list.endedAt || (waiting.length + left.length + current.length > 0 && now - list.changedAt < REMEMBERED_MS);
}

export function listStanding(state: AppState, botId: string, now = Date.now()) {
  return addUpLists(state.bots[botId]?.lists ?? [])
    .filter((list) => isOpen(state, list, now))
    .map((list) => ({ title: list.title, standing: standing(state, list, now) }));
}

export function listNote(state: AppState, botId: string, now = Date.now()): string {
  return listStanding(state, botId, now)
    .map(
      ({ title, standing }) =>
        `\n[Chitti's count for the job list "${title}": ${standing} If he asks how far it is, answer from this in one line and guess no time. After an interruption, check whether the item you were on went through before you do it again.]`,
    )
    .join("");
}

export function jobListTool({
  log,
  newId,
  privateTurn,
}: {
  log: EventLog;
  newId: () => string;
  privateTurn: (botId: string) => boolean;
}) {
  return defineTool({
    name: "job_list",
    description:
      "Keep the list he watches while you work through 5 or more similar items, or any job with that many parts. Chitti counts, so never write the numbers yourself. First call: title, verb and every item, before the first one and before you hand any to a helper. Then one call after each item: done for the one you just checked and now for the next. You and your helpers mark the same list. Use an item's name exactly as listed, also in questions and approvals about it.",
    input: z.object({
      title: z.string().trim().min(1).max(40).optional().describe("What the items are, e.g. Applications"),
      verb: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z]{2,16}$/)
        .optional()
        .describe("One word for an item that is finished: sent, added, read, booked"),
      items: z.array(JobItemName).min(1).max(MOST_ITEMS).optional().describe("Short names. Later calls add more"),
      done: z
        .object({
          item: JobItemName,
          proof: z.string().trim().min(3).max(200).describe("What you saw that shows it went through"),
        })
        .optional(),
      not_done: z
        .object({
          items: z.array(JobItemName).min(1).max(MOST_ITEMS),
          why: z.string().trim().min(3).max(80).describe("A few plain words, the same words for the same reason"),
        })
        .optional()
        .describe("Items you won't do, or can't confirm"),
      now: JobItemName.optional().describe("The item you start now"),
    }),
    async run({ title, verb, items = [], done, not_done, now }, { botId }) {
      const state = log.state();
      const lists = state.bots[botId]?.lists ?? [];
      const worker = toolRun.getStore()?.worker;
      const works = state.bots[botId]?.works ?? [];
      const workId = worker ? works.find((work) => work.worker === worker)?.id : undefined;
      if (worker && !workId) throw new Error("This assignment ended. Leave the list alone.");
      const named = done?.item ?? not_done?.items[0] ?? now;
      const open = lists.filter((one) => isOpen(state, one, Date.now())).toReversed();
      const list =
        open.find((one) => title && one.title.toLowerCase() === title.toLowerCase()) ??
        (title && items.length ? undefined : (open.find((one) => named && itemNamed(one, named)) ?? open[0]));
      if (!list && !(title && items.length)) throw new Error("There is no list yet. Give title, verb and items first.");
      const startedAt = Date.now();
      const known = list ?? {
        id: newId(),
        botId,
        title: title!,
        verb: verb ?? "done",
        startedAt,
        changedAt: 0,
        items: [],
      };
      const add = items.filter(
        (name, index) =>
          !itemNamed(known, name) && items.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index,
      );
      for (const other of lists) {
        const twice =
          other.id === known.id || !atTheSameTime(other, known) ? [] : add.filter((name) => itemNamed(other, name));
        if (twice.length)
          throw new Error(
            `Already on "${other.title}": ${twice.join(", ")}. Mark them there by name, or give a different item a longer name.`,
          );
      }
      if (known.items.length + add.length > MOST_ITEMS) throw new Error(`A list holds ${MOST_ITEMS} items at most.`);
      const event = { botId, listId: known.id };
      const changed = {
        type: "list.changed" as const,
        ...event,
        title: known.title,
        verb: verb ?? known.verb,
        add,
      };
      const at = { seq: state.seq + 1, at: Date.now() };
      const isNew = !list || add.length > 0 || changed.verb !== known.verb;
      const after = isNew ? listsAfter(lists, { ...changed, ...at }) : lists;
      const current = after.find(({ id }) => id === known.id)!;
      const marks: JobMark[] = [];
      const find = (name: string) => {
        const item = itemNamed(current, name);
        if (!item) throw new Error(`"${name}" isn't on "${current.title}". Add it with items, or use the listed name.`);
        return item;
      };
      if (done) {
        const item = find(done.item);
        const card = item.card ? state.cards[item.card] : undefined;
        if (cardsFor(current, state.cards)(item).some(({ status }) => status === "open"))
          throw new Error(`${item.name} is waiting for his answer on a card, so it can't be ${current.verb} yet.`);
        const answer = card?.type === "approval" ? card.close?.answer?.type : undefined;
        if (answer && answer !== "approve") throw new Error(`He didn't approve ${item.name}. Put it under not_done.`);
        if (item.state !== "done") {
          if (item.startedAt === undefined)
            throw new Error(`${item.name} was never started. Mark an item with now when you start it.`);
          marks.push({ name: item.name, state: "done", note: done.proof });
        }
      }
      for (const name of not_done?.items ?? []) {
        const item = find(name);
        if (item.state === "done") throw new Error(`${item.name} is already ${current.verb}: ${item.note}.`);
        marks.push({ name: item.name, state: "not-done", note: not_done!.why });
      }
      if (now) {
        const item = find(now);
        if (item.state === "done")
          throw new Error(`${item.name} is already ${current.verb}: ${item.note}. Don't do it again.`);
        const other = works.find((work) => work.id === item.workId);
        const elsewhere = item.state === "now" && item.workId !== workId;
        if (elsewhere) throw new Error(`${other?.worker ?? "The manager"} is on ${item.name}. Take another item.`);
        marks.push({ name: item.name, state: "now" });
      }
      const mark = { type: "list.marked" as const, ...event, ...(workId ? { workId } : {}), marks };
      const before = current;
      const next = marks.length ? listsAfter(after, { ...mark, ...at }).find(({ id }) => id === known.id)! : current;
      const why = marks.length ? newRunOfReason(next, before) : null;
      const goesOn = next.items.some(({ state }) => state === "left" || state === "now");
      log.append(
        ...(isNew ? [changed] : []),
        ...(marks.length ? [mark] : []),
        ...(why
          ? [
              {
                type: "item.added" as const,
                item: {
                  kind: "bot" as const,
                  id: newId(),
                  botId,
                  at: Date.now(),
                  text: `3 in a row not ${next.verb}, for the same reason: ${why}.${goesOn ? " I'm going on with the rest." : ""}`,
                  harness: null,
                  ...(privateTurn(botId) ? { privateToChat: true as const } : {}),
                },
              },
            ]
          : []),
      );
      return `${next.title}: ${standing(log.state(), next, Date.now())}`;
    },
  });
}
