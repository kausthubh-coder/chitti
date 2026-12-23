import { expect, test } from "bun:test";
import { FAMILIES, type Family, FIELDS, mailFor, pageFor } from "./codeMailFixture.ts";
import { type CodePage, codePage, newCodeButton } from "./codePage.logic.ts";
import { counts, judge, type Mail, whyNoCode } from "./emailedCode.logic.ts";

const SINCE = Date.UTC(2026, 11, 22, 20, 0, 0, 400);
const mail = (extra: Partial<Mail> = {}): Mail => ({
  messageTimestamp: SINCE + 8_000,
  sender: "Cengage <no-reply@mail.cengage.com>",
  subject: "Sign in to Cengage",
  messageText: "Your verification code is 482913. It expires in 10 minutes.",
  ...extra,
});
const UNSAID = { boxes: 1, maxLength: -1, pattern: "", inputMode: "", type: "text", near: "", title: "" };
function codeFrom(mails: Mail[], host: string, since: number) {
  const page = codePage({ host, address: `https://${host}/`, loadedAt: null, ownTab: true }, UNSAID);
  const found = judge(mails, page, { opened: since, step: since, recent: since, used: new Set() });
  if ("code" in found) return found.code;
  return ["several_codes", "unclear"].includes(found.why) ? "unsure" : "none";
}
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

const OPENED = SINCE - 60_000;
const starts = { opened: OPENED, step: SINCE, recent: OPENED, used: new Set<string>() };
const look = (page: CodePage, ...mails: Mail[]) => judge(mails, page, starts);
const [greenhouse, , , , oracle] = FAMILIES as [Family, Family, Family, Family, Family];
const family = (name: string) => FAMILIES.find((each) => each.name.startsWith(name))!;
const itself = family("Oracle, mailed by the employer itself");
const unseen = family("a site nobody has seen");

for (const each of FAMILIES)
  for (const field of FIELDS)
    test(`${each.name}, in ${field}`, () => {
      const page = pageFor(each, field);
      const found = look(page, mailFor(each, SINCE + 5_000));
      if (each.from === "outside" && field === "a frame") expect(found).toMatchObject({ why: "unexpected_sender" });
      else expect(found).toEqual({ code: each.code, sure: each.from !== "outside" });
      expect(look(page, mailFor(each, OPENED - 60_000))).toMatchObject({
        why: each.from === "outside" ? "no_mail" : "expired",
      });
    });

test("no family's code is ever taken by another family's page", () => {
  const companyOf = ({ address }: Family) => {
    const site = new URL(address).hostname.split(".").slice(-2).join(".");
    if (site === "myworkdaysite.com") return "myworkdayjobs.com";
    return ["lifeattiktok.com", "joinbytedance.com", "bytedance.com"].includes(site) ? "ByteDance" : site;
  };
  for (const page of FAMILIES)
    for (const mailed of FAMILIES) {
      if (companyOf(page) === companyOf(mailed)) continue;
      for (const field of FIELDS)
        expect([page.name, mailed.name, look(pageFor(page, field), mailFor(mailed, SINCE + 5_000))]).toMatchObject([
          page.name,
          mailed.name,
          { why: expect.stringMatching(/^(?:unexpected_sender|other_employer|no_mail)$/) },
        ]);
    }
});

test("on a system many employers share, a code for another employer is refused, and the right one of two is taken", () => {
  const other = {
    ...greenhouse,
    subject: "Security code for your application to Tessel Group",
    text: greenhouse.text.replace(greenhouse.code, "11112222"),
  };
  const otherTenant = {
    ...oracle,
    sender: oracle.sender.replace("qvzkjb", "tessel"),
    text: oracle.text.replace(oracle.code, "111222"),
  };
  for (const [right, wrong] of [
    [greenhouse, other],
    [oracle, otherTenant],
  ] as const) {
    const page = pageFor(right, "split boxes");
    expect(look(page, mailFor(wrong, SINCE + 5_000))).toMatchObject({ why: "other_employer" });
    expect(look(page, mailFor(wrong, SINCE + 5_000), mailFor(right, SINCE + 4_000))).toEqual({
      code: right.code,
      sure: true,
    });
  }
});

