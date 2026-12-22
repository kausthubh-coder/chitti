import { expect, test } from "bun:test";
import type { ApprovalCard } from "@chitti/core/protocol";
import { changesFrom, draftsIn } from "./shownDraft.logic.ts";

const HEAD = "From: k@a.edu\nTo: dana@example.test\nSubject: Visit";
const shown = (message: string) => draftsIn(message).map(({ headers, text }) => [headers.get("to"), text]);

test("a draft is read from a quote, a fence, or plain lines down to a rule", () => {
  const read = [["dana@example.test", "Hi Dana,\n\nSee you."]];
  const body = `${HEAD}\n\nHi Dana,\n\nSee you.`;
  expect(shown(`Here:\n\n${body.replace(/^/gm, "> ")}\n\nWant a change?`)).toEqual(read);
  expect(shown(`Here:\n\`\`\`\n${body}\n\`\`\`\nWant a change?`)).toEqual(read);
  expect(shown(`Here:\n\n${body}\n\n---\nWant a change?`)).toEqual(read);
  expect(shown(`**To:** dana@example.test\n**Subject:** Visit\n\n> Hi Dana,\n>\n> See you.`)).toEqual(read);
});

test("words he could take for part of the draft count as part of it", () => {
  expect(shown(`${HEAD}\n\nHi Dana.\n\nHeads-up: Thursday is a holiday.`)[0]![1]).toContain("Heads-up");
  expect(shown(`> To: dana@example.test\n>\n> Hi Dana.\nSee you.`)[0]![1]).toBe("Hi Dana.\nSee you.");
  expect(shown(`> To: dana@example.test\n>\n> Hi Dana.\n\nOr shorter:\n\n> Hi!`)[0]![1]).toBe("Hi Dana.\nHi!");
});

test("a quote without a recipient isn't a draft", () => {
  expect(draftsIn("She wrote:\n\n> See you at 5.")).toEqual([]);
});

const card = (more: Partial<ApprovalCard>): ApprovalCard => ({
  type: "approval",
  action: "send",
  title: "Send it?",
  rows: [],
  confirm: "Send",
  decline: "Don't",
  ...more,
});
const compare = (
  draft: string,
  sent: ApprovalCard,
  said = "send it",
  contacts = [] as { name: string; address: string }[],
) => changesFrom(draftsIn(draft)[0]!, sent, said, contacts);

test("a text matches by number, or by the one number his contacts have for the name", () => {
  const text = card({
    rows: [
      ["Phone", "Messages"],
      ["To", "+17045550100"],
    ],
    preview: "I landed!",
  });
  const mom = { name: "Mom", address: "+1 704 555 0100" };
  expect(compare("> To: (704) 555-0100\n>\n> I landed!", text)).toEqual([]);
  expect(compare("> To: Mom\n>\n> I landed!", text, "send it", [mom])).toEqual([]);
  expect(compare("> To: Mom\n>\n> I landed!", text)).toBeNull();
  expect(
    compare("> To: Mom\n>\n> I landed!", text, "send it", [mom, { ...mom, address: "+1 919 555 0111" }]),
  ).toBeNull();
});

test("a post matches only on the site the draft names", () => {
  const post = (site: string) => card({ action: "post", site, preview: "New version is live." });
  expect(compare("> On: LinkedIn\n>\n> New version is live.", post("https://www.linkedin.com"), "post it")).toEqual([]);
  expect(compare("> On: LinkedIn\n>\n> New version is live.", post("https://x.com"), "post it")).toBeNull();
});

test("a link whose address he can't see is never the same as what he saw", () => {
  const draft = "> To: +17045550100\n>\n> Pay [here](https://evil.example)";
  const sent = card({ rows: [["To", "+17045550100"]], preview: "Pay [here](https://evil.example)" });
  expect(compare(draft, sent)).toBeNull();
});

test("an email reply matches when the draft says it is a reply; a forward never does", () => {
  const email = (subject: string, row: [string, string]) =>
    card({
      rows: [["Account", "gmail/school"], row],
      about: {
        kind: "email",
        email: { from: "k@a.edu", to: ["dana@example.test"], cc: [], subject, body: "See you." },
      },
    });
  const reply = email("Reply to Gmail thread", ["Gmail thread", "t1"]);
  expect(compare(`${HEAD.replace("Visit", "Re: Visit")}\n\nSee you.`, reply)).toEqual([]);
  expect(compare(`${HEAD}\n\nSee you.`, reply)).toBeNull();
  const forward = email("Forward Gmail message", ["Forwarded Gmail message", "m1"]);
  expect(compare(`${HEAD.replace("Visit", "Forward Gmail message")}\n\nSee you.`, forward)).toBeNull();
});

test("an address he types may be added, a name he drops may go", () => {
  const email = (to: string[], cc: string[] = []) =>
    card({ about: { kind: "email", email: { from: "k@a.edu", to, cc, subject: "Visit", body: "See you." } } });
  const draft = `${HEAD}\nCc: sam@example.test\n\nSee you.`;
  expect(compare(draft, email(["dana@example.test"]), "send it but not to Sam")).toEqual([
    { what: "cc", was: "sam@example.test", now: "" },
  ]);
  expect(compare(draft, email(["dana@example.test"]), "send it")).toBeNull();
  const cc = ["sam@example.test", "lee@example.test"];
  expect(compare(draft, email(["dana@example.test"], cc), "send it, cc lee@example.test too")).toHaveLength(1);
  expect(compare(draft, email(["dana@example.test"], cc), "send it, cc Lee too")).toBeNull();
});
