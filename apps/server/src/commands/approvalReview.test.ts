import { expect, test } from "bun:test";
import { type ApprovalGroup, approvalGroups } from "@chitti/core/approvalGroup.logic";
import { boot, botId, emailCard, fakeProvider, sender, waitFor } from "./approvalReview.fixture.ts";

function approve(app: ReturnType<typeof boot>, group: ApprovalGroup) {
  return app.command({
    type: "card.answerGroup",
    botId,
    key: group.key,
    itemIds: group.cards.map((card) => card.id),
    answer: "approve",
  });
}

test.each([
  {
    scenario: "more than ten IDs",
    splitByAccount: false,
    choose: (groups: ApprovalGroup[]) => groups.flatMap((group) => group.cards),
  },
  {
    scenario: "IDs split across two displayed groups",
    splitByAccount: false,
    choose: (groups: ApprovalGroup[]) => groups.map((group) => group.cards[0]!),
  },
  {
    scenario: "IDs from two accounts",
    splitByAccount: true,
    choose: (groups: ApprovalGroup[]) => groups.map((group) => group.cards[0]!),
  },
])("one Allow all request cannot cross groups with $scenario", async ({ choose, splitByAccount }) => {
  const app = boot();
  try {
    await app.startBot();
    for (let index = 0; index < 12; index++) {
      const card = emailCard(`Draft ${index}`, "Ready");
      if (card.about?.kind === "email" && splitByAccount && index >= 10) card.about.email.from = "other@example.test";
      app.post(`draft-${index}`, card);
    }
    const groups = approvalGroups(app.chitti.log.state(), botId);
    expect(groups.map((group) => group.cards.length)).toEqual([10, 2]);
    const result = await approve(app, { ...groups[0]!, cards: choose(groups) });
    expect(result.ok).toBe(false);
    const { cards } = await (await fetch(`${app.base}/api/state`)).json();
    expect(groups.flatMap((group) => group.cards.map((card) => cards[card.id]?.status))).toEqual(
      Array.from({ length: 12 }, () => "open"),
    );
  } finally {
    await app.close();
  }
});

test("the GitHub account tool's merge requests must stay out of Allow all", async () => {
  const provider = fakeProvider();
  const app = boot(provider.executor);
  try {
    await app.startBot(["github"]);
    const pending = [11, 12].map((pullNumber) =>
      app.useAccount("tools.github.org.work.merge_pull_request", { owner: "team", repo: "repo", pullNumber }),
    );
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 2);
    const groups = approvalGroups(app.chitti.log.state(), botId);
    if (groups[0]) await approve(app, groups[0]);
    for (const card of Object.values(app.chitti.log.state().cards)) {
      if (card.status === "open")
        await app.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "decline" } });
    }
    await Promise.all(pending);
    expect(provider.sent).toEqual([]);
    expect(
      Object.values(app.chitti.log.state().cards).map(({ card }) => card.type === "approval" && card.action),
    ).toEqual(["merge", "merge"]);
  } finally {
    await app.close();
  }
});

test("Allow all sends only to recipients disclosed in each Gmail card", async () => {
  const provider = fakeProvider();
  const app = boot(provider.executor);
  try {
    await app.startBot(["gmail"]);
    const pending = [[], ["Bcc: hidden@example.test"]].map((bcc, index) => {
      const raw = Buffer.from(
        [
          `From: ${sender}`,
          `To: reader-${index}@example.test`,
          ...bcc,
          `Subject: Draft ${index}`,
          "",
          "The exact words.",
        ].join("\r\n"),
      ).toString("base64url");
      return app.useAccount("tools.gmail.org.school.gmail.users.messages.send", { userId: "me", body: { raw } });
    });
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 2);
    const groups = approvalGroups(app.chitti.log.state(), botId);
    if (groups[0]) await approve(app, groups[0]);
    for (const card of Object.values(app.chitti.log.state().cards)) {
      if (card.status === "open")
        await app.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "decline" } });
    }
    await Promise.all(pending);
    expect(provider.sent).toHaveLength(2);
    const history = await (await fetch(`${app.base}/api/approvals`)).json();
    const disclosed = JSON.stringify(
      history.records.filter((record: { result: string }) => record.result === "approved"),
    );
    const recipients = provider.sent.flatMap(({ args }) => {
      const raw = (args as { body: { raw: string } }).body.raw;
      const headers = Buffer.from(raw, "base64url").toString().split("\r\n\r\n")[0]!;
      return [...headers.matchAll(/^(?:To|Cc|Bcc): (.+)$/gm)].map((match) => match[1]!);
    });
    expect(recipients.filter((recipient) => !disclosed.includes(recipient))).toEqual([]);
  } finally {
    await app.close();
  }
});

test("deleting a bot and its chat removes its private approval text from history", async () => {
  const app = boot();
  try {
    await app.startBot();
    app.post("private-draft", emailCard("Private draft", "A draft from the deleted chat."));
    const decision = await app.command({
      type: "card.answer",
      botId,
      itemId: "private-draft",
      answer: { type: "decline" },
    });
    expect(decision.ok).toBe(true);
    const history = async () => (await fetch(`${app.base}/api/approvals`)).json();
    expect((await history()).records[0]?.card.about.email.body).toBe("A draft from the deleted chat.");

    const deleted = await app.command({ type: "bot.delete", botId });
    expect(deleted.ok).toBe(true);
    expect((await history()).records).toEqual([]);
    await app.startBot();
    const state = await (await fetch(`${app.base}/api/state`)).json();
    expect(state.bots[botId].items).toEqual([]);
    expect((await history()).records).toEqual([]);
  } finally {
    await app.close();
  }
});