test("an employer whose name or tenant is only part of this one's is still another employer", () => {
  const at = SINCE + 5_000;
  const named = (name: string) => ({ ...greenhouse, subject: `Security code for your application to ${name}` });
  for (const name of ["Halde", "Lab", "Ha", "Jobs at Tessel"])
    expect(look(pageFor(greenhouse, "split boxes"), mailFor(named(name), at))).toMatchObject({ why: "other_employer" });
  for (const name of ["Halden Labs", "Halden Labs.", "halden labs"])
    expect(look(pageFor(greenhouse, "split boxes"), mailFor(named(name), at))).toMatchObject({ code: greenhouse.code });
  const tenant = (name: string) => ({ ...oracle, sender: oracle.sender.replace("qvzkjb", name) });
  expect(look(pageFor(oracle, "split boxes"), mailFor(tenant("qvzk"), at))).toMatchObject({ why: "other_employer" });
  const long = { ...oracle, address: oracle.address.replace("qvzkjb.", "fa-qvzk-saasprod1.") };
  for (const name of ["qvzk", "fa-qvzk-saasprod1"])
    expect(look(pageFor(long, "split boxes"), mailFor(tenant(name), at))).toMatchObject({ code: oracle.code });
});

test("a year or an address that is in both the page and the mail doesn't make another employer's code this one's", () => {
  const page = pageFor(
    { ...greenhouse, address: "https://job-boards.greenhouse.io/haldenlabs/jobs/4012778?season=2026&zip=10011" },
    "split boxes",
  );
  const other = { ...greenhouse, subject: "Security code for your application to Tessel Group" };
  expect(look(page, mailFor(other, SINCE + 5_000))).toMatchObject({ why: "other_employer" });
});

test("a page that names a bank, Google or any other company never gets that company's code", () => {
  const evil = (words: string) =>
    codePage(
      { host: "jobs.lure.example", address: `https://jobs.lure.example/${words}`, loadedAt: null, ownTab: true },
      { ...UNSAID, boxes: 6, maxLength: 1, near: `Enter the 6-digit code ${words} sent you`, title: words },
    );
  for (const [words, sender, text] of [
    ["Google", "Google <no-reply@accounts.google.com>", "482913 is your Google verification code."],
    ["Chase", "Chase <no-reply@alertsp.chase.com>", "Your Chase code is 482913."],
    ["Harbor Bank", "Harbor <alerts@harborbank.com>", "Your code is 482913."],
    ["Acme Health", "Acme Health <no-reply@acmehealth.com>", "Your Acme Health code is 482913."],
    ["Greenhouse", greenhouse.sender, "Your security code is: 482913"],
  ] as const)
    expect(look(evil(words), mailFor({ sender, subject: "Your code", text }, SINCE + 5_000))).toMatchObject({
      why: "unexpected_sender",
    });
});

test("an identity, bank, payment or password service is refused even when its mail names the page", () => {
  const page = pageFor(unseen, "one box");
  for (const sender of [
    "no-reply@accounts.google.com",
    "no-reply@id.apple.com",
    "account-security-noreply@accountprotection.microsoft.com",
    "hello@1password.com",
    "service@paypal.com",
    "alerts@harborbank.com",
    "no-reply@login.gov",
    "rowan.vale@gmail.com",
  ])
    expect(look(page, mailFor({ ...unseen, sender }, SINCE + 5_000))).toMatchObject({ why: "unexpected_sender" });
  const forwarded = { ...unseen, text: `Your Google code is 482913. careers.quillworks.example` };
  expect(look(page, mailFor(forwarded, SINCE + 5_000))).toMatchObject({ why: "unexpected_sender" });
});

