import { type CodeHints, type CodePage, codePage } from "./codePage.logic.ts";
import type { Mail } from "./emailedCode.logic.ts";

export type Family = {
  name: string;
  address: string;
  title: string;
  code: string;
  near: string;
  sender: string;
  subject: string;
  text: string;
  shape?: "text" | "html" | "preview" | "parts";
  from?: "outside";
};
export type Field = "one box" | "split boxes" | "a frame";
export const FIELDS: readonly Field[] = ["one box", "split boxes", "a frame"];

const GREENHOUSE_FOOTER =
  "After you enter the code, resubmit your application.\n\n© 2026 Greenhouse\n1210 West 1840th Street, 11th Floor, New York, NY 10011";
const greenhouse = (code: string, host = "job-boards.greenhouse.io") => ({
  address: `https://${host}/haldenlabs/jobs/4012778`,
  title: "Job Application for Summer Intern at Halden Labs",
  code,
  near: `A verification code was sent to rowan.vale@example.test. To submit your application, enter the ${code.length}-character code to confirm you're a human.`,
  subject: "Security code for your application to Halden Labs",
  text: `Hi Rowan,\n\nCopy and paste this code into the security code field on your application:\n\n${code}\n\n${GREENHOUSE_FOOTER}`,
});
const ORACLE_NEAR =
  "Confirm Your Identity\nThe verification code was sent to this email address: rowan.vale@example.test. When you get the code, type the code into the field.\nEnter verification code digit 1 of six.";

