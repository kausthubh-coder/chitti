import { expect, test } from "bun:test";
import { Command, JOB_MAX } from "./protocol.ts";
import { anotherLook, nameProblem, newBotCommand, newBotId, ownLook, readyBots } from "./readyBots.logic.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const withBot = (id: string, name?: string) =>
  applyEvent(emptyState(), {
    type: "bot.created",
    seq: 1,
    at: 1,
    bot: { id, name, color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 1 },
  });

test("a ready-made bot he already has, by id or by name, isn't offered again", () => {
  const ids = (state = emptyState()) => readyBots(state).map(({ id }) => id);
  expect(ids()).toEqual(["school", "inbox", "errands", "research", "code", "money", "career"]);
  expect(ids(withBot("money"))).not.toContain("money");
  expect(ids(withBot("bills", "Money"))).not.toContain("money");
});

test("every ready-made bot starts on Ask with only its own job, and greets him", () => {
  for (const { id, job, look } of readyBots(emptyState())) {
    const command = newBotCommand(emptyState(), { name: id, job, look });
    expect(Command.parse(command)).toEqual(command);
    expect(command).toMatchObject({
      id,
      job,
      apps: [],
      screenAccess: { browser: true, mac: true, downloads: "ask" },
      greet: true,
    });
    expect(job.length).toBeLessThan(JOB_MAX);
  }
});

test("his own bot gets an id from its name, in any script, and never one that is taken", () => {
  expect(newBotId(emptyState(), "Garden")).toBe("garden");
  expect(newBotId(emptyState(), "2nd Café & Tea!")).toBe("nd-cafe-tea");
  expect(newBotId(emptyState(), "दोस्त")).toBe("bot");
  expect(newBotId(emptyState(), "Team")).toBe("team-2");
  expect(newBotId(withBot("garden"), "Garden!")).toBe("garden-2");
  const long = newBotId(emptyState(), "a very long name for one little bot");
  expect(Command.safeParse({ type: "bot.create", id: long, job: "" }).success).toBe(true);
  expect(nameProblem(withBot("x", "Garden"), " garden ")).toBe("That name is taken. Try another.");
  expect(nameProblem(emptyState(), "garden")).toBeNull();
});

test("tapping the character walks through every color and shape and keeps what it wears", () => {
  let look = { ...ownLook(emptyState()), accessory: "scarf" as const } as ReturnType<typeof ownLook>;
  const seen = new Set<string>();
  for (let i = 0; i < 21; i++) {
    look = anotherLook(look);
    seen.add(`${look.color}${look.blob}`);
    expect(look.accessory).toBe("scarf");
  }
  expect(seen.size).toBe(21);
});