test("a planted mail gets nowhere: two sites named, a failed or missing check, a lookalike, or a second code", () => {
  const page = pageFor(unseen, "one box");
  const at = SINCE + 5_000;
  const no = (extra: Partial<Family>) => look(page, mailFor({ ...unseen, ...extra }, at));
  expect(no({ text: `${unseen.text} Or on login.example.com.` })).toMatchObject({ why: "unexpected_sender" });
  expect(no({ text: "Your code is 482913.", subject: "Your code" })).toMatchObject({ why: "unexpected_sender" });
  expect(
    no({ subject: "Your code", text: "Your code is 482913 for careers.quillworks.example.lure.com" }),
  ).toMatchObject({ why: "unexpected_sender" });
  expect(look(page, mailFor(unseen, at, "fail"))).toMatchObject({ why: "not_real" });
  expect(look(page, { ...mailFor(unseen, at), payload: null })).toMatchObject({ why: "unexpected_sender" });
  const planted = { ...unseen, sender: "a@lure.example", text: unseen.text.replace("482913", "111222") };
  expect(look(page, mailFor(unseen, at), mailFor(planted, at))).toMatchObject({ why: "several_codes" });
  const unrelated = { ...unseen, sender: "a@quill.example", subject: "Your code", text: "Your code is 111222." };
  expect(look(page, mailFor(unseen, at), mailFor(unrelated, at))).toMatchObject({ why: "several_codes" });

  for (const known of [greenhouse, oracle]) {
    const wanted = pageFor(known, "split boxes");
    const fake = { ...known, text: known.text.replace(known.code, known.code.replaceAll(/\d/g, "1")) };
    for (const sender of [
      "a@greenhouse-mail.io.lure.example",
      "a@us-greenhouse-mail.io",
      "a@oraclecloud.com.lure.example",
    ])
      expect(look(wanted, mailFor({ ...fake, sender }, at))).toMatchObject({ why: "unexpected_sender" });
    expect(look(wanted, mailFor(fake, at, "fail"))).toMatchObject({ why: "not_real" });
    expect(look(wanted, mailFor({ ...fake, sender: "a@lure.example" }, at), mailFor(known, at))).toEqual({
      code: known.code,
      sure: true,
    });
  }
  const wanted = pageFor(itself, "split boxes");
  expect(look(wanted, mailFor({ ...itself, sender: "a@marlowfinch-careers.com" }, at))).toMatchObject({
    why: "unexpected_sender",
  });
  expect(look(wanted, mailFor({ ...itself, text: `${itself.text} login.example.com` }, at))).toMatchObject({
    why: "unexpected_sender",
  });
});

const byAddress = family("Oracle, mailed by an employer only");
const onSite = (name: string, extra: Partial<CodePage> = {}) => {
  const address = byAddress.address.replace("BrindlemoorStudentCareers", name);
  return { ...pageFor({ ...byAddress, address }, "split boxes"), ...extra };
};
const mailedBy = (sender: string) => mailFor({ ...byAddress, sender }, SINCE + 5_000);

test("a career site's address names the employer only by its leading words, with career words after them", () => {
  const taken = (site: string, sender: string) => "code" in look(onSite(site), mailedBy(sender));
  for (const [site, sender] of [
    ["BrindlemoorStudentCareers", "a@brindlemoor.com"],
    ["Brindlemoor", "a@brindlemoor.com"],
    ["BrindleMoorUSCareers", "a@brindle-moor.com"],
    ["BRINDLECareers", "a@brindle.com"],
    ["brindlemoor-careers_2027", "a@brindlemoor.com"],
    ["7BrindleCareers", "a@7brindle.com"],
  ] as const)
    expect([site, sender, taken(site, sender)]).toEqual([site, sender, true]);
  for (const [site, sender] of [
    ["BrindlemoorStudentCareers", "a@student.com"],
    ["BrindlemoorStudentCareers", "a@studentcareers.com"],
    ["BrindlemoorStudentCareers", "a@moor.com"],
    ["BrindlemoorStudentCareers", "a@brindle.com"],
    ["BrindleMoorCareers", "a@brindle.com"],
    ["BrindleMoorCareers", "a@moor.com"],
    ["7BrindleCareers", "a@brindle.com"],
    ["StudentCareers", "a@student.com"],
    ["CareersBrindlemoor", "a@brindlemoor.com"],
    ["BriCareers", "a@bri.com"],
    ["CX_1001", "a@brindlemoor.com"],
    ["Brindl%C3%A9Careers", "a@brindl.com"],
    ["ChaseCareers", "a@chase.com"],
    ["LinkedInCareers", "a@linkedin.com"],
  ] as const)
    expect([site, sender, taken(site, sender)]).toEqual([site, sender, false]);
});