export const FAMILIES: readonly Family[] = [
  { name: "Greenhouse, digits", ...greenhouse("48291377"), sender: "Greenhouse <no-reply@us.greenhouse-mail.io>" },
  {
    name: "Greenhouse, letters",
    ...greenhouse("aB3dE6gH", "job-boards.eu.greenhouse.io"),
    sender: "Greenhouse <no-reply@eu.greenhouse-mail.io>",
  },
  {
    name: "Greenhouse, only capitals, in one line",
    ...greenhouse("KWXRTBNM", "boards.greenhouse.io"),
    sender: "Greenhouse <no-reply@us.greenhouse-mail.io>",
    text: `Copy and paste this code into the security code field on your application: KWXRTBNM ${GREENHOUSE_FOOTER.replace(/\s+/g, " ")}`,
    shape: "preview",
  },
  {
    name: "MyGreenhouse sign-in",
    address: "https://my.greenhouse.io/users/sign_in",
    title: "Sign in | MyGreenhouse",
    code: "73501946",
    near: "Enter the 8-character security code we emailed you.",
    sender: "MyGreenhouse <login@us.greenhouse-jobs.com>",
    subject: "Here's your MyGreenhouse security code",
    text: "Hi, Your security code is: 73501946 Enter this code on the MyGreenhouse sign-in page to continue. This code will expire in 10 minutes. If that happens, you can request a new one.",
    shape: "preview",
  },
  {
    name: "Oracle, one-time pass code",
    address: "https://qvzkjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/25011/apply/email",
    title: "25011 Summer Internship - Halden Labs Careers",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "qvzkjb.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com",
    subject: "Confirm your identity",
    text: "Hello Rowan,\n\nJust one more step before you get started. You must confirm your identity using the one-time pass code :\n\n482913\n\nNote : This code will expire in 10 minutes.\n\nSincerely,\nHalden Labs",
  },
  {
    name: "Oracle, a job number beside the code",
    address: "https://qvzk.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/1234/apply/email",
    title: "1234 Summer Internship Program - Halden Labs Careers",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "qvzk.fa.sender@workflow.email.uk-london-1.ocs.oraclecloud.com",
    subject: "Confirm your identity for job 1234 Summer Internship Program - 25011",
    text: "Hello, Rowan, We need you to confirm your identity so that your job application is considered for the job 1234 Summer Internship Program - 25011. Confirm your identity using this code: 482913. The code expires in 10 minutes.",
    shape: "preview",
  },
  {
    name: "Oracle, a page address with the employer's own name",
    address: "https://haldenlabs.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/210812345/apply/email",
    title: "Software Intern - Halden Labs",
    code: "482913",
    near: ORACLE_NEAR,
    sender: '"Halden Labs Human Resources" <qvzk.fa.sender@workflow.mail.us2.cloud.oracle.com>',
    subject: "Final step to complete your job application (Job Number: 210812345)",
    text: "<p>Halden Labs. Please use this code to confirm your identity:</p><p><b>482913</b></p><p>This is the last step needed to complete your job application.</p>",
    shape: "html",
  },
  {
    name: "Oracle, mailed by the employer itself",
    address: "https://qvzkjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/1234/apply/email",
    title: "1234 AI Engineer Summer Internship - Marlow Finch Student Careers",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "Marlow Finch Careers <careers@mail.marlowfinch.com>",
    subject: "Marlow Finch Career Site -Rowan, Please confirm your identity",
    text: "<p><font face='Arial'>Hello Rowan,</font></p><p>Use this code to confirm your identity: 482913</p><p>www.marlowfinch.com</p>",
    shape: "html",
    from: "outside",
  },
  {
    name: "Oracle, mailed by an employer only the career site's address names",
    address:
      "https://qvzkjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/BrindlemoorStudentCareers/job/6606/apply/email",
    title: "Apply for this job",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "Brindlemoor <no-reply@notifications.brindlemoor.com>",
    subject: "Confirm your identity",
    text: "Hello Rowan,\n\nUse this code to confirm your identity: 482913\n\nThe code expires in 10 minutes.",
    from: "outside",
  },
  {
    name: "Taleo, mailed by the employer itself",
    address: "https://corvanta.taleo.net/careersection/2/jobapply.ftl?job=6606",
    title: "Job Application",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "careers@corvanta.com",
    subject: "Confirm your identity",
    text: "Hello Rowan,\n\nUse this code to confirm your identity: 482913\n\nThe code expires in 10 minutes.",
    from: "outside",
  },
  {
    name: "iCIMS, mailed by the employer itself",
    address: "https://careers-dunmarrow.icims.com/jobs/6606/login",
    title: "Candidate login",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "Dunmarrow <talent@mail.dunmarrow.com>",
    subject: "Confirm your identity",
    text: "Hello Rowan,\n\nUse this code to confirm your identity: 482913\n\nThe code expires in 10 minutes.",
    from: "outside",
  },
  {
    name: "Workday, mailed by the employer itself",
    address: "https://elster-field.wd5.myworkdayjobs.com/en-US/External/login",
    title: "Sign In",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "no-reply@elsterfield.com",
    subject: "Confirm your identity",
    text: "Hello Rowan,\n\nUse this code to confirm your identity: 482913\n\nThe code expires in 10 minutes.",
    from: "outside",
  },
  {
    name: "Workday's shared address, mailed by the employer itself",
    address: "https://wd5.myworkdaysite.com/en-US/recruiting/fennimark/careers/login",
    title: "Sign In",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "no-reply@fennimark.com",
    subject: "Confirm your identity",
    text: "Hello Rowan,\n\nUse this code to confirm your identity: 482913\n\nThe code expires in 10 minutes.",
    from: "outside",
  },
  {
    name: "SuccessFactors, mailed by the employer its title names",
    address: "https://career8.successfactors.com/career?company=gorsewickP",
    title: "Career Opportunities at Gorsewick",
    code: "482913",
    near: ORACLE_NEAR,
    sender: "no-reply@gorsewick.com",
    subject: "Confirm your identity",
    text: "Hello Rowan,\n\nUse this code to confirm your identity: 482913\n\nThe code expires in 10 minutes.",
    from: "outside",
  },
  {
    name: "SuccessFactors",
    address: "https://career8.successfactors.com/career?company=haldenlabs",
    title: "Career Opportunities: Create an Account",
    code: "482913",
    near: "Enter the 6-digit passcode sent to rowan.vale@example.test",
    sender: "Halden Labs Talent <donotreply@successfactors.com>",
    subject: "One-Time Password for Candidate Account Verification",
    text: "Hello, Your passcode for account verification is 482913 Enter this passcode on the Career Opportunities Create Account page to verify your account. This passcode is valid for 30 minutes.",
    shape: "preview",
  },
  {
    name: "Workday, a code",
    address: "https://haldenlabs.wd5.myworkdayjobs.com/en-US/careers/login",
    title: "Careers at Halden Labs",
    code: "482913",
    near: "Enter your 6-digit verification code",
    sender: "Halden Labs HR <haldenlabs@otp.workday.com>",
    subject: "Verify your candidate account",
    text: "Your verification code is 482913. It expires in 10 minutes.",
    shape: "parts",
  },
  {
    name: "ADP",
    address: "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html",
    title: "Recruitment",
    code: "482913",
    near: "Enter the 6-digit code",
    sender: "SecurityServices_NoReply@adp.com",
    subject: "Here's your verification code from ADP",
    text: "Verification code\n482913\nThis code expires in 15. To prevent fraud, if this code is not entered before it expires the transaction will be blocked. No one from ADP will ever ask you for this code.",
  },
  {
    name: "T-Mobile, a code with a dash",
    address: "https://careers.t-mobile.com/apply",
    title: "Verify it's you",
    code: "482913",
    near: "Enter the 6-digit verification code",
    sender: "CASS <no-reply@hiring.t-mobile.com>",
    subject: "Your T-Mobile USA, Inc. Verification Code",
    text: "|   \n---  \n|  |  |  Hi Rowan Vale! It's CASS from T-Mobile USA, Inc. 482-913 is your T-Mobile USA, Inc. Candidate Data verification code. For security, please enter this code on the two-step verification screen.",
  },
  {
    name: "TikTok, from its other domain",
    address: "https://lifeattiktok.com/login",
    title: "Life at TikTok",
    code: "482913",
    near: "Enter the 6-digit code",
    sender: "TikTok USDS Joint Venture <noreply@careers.tiktokusds.com>",
    subject: "TikTok USDS JV verification code: 482913",
    text: "Thank you for your interest in us! Your verification code is 482913 The verification code is valid for 10 minutes. Kind regards, TikTok USDS JV HR Team",
    shape: "preview",
  },
  {
    name: "ByteDance",
    address: "https://jobs.bytedance.com/en/login",
    title: "ByteDance jobs",
    code: "482913",
    near: "Verification code, 6 digits",
    sender: "ByteDance <noreply@careers.bytedance.com>",
    subject: "ByteDance verification code: 482913",
    text: "Thank you for your interest in us! Your verification code is 482913 The verification code is valid for 10 minutes.",
  },
  {
    name: "Amazon A to Z",
    address: "https://atoz.amazon/login",
    title: "Amazon A to Z",
    code: "482913",
    near: "Enter the 6-digit code",
    sender: "noreply@portal-na.idprism-auth.amazon.dev",
    subject: "Your Amazon A to Z verification code",
    text: "482913 is your Amazon A to Z verification code.\nHi, Your verification code is: 482913\nThis code expires in 5 minutes.",
  },
  {
    name: "gr8people",
    address: "https://haldenlabs.gr8people.com/jobs/12",
    title: "Halden Labs",
    code: "482913",
    near: "Enter your 6-digit access code",
    sender: "Halden Labs <no-reply@jobs.gr8people.com>",
    subject: "Your One-Time Access Code",
    text: "Hello Rowan,\n\nYour one-time access code is:\n\n482913\n\nIt expires in 15 minutes.",
  },
  {
    name: "a site nobody has seen, mailed by a service that names it",
    address: "https://careers.quillworks.example/apply",
    title: "Apply",
    code: "482913",
    near: "Enter the 6-digit code we sent to rowan.vale@example.test",
    sender: "Quillworks <no-reply@candidate-mail.example>",
    subject: "Your code for careers.quillworks.example",
    text: "Your code is 482913.\nEnter it on careers.quillworks.example within 10 minutes.",
    from: "outside",
  },
];

