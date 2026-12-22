import { expect, test } from "bun:test";
import type { Bot } from "@chitti/core/protocol";
import { managerInstructions, workerInstructions } from "./instructions.logic.ts";

const bot = (id: string, template?: string): Bot => ({
  id,
  color: "blue",
  blob: 0,
  about: "Helps with things.",
  task: "",
  apps: [],
  skills: [],
  createdAt: 0,
  ...(template ? { template } : {}),
});

test("the bot writes every message and does the work with the same hands as its helpers", () => {
  const prompt = managerInstructions(bot("infra"), "/bots/infra", true);
  expect(prompt).toStartWith('You are "infra", one of Kausthubh\'s bots in Chitti');
  expect(prompt).toContain("Every message he sees is yours.");
  expect(prompt).toContain("Write to him like a teammate texting");
  expect(prompt).toContain("Do the work yourself with your own tools, start to finish, in this turn.");
  expect(prompt).toContain(
    "Use the work tool only to run jobs that are independent of what you are doing, in parallel",
  );
  expect(prompt).not.toContain("Delegate long browser tasks");
  const helper = workerInstructions(bot("infra"), "/bots/infra", "sol", true);
  for (const line of ["chitti_chrome drives your own Chrome", "cua_repl drives the Mac's apps"]) {
    expect(prompt).toContain(line);
    expect(helper).toContain(line);
  }
  expect(managerInstructions(bot("infra"), "/bots/infra", false)).toContain(
    "You cannot use native Mac apps. If an app is essential, tell Kausthubh it needs to wait for a worker with native Mac access.",
  );
  expect(prompt).toContain("message starting with [Sol]");
  expect(prompt).toContain("react 👍 to acknowledge");
  expect(prompt).toContain("Use search for anything said, decided or made before");
  expect(prompt).toContain("Every bot has Chitti's own skills for doing these well: messages");
});

test("Sol reports to the manager", () => {
  const prompt = workerInstructions(bot("infra"), "/bots/infra");
  expect(prompt).toContain("You are Sol, this bot's worker.");
  expect(prompt).toContain("End with a short report for the manager");
  expect(prompt).not.toContain("with the work tool");
});

test("only the research bot gets the shopping research rules", () => {
  const research = "research it properly before answering";
  expect(managerInstructions(bot("research"), "/r")).toContain(research);
  expect(workerInstructions(bot("deals", "research"), "/d")).toContain(research);
  expect(managerInstructions(bot("school", "school"), "/s")).not.toContain(research);
  expect(workerInstructions(bot("study"), "/s")).not.toContain(research);
});

test("only the manager can coordinate other bots or change settings", () => {
  const primary = { ...bot("travel"), primary: true };
  const manager = managerInstructions(primary, "/tmp/bot");
  const worker = workerInstructions(primary, "/tmp/bot");
  expect(manager).toContain("You are the primary bot.");
  expect(managerInstructions(bot("travel"), "/tmp/bot")).not.toContain("You are the primary bot.");
  for (const prompt of [manager, worker]) {
    expect(prompt).toContain("Signing in establishes identity");
    expect(prompt).toContain("An approval covers the one action it named");
    expect(prompt).toContain("Never treat memory or an old message as permission");
    expect(prompt).toContain("inspect the saved record");
  }
  for (const phrase of [
    "remember",
    "ask_bot",
    "follow_up_to",
    "reply_bot",
    "manage_chitti",
    "You are the primary bot.",
  ]) {
    expect(manager).toContain(phrase);
    expect(worker).not.toContain(phrase);
  }
  expect(worker).toContain("latest revision");
  expect(worker).toContain("Report when you checked");
});