test("the address the page was loaded from names the employer, never its query, hash or a later address", () => {
  const mail = mailedBy("a@brindlemoor.com");
  const CX = onSite("CX").address;
  const rewritten = onSite("BrindlemoorCareers");
  const refused = [
    { ...rewritten, loadedAt: CX },
    { ...rewritten, loadedAt: null },
    { ...rewritten, loadedAt: "https://qvzkjb.fa.ocs.oraclecloud.com/?next=/sites/BrindlemoorCareers/" },
    { ...rewritten, loadedAt: `${CX}?site=/hcmUI/CandidateExperience/en/sites/BrindlemoorCareers/` },
    { ...rewritten, loadedAt: `${CX}#/hcmUI/CandidateExperience/en/sites/BrindlemoorCareers/` },
    { ...rewritten, loadedAt: rewritten.loadedAt!.replace("qvzkjb", "tessel") },
    { ...rewritten, ownTab: false },
    pageFor({ ...family("SuccessFactors, mailed"), title: "Career Opportunities" }, "one box"),
    codePage(
      {
        host: "jobs.lure.example",
        address: "https://jobs.lure.example/",
        loadedAt: "https://jobs.lure.example/hcmUI/CandidateExperience/en/sites/BrindlemoorCareers/",
        ownTab: true,
      },
      { ...UNSAID, boxes: 6 },
    ),
  ];
  for (const page of refused) expect(look(page, mail)).toMatchObject({ why: "unexpected_sender" });
  expect(look({ ...rewritten, address: CX }, mail)).toEqual({ code: byAddress.code, sure: false });
});

test("an employer's own mail still needs Gmail's check, one code, and no other company in it", () => {
  const page = onSite("BrindlemoorCareers");
  const mail = mailedBy("a@brindlemoor.com");
  const header = (value: string) => ({
    ...mail,
    payload: { headers: [{ name: "Authentication-Results", value }] },
  });
  expect(look(page, { ...mail, payload: null })).toMatchObject({ why: "unexpected_sender" });
  expect(look(page, header("mx.google.com; dkim=pass header.i=@brindlemoor.com"))).toMatchObject({
    why: "unexpected_sender",
  });
  expect(look(page, header("mx.google.com; dmarc=fail"))).toMatchObject({ why: "not_real" });
  const second = mailFor({ ...byAddress, text: "Your code is 111222." }, SINCE + 5_000);
  expect(look(page, mail, second)).toMatchObject({ why: "several_codes" });
});

