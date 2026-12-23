import { expect, test } from "bun:test";
import { codeFrom, type Mail } from "./emailedCode.logic.ts";

const SINCE = Date.UTC(2026, 11, 22, 20, 0, 0, 400);
const mail = (extra: Partial<Mail> = {}): Mail => ({
  messageTimestamp: SINCE + 8_000,
  sender: "Cengage <no-reply@mail.cengage.com>",
  subject: "Sign in to Cengage",
  messageText: "Your verification code is 482913. It expires in 10 minutes.",
  ...extra,
});
const read = (...mails: Mail[]) => codeFrom(mails, "account.cengage.com", SINCE);
const text = (messageText: string, subject = "Sign in") => read(mail({ messageText, subject }));

test("the code is found however the mail is written", () => {
  expect(read(mail())).toBe("482913");
  expect(text("Hello,", "482913 is your Cengage code")).toBe("482913");
  expect(
    text("Enter this code to continue\n\n  482 913  \n\n(c) 2026 Cengage\n200 Pier 4 Blvd, Boston, MA 02210"),
  ).toBe("482913");
  expect(text("Your 2FA code is 4829. It works until 5PM.")).toBe("4829");
  expect(text("Your code is 482913 and expires on December 22, 2026.")).toBe("482913");
  expect(
    text(
      "<html><head><style>.a{width:600px;color:#112233}</style></head><body><table><tr><td>Your sign-in code</td></tr><tr><td><b style='font-size:20px'>482913</b></td></tr></table><p>&copy; 2026 Cengage</p></body></html>",
    ),
  ).toBe("482913");
});

test("a body that comes only as encoded parts is read, plain text first", () => {
  const data = (words: string) => ({ data: Buffer.from(words).toString("base64url") });
  const payload = {
    mimeType: "multipart/alternative",
    parts: [
      { mimeType: "text/plain", body: data("Your code is 482913.") },
      { mimeType: "text/html", body: data("<p>Your code is <b>482913</b></p>") },
    ],
  };
  expect(read(mail({ messageText: "", payload }))).toBe("482913");
  expect(read(mail({ messageText: null, payload: payload.parts[1] }))).toBe("482913");
});

test("only mail that came after the step began, from the site's own domain, counts", () => {
  expect(read(mail({ messageTimestamp: SINCE - 2_000 }))).toBe("none");
  expect(read(mail({ messageTimestamp: new Date(SINCE + 5_000).toISOString() }))).toBe("482913");
  expect(read(mail({ messageTimestamp: "not a date" }))).toBe("none");
  for (const sender of [
    "Cengage <no-reply@cengage-login.com>",
    '"no-reply@cengage.com" <no-reply@evil.example.net>',
    "no-reply@cengage.com, x@evil.example.net",
    "Cengage",
    "",
  ])
    expect(read(mail({ sender }))).toBe("none");
  expect(read(mail({ sender: "no-reply@cengage.com" }))).toBe("482913");
});

test("RefusesToGuess: two codes, or a number that may be something else, is unsure", () => {
  expect(read(mail(), mail({ messageText: "Your verification code is 771204." }))).toBe("unsure");
  expect(read(mail(), mail())).toBe("482913");
  expect(text("Your code is 482913. Your backup code is 771204.")).toBe("unsure");
  expect(text("We sent a code to your phone ending in 4282.")).toBe("unsure");
  expect(text("Enter the code for account 12345678.")).toBe("unsure");
  expect(text("Your code is G-482913.")).toBe("unsure");
  expect(text("Your code is AB12CD.")).toBe("unsure");
  expect(text("Your code is below\nAB12CD")).toBe("unsure");
  expect(text("Your promo code is 482913.")).toBe("unsure");
});

test("a mail with no code in it is not a candidate", () => {
  expect(text("Thanks for your order 482913.")).toBe("none");
  expect(text("Use this link to get your code: https://cengage.com/c?code=482913")).toBe("none");
  expect(text("Call 919-555-0142 if you didn't ask for a code.")).toBe("none");
  expect(read()).toBe("none");
});

test("a job application system mails its codes from its own domain, and only that system's page takes them", () => {
  const sent = mail({ sender: "Halden <halden@myworkday.com>" });
  expect(codeFrom([sent], "halden.wd5.myworkdayjobs.com", SINCE)).toBe("482913");
  expect(codeFrom([sent], "careers-halden.icims.com", SINCE)).toBe("none");
  expect(read(sent)).toBe("none");
  const lookalike = mail({ sender: "Halden <halden@myworkday.com.example.test>" });
  expect(codeFrom([lookalike], "halden.wd5.myworkdayjobs.com", SINCE)).toBe("none");
});
