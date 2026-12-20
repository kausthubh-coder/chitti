import { describe, expect, test } from "bun:test";
import { emailFromRaw, gmailSendOf, rawOfDraft } from "./email.logic.ts";

const raw = (mime: string) => Buffer.from(mime.replace(/\n/g, "\r\n"), "utf8").toString("base64url");

describe("emailFromRaw", () => {
  test("reads a plain message the way a bot builds it", () => {
    const message = raw(
      [
        "From: Kausthubh <k@school.edu>",
        'To: "Lee, Dana" <lee@school.edu>, ta@school.edu',
        "Cc: advisor@school.edu",
        "Subject: PS4 extension",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Hi Professor Lee,",
        "",
        "Could I have until Friday?",
      ].join("\n"),
    );
    expect(emailFromRaw(message)).toEqual({
      from: "Kausthubh <k@school.edu>",
      to: ['"Lee, Dana" <lee@school.edu>', "ta@school.edu"],
      cc: ["advisor@school.edu"],
      subject: "PS4 extension",
      body: "Hi Professor Lee,\n\nCould I have until Friday?",
    });
  });

  test("picks the plain part of a multipart message and decodes its encodings", () => {
    const message = raw(
      [
        "To: lee@school.edu",
        "Subject: =?UTF-8?B?w4l0dWRlIGRlIGNhcw==?=",
        'Content-Type: multipart/alternative; boundary="b1"',
        "",
        "--b1",
        "Content-Type: text/html; charset=utf-8",
        "",
        "<p>html version</p>",
        "--b1",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: quoted-printable",
        "",
        "Caf=C3=A9 at noon, a long line that wraps=",
        " softly.",
        "--b1--",
      ].join("\n"),
    );
    expect(emailFromRaw(message)).toEqual({
      from: null,
      to: ["lee@school.edu"],
      cc: [],
      subject: "Étude de cas",
      body: "Café at noon, a long line that wraps softly.",
    });
  });

  test("falls back to the html part as text when there is no plain part", () => {
    const message = raw(
      [
        "To: a@b.com",
        "Subject: Hi",
        "Content-Type: text/html; charset=utf-8",
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from("<div>Line one<br>Line &amp; two</div>").toString("base64"),
      ].join("\n"),
    );
    expect(emailFromRaw(message)?.body).toBe("Line one\nLine & two");
  });

  test("gives up on a message with no recipients", () => {
    expect(emailFromRaw(raw("Subject: nobody\n\nbody"))).toBeNull();
  });

  test("discloses blind-copy recipients even without a To header", () => {
    const email = emailFromRaw(raw("Bcc: first@example.test,\n second@example.test\n\nbody"));
    expect(email?.bcc).toEqual(["first@example.test", "second@example.test"]);
  });
});

describe("gmailSendOf", () => {
  test("reads direct, reply, forward and saved-draft arguments", () => {
    expect(
      gmailSendOf("GMAIL_SEND_EMAIL", { recipient_email: "a@example.test", body: "Hello", subject: "Note" }),
    ).toEqual({
      email: { from: null, to: ["a@example.test"], cc: [], bcc: [], body: "Hello", subject: "Note" },
      attachments: [],
      reference: undefined,
    });
    expect(
      gmailSendOf("GMAIL_REPLY_TO_THREAD", {
        thread_id: "thread",
        recipient_email: "a@example.test",
        message_body: "Reply",
      }),
    ).toMatchObject({
      email: { to: ["a@example.test"], body: "Reply" },
      reference: ["Gmail thread", "thread"],
    });
    expect(
      gmailSendOf("GMAIL_FORWARD_MESSAGE", {
        message_id: "message",
        recipients: ["a@example.test"],
        additional_text: "Forward",
      }),
    ).toMatchObject({
      email: { to: ["a@example.test"], body: "Forward" },
      reference: ["Forwarded Gmail message", "message"],
    });
    expect(gmailSendOf("GMAIL_SEND_DRAFT", { user_id: "me", draft_id: "r-123" })).toEqual({ draftId: "r-123" });
    expect(gmailSendOf("GMAIL_FETCH_EMAILS", {})).toBeNull();
  });

  test("reads the raw message out of a GMAIL_GET_DRAFT answer", () => {
    expect(rawOfDraft(JSON.stringify({ id: "r-1", message: { id: "m", raw: "abc" } }))).toBe("abc");
    expect(rawOfDraft("not json")).toBeNull();
  });
});