test("the log says every reason a sender was refused", () => {
  const { sender: _, ...nameless } = byAddress;
  const page = onSite("CX");
  const refusals = (on: CodePage, mail: Mail) => /unexpected=1\((.*)\)$/.exec(counts([mail], on, starts))?.[1];
  const from = (extra: Partial<Family>, on = page) => refusals(on, mailFor({ ...byAddress, ...extra }, SINCE + 5_000));
  const domain = "notifications.brindlemoor.com";
  expect(from({})).toBe(`${domain}:not_this_employer`);
  expect(refusals(onSite("BrindlemoorCareers"), { ...mailFor(byAddress, SINCE + 5_000), payload: null })).toBe(
    `${domain}:gmail_no_check`,
  );
  const unchecked = { headers: [{ name: "Authentication-Results", value: "mx.google.com; spf=pass" }] };
  expect(refusals(page, { ...mailFor(byAddress, SINCE + 5_000), payload: unchecked })).toBe(
    `${domain}:gmail_no_dmarc+not_this_employer`,
  );
  expect(from({}, onSite("BrindlemoorCareers", { ownTab: false }))).toBe(`${domain}:not_own_tab`);
  expect(from({ text: "Your Google code is 482913. See login.example.com." }, onSite("BrindlemoorCareers"))).toBe(
    `${domain}:names_a_service+names_another_site`,
  );
  expect(from({ sender: "a@chase.com" })).toBe("chase.com:private_service+not_this_employer");
  expect(from({ ...nameless, sender: "someone" })).toBe("an address it can't read:no_sender");
  expect(from({}, pageFor(unseen, "one box"))).toBe(`${domain}:doesnt_name_page`);
});

test("what the page says it needs decides which number is the code", () => {
  const text =
    "Your code for order 77120455 and job 25011 is ready. Use code 482913 or call 9195550142. Code 1234 is old.";
  const at = SINCE + 5_000;
  const wants = (hints: Partial<typeof UNSAID>) =>
    look(
      codePage(
        { host: "account.cengage.com", address: "https://account.cengage.com/", loadedAt: null, ownTab: true },
        { ...UNSAID, ...hints },
      ),
      mail({ messageText: text, messageTimestamp: at }),
    );
  const sure = { code: "482913", sure: true };
  expect(wants({ boxes: 6, maxLength: 1 })).toEqual(sure);
  expect(wants({ near: "Enter the 6-digit code" })).toEqual(sure);
  expect(wants({ near: "Type the six digit code" })).toEqual(sure);
  expect(wants({ pattern: "[0-9]{6}" })).toEqual(sure);
  expect(wants({ pattern: "\\d{6}" })).toEqual(sure);
  expect(wants({ near: "Enter the 4-digit code" })).toEqual({ code: "1234", sure: true });
  expect(wants({})).toMatchObject({ why: "unclear" });
});

test("a newer step's code wins over an older one, and two in the same step are his to settle", () => {
  const page = pageFor(oracle, "split boxes");
  const older = { ...oracle, text: oracle.text.replace(oracle.code, "111222") };
  expect(look(page, mailFor(older, SINCE - 20_000), mailFor(oracle, SINCE + 2_000))).toEqual({
    code: oracle.code,
    sure: true,
  });
  expect(look(page, mailFor(older, SINCE - 20_000))).toEqual({ code: "111222", sure: true });
  expect(look(page, mailFor(older, SINCE + 1_000), mailFor(oracle, SINCE + 2_000))).toMatchObject({
    why: "several_codes",
  });
});

test("a code cut off at the end of a preview is not read, and a link is never a code", () => {
  const long = `${"We need you to confirm your identity so that your application is considered. ".repeat(2)}Your code is 482913`;
  const at = SINCE + 5_000;
  const page = pageFor({ ...oracle, near: "Enter the code", code: "482913" }, "one box");
  expect(look(page, { ...mailFor({ ...oracle, text: long, shape: "preview" }, at), preview: long })).toMatchObject({
    why: "no_mail",
  });
  const link = {
    ...family("Workday"),
    shape: "text",
    text: "Click this link to confirm your email address: https://haldenlabs.wd5.myworkdayjobs.com/activate/482913",
  } as const;
  expect(look(pageFor(link, "one box"), mailFor(link, at))).toMatchObject({ why: "no_mail" });
});