export function pageFor(family: Pick<Family, "address" | "title" | "code" | "near">, field: Field): CodePage {
  const hints: CodeHints = {
    boxes: field === "split boxes" ? family.code.length : 1,
    maxLength: field === "split boxes" ? 1 : -1,
    pattern: "",
    inputMode: "",
    type: "text",
    near: family.near,
    title: family.title,
  };
  const { hostname } = new URL(family.address);
  return codePage(
    { host: hostname, address: family.address, loadedAt: family.address, ownTab: field !== "a frame" },
    hints,
  );
}

const encoded = (text: string) => ({ data: Buffer.from(text).toString("base64url") });

export function mailFor(
  { sender, subject, text, shape = "text" }: Pick<Family, "sender" | "subject" | "text" | "shape">,
  at: number,
  dmarc: "pass" | "fail" = "pass",
): Mail {
  const headers = [
    { name: "Authentication-Results", value: `mx.google.com;\n dkim=pass header.i=@x; dmarc=${dmarc} (p=REJECT)` },
  ];
  const mail = { messageTimestamp: new Date(at).toISOString(), sender, subject };
  switch (shape) {
    case "text":
    case "html":
      return { ...mail, messageText: text, payload: { headers } };
    case "preview":
      return { ...mail, messageText: "", payload: { headers }, preview: { body: text.slice(0, 200) } };
    case "parts":
      return {
        ...mail,
        messageText: "",
        payload: {
          headers,
          mimeType: "multipart/alternative",
          parts: [
            { mimeType: "text/plain", body: encoded("Your mail reader can't show this message.") },
            { mimeType: "text/html", body: encoded(`<p>${text}</p>`) },
          ],
        },
      };
  }
}
