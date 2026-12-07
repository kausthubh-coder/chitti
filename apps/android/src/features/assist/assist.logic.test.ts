import { expect, test } from "bun:test";
import { prepareAssistContext } from "./assist.logic";

const screen = { package: "com.android.chrome", url: null, title: null, text: "", structuredData: null };

test("the phone strips a visible password and code before building its command", () => {
  expect(
    prepareAssistContext({
      ...screen,
      url: "https://moodle.school.edu/course#otp=628194",
      text: "Problem set 5\nPassword: fake-password-for-test\nVerification code\n628194\nDue December 9, 2026",
      structuredData: JSON.stringify({
        name: "Problem set 5",
        dueDate: "2026-12-09",
        contentUrl: "/work.pdf?token=fake",
        password: "fake-password-in-metadata",
      }),
    }),
  ).toEqual({
    package: "com.android.chrome",
    url: "https://moodle.school.edu/course",
    title: "Problem set 5",
    text: "Problem set 5\nPassword: [removed]\nVerification code\n[removed]\nDue December 9, 2026",
    details: { due: "2026-12-09", file: "https://moodle.school.edu/work.pdf" },
  });
});

test("blocked and private apps send no screen context", () => {
  for (const name of [
    "com.x8bit.bitwarden",
    "com.azure.authenticator",
    "com.chase.sig.android",
    "dev.kausthubh.chitti",
  ])
    expect(prepareAssistContext({ ...screen, package: name, text: "Test secret" })).toBeNull();
  expect(prepareAssistContext(null)).toBeNull();
});

test("URLs share the page path and discard credentials, queries and fragments", () => {
  expect(
    prepareAssistContext({
      ...screen,
      url: "https://user:fixture@moodle.school.edu?next=/secret",
      text: "Read https://moodle.school.edu#next=/secret",
    }),
  ).toEqual({
    package: "com.android.chrome",
    url: "https://moodle.school.edu/",
    text: "Read https://moodle.school.edu/",
  });
});