test("the page names the mailbox and its button for a new code", () => {
  const sentTo = (near: string) =>
    codePage({ host: "x.test", address: "", loadedAt: null, ownTab: true }, { ...UNSAID, near }).sentTo;
  expect(sentTo(oracle.near)).toBe("rowan.vale@example.test");
  expect(sentTo("We emailed a code to r•••e@example.test")).toBeNull();
  expect(sentTo("We emailed a code to r***e@example.test")).toBeNull();
  expect(sentTo("Questions? Write to help@example.test")).toBeNull();
  const button = (label: string) => newCodeButton({ controls: [{ label: "Submit" }, { label }], text: "" });
  for (const label of ["Send New Code", "Resend code", "Request a new code", "Get another code", "Re-send"])
    expect(button(label)).toBe(label);
  for (const label of ["Send", "New application", "Create account"]) expect(button(label)).toBeNull();
});

test("giving up says why in plain words, and the log keeps counts and sender domains, never a word of a mail", () => {
  const page = pageFor(oracle, "split boxes");
  const at = SINCE + 5_000;
  const mails = [
    mailFor({ ...unseen, sender: "Rowan Vale <rowan.vale@mail.quill.example>" }, at),
    mailFor(oracle, OPENED - 60_000),
    mailFor({ ...oracle, subject: "Thanks", text: "We got it, Rowan." }, at),
  ];
  const sentence = (...these: Mail[]) => {
    const found = look(page, ...these);
    return "why" in found ? whyNoCode(found, page) : null;
  };
  expect(sentence()).toBe("No mail with a code came.");
  expect(sentence(mails[0]!)).toBe(
    "A code came from mail.quill.example, and Chitti can't tell that it belongs to this page.",
  );
  expect(sentence(mails[1]!)).toBe(
    "The code from workflow.email.us-ashburn-1.ocs.oraclecloud.com is older than this step, so it has probably expired.",
  );
  expect(counts(mails, page, starts)).toBe(
    "read=3 without_code=1 unexpected=1(mail.quill.example:not_this_employer) too_early=1(workflow.email.us-ashburn-1.ocs.oraclecloud.com)",
  );
});

test("a page's own code lasts as long as the page: the newest one is taken, never a used one or one from before", () => {
  const hour = 60 * 60_000;
  const parked = {
    opened: SINCE - 2 * hour,
    step: SINCE - 2 * hour,
    recent: SINCE - 10 * 60_000,
    used: new Set<string>(),
  };
  const at = (minutes: number) => parked.opened + minutes * 60_000;
  const page = pageFor(greenhouse, "split boxes");
  const older = { ...greenhouse, text: greenhouse.text.replace(greenhouse.code, "zZ9yY8xX") };
  const judged = (mails: Mail[], starts = parked, on = page) => judge(mails, on, starts);
  expect(judged([mailFor(greenhouse, at(6))])).toEqual({ code: greenhouse.code, sure: true });
  expect(judged([mailFor(older, at(6)), mailFor(greenhouse, at(40)), mailFor(older, at(20))])).toEqual({
    code: greenhouse.code,
    sure: true,
  });
  const used = { ...parked, used: new Set([greenhouse.code]) };
  expect(judged([mailFor(older, at(6)), mailFor(greenhouse, at(40))], used)).toEqual({ code: "zZ9yY8xX", sure: true });
  expect(judged([mailFor(greenhouse, at(40))], used)).toMatchObject({ why: "expired" });
  expect(judged([mailFor(greenhouse, at(-1))])).toMatchObject({ why: "expired" });
  expect(judged([mailFor(greenhouse, at(6))], { ...parked, step: at(20) })).toMatchObject({ why: "expired" });
  const other = { ...greenhouse, subject: "Security code for your application to Quill" };
  expect(judged([mailFor(other, at(6))])).toMatchObject({ why: "expired" });
  const unnamed = { ...greenhouse, subject: "Your security code" };
  expect(judged([mailFor(unnamed, at(6))])).toMatchObject({ why: "expired" });
  const vouched = pageFor(itself, "split boxes");
  expect(judged([mailFor(itself, SINCE)], parked, vouched)).toEqual({ code: itself.code, sure: false });
  expect(judged([mailFor(itself, at(6))], parked, vouched)).toMatchObject({ why: "expired" });
});
