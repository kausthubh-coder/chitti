import { z } from "zod";
import { Accessory } from "./accessories.logic.ts";

export const HarnessName = z.enum(["codex", "claude"]);
export type HarnessName = z.infer<typeof HarnessName>;

export const Subscription = z.object({
  id: z.string(),
  harness: HarnessName,
  name: z.string(),
  folder: z.string().nullable(),
});
export type Subscription = z.infer<typeof Subscription>;

export const SubscriptionAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), harness: HarnessName, folder: z.string().max(1024).optional() }),
  z.object({ type: z.literal("rename"), id: z.string(), name: z.string().trim().min(1).max(40) }),
  z.object({ type: z.literal("order"), ids: z.array(z.string()).max(50) }),
  z.object({ type: z.literal("remove"), id: z.string() }),
  z.object({ type: z.literal("sign-in"), id: z.string() }),
  z.object({ type: z.literal("code"), id: z.string(), code: z.string().trim().min(1).max(4096) }),
]);
export type SubscriptionAction = z.infer<typeof SubscriptionAction>;

export type SubscriptionsView = {
  subscriptions: {
    id: string;
    harness: HarnessName;
    name: string;
    account: string | null;
    plan: string | null;
    signedIn: boolean | null;
    windows: { id: string; label: string; usedPercent: number; resetsAt: number | null }[];
    backAt: number | null;
    signIn?: { url: string; code?: string };
  }[];
  found: { harness: HarnessName; folder: string }[];
};

export const BotColor = z.enum(["blue", "teal", "orange", "purple", "green", "pink", "olive"]);
export type BotColor = z.infer<typeof BotColor>;

export const BotId = z
  .string()
  .min(1)
  .max(24)
  .regex(/^[a-z][a-z0-9-]*$/, "lowercase letters, digits and dashes, starting with a letter");

export const BotTemplate = z.enum(["school", "study", "research"]);
export type BotTemplate = z.infer<typeof BotTemplate>;

export const BotName = z.string().max(40);

export const ManagerModel = z.enum(["opus", "astra"]);
export const WorkerModel = z.enum(["sol", "opus", "astra"]);
export const ManagerEffort = z.enum(["low", "medium", "high", "xhigh"]);
export const ModelSettings = z.strictObject({
  manager: ManagerModel.optional(),
  effort: ManagerEffort.optional(),
  helpers: WorkerModel.optional(),
  engineering: ManagerModel.optional(),
});
export type ModelSettings = z.infer<typeof ModelSettings>;

const SkillTitle = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);

const ScreenAccessShape = z.strictObject({
  browser: z.boolean(),
  mac: z.boolean(),
  downloads: z.enum(["allow", "ask", "deny"]),
  jobAccounts: z.literal(false).optional(),
  scripts: z
    .strictObject({
      internet: z.literal(true).optional(),
      folders: z.array(z.string().min(1).max(1024)).max(4).optional(),
    })
    .optional(),
});
export const ScreenAccess = z.preprocess((value) => {
  if (!value || typeof value !== "object" || !("forms" in value)) return value;
  const { forms: _retired, ...rest } = value as Record<string, unknown>;
  return rest;
}, ScreenAccessShape);
export type ScreenAccess = z.infer<typeof ScreenAccessShape>;
export const DEFAULT_SCREEN_ACCESS: ScreenAccess = { browser: true, mac: true, downloads: "allow" };

export const CALL_VOICES = ["cove", "juniper", "maple", "spruce", "ember", "vale", "breeze", "arbor", "sol"] as const;
export const CALL_SPEEDS = ["slower", "normal", "faster"] as const;
export const CALL_LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "hi", "ta", "ja", "ko", "zh"] as const;
export const VoiceSettings = z.object({
  voice: z.enum(["auto", ...CALL_VOICES]),
  speed: z.enum(CALL_SPEEDS).default("normal"),
  language: z.enum(["auto", ...CALL_LANGUAGES]).default("auto"),
});
export type VoiceSettings = z.infer<typeof VoiceSettings>;
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  voice: "auto",
  speed: "normal",
  language: "auto",
};

export const CodingMode = z.enum(["approval-required", "auto-accept-edits", "auto", "full-access"]);
export type CodingMode = z.infer<typeof CodingMode>;
export const CodingAccess = z.strictObject({
  projects: z.array(z.string().trim().min(1).max(200)).max(200).nullable(),
  mode: CodingMode,
  unasked: z.boolean(),
});
export type CodingAccess = z.infer<typeof CodingAccess>;

export const JOB_MAX = 8_000;

export const Bot = z.object({
  models: ModelSettings.optional(),
  screenAccess: ScreenAccess.optional(),
  coding: CodingAccess.optional(),
  voiceSettings: VoiceSettings.optional(),
  id: BotId,
  name: BotName.optional(),
  pinnedAt: z.number().nullable().optional(),
  color: BotColor,
  blob: z.number().int().min(0).max(2),
  accessory: Accessory.nullable().optional(),
  job: z.string(),
  task: z.string(),
  paused: z.boolean().optional(),
  apps: z.array(z.string()),
  defaultAccounts: z.record(z.string(), z.string()).optional(),
  skills: z.array(z.string()),
  skillTitles: z.array(z.object({ name: z.string(), title: SkillTitle })).optional(),
  createdAt: z.number(),
  template: z.string().optional(),
  handoffFrom: z.array(BotId).nullable().optional(),
  tellsWhenDone: z.boolean().optional(),
});
export type Bot = z.infer<typeof Bot>;

export const SharedSkill = z.object({
  name: z.string(),
  description: z.string(),
  typedOnly: z.boolean(),
  bundledSkills: z.array(z.string()),
});
export type SharedSkill = z.infer<typeof SharedSkill>;

export const SkillReview = z.object({
  files: z.array(z.string()),
  partial: z.boolean(),
  revision: z.string(),
});
export type SkillReview = z.infer<typeof SkillReview>;

export const Step = z.object({
  kind: z.enum(["command", "tool", "search", "edit", "browse", "think", "you"]),
  title: z.string(),
  at: z.number().optional(),
  host: z.string().optional(),
});
export type Step = z.infer<typeof Step>;

export const QuestionCard = z.object({
  type: z.literal("question"),
  prompt: z.string(),
  body: z.string().max(12000).optional(),
  options: z
    .array(z.object({ key: z.string(), label: z.string() }))
    .min(2)
    .max(5),
});

export const EmailDraft = z.object({
  from: z.string().max(320).nullable(),
  to: z.array(z.string().max(320)).max(50),
  cc: z.array(z.string().max(320)).max(50),
  bcc: z.array(z.string().max(320)).max(50).optional(),
  subject: z.string().max(400),
  body: z.string().max(12000),
});
export type EmailDraft = z.infer<typeof EmailDraft>;
export const EmailEdit = EmailDraft.pick({ to: true, cc: true, subject: true, body: true }).strict();
export type EmailEdit = z.infer<typeof EmailEdit>;

export const PullRequestFacts = z.object({
  repo: z.string(),
  number: z.number().int(),
  title: z.string(),
  url: z.string().url(),
  head: z.string(),
  headOid: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  base: z.string(),
  additions: z.number().int(),
  deletions: z.number().int(),
  files: z.number().int(),
  checks: z.object({ passed: z.number().int(), failed: z.number().int(), pending: z.number().int() }),
});
export type PullRequestFacts = z.infer<typeof PullRequestFacts>;

export const GitHubWebhookEvent = z.enum(["push", "pull_request"]);
export const GitHubRepo = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/);
export const GitHubLogin = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:\[bot\])?$/);
export const PullRequestAction = z.enum([
  "assigned",
  "auto_merge_disabled",
  "auto_merge_enabled",
  "closed",
  "converted_to_draft",
  "demilestoned",
  "dequeued",
  "edited",
  "enqueued",
  "labeled",
  "locked",
  "milestoned",
  "opened",
  "ready_for_review",
  "reopened",
  "review_request_removed",
  "review_requested",
  "synchronize",
  "unassigned",
  "unlabeled",
  "unlocked",
]);
export const GitHubWebhookRequest = z.object({
  provider: z.literal("github"),
  repo: GitHubRepo,
  account: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/)
    .optional(),
  events: z.array(GitHubWebhookEvent).min(1).max(2),
});
export type GitHubWebhookRequest = z.infer<typeof GitHubWebhookRequest>;
const RoutineWebhookRequest = z.discriminatedUnion("provider", [
  GitHubWebhookRequest,
  z.object({ provider: z.literal("generic") }),
]);
export const GitHubHook = z.object({
  repo: GitHubRepo,
  account: z.string(),
  hookId: z.number().int().positive(),
  events: z.array(GitHubWebhookEvent),
});
export type GitHubHook = z.infer<typeof GitHubHook>;
const RoutineWebhookApproval = z.object({
  routineId: z.uuid(),
  webhookId: z.uuid(),
  title: z.string(),
  prompt: z.string(),
  repo: GitHubRepo,
  account: z.string(),
  events: z.array(GitHubWebhookEvent),
  url: z.url(),
});

export const ApprovalAbout = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("email"),
    email: EmailDraft,
    editable: z.array(EmailEdit.keyof()).optional(),
    before: EmailEdit.optional(),
  }),
  z.object({ kind: z.literal("pr"), pr: PullRequestFacts, thread: z.string() }),
]);
export type ApprovalAbout = z.infer<typeof ApprovalAbout>;

export const ApprovalBinding = z.object({
  review: z.hash("sha256").optional(),
  digest: z.hash("sha256"),
  expiresAt: z.number().int(),
  requestDigest: z.hash("sha256").optional(),
});
export type ApprovalBinding = z.infer<typeof ApprovalBinding>;

export const RuleKind = z.enum(["read", "edit", "send", "post", "submit", "delete", "use", "other"]);
export type RuleKind = z.infer<typeof RuleKind>;
export const RuleSays = z.enum(["does", "asks", "never"]);
export type RuleSays = z.infer<typeof RuleSays>;
export const RuleWhere = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("anywhere") }),
  z.strictObject({ type: z.literal("site"), site: z.string().min(1).max(300) }),
  z.strictObject({
    type: z.literal("domain"),
    domain: z.string().regex(/^(?=.{4,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/),
  }),
  z.strictObject({
    type: z.literal("app"),
    app: z.string().min(1).max(80),
    account: z.string().min(1).max(128).optional(),
  }),
]);
export type RuleWhere = z.infer<typeof RuleWhere>;
export const RuleDraft = z.strictObject({
  says: RuleSays,
  botId: BotId.nullable(),
  kinds: z.array(RuleKind).min(1).max(8),
  where: RuleWhere,
  when: z.string().trim().min(1).max(300).optional(),
  inRoutines: z.literal(true).optional(),
});
export type RuleDraft = z.infer<typeof RuleDraft>;
export const Rule = RuleDraft.extend({
  id: z.string().min(1).max(400),
  savedAt: z.number().int(),
  usedAt: z.number().int().optional(),
});
export type Rule = z.infer<typeof Rule>;
export const RuleChange = z.strictObject({
  was: Rule.optional(),
  draft: RuleDraft.nullable(),
  said: z.string().min(1).max(600),
});
export type RuleChange = z.infer<typeof RuleChange>;
export const RuleWords = z.strictObject({ text: z.string().trim().min(1).max(600), botId: BotId.nullable() });
export const ReadRule = z.union([z.object({ rule: RuleDraft }), z.object({ problem: z.string().min(1).max(300) })]);
export type ReadRule = z.infer<typeof ReadRule>;
export const LoginAccess = z.enum(["allow", "ask", "never"]);
export type LoginAccess = z.infer<typeof LoginAccess>;

export const SignUpState = z.enum(["open", "sent", "dropped"]);
export type SignUpState = z.infer<typeof SignUpState>;

export const RunOrigin = z.discriminatedUnion("type", [
  z.object({ type: z.literal("chat") }),
  z.object({ type: z.literal("routine"), routineId: z.string(), title: z.string().optional() }),
  z.object({
    type: z.literal("signal"),
    kind: z.enum(["gmail", "webhook", "phone", "github"]),
    signalId: z.string(),
    from: z.string().optional(),
    routineId: z.string().optional(),
  }),
  z.object({
    type: z.literal("handoff"),
    fromBotId: z.string(),
    handoffId: z.string().optional(),
    messageOnly: z.literal(true).optional(),
    routineId: z.string().optional(),
  }),
  z.object({ type: z.literal("card"), cardId: z.string(), routineId: z.string().optional() }),
]);
export type RunOrigin = z.infer<typeof RunOrigin>;
export const CHAT_ORIGIN = { type: "chat" } as const satisfies RunOrigin;

export const StoppedJob = z.object({
  origin: RunOrigin,
  since: z.number(),
  starts: z.number().int().nonnegative(),
  waiting: z.boolean(),
});
export type StoppedJob = z.infer<typeof StoppedJob>;

export const JobItemName = z.string().trim().min(1).max(60);

export const JobMark = z.object({
  name: JobItemName,
  state: z.enum(["now", "done", "not-done"]),
  note: z.string().optional(),
});
export type JobMark = z.infer<typeof JobMark>;

const PhoneStep = z.object({
  kind: z.enum(["contact", "conversation", "texts", "send"]),
  forText: z.literal(true).optional(),
});

export const PaymentFacts = z.object({
  amount: z.string().trim().min(1).max(80),
  card: z.string().trim().min(1).max(120),
  pageTotal: z.string().max(80).optional(),
});
export type PaymentFacts = z.infer<typeof PaymentFacts>;

export const WrittenAnswer = z.object({
  question: z.string().trim().min(1).max(300),
  text: z.string().trim().min(1).max(4000),
});
export type WrittenAnswer = z.infer<typeof WrittenAnswer>;

export const CardDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD")
  .describe("YYYY-MM-DD");

const BookedText = (max: number) => z.string().trim().min(1).max(max);

const AirportTime = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d([+-](0\d|1[0-4]):[0-5]\d)?$/,
    "The time on the clock at this airport, like 2027-01-09T08:05-05:00",
  )
  .describe(
    "The time on the clock at this airport, with its offset from UTC when you know it: 2027-01-09T08:05-05:00. Never your own time zone",
  );

const FlightEnd = z.strictObject({
  code: z
    .string()
    .regex(/^[A-Z]{3}$/, "Use the airport's three letter code.")
    .describe("Three letters: RDU"),
  city: BookedText(60).optional(),
  at: AirportTime,
  terminal: BookedText(12).optional(),
  gate: BookedText(12).optional(),
});
export type FlightEnd = z.infer<typeof FlightEnd>;

export const BookingBlock = z.strictObject({
  type: z.literal("booking"),
  place: BookedText(120),
  date: CardDate,
  end_date: CardDate.optional().describe("The last day of a stay or an event over several days"),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM, 24 hours")
    .optional()
    .describe("HH:MM, 24 hours, local to the place"),
  people: z.number().int().min(1).max(99).optional(),
  details: BookedText(120).optional().describe("What is booked, as the place names it: the room, table or ticket"),
  address: BookedText(200).optional(),
  confirmation: BookedText(40).optional().describe("The confirmation number"),
  price: BookedText(40).optional().describe("With its currency: $412.60"),
  status: z.enum(["confirmed", "pending", "changed", "cancelled"]).optional(),
});
export type BookingBlock = z.infer<typeof BookingBlock>;

export const FlightBlock = z.strictObject({
  type: z.literal("flight"),
  airline: BookedText(60),
  number: BookedText(10).describe("DL 1234"),
  from: FlightEnd,
  to: FlightEnd,
  seat: BookedText(12).optional(),
  status: z.enum(["on_time", "boarding", "departed", "landed", "delayed", "gate_changed", "cancelled"]).optional(),
  confirmation: BookedText(40).optional().describe("The confirmation number"),
  price: BookedText(40).optional().describe("With its currency: $412.60"),
});
export type FlightBlock = z.infer<typeof FlightBlock>;

export const Booked = z.discriminatedUnion("type", [BookingBlock, FlightBlock]);
export type Booked = z.infer<typeof Booked>;

export const ApprovalCard = z.object({
  goal: z.string().optional(),
  phoneStep: PhoneStep.optional(),
  type: z.literal("approval"),
  action: z.enum(["pay", "submit", "send", "post", "delete", "use", "merge", "other"]),
  origin: RunOrigin.optional(),
  title: z.string(),
  site: z.string().max(300).optional(),
  page: z.string().max(2048).optional(),
  rows: z.array(z.tuple([z.string(), z.string()])),
  now: z.array(z.tuple([z.string(), z.string()])).optional(),
  onlyHeSees: z
    .array(
      z.union([
        z.strictObject({ label: z.string(), jobOf: z.string() }),
        z.strictObject({ label: z.string(), promptOf: z.string() }),
      ]),
    )
    .optional(),
  payment: PaymentFacts.optional(),
  preview: z.string().max(12000).optional(),
  written: z.array(WrittenAnswer).max(20).optional(),
  file: z.object({ name: z.string().max(300), size: z.number().int().nonnegative() }).optional(),
  shot: z
    .string()
    .regex(/^\/api\/cards\/[^/]+\/shot$/)
    .optional(),
  wholeShot: z.literal(true).optional(),
  answerOnCard: z.literal(true).optional(),
  about: ApprovalAbout.optional(),
  booking: Booked.optional().catch(undefined),
  execution: ApprovalBinding.optional(),
  reviewInChat: z.literal(true).optional(),
  scriptAccess: z
    .strictObject({ internet: z.literal(true).optional(), folder: z.string().min(1).max(1024).optional() })
    .optional(),
  scope: RuleDraft.pick({ kinds: true, where: true }).optional(),
  ruleChange: RuleChange.optional(),
  allowedBy: z
    .union([
      z.object({ rule: z.string(), text: z.string() }),
      z.object({ message: z.string(), said: z.string(), failed: z.literal(true).optional() }),
    ])
    .optional(),
  confirm: z.string(),
  decline: z.string(),
});
export type ApprovalCard = z.infer<typeof ApprovalCard>;

export const PrivateBox = z.object({ kind: z.enum(["password", "code"]), account: z.string().nullable() });
export type PrivateBox = z.infer<typeof PrivateBox>;

export const PrivateBoxEntry = z
  .object({ card: z.string().min(1).max(128), value: z.string().min(1).max(4096) })
  .strict();

export const BlockedCard = z.object({
  goal: z.string().optional(),
  type: z.literal("blocked"),
  reason: z.string(),
  screen: z.enum(["tab", "desktop"]),
  target: z.string().nullable(),
  tab: z.string().optional(),
  control: z.string().max(200).optional(),
  box: PrivateBox.optional(),
  link: z.object({ label: z.string().max(40), url: z.string().url() }).optional(),
});
export type BlockedCard = z.infer<typeof BlockedCard>;

export const WatchCard = z.object({
  type: z.literal("watch"),
  note: z.string(),
  screen: z.enum(["tab", "desktop"]),
  target: z.string().nullable(),
});

export const LoginChoices = z.array(
  z.object({ ref: z.string().uuid(), title: z.string(), account: z.string().nullable() }),
);
export type LoginChoices = z.infer<typeof LoginChoices>;

export const LoginPermissionCard = z.object({
  execution: ApprovalBinding.optional(),
  type: z.literal("login-permission"),
  host: z.string(),
  site: z.string(),
  itemId: z.string().optional(),
  choices: z.array(z.string().uuid()).optional(),
  saved: z.literal("card").optional(),
  frames: z.array(z.string()).optional(),
  owner: z.string().nullable(),
  reason: z.string().optional(),
});
export const PhoneAccessCard = z.object({
  reviewBeforeSend: z.literal(true).optional(),
  phoneStep: PhoneStep.optional(),
  execution: ApprovalBinding.optional(),
  type: z.literal("phone-access"),
  origin: RunOrigin.optional(),
  plugin: z.string(),
  action: z.string(),
  reason: z.string().optional(),
});

export const NewLogin = z
  .object({
    host: z.string().min(1).max(2048),
    username: z.string().min(1).max(1024),
    password: z.string().min(1).max(4096),
    authenticator: z.string().max(2048).default(""),
  })
  .strict();
export type NewLogin = z.infer<typeof NewLogin>;

export const OnePasswordToken = z
  .object({
    token: z
      .string()
      .trim()
      .max(3500)
      .regex(/^ops_[\w+/=-]{20,}$/),
  })
  .strict();

export const SignOutRequest = z.object({ botId: BotId, site: z.string().min(1).max(253) }).strict();

export const ForgetPasskeyRequest = z
  .object({ rpId: z.string().min(1).max(253), credentialId: z.string().min(1).max(1024) })
  .strict();

const CardFieldBase = {
  id: z
    .string()
    .max(40)
    .regex(/^[a-z][a-z0-9_-]*$/)
    .describe("Short id for this field, e.g. 'budget'"),
  label: z.string().min(1).max(200),
  help: z.string().max(400).optional(),
  required: z.boolean().default(true),
};

const CardUrl = z
  .string()
  .max(2000)
  .regex(/^(https?:\/\/|page:)/i, "starts with https:// or page:")
  .describe("An https:// address, or page:path/inside/your/folder for a file in your folder");

export const ConnectionLinkPath =
  /^\/api\/connections\/(approved\/[0-9a-f-]{36}|reconnect\/[a-z0-9_-]{1,64}\/[a-z][a-z0-9-]{0,23})$/;

const CardTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "24-hour HH:MM")
  .describe("24-hour HH:MM, e.g. '18:30'");

export const Travel = z.enum(["drive", "walk", "bike", "transit"]);
export type Travel = z.infer<typeof Travel>;

export const COORDINATES = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

export const PlacesBlock = z.strictObject({
  type: z.literal("places"),
  places: z
    .array(z.string().regex(/^[\w-]{10,300}$/, "Use the place ids find_places gave you."))
    .min(1)
    .max(6)
    .describe("Place ids from find_places, best first. Chitti fills in the names, ratings, prices, hours and photos"),
  near: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((near) => !COORDINATES.test(near), "Leave near out when it came from his phone.")
    .optional()
    .describe("The same named place you gave find_places. Leave it out when you used his phone's coordinates"),
  travel: Travel.default("drive"),
});
export type PlacesBlock = z.infer<typeof PlacesBlock>;

const MapPoint = z.object({ x: z.number(), y: z.number() });

export const PlaceView = z.object({
  id: z.string(),
  name: z.string().nullable(),
  address: z.string().nullable(),
  rating: z.number().nullable(),
  price: z.string().nullable(),
  hours: z.object({ now: z.string(), week: z.array(z.string()) }).nullable(),
  minutes: z.number().nullable(),
  photos: z.array(
    z.object({ path: z.string(), by: z.string().nullable(), byUrl: z.string().nullable(), url: z.string().nullable() }),
  ),
  url: z.string(),
  directions: z.string(),
});
export type PlaceView = z.infer<typeof PlaceView>;

export const PlacesView = z.object({
  map: z.object({ path: z.string(), pins: z.array(MapPoint.nullable()), start: MapPoint.nullable() }).nullable(),
  places: z.array(PlaceView),
  note: z.string().nullable(),
});
export type PlacesView = z.infer<typeof PlacesView>;

export const CUSTOM_ICONS = [
  "alert",
  "bed",
  "bell",
  "bike",
  "book",
  "briefcase",
  "bus",
  "calendar",
  "car",
  "card",
  "chart",
  "check",
  "clock",
  "cloud",
  "code",
  "coffee",
  "dumbbell",
  "file",
  "fire",
  "flag",
  "food",
  "gift",
  "graduation",
  "heart",
  "home",
  "idea",
  "mail",
  "message",
  "music",
  "package",
  "people",
  "person",
  "phone",
  "pin",
  "plane",
  "rain",
  "shopping",
  "snow",
  "star",
  "storm",
  "sun",
  "target",
  "ticket",
  "train",
  "trophy",
  "truck",
  "wallet",
  "wind",
  "x",
] as const;
export type CustomIcon = (typeof CUSTOM_ICONS)[number];

export const CustomTone = z.enum(["plain", "quiet", "good", "warn", "bad"]);
export type CustomTone = z.infer<typeof CustomTone>;

export const CustomPart = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("text"),
    text: z.string().trim().min(1).max(240).describe("Plain words, no Markdown"),
    size: z
      .enum(["big", "title", "body", "small"])
      .default("body")
      .describe("big: the one number or word he came for. title: the name of a thing. small: a detail"),
    tone: CustomTone.default("plain").describe("quiet for labels; good, warn and bad only when the words mean it"),
  }),
  z.strictObject({
    type: z.literal("badge"),
    text: z.string().trim().min(1).max(20).describe("A status in one to three words"),
    tone: CustomTone.default("quiet"),
  }),
  z.strictObject({ type: z.literal("icon"), name: z.enum(CUSTOM_ICONS), tone: CustomTone.default("plain") }),
  z.strictObject({
    type: z.literal("picture"),
    url: CardUrl,
    alt: z.string().trim().min(1).max(200),
    shape: z.enum(["wide", "square", "round"]).default("square").describe("wide fills its column; round for a person"),
  }),
  z.strictObject({
    type: z.literal("meter"),
    label: z.string().trim().min(1).max(40).describe("What it measures, shown above the bar"),
    text: z.string().trim().min(1).max(24).describe("The value in words, e.g. '$320 of $500'"),
    share: z.number().min(0).max(1).describe("How full the bar is, from 0 to 1"),
    tone: CustomTone.default("plain"),
  }),
  z.strictObject({
    type: z.literal("trend"),
    label: z.string().trim().min(1).max(60).describe("What the line shows and over what time"),
    values: z.array(z.number()).min(3).max(60).describe("Oldest first"),
    tone: CustomTone.default("plain"),
  }),
]);
export type CustomPart = z.infer<typeof CustomPart>;

export const CustomRow = z.strictObject({
  columns: z
    .array(
      z.strictObject({
        parts: z.array(CustomPart).min(1).max(4).describe("Stacked top to bottom"),
        align: z.enum(["start", "center", "end"]).default("start"),
      }),
    )
    .min(1)
    .max(5)
    .describe("Side by side. Center every column for equal widths; end pushes a price or status to the right edge"),
  style: z
    .enum(["plain", "divided", "panel"])
    .default("plain")
    .describe("divided puts a line above, for list items. panel sets one row on a soft background"),
  url: CardUrl.optional().describe("Where a tap on this row goes"),
});
export type CustomRow = z.infer<typeof CustomRow>;

export const CustomBlock = z.strictObject({
  type: z.literal("custom"),
  rows: z.array(CustomRow).min(1).max(10),
});
export type CustomBlock = z.infer<typeof CustomBlock>;

export const CardBlock = z.discriminatedUnion("type", [
  CustomBlock,
  PlacesBlock,
  BookingBlock,
  FlightBlock,
  z.object({ type: z.literal("text"), text: z.string().min(1).max(4000).describe("Markdown") }),
  z.object({
    type: z.literal("facts"),
    rows: z
      .array(z.object({ label: z.string().max(60), value: z.string().max(400) }))
      .min(1)
      .max(12),
  }),
  z.object({
    type: z.literal("table"),
    columns: z.array(z.string().max(60)).min(2).max(6),
    rows: z
      .array(z.array(z.string().max(200)))
      .min(1)
      .max(20)
      .describe("Each row has one cell per column"),
  }),
  z.object({
    type: z.literal("stats"),
    items: z
      .array(z.object({ label: z.string().max(40), value: z.string().max(24), note: z.string().max(60).optional() }))
      .min(1)
      .max(4),
  }),
  z.object({
    type: z.literal("bars"),
    items: z
      .array(
        z.object({
          label: z.string().max(60),
          value: z.number().min(0),
          text: z.string().max(24).optional().describe("How to show the value, e.g. '$38'"),
        }),
      )
      .min(1)
      .max(12),
  }),
  z.object({
    type: z.literal("image"),
    url: CardUrl,
    alt: z.string().max(200),
    caption: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal("links"),
    links: z
      .array(z.object({ label: z.string().max(40), url: z.union([CardUrl, z.string().regex(ConnectionLinkPath)]) }))
      .min(1)
      .max(4),
  }),
  z.object({
    type: z.literal("choice"),
    ...CardFieldBase,
    multiple: z.boolean().default(false).describe("true lets him pick several"),
    options: z
      .array(z.object({ label: z.string().min(1).max(120), note: z.string().max(200).optional() }))
      .min(2)
      .max(12),
  }),
  z.object({
    type: z.literal("text_input"),
    ...CardFieldBase,
    multiline: z.boolean().default(false),
    placeholder: z.string().max(120).optional(),
  }),
  z.object({
    type: z.literal("number_input"),
    ...CardFieldBase,
    min: z.number().optional(),
    max: z.number().optional(),
    unit: z.string().max(12).optional().describe("e.g. 'USD' or 'nights'"),
  }),
  z.object({ type: z.literal("date_input"), ...CardFieldBase }),
  z.object({
    type: z.literal("rating"),
    ...CardFieldBase,
    max: z.number().int().min(3).max(10).default(5),
    low: z.string().max(30).optional().describe("What 1 means, e.g. 'Too easy'"),
    high: z.string().max(30).optional().describe("What the top number means, e.g. 'Too hard'"),
  }),
  z.object({ type: z.literal("toggle"), ...CardFieldBase }),
  z.object({
    type: z.literal("ranked_choice"),
    ...CardFieldBase,
    options: z
      .array(
        z.object({
          label: z.string().min(1).max(120),
          why: z.string().min(1).max(160).describe("One short reason it ranks here"),
          facts: z
            .array(z.string().min(1).max(32))
            .max(3)
            .default([])
            .describe("Up to 3 short facts to compare, e.g. ['$412', '1 stop', '6h 10m']"),
        }),
      )
      .min(2)
      .max(5)
      .describe("Best first; he picks one"),
  }),
  z.object({
    type: z.literal("time_input"),
    ...CardFieldBase,
    min: CardTime.optional(),
    max: CardTime.optional(),
    step: z.number().int().min(5).max(60).default(15).describe("Minutes between choices"),
  }),
  z.object({
    type: z.literal("date_range"),
    ...CardFieldBase,
    min: CardDate.optional().describe("Earliest date he can pick"),
    max: CardDate.optional().describe("Latest date he can pick"),
    count: z.enum(["days", "nights"]).default("days").describe("nights for stays"),
    max_length: z.number().int().min(1).max(366).optional().describe("Most days or nights allowed"),
  }),
  z.object({
    type: z.literal("timeline"),
    items: z
      .array(
        z.object({
          day: z.string().max(40).optional().describe("Group heading, shown when it changes, e.g. 'Fri, Dec 26'"),
          when: z.string().min(1).max(24).describe("e.g. '9:05 AM'"),
          title: z.string().min(1).max(120),
          note: z.string().max(200).optional(),
          state: z.enum(["done", "now", "next", "cancelled"]).default("next"),
        }),
      )
      .min(1)
      .max(12),
  }),
  z.object({
    type: z.literal("checklist"),
    items: z
      .array(
        z.object({
          label: z.string().min(1).max(120),
          state: z.enum(["done", "doing", "todo", "blocked", "skipped"]).default("todo"),
          note: z.string().max(200).optional(),
        }),
      )
      .min(1)
      .max(12),
  }),
  z.object({
    type: z.literal("findings"),
    items: z
      .array(
        z.object({
          claim: z.string().min(1).max(200),
          detail: z.string().max(400).optional(),
          confidence: z.enum(["high", "medium", "low"]).optional(),
          sources: z
            .array(z.object({ label: z.string().min(1).max(60), url: CardUrl }))
            .min(1)
            .max(4),
        }),
      )
      .min(1)
      .max(6),
  }),
  z.object({
    type: z.literal("changes"),
    items: z
      .array(
        z.object({
          label: z.string().min(1).max(60),
          before: z.string().max(200).default("").describe("Empty when it was added"),
          after: z.string().max(200).default("").describe("Empty when it was removed"),
          note: z.string().max(200).optional(),
        }),
      )
      .min(1)
      .max(10),
  }),
]);
export type CardBlock = z.infer<typeof CardBlock>;

export const DynamicCard = z.object({
  type: z.literal("dynamic"),
  title: z.string().min(1).max(200),
  blocks: z.array(CardBlock).min(1).max(12),
  drawn: z.array(CardBlock).min(1).max(12).optional().catch(undefined),
  presentation: z.enum(["steps"]).optional(),
  submit: z.string().max(40).default("Send").describe("Button text that sends his answers"),
  dismiss: z.string().max(40).default("Not now").describe("Button text that closes the card without answering"),
});
export type DynamicCard = z.infer<typeof DynamicCard>;

export const CardValues = z.record(
  z.string().max(40),
  z.union([z.string().max(4000), z.number(), z.boolean(), z.array(z.string().max(120)).max(12)]),
);
export type CardValues = z.infer<typeof CardValues>;

const WebhookSecretCard = z.object({
  type: z.literal("webhook-secret"),
  routineId: z.string(),
  webhookId: z.uuid(),
  url: z.url(),
});

export const McpLink = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("url"),
    url: z
      .url({ protocol: /^https?$/, abort: true })
      .max(2000)
      .refine((value) => {
        const { protocol, hostname, username, password } = new URL(value);
        return !username && !password && (protocol === "https:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname));
      }, "Use an https:// link."),
  }),
  z.strictObject({
    type: z.literal("command"),
    command: z.string().trim().min(1).max(1000),
    args: z.array(z.string().max(2000)).max(60),
  }),
]);
export type McpLink = z.infer<typeof McpLink>;

export const McpName = z.string().trim().min(1).max(40);

export const ConnectCard = z.object({
  type: z.literal("connect"),
  why: z.string().max(200),
  target: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("app"),
      app: z.string(),
      name: z.string(),
      about: z.string().nullable(),
      label: z.string().max(40).optional(),
      another: z.literal(true).optional(),
    }),
    z.object({ kind: z.literal("mcp"), name: McpName, link: McpLink }),
  ]),
});
export type ConnectCard = z.infer<typeof ConnectCard>;

export const Card = z.discriminatedUnion("type", [
  ConnectCard,
  QuestionCard,
  ApprovalCard,
  BlockedCard,
  WatchCard,
  LoginPermissionCard,
  PhoneAccessCard,
  DynamicCard,
  WebhookSecretCard,
]);
export type Card = z.infer<typeof Card>;

const BrowserOutcome = z.enum(["finished", "stuck"]);

export const CardAnswer = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("login-permission"),
      decision: z.enum(["no", "once", "always"]),
      choice: z.string().uuid().optional(),
    })
    .strict(),
  z.object({ type: z.literal("access"), decision: z.enum(["no", "once", "always"]) }).strict(),
  z.object({ type: z.literal("option"), key: z.string() }),
  z.object({ type: z.literal("values"), values: CardValues }),
  z.object({
    type: z.literal("approve"),
    always: z.literal(true).optional(),
    rule: RuleDraft.optional(),
    written: z.array(WrittenAnswer.shape.text).optional(),
    email: EmailEdit.optional(),
  }),
  z.object({ type: z.literal("decline") }),
  z.object({
    type: z.literal("handled"),
    how: z.enum(["approved-elsewhere", "took-over"]),
    heldMs: z.number(),
    outcome: BrowserOutcome.optional(),
  }),
  z.object({ type: z.literal("connected"), item: z.string(), title: z.string() }),
  z.object({ type: z.literal("dismissed") }),
]);
export type CardAnswer = z.infer<typeof CardAnswer>;

export const CardStatus = z.enum(["open", "answered", "expired", "superseded", "withdrawn"]);
export type CardStatus = z.infer<typeof CardStatus>;

export const Asker = z.object({ worker: z.string(), workId: z.string(), revision: z.number().int().optional() });
export type Asker = z.infer<typeof Asker>;

export const CardWaiter = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tool"),
    tool: z.enum(["need_you", "sign_in", "approval"]),
    turnId: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("message"),
    workId: z.string().optional(),
    worker: z.string().optional(),
    revision: z.number().int().optional(),
    decisionId: z.string().optional(),
    runs: z.literal(true).optional(),
    waiting: z.array(z.string()).optional(),
    also: z.array(Asker).optional(),
    quiet: z.literal(true).optional(),
  }),
  z.object({ kind: z.literal("routine-webhook") }),
  z.object({ kind: z.literal("phone"), requestId: z.string(), actionKey: z.string().optional() }),
  z.object({ kind: z.literal("none") }),
]);
export type CardWaiter = z.infer<typeof CardWaiter>;

export const CloseReason = z.enum([
  "answer",
  "typed",
  "took-over",
  "elsewhere",
  "timeout",
  "stopped",
  "cut-off",
  "turn-ended",
  "take-over-closed",
  "restart",
  "newer-copy",
  "withdrawn",
  "legacy",
  "permission-revoked",
]);
export type CloseReason = z.infer<typeof CloseReason>;

export const CloseSurface = z.enum(["web", "android", "notification", "call", "chitti"]);
export type CloseSurface = z.infer<typeof CloseSurface>;
export const CardClose = z.object({
  status: CardStatus.exclude(["open"]),
  why: CloseReason,
  by: z.enum(["you", "chitti"]),
  via: CloseSurface,
  answer: CardAnswer.optional(),
  supersededBy: z.string().optional(),
  together: z.number().int().positive().optional(),
  commandId: z.string().nullable(),
});
export type CardClose = z.infer<typeof CardClose>;

export const ApprovalRecord = z.object({
  seq: z.number().int(),
  itemId: z.string(),
  botId: z.string(),
  card: ApprovalCard,
  written: z.array(z.string()).optional(),
  askedAt: z.number(),
  decidedAt: z.number(),
  result: z.enum(["approved", "denied"]),
  via: CloseSurface,
  together: z.number().int().positive().optional(),
});
export type ApprovalRecord = z.infer<typeof ApprovalRecord>;

export const ApprovalHistory = z.object({
  records: z.array(ApprovalRecord),
  next: z.number().int().nullable(),
  weekly: z.object({ approved: z.number().int().nonnegative(), denied: z.number().int().nonnegative() }).optional(),
});
export type ApprovalHistory = z.infer<typeof ApprovalHistory>;

export type CardState = {
  reviewEnded?: true;
  id: string;
  botId: string;
  type: Card["type"];
  card: Card;
  postedSeq: number;
  postedAt?: number;
  fromThread?: { id: string; title: string };
  routineId?: string;
  remindedAt?: number;
  editing?: true;
  turnId: string | null;
  waiter: CardWaiter;
  heldBy: string | null;
  status: CardStatus;
  closedSeq: number | null;
  closedAt: number | null;
  close: CardClose | null;
};

export const TEAM = "team";

export const PluginId = z.enum(["handoff", "t3", "cto", "health"]);
export type PluginId = z.infer<typeof PluginId>;

export const HandoffClosed = z.enum(["unanswered", "stopped", "removed"]);
export type HandoffClosed = z.infer<typeof HandoffClosed>;

export const NoteHandoff = z.object({
  id: z.string(),
  with: z.string(),
  name: z.string(),
  role: z.enum(["asked", "helped"]),
  messageOnly: z.literal(true).optional(),
  answered: z.boolean(),
  closed: HandoffClosed.optional(),
});
export type NoteHandoff = z.infer<typeof NoteHandoff>;

export const Handoff = z.object({
  fromSeq: z.number().optional(),
  toSeq: z.number().optional(),
  messageOnly: z.literal(true).optional(),
  followUpTo: z.string().optional(),
  routineId: z.string().optional(),
  id: z.string(),
  from: z.string(),
  to: z.string(),
  task: z.string(),
  thread: z.object({ title: z.string(), project: z.string() }).optional(),
  askedAt: z.number(),
  answer: z.string().nullable(),
  answeredAt: z.number().nullable(),
  nudgedAt: z.number().nullable(),
  closed: HandoffClosed.nullable(),
  closedAt: z.number().nullable(),
});
export type Handoff = z.infer<typeof Handoff>;

export const T3Machine = z.object({ id: z.string(), name: z.string() });
export type T3Machine = z.infer<typeof T3Machine>;

export const T3Thread = z.object({
  runId: z.string().optional(),
  id: z.string(),
  botId: z.string(),
  machine: T3Machine.optional(),
  his: z.literal(true).optional(),
  away: z.literal(true).optional(),
  title: z.string(),
  project: z.string(),
  status: z.string(),
  waiting: z.boolean(),
  pr: z.object({ url: z.string(), number: z.number(), state: z.string() }).nullable(),
  updatedAt: z.string(),
  line: z.string().optional(),
  lineAt: z.number().optional(),
  model: z.string().optional(),
  worktree: z.string().optional(),
  link: z.string().optional(),
  stopAskedAt: z.number().optional(),
  mode: CodingMode.optional(),
  effort: z.string().optional(),
  ask: z
    .object({
      id: z.string(),
      kind: z.enum(["question", "approval"]),
      text: z.string(),
      question: z.string().optional(),
      options: z.array(z.string()).optional(),
    })
    .optional(),
  planReady: z.literal(true).optional(),
  progress: z.object({ done: z.number().int(), total: z.number().int() }).optional(),
  changes: z.object({ files: z.number().int(), additions: z.number().int(), deletions: z.number().int() }).optional(),
  checks: PullRequestFacts.shape.checks.optional(),
  prHold: z.enum(["draft", "conflicts"]).optional(),
  error: z.string().optional(),
  hisRuns: z.array(z.string()).optional(),
  heSaid: z.array(z.object({ at: z.number(), text: z.string() })).optional(),
  watched: z.enum(["thread", "all"]).optional(),
});
export type T3Thread = z.infer<typeof T3Thread>;

export const T3Reply = z.strictObject({ text: z.string().trim().min(1).max(12000) });
export const T3Answer = z.strictObject({
  ask: z.string().min(1).max(4000),
  answers: z.record(z.string(), z.union([z.string().max(4000), z.array(z.string().max(4000)).max(20)])).optional(),
  decision: z.enum(["accept", "decline"]).optional(),
});
export type T3Answer = z.infer<typeof T3Answer>;
export const T3Model = z.strictObject({ model: z.string().min(1).max(200), effort: z.string().max(100).optional() });
export type T3Model = z.infer<typeof T3Model>;
export const T3NewWork = z.strictObject({
  botId: BotId,
  project: z.string().min(1).max(200),
  text: z.string().trim().min(10).max(12000),
});
export type T3NewWork = z.infer<typeof T3NewWork>;

export const ThreadItem = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("message"),
    id: z.string(),
    at: z.number(),
    who: z.enum(["you", "bot", "agent"]),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("steps"),
    id: z.string(),
    at: z.number(),
    endedAt: z.number(),
    steps: z.array(Step.extend({ failed: z.literal(true).optional() })),
  }),
  z.object({
    kind: z.literal("answered"),
    id: z.string(),
    at: z.number(),
    asked: z.string(),
    answer: z.string(),
  }),
  z.object({ kind: z.literal("plan"), id: z.string(), at: z.number(), text: z.string() }),
  z.object({
    kind: z.literal("notice"),
    id: z.string(),
    at: z.number(),
    text: z.string(),
    bad: z.literal(true).optional(),
  }),
]);
export type ThreadItem = z.infer<typeof ThreadItem>;

export const ThreadQuestion = z.object({
  id: z.string(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), detail: z.string() })),
  many: z.boolean(),
});
export type ThreadQuestion = z.infer<typeof ThreadQuestion>;

export const ThreadDetail = z.object({
  items: z.array(ThreadItem),
  earlier: z.boolean(),
  ask: z
    .object({
      id: z.string(),
      kind: z.enum(["question", "approval"]),
      text: z.string(),
      command: z.string().optional(),
      questions: z.array(ThreadQuestion),
    })
    .nullable(),
  todo: z.array(z.object({ text: z.string(), status: z.enum(["pending", "running", "completed"]) })),
  files: z.array(
    z.object({
      path: z.string(),
      change: z.string(),
      additions: z.number().int(),
      deletions: z.number().int(),
    }),
  ),
  models: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      efforts: z.array(z.object({ id: z.string(), label: z.string() })),
    }),
  ),
});
export type ThreadDetail = z.infer<typeof ThreadDetail>;

export const ToolUse = z.object({
  id: z.string(),
  botId: z.string(),
  app: z.string(),
  tool: z.string(),
  outcome: z.enum(["allowed", "approved", "declined", "refused", "failed"]),
  origin: RunOrigin.optional(),
  at: z.number(),
});
export type ToolUse = z.infer<typeof ToolUse>;

export const AccountHealth = z.enum(["working", "signin", "failing"]);
export type AccountHealth = z.infer<typeof AccountHealth>;

export const AccountHealthRecord = z.object({
  health: AccountHealth,
  problem: z.string().max(200).nullable(),
  at: z.number(),
});
export type AccountHealthRecord = z.infer<typeof AccountHealthRecord>;

export const AccountLabel = z.string().trim().min(1).max(40);

export const ConnectionAccount = z.object({
  name: z.string(),
  label: z.string().nullable(),
  identity: z.string().nullable(),
  health: AccountHealth,
  problem: z.string().nullable(),
  checkedAt: z.number().nullable(),
});
export type ConnectionAccount = z.infer<typeof ConnectionAccount>;

export const ConnectionApp = z.object({
  key: z.string(),
  name: z.string(),
  about: z.string().nullable(),
  accounts: z.array(ConnectionAccount),
});
export type ConnectionApp = z.infer<typeof ConnectionApp>;

export const AppSearch = z.object({
  apps: z.array(ConnectionApp.omit({ accounts: true }).extend({ connected: z.number().int() })),
  problem: z.string().nullable(),
});
export type AppSearch = z.infer<typeof AppSearch>;

export const McpId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);

export const McpTool = z.object({
  name: z.string(),
  title: z.string(),
  about: z.string(),
  changes: z.boolean(),
});
export type McpTool = z.infer<typeof McpTool>;

export const McpServer = z.object({
  id: McpId,
  name: McpName,
  link: McpLink,
  secrets: z.array(z.string()),
  oauthClientId: z.string().nullable(),
  status: z.enum(["connecting", "working", "signin", "needs-client", "failing"]),
  problem: z.string().nullable(),
  tools: z.array(McpTool),
  checkedAt: z.number().nullable(),
});
export type McpServer = z.infer<typeof McpServer>;

export const SaveMcpRequest = z.strictObject({
  id: McpId.optional(),
  name: McpName,
  link: McpLink,
  secrets: z
    .array(
      z.strictObject({
        name: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
        value: z
          .string()
          .min(1)
          .max(8000)
          .regex(/^[^\r\n\0]*$/)
          .nullable(),
      }),
    )
    .max(20),
  oauthClient: z
    .strictObject({ id: z.string().trim().min(1).max(500), secret: z.string().min(1).max(2000).nullable() })
    .nullable(),
  card: z.string().optional(),
});
export type SaveMcpRequest = z.infer<typeof SaveMcpRequest>;

export const McpResult = z.object({
  server: McpServer.optional(),
  url: z.string().optional(),
  error: z.string().optional(),
});
export type McpResult = z.infer<typeof McpResult>;

export const VaultLogin = z.object({
  id: z.string(),
  title: z.string(),
  account: z.string().nullable(),
  host: z.string(),
  site: z.string(),
  method: z.enum(["passkey", "password"]),
  vault: z.string(),
});
export type VaultLogin = z.infer<typeof VaultLogin>;

export const OnePasswordStatus = z.object({
  state: z.enum(["off", "connected", "failing"]),
  problem: z.string().nullable(),
  vaults: z.array(z.object({ name: z.string(), logins: z.number(), cards: z.number() })),
});
export type OnePasswordStatus = z.infer<typeof OnePasswordStatus>;

export const ConnectionsView = z.object({
  accountsError: z.string().nullable(),
  apps: z.array(ConnectionApp),
  mcps: z.array(McpServer),
  logins: z.array(VaultLogin),
  onePassword: OnePasswordStatus,
  kriyan: z.object({ connected: z.boolean() }).nullable(),
});
export type ConnectionsView = z.infer<typeof ConnectionsView>;

export const ConnectResult = z.object({
  url: z.string().optional(),
  account: z.string().optional(),
  connected: z.literal(true).optional(),
  error: z.string().optional(),
});
export type ConnectResult = z.infer<typeof ConnectResult>;

export const AddAccountRequest = z.strictObject({
  app: z.string().min(1).max(80),
  card: z.string().optional(),
  reconnect: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[^/]+$/)
    .optional(),
});
export type AddAccountRequest = z.infer<typeof AddAccountRequest>;

export const DeviceRoute = z.enum(["tailscale", "cloudflare"]);
export type DeviceRoute = z.infer<typeof DeviceRoute>;

const DeviceRouteActivity = z.object({
  lastRoute: DeviceRoute.optional(),
  lastRouteAt: z.number().optional(),
});

export const Device = DeviceRouteActivity.extend({
  id: z.string().min(8).max(80),
  name: z.string().max(80),
  platform: z.enum(["android", "web"]),
  pushToken: z.string().max(4096).nullable(),
  plugins: z.array(z.string().max(40)).max(40).optional(),
  test: z.boolean().optional(),
  at: z.number(),
});
export type Device = z.infer<typeof Device>;

export const PhoneRequest = z.object({
  id: z.string(),
  botId: z.string(),
  plugin: z.string(),
  action: z.string(),
  args: z.record(z.string(), z.unknown()),
});
export type PhoneRequest = z.infer<typeof PhoneRequest>;

export const PhoneResult = z.discriminatedUnion("ok", [
  z.object({ id: z.string(), ok: z.literal(true), data: z.unknown() }),
  z.object({
    id: z.string(),
    ok: z.literal(false),
    reason: z.enum(["permission", "off", "failed"]),
    error: z.string().max(2000),
  }),
]);
export type PhoneResult = z.infer<typeof PhoneResult>;

export const PhoneExit = z.object({
  reason: z.enum([
    "crash",
    "native-crash",
    "not-responding",
    "low-memory",
    "too-much-work",
    "failed-start",
    "killed",
    "broken-screen",
  ]),
  at: z.number().int(),
  version: z.string().max(40).nullable(),
  open: z.boolean(),
  stack: z.string().max(6000).nullable(),
});
export type PhoneExit = z.infer<typeof PhoneExit>;
export const PhoneExits = z.object({ exits: z.array(PhoneExit).min(1).max(16) });

export const OldFact = z.object({
  id: z.string(),
  scope: z.string(),
  text: z.string().min(1).max(500),
  source: z.string().max(80),
  at: z.number(),
  until: z.number().nullable().optional(),
});
export type OldFact = z.infer<typeof OldFact>;

export const MemoryEntry = z.object({
  id: z.string(),
  text: z.string().min(1).max(200),
  at: z.number(),
  source: z.enum(["he said", "my work", "document"]),
  from: z.string().max(80).optional(),
  until: z.number().optional(),
});
export type MemoryEntry = z.infer<typeof MemoryEntry>;

const Weekly = z.object({
  kind: z.literal("weekly"),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  days: z.array(z.number().int().min(0).max(6)).min(1),
});
const Monthly = z.object({
  kind: z.literal("monthly"),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  day: z.number().int().min(1).max(28),
});
const LocalTime = z
  .string()
  .regex(
    /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/,
    "Use local time like 2027-01-14T15:00",
  )
  .refine(
    (at) => Number(at.slice(8, 10)) <= new Date(Number(at.slice(0, 4)), Number(at.slice(5, 7)), 0).getDate(),
    "That day isn't in the calendar",
  );
const Once = z.object({
  kind: z.literal("once"),
  at: LocalTime.describe("When it runs, one time only: his local date and time, e.g. 2027-01-14T15:00"),
});
export const EVERY_MIN_MINUTES = 15;
export const EVERY_MAX_MINUTES = 720;
const Every = z.object({
  kind: z.literal("every"),
  minutes: z
    .number()
    .int()
    .min(EVERY_MIN_MINUTES)
    .max(EVERY_MAX_MINUTES)
    .describe("Minutes between runs, e.g. 60 for every hour. Each run uses his plan, so pick the longest that works"),
  until: LocalTime.optional().describe("No runs after this local date and time, e.g. 2027-01-14T15:00"),
});
export const Schedule = z.discriminatedUnion("kind", [Weekly, Monthly, Once, Every]);
export type Schedule = z.infer<typeof Schedule>;

const WatchWords = z
  .array(z.string().trim().min(1).max(60))
  .max(8)
  .default([])
  .describe("Fires only when the subject or text mentions one of these; leave empty for every one");
const GmailWatch = z.object({
  kind: z.literal("gmail"),
  account: z.string().min(1).max(40).describe("The Gmail account name from account_tools, e.g. 'school'"),
  from: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe("Sender address, '*@ncsu.edu' for a whole domain, or part of the sender's name"),
  words: WatchWords,
});
const NotificationWatch = z.object({
  kind: z.literal("phone.notification"),
  app: z.string().trim().min(1).max(80).describe("The app's name as his phone shows it, e.g. 'Uber'"),
  words: WatchWords,
});
export const Watch = z.discriminatedUnion("kind", [GmailWatch, NotificationWatch]);
export type Watch = z.infer<typeof Watch>;

const WebhookOnly = z.object({ kind: z.literal("webhook") });
export const Trigger = z.discriminatedUnion("kind", [
  Weekly,
  Monthly,
  Once,
  Every,
  GmailWatch,
  NotificationWatch,
  WebhookOnly,
]);
export type Trigger = z.infer<typeof Trigger>;

export const GitHubSignal = z.object({
  repo: GitHubRepo,
  event: GitHubWebhookEvent,
  sender: GitHubLogin,
  action: PullRequestAction.optional(),
  number: z.number().int().positive().optional(),
});
export const WebhookProvider = z.enum(["github", "generic"]);
export type WebhookProvider = z.infer<typeof WebhookProvider>;
export const WebhookTrigger = z.object({
  id: z.uuid(),
  provider: WebhookProvider,
  github: GitHubHook.optional(),
  provisioning: z.union([z.literal(true), GitHubHook.omit({ hookId: true })]).optional(),
});
export const WebhookSetup = z.object({ provider: WebhookProvider });
export const WebhookDetails = z.object({ url: z.url(), secret: z.string() });
export const WebhookSecret = WebhookDetails.pick({ secret: true });
export type WebhookDetails = z.infer<typeof WebhookDetails>;

export const Signal = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("gmail"),
    id: z.string().max(200),
    account: z.string().max(40),
    from: z.string().max(320),
    title: z.string().max(200),
    snippet: z.string().max(300),
    at: z.number(),
  }),
  z.object({
    source: z.literal("phone.notification"),
    id: z.string().max(200),
    app: z.string().max(80),
    package: z.string().max(200),
    title: z.string().max(200),
    snippet: z.string().max(300),
    at: z.number(),
  }),
  z.object({
    source: z.literal("webhook"),
    id: z.string().max(200),
    routineId: z.string(),
    webhookId: z.uuid(),
    github: GitHubSignal.optional(),
    title: z.string().max(200),
    snippet: z.string().max(300),
    at: z.number(),
  }),
]);
export type Signal = z.infer<typeof Signal>;

export const PhoneNotification = z.object({
  key: z.string().min(1).max(400),
  package: z.string().min(1).max(200),
  app: z.string().max(200),
  title: z.string().max(2000),
  text: z.string().max(8000),
  at: z.number().int(),
});
export type PhoneNotification = z.infer<typeof PhoneNotification>;

export const PhoneSignals = z.object({
  device: z.string().min(8).max(80),
  notifications: z.array(PhoneNotification).min(1).max(20),
});

export const PendingSignal = z.object({ signal: Signal, routineIds: z.array(z.string()), matchedAt: z.number() });
export type PendingSignal = z.infer<typeof PendingSignal>;

const RoutineUpcoming = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("scheduled"), at: z.number() }),
  z.object({ kind: z.literal("watching") }),
  z.object({ kind: z.literal("finished") }),
  z.object({ kind: z.literal("missed") }),
]);

export const Routine = z.object({
  id: z.string(),
  botId: z.string(),
  title: z.string().min(1).max(80),
  prompt: z.string().min(1).max(2000),
  schedule: Trigger,
  webhook: WebhookTrigger.optional(),
  enabled: z.boolean(),
  createdAt: z.number(),
  lastRunAt: z.number().nullable(),
  upcoming: RoutineUpcoming.nullable().optional(),
});
export type Routine = z.infer<typeof Routine>;

export const LivePage = z.object({
  id: z.string(),
  botId: z.string(),
  title: z.string().min(1).max(80),
  file: z.string(),
  version: z.number().int().positive(),
  updatedAt: z.number(),
  routineId: z.string().optional(),
});
export type LivePage = z.infer<typeof LivePage>;
export const PageShare = z.object({ url: z.url(), copy: z.string(), at: z.number() });
export type PageShare = z.infer<typeof PageShare>;
export type LivePageState = LivePage & {
  share?: PageShare;
  updating?: string;
  problem?: { at: number; reason: string };
};

export const RoutineRunCause = z.object({
  type: z.enum(["schedule", "email", "phone", "webhook"]),
  sourceId: z.string(),
});
const RunFailure = z.object({ itemId: z.string() });

const FailedRunDetails = z.object({
  id: z.string(),
  botId: z.string(),
  at: z.number(),
  itemId: z.string().optional(),
  reason: z.string(),
});
export const FailedRun = z.discriminatedUnion("kind", [
  FailedRunDetails.extend({ kind: z.literal("turn") }),
  FailedRunDetails.extend({ kind: z.literal("work"), title: z.string() }),
  FailedRunDetails.extend({ kind: z.literal("routine"), routineId: z.string(), title: z.string() }),
]);
export type FailedRun = z.infer<typeof FailedRun>;

export const RoutineRunStatus = z.enum(["done", "failed", "skipped"]);
export type RoutineRunStatus = z.infer<typeof RoutineRunStatus>;

const RoutineRunStep = z.object({ at: z.number(), summary: z.string().max(200) });
export const RoutineRun = z.object({
  id: z.string(),
  routineId: z.string(),
  botId: z.string(),
  title: z.string(),
  causes: z.array(RoutineRunCause),
  startedAt: z.number(),
  steps: z.array(RoutineRunStep),
  outcome: z.object({ status: RoutineRunStatus, reason: z.string(), at: z.number() }).nullable(),
});
export type RoutineRun = z.infer<typeof RoutineRun>;
export const RoutineRuns = z.object({
  runs: z.array(RoutineRun),
  before: z.string().nullable(),
});
export type RoutineRuns = z.infer<typeof RoutineRuns>;

export const WorkLabel = z
  .string()
  .trim()
  .max(48)
  .regex(/^\S+(?:\s+\S+){1,2}$/);

export const Emoji = z
  .string()
  .min(1)
  .max(16)
  .regex(/\p{Extended_Pictographic}/u, "one emoji");

export const Reaction = z.object({ by: z.string(), emoji: Emoji, at: z.number() });
export type Reaction = z.infer<typeof Reaction>;

export const Quote = z.object({
  id: z.string(),
  from: z.string(),
  text: z.string(),
  excerpt: z.literal(true).optional(),
});
export type Quote = z.infer<typeof Quote>;

export const CallStatus = z.enum(["ringing", "live", "ended", "missed", "declined", "failed"]);
export type CallStatus = z.infer<typeof CallStatus>;

export const CallSpeaker = z.enum(["you", "bot"]);
export type CallSpeaker = z.infer<typeof CallSpeaker>;

export const CallEnder = z.enum(["you", "nobody", "lost", "no-voice", "other-call", "bot-off", "restart"]);
export type CallEnder = z.infer<typeof CallEnder>;

const SkippedVoice = z.object({ voice: z.string(), why: z.string(), until: z.number().optional() });

export const CallReport = z.object({
  answeredMs: z.number().optional(),
  repliesMs: z.array(z.number()),
  voices: z.array(z.object({ voice: z.string(), left: z.string().optional() })),
  skipped: z.array(SkippedVoice),
});
export type CallReport = z.infer<typeof CallReport>;

export const CallLine = z.object({
  role: CallSpeaker,
  text: z.string(),
  at: z.number(),
  typed: z.literal(true).optional(),
  tells: z.array(z.string()).optional(),
});
export type CallLine = z.infer<typeof CallLine>;

export const PagePart = z.object({
  pageId: z.string().max(80),
  name: z.string().min(1).max(80),
  text: z.string().max(600),
});
export type PagePart = z.infer<typeof PagePart>;

export const PageMessage = z.discriminatedUnion("type", [
  z.object({ chitti: z.literal(1), type: z.literal("ready") }),
  z.object({ chitti: z.literal(1), type: z.literal("scroll"), y: z.number().nonnegative() }),
  z.object({
    chitti: z.literal(1),
    type: z.literal("part"),
    part: PagePart.omit({ pageId: true }).nullable(),
  }),
]);
export type PageMessage = z.infer<typeof PageMessage>;

const ItemBase = { id: z.string(), botId: z.string(), at: z.number() };
const Talk = {
  privateToChat: z.literal(true).optional(),
  replyTo: Quote.optional(),
  reactions: z.array(Reaction).optional(),
};

export const Attachment = z.object({ path: z.string().min(1).max(400) });
export type Attachment = z.infer<typeof Attachment>;

const Hit = {
  at: z.number(),
  mine: z.boolean(),
  parts: z.array(z.object({ text: z.string(), hit: z.boolean() })),
};
export const SearchHit = z.discriminatedUnion("kind", [
  z.object({ ...Hit, kind: z.enum(["message", "card", "call"]), itemId: z.string() }),
  z.object({ ...Hit, kind: z.literal("file"), path: z.string() }),
]);
export type SearchHit = z.infer<typeof SearchHit>;
export const ChatHits = z.object({ botId: BotId, hits: z.array(SearchHit) });
export type ChatHits = z.infer<typeof ChatHits>;
export const SearchResults = z.array(ChatHits);

export const FileInfo = z.object({
  path: z.string(),
  size: z.number().int().nonnegative(),
  modifiedAt: z.number(),
  preview: z.boolean(),
  thumb: z.boolean(),
  cloudUrl: z.string().optional(),
});
export type FileInfo = z.infer<typeof FileInfo>;

export const UploadRequest = z.object({ name: z.string().min(1).max(400), size: z.number().int().nonnegative() });
export const UploadStarted = z.object({ id: z.string(), url: z.string() }).nullable();
export type UploadStarted = z.infer<typeof UploadStarted>;
export const UploadResult = z.union([
  z.object({ path: z.string() }),
  z.object({ waiting: z.literal(true) }),
  z.object({ error: z.string() }),
]);
export type UploadResult = z.infer<typeof UploadResult>;

export const FileLink = z.object({ url: z.string() });
export type FileLink = z.infer<typeof FileLink>;

export const CallSummary = z.object({
  gist: z.string().max(400),
  asked: z.array(z.string().max(200)).max(12),
  decided: z.array(z.string().max(200)).max(8),
  done: z.array(z.string().max(200)).max(12),
  open: z.array(z.string().max(200)).max(8),
});
export type CallSummary = z.infer<typeof CallSummary>;

const CallItem = z.object({
  ...ItemBase,
  kind: z.literal("call"),
  from: CallSpeaker,
  reason: z.string().nullable(),
  assistant: z.literal(true).optional(),
  status: CallStatus,
  answeredAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  endedSeq: z.number().nullable(),
  lines: z.array(CallLine),
  done: z.array(z.string()),
  summary: CallSummary.optional(),
});
export const VoiceNote = z.object({
  path: z.string(),
  ms: z.number().nonnegative(),
  wave: z.array(z.number().min(0).max(1)).max(100),
  original: z.string().optional(),
});
export type VoiceNote = z.infer<typeof VoiceNote>;

export const HeardVoice = VoiceNote.extend({ words: z.string() });
export type HeardVoice = z.infer<typeof HeardVoice>;

export const ChatItem = z.discriminatedUnion("kind", [
  z.object({
    ...ItemBase,
    kind: z.literal("user"),
    text: z.string(),
    attachments: z.array(Attachment).optional(),
    voiceNote: VoiceNote.optional(),
    spoken: z.literal(true).optional(),
    notHisWords: z.literal(true).optional(),
    part: PagePart.extend({ title: z.string(), file: z.string() }).optional(),
    ...Talk,
  }),
  z.object({
    ...ItemBase,
    kind: z.literal("bot"),
    text: z.string(),
    harness: HarnessName.nullable(),
    routine: z.string().optional(),
    routines: z.array(z.string()).optional(),
    spoken: z.literal(true).optional(),
    onCall: z.string().optional(),
    voiceNote: VoiceNote.optional(),
    ...Talk,
  }),
  z.object({
    ...ItemBase,
    kind: z.literal("steps"),
    steps: z.array(Step),
    open: z.boolean(),
    by: z.enum(["manager", "worker"]).optional(),
  }),
  z.object({
    ...ItemBase,
    kind: z.literal("card"),
    card: Card,
    answer: CardAnswer.nullable(),
    fromThread: z.object({ id: z.string(), title: z.string() }).optional(),
    routineId: z.string().optional(),
    waits: z.boolean().optional(),
    waiter: CardWaiter.optional(),
    supersedes: z.array(z.string()).optional(),
    closed: CardClose.pick({ status: true, why: true, by: true, commandId: true })
      .extend({ at: z.number() })
      .optional(),
  }),
  z.object({ ...ItemBase, kind: z.literal("error"), text: z.string() }),
  z.object({ ...ItemBase, kind: z.literal("page"), pageId: z.string(), title: LivePage.shape.title }),
  z.object({
    ...ItemBase,
    kind: z.literal("note"),
    text: z.string(),
    handoff: NoteHandoff.optional(),
    t3Thread: z.string().optional(),
    reset: z.literal(true).optional(),
    rule: z.object({ id: z.string(), undo: z.array(Rule) }).optional(),
    rules: z.array(z.string()).min(1).max(50).optional(),
  }),
  CallItem,
]);
export type ChatItem = z.infer<typeof ChatItem>;
export const ChatItems = z.array(ChatItem);
export type ChatItemOf<K extends ChatItem["kind"]> = Extract<ChatItem, { kind: K }>;

const WorkerReport = z.union([
  z.string(),
  z.object({
    text: z.string(),
    routineRunIds: z.array(z.string()).min(1).optional(),
    origin: RunOrigin.optional(),
  }),
]);
export type WorkerReport = z.infer<typeof WorkerReport>;

export const QueuedMessage = z.object({
  origin: RunOrigin.optional(),
  text: z.string(),
  itemId: z.string().nullable(),
  images: z.array(z.string()),
  resume: z.literal(true).optional(),
  workerReport: z.literal(true).optional(),
  reportId: z.string().optional(),
  reportUpdates: z
    .array(
      z.object({
        itemId: z.string().nullable(),
        text: z.string(),
        images: z.array(z.string()),
        privateToChat: z.literal(true).optional(),
      }),
    )
    .optional(),
  answerId: z.string().optional(),
  readIn: z.array(z.string()).optional(),
  answerRetry: z.object({ count: z.number().int().positive(), at: z.number() }).optional(),
  answerHarness: z.literal("codex").optional(),
  answerAcceptedBy: z.array(z.object({ harness: HarnessName, session: z.string().nullable() })).optional(),
  call: z.object({ id: z.string(), itemId: z.string(), typed: z.string().optional() }).optional(),
  routine: RoutineRun.pick({ routineId: true, title: true, causes: true }).optional(),
  routineRunIds: z.array(z.string()).min(1).optional(),
});
export type QueuedMessage = z.infer<typeof QueuedMessage>;

const ActiveMeeting = z.object({
  id: z.uuid(),
  approvalId: z.string().optional(),
  status: z.enum(["joining", "live"]),
  at: z.number(),
});

export const EventBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bot.created"), bot: Bot.extend({ job: Bot.shape.job.default("") }) }),
  z.object({
    type: z.literal("bot.updated"),
    botId: z.string(),
    patch: Bot.omit({ id: true, createdAt: true }).partial(),
  }),
  z.object({ type: z.literal("bot.deleted"), botId: z.string() }),
  z.object({ type: z.literal("rule.saved"), rule: Rule }),
  z.object({ type: z.literal("rule.removed"), ruleId: z.string() }),
  z.object({ type: z.literal("rule.used"), ruleId: z.string() }),
  z.object({ type: z.literal("login.access"), botId: BotId, login: z.string(), access: LoginAccess }),
  z.object({ type: z.literal("site.signIn"), site: z.string(), on: z.boolean() }),
  z.object({ type: z.literal("signUp.changed"), botId: BotId, account: z.string(), state: SignUpState }),
  z.object({ type: z.literal("item.added"), item: ChatItem }),
  z.object({
    type: z.literal("steps.updated"),
    botId: z.string(),
    itemId: z.string(),
    steps: z.array(Step),
    open: z.boolean(),
  }),
  z.object({ type: z.literal("card.answered"), botId: z.string(), itemId: z.string(), answer: CardAnswer }),
  z.object({ type: z.literal("card.closed"), botId: z.string(), itemId: z.string(), close: CardClose }),
  z.object({
    type: z.literal("card.joined"),
    botId: z.string(),
    itemId: z.string(),
    waiting: z.array(z.string()),
    asker: Asker.optional(),
  }),
  z.object({ type: z.literal("card.failed"), botId: z.string(), itemId: z.string() }),
  z.object({ type: z.literal("card.editing"), botId: z.string(), itemId: z.string(), on: z.boolean() }),
  z.object({ type: z.literal("card.login"), botId: z.string(), itemId: z.string(), login: z.string() }),
  z.object({ type: z.literal("screen.reviewEnded"), botId: BotId, itemIds: z.array(z.string()).min(1) }),
  z.object({ type: z.literal("chat.read"), botId: z.string(), readAt: z.number() }),
  z.object({ type: z.literal("card.reminded"), botId: z.string(), itemId: z.string(), remindedAt: z.number() }),
  z.object({
    type: z.literal("turn.started"),
    botId: z.string(),
    turnId: z.string(),
    harness: HarnessName,
    subscription: z.string().optional(),
    origin: RunOrigin.optional(),
  }),
  z.object({
    type: z.literal("turn.ended"),
    origin: RunOrigin.optional(),
    botId: z.string(),
    turnId: z.string(),
    status: z.enum(["completed", "interrupted", "failed"]),
    failure: RunFailure.optional(),
    failedRun: z.object({ itemId: z.string().optional(), reason: z.string() }).nullable().optional(),
    ranRoutine: z.literal(true).optional(),
    tokens: z.number().optional(),
  }),
  z.object({ type: z.literal("turn.stopped"), botId: z.string(), turnId: z.string(), origin: RunOrigin.optional() }),
  z.object({ type: z.literal("run.dismissed"), runId: z.string() }),
  z.object({
    type: z.literal("session.started"),
    botId: z.string(),
    harness: HarnessName,
    subscription: z.string().optional(),
    session: z.string(),
    reason: z.enum(["first", "switch", "rotate", "lost"]),
    voice: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal("session.usage"),
    botId: z.string(),
    harness: HarnessName,
    subscription: z.string().optional(),
    usedTokens: z.number(),
    windowTokens: z.number().nullable(),
  }),
  z.object({ type: z.literal("subscriptions.changed"), subscriptions: z.array(Subscription) }),
  z.object({ type: z.literal("fact.added"), fact: OldFact }),
  z.object({
    type: z.literal("fact.updated"),
    factId: z.string(),
    patch: OldFact.pick({ text: true, scope: true, source: true, at: true, until: true }).partial(),
  }),
  z.object({ type: z.literal("fact.removed"), factId: z.string() }),
  z.object({
    type: z.literal("memory.learned"),
    scope: z.string(),
    entry: MemoryEntry,
    replaces: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("memory.dropped"),
    scope: z.string(),
    ids: z.array(z.string()).min(1),
    why: z.enum(["replaced", "forgotten", "full"]),
  }),
  z.object({ type: z.literal("chat.reset"), botId: z.string() }),
  z.object({ type: z.literal("routine.added"), routine: Routine }),
  z.object({
    type: z.literal("routine.updated"),
    routineId: z.string(),
    patch: Routine.pick({ title: true, prompt: true, schedule: true, enabled: true }).partial(),
  }),
  z.object({ type: z.literal("routine.removed"), routineId: z.string(), github: GitHubHook.optional() }),
  z.object({ type: z.literal("routine.upcoming"), routineId: z.string(), upcoming: RoutineUpcoming.nullable() }),
  z.object({
    type: z.literal("routine.ran"),
    routineId: z.string(),
    source: z.enum(["schedule", "manual"]).optional(),
  }),
  z.object({ type: z.literal("routine.skipped"), routineId: z.string() }),
  z.object({
    type: z.literal("routine.webhook.provisioning"),
    approvalId: z.string(),
    botId: z.string(),
    request: RoutineWebhookApproval,
  }),
  z.object({ type: z.literal("routine.webhook.set"), routineId: z.string(), webhook: WebhookTrigger }),
  z.object({
    type: z.literal("webhook.received"),
    routineId: z.string(),
    webhookId: z.uuid(),
    deliveryHash: z.string(),
    bodyHash: z.string(),
  }),
  z.object({
    type: z.literal("routine.run.started"),
    ...RoutineRun.pick({ id: true, routineId: true, botId: true, title: true, causes: true }).shape,
  }),
  z.object({ type: z.literal("routine.run.causes"), id: z.string(), causes: z.array(RoutineRunCause) }),
  z.object({ type: z.literal("routine.run.step"), id: z.string(), summary: RoutineRunStep.shape.summary }),
  z.object({
    type: z.literal("routine.run.ended"),
    id: z.string(),
    botId: z.string(),
    status: RoutineRunStatus,
    failure: RunFailure.optional(),
    reason: z.string(),
  }),
  z.object({ type: z.literal("page.saved"), page: LivePage }),
  z.object({ type: z.literal("page.removed"), pageId: z.string() }),
  z.object({ type: z.literal("page.shared"), pageId: z.string(), share: PageShare.nullable() }),
  z.object({
    type: z.literal("signal.matched"),
    signal: Signal,
    hits: z.array(z.object({ botId: z.string(), routineIds: z.array(z.string()) })),
  }),
  z.object({
    type: z.literal("signals.discarded"),
    botId: z.string(),
    signalIds: z.array(z.string()),
  }),
  z.object({
    type: z.literal("signals.returned"),
    botId: z.string(),
    pending: z.array(PendingSignal),
    capped: z.number().int(),
    retrying: z.boolean(),
  }),
  z.object({
    type: z.literal("signals.ran"),
    botId: z.string(),
    signalIds: z.array(z.string()),
    routineIds: z.array(z.string()),
    capped: z.number().int(),
  }),
  z.object({
    type: z.literal("takeover.started"),
    resource: z.string(),
    epoch: z.number().int(),
    botIds: z.array(z.string()),
    cards: z.array(z.string()),
  }),
  z.object({
    type: z.literal("takeover.ended"),
    resource: z.string(),
    outcome: BrowserOutcome.optional(),
    how: z.enum(["gave-back", "closed", "stopped", "restart"]),
    heldMs: z.number(),
  }),
  z.object({
    type: z.literal("lease.changed"),
    resource: z.string(),
    holder: z.string().nullable(),
    epoch: z.number().int(),
  }),
  z.object({ type: z.literal("plugin.set"), plugin: PluginId, on: z.boolean() }),
  z.object({ type: z.literal("notifications.set"), on: z.boolean() }),
  z.object({
    type: z.literal("handoff.asked"),
    handoff: Handoff.pick({
      id: true,
      from: true,
      to: true,
      task: true,
      thread: true,
      messageOnly: true,
      followUpTo: true,
      routineId: true,
    }),
  }),
  z.object({ type: z.literal("handoff.answered"), handoffId: z.string(), text: z.string() }),
  z.object({ type: z.literal("handoff.nudged"), handoffId: z.string() }),
  z.object({ type: z.literal("handoff.closed"), handoffId: z.string(), reason: HandoffClosed }),
  z.object({ type: z.literal("t3.thread"), thread: T3Thread }),
  z.object({ type: z.literal("t3.watch"), botId: BotId, on: z.boolean() }),
  z.object({ type: z.literal("tool.used"), use: ToolUse }),
  z.object({
    type: z.literal("account.health"),
    app: z.string(),
    account: z.string(),
    record: AccountHealthRecord,
    reconnectNotified: z.literal(true).optional(),
  }),
  z.object({ type: z.literal("account.removed"), app: z.string(), account: z.string() }),
  z.object({
    type: z.literal("account.named"),
    app: z.string(),
    account: z.string(),
    label: AccountLabel.nullable(),
  }),
  z.object({ type: z.literal("device.registered"), device: Device }),
  z.object({ type: z.literal("device.removed"), deviceId: z.string(), reason: z.enum(["removed", "unregistered"]) }),
  z.object({
    type: z.literal("work.started"),
    botId: z.string(),
    workId: z.string(),
    task: z.string(),
    label: WorkLabel.optional(),
    worker: z.string().optional(),
    harness: HarnessName.optional(),
  }),
  z.object({
    type: z.literal("work.stopping"),
    botId: z.string(),
    workId: z.string(),
    revision: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal("work.updated"), botId: z.string(), workId: z.string(), update: z.string() }),
  z.object({ type: z.literal("queue.changed"), botId: z.string(), queue: z.array(QueuedMessage) }),
  z.object({
    type: z.literal("manager.notice"),
    botId: z.string(),
    shown: z.boolean(),
    itemId: z.string().optional(),
    text: z.string().optional(),
  }),
  z.object({ type: z.literal("cutoff.changed"), botId: z.string(), tasks: z.array(z.string()) }),
  z.object({ type: z.literal("jobs.stopped"), botId: z.string(), jobs: z.array(StoppedJob) }),
  z.object({
    type: z.literal("list.changed"),
    botId: z.string(),
    listId: z.string(),
    title: z.string(),
    verb: z.string(),
    add: z.array(JobItemName),
  }),
  z.object({
    type: z.literal("list.marked"),
    botId: z.string(),
    listId: z.string(),
    workId: z.string().optional(),
    marks: z.array(JobMark),
  }),
  z.object({
    type: z.literal("thread.changed"),
    botId: z.string(),
    thread: z.string(),
    subscription: z.string().optional(),
    session: z.string().nullable(),
  }),
  z.object({ type: z.literal("reports.changed"), botId: z.string(), reports: z.array(WorkerReport) }),
  z.object({
    type: z.literal("work.ended"),
    report: z.string().optional(),
    botId: z.string(),
    workId: z.string(),
    status: z.enum(["completed", "interrupted", "failed"]),
    error: z.string().optional(),
    failure: RunFailure.optional(),
    tokens: z.number().optional(),
  }),
  z.object({ type: z.literal("meeting.changed"), botId: z.string(), meeting: ActiveMeeting.nullable() }),
  z.object({
    type: z.literal("call.started"),
    botId: z.string(),
    callId: z.string(),
    from: CallSpeaker,
    reason: z.string().nullable(),
    assistant: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal("call.answered"),
    botId: z.string(),
    callId: z.string(),
    voice: z.string().optional(),
    answeredMs: z.number().optional(),
  }),
  z.object({
    type: z.literal("call.said"),
    botId: z.string(),
    callId: z.string(),
    role: CallSpeaker,
    text: z.string(),
    typed: z.literal(true).optional(),
    tells: z.array(z.string()).optional(),
  }),
  z.object({ type: z.literal("call.did"), botId: z.string(), callId: z.string(), text: z.string() }),
  z.object({ type: z.literal("call.summary"), botId: z.string(), callId: z.string(), summary: CallSummary }),
  z.object({
    type: z.literal("call.ended"),
    botId: z.string(),
    callId: z.string(),
    status: CallStatus.exclude(["ringing", "live"]),
    error: z.string().optional(),
    by: CallEnder.optional(),
    report: CallReport.optional(),
  }),
  z.object({
    type: z.literal("reaction.set"),
    botId: z.string(),
    itemId: z.string(),
    by: z.string(),
    emoji: Emoji.nullable(),
  }),
]);
export type EventBody = z.infer<typeof EventBody>;

export const ChittiEvent = z.intersection(EventBody, z.object({ seq: z.number().int(), at: z.number() }));
export type ChittiEvent = EventBody & { seq: number; at: number };

export const AssistContext = z.object({
  package: z.string().max(255),
  url: z.string().max(2048).optional(),
  title: z.string().max(256).optional(),
  text: z.string().max(16000),
  details: z
    .object({
      due: z.string().max(120).optional(),
      file: z.string().max(2048).optional(),
      rule: z.string().max(500).optional(),
    })
    .optional(),
});
export type AssistContext = z.infer<typeof AssistContext>;

export const AssistResult = z.object({
  botId: BotId.nullable(),
  context: AssistContext.nullable(),
  cards: z.array(
    z.object({
      kind: z.enum(["calendar", "drive", "remember"]),
      label: z.string(),
      detail: z.string(),
    }),
  ),
});
export type AssistResult = z.infer<typeof AssistResult>;

export const Command = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("account.name"),
    app: z.string().min(1).max(80),
    account: z.string().min(1).max(128),
    label: AccountLabel.nullable(),
  }),
  z.object({ type: z.literal("assist.context"), context: AssistContext.nullable(), lastBotId: BotId.optional() }),
  z.object({ type: z.literal("plugin.set"), plugin: PluginId, on: z.boolean() }),
  z.object({ type: z.literal("plugin.give"), plugin: PluginId, botId: BotId }),
  z.object({ type: z.literal("notifications.set"), on: z.boolean() }),
  z.object({
    type: z.literal("bot.create"),
    name: BotName.optional(),
    color: BotColor.optional(),
    blob: z.number().int().min(0).max(2).optional(),
    accessory: Accessory.optional(),
    screenAccess: ScreenAccess.optional(),
    firstRequest: z.string().trim().min(1).max(20000).optional(),
    greet: z.literal(true).optional(),
    id: BotId,
    job: z.string().max(JOB_MAX),
    apps: z.array(z.string()).default([]),
    skills: z.array(z.string()).optional(),
    template: BotTemplate.optional(),
    handoffFrom: z.array(BotId).optional(),
    peerGuard: z.array(z.object({ id: BotId, seq: z.number() })).optional(),
  }),
  z.object({ type: z.literal("bot.pin"), botId: BotId, pinned: z.boolean() }),
  z.object({
    type: z.literal("bot.update"),
    botId: z.string(),
    skillGuard: z
      .object({ name: z.string().min(1), createdAt: z.number(), revision: z.string().optional() })
      .optional(),
    inboxGuard: z
      .object({
        receiverSeq: z.number(),
        before: z.array(BotId).nullable(),
        senders: z.array(z.object({ id: BotId, seq: z.number() })),
      })
      .optional(),
    patch: Bot.pick({
      models: true,
      screenAccess: true,
      coding: true,
      voiceSettings: true,
      name: true,
      job: true,
      apps: true,
      defaultAccounts: true,
      skills: true,
      color: true,
      blob: true,
      accessory: true,
      paused: true,
      tellsWhenDone: true,
    })
      .extend({ job: z.string().max(JOB_MAX), handoffFrom: z.array(BotId).nullable() })
      .partial(),
  }),
  z.object({
    type: z.literal("skill.rename"),
    botId: BotId,
    createdAt: z.number(),
    name: z.string().min(1),
    expected: SkillTitle.nullable(),
    title: SkillTitle.nullable(),
  }),
  z.object({ type: z.literal("bot.delete"), botId: z.string() }),
  z.object({
    type: z.literal("chat.send"),
    botId: z.string(),
    text: z.string().max(20000),
    attachments: z.array(Attachment).max(10).optional(),
    voiceNote: VoiceNote.optional(),
    replyTo: z.string().optional(),
    quoteText: z.string().min(1).max(2000).optional(),
    part: PagePart.optional(),
  }),
  z.object({ type: z.literal("chat.read"), botId: z.string(), readAt: z.number().nonnegative() }),
  z.object({
    type: z.literal("card.answer"),
    botId: z.string(),
    itemId: z.string(),
    answer: CardAnswer,
    via: CloseSurface.optional(),
  }),
  z.object({
    type: z.literal("card.answerGroup"),
    botId: z.string(),
    key: z.string(),
    itemIds: z.array(z.string()).min(1).max(50),
    answer: z.enum(["approve", "decline"]),
    emails: z.record(z.string(), EmailEdit).optional(),
    via: CloseSurface.optional(),
  }),
  z.object({ type: z.literal("card.editing"), botId: z.string(), itemId: z.string(), on: z.boolean() }),
  z.object({ type: z.literal("card.always"), botId: z.string(), itemId: z.string(), rule: RuleDraft.optional() }),
  z.object({
    type: z.literal("work.stop"),
    botId: z.string(),
    workId: z.string().min(1),
    revision: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal("turn.stop"), botId: z.string() }),
  z.object({ type: z.literal("chat.reset"), botId: z.string() }),
  z.object({ type: z.literal("run.dismiss"), runId: z.string().min(1).max(128) }),
  z.object({
    type: z.literal("routine.add"),
    botId: z.string(),
    title: z.string().min(1).max(80),
    prompt: z.string().min(1).max(2000),
    schedule: Trigger,
    webhook: RoutineWebhookRequest.optional(),
  }),
  z.object({
    type: z.literal("routine.update"),
    routineId: z.string(),
    patch: Routine.pick({ title: true, prompt: true, schedule: true, enabled: true }).partial(),
  }),
  z.object({ type: z.literal("routine.remove"), routineId: z.string() }),
  z.object({ type: z.literal("routine.run"), routineId: z.string() }),
  z.object({ type: z.literal("page.remove"), pageId: z.string() }),
  z.object({ type: z.literal("page.unshare"), pageId: z.string() }),
  z.object({ type: z.literal("rule.save"), draft: RuleDraft, id: z.string().optional() }),
  z.object({ type: z.literal("rule.remove"), ruleId: z.string() }),
  z.object({ type: z.literal("rule.undo"), botId: BotId, itemId: z.string() }),
  z.object({ type: z.literal("login.access"), botId: BotId, login: z.string().min(1).max(300), access: LoginAccess }),
  z.object({ type: z.literal("site.signIn"), site: z.string().min(1).max(253), on: z.boolean() }),
  z.object({
    type: z.literal("screen.take"),
    botId: z.string().nullable(),
    itemId: z.string().nullable(),
    screen: z.enum(["tab", "desktop"]).optional(),
  }),
  z.object({
    type: z.literal("screen.give"),
    takeoverSeq: z.number().int().positive().optional(),
    epoch: z.number().int().positive().optional(),
    outcome: BrowserOutcome.optional(),
    heldMs: z.number().int().min(0),
    cancel: z.boolean().default(false),
    botId: z.string().nullable().optional(),
  }),
  z.object({ type: z.literal("device.register"), device: Device.omit({ at: true }) }),
  z.object({ type: z.literal("device.remove"), deviceId: z.string() }),
  z.object({ type: z.literal("device.approve"), requestId: z.uuid() }),
  z.object({ type: z.literal("device.deny"), requestId: z.uuid() }),
  z.object({ type: z.literal("chat.react"), botId: z.string(), itemId: z.string(), emoji: Emoji.nullable() }),
  z.object({ type: z.literal("call.end"), botId: z.string(), callId: z.string() }),
  z.object({ type: z.literal("call.decline"), botId: z.string(), callId: z.string() }),
]);
export type Command = z.infer<typeof Command>;

export const ReplyTiming = z.object({ messageId: z.string(), queue: z.number(), start: z.number(), text: z.number() });
export type ReplyTiming = z.infer<typeof ReplyTiming>;

export const Live = z.object({
  botId: z.string(),
  itemId: z.string(),
  text: z.string(),
  timing: ReplyTiming.optional(),
});
export type Live = z.infer<typeof Live>;

export const CallOffer = z
  .object({
    botId: BotId,
    assistant: z.object({ context: AssistContext.nullable() }).optional(),
  })
  .strict();
export type CallOffer = z.infer<typeof CallOffer>;

export const CallReply = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), callId: z.string() }),
  z.object({ ok: z.literal(false), error: z.string(), noVoice: z.boolean().optional() }),
]);
export type CallReply = z.infer<typeof CallReply>;

export const CallRunning = z.object({
  voice: z.string(),
  skipped: z.array(SkippedVoice),
  model: z.string().nullable(),
  firstSoundMs: z.number().nullable(),
  thinks: z.string().optional(),
  answeredMs: z.number().optional(),
});
export type CallRunning = z.infer<typeof CallRunning>;

export const CallEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("state"),
    state: z.enum(["listening", "hearing", "thinking", "speaking"]),
    activity: z.string().optional(),
  }),
  z.object({ type: z.literal("caption"), role: CallSpeaker, text: z.string() }),
  z.object({ type: z.literal("flush") }),
  z.object({ type: z.literal("running"), running: CallRunning }),
  z.object({ type: z.literal("switched"), text: z.string() }),
  z.object({
    type: z.literal("ended"),
    status: z.string(),
    error: z.string().optional(),
    noVoice: z.boolean().optional(),
  }),
]);
export type CallEvent = z.infer<typeof CallEvent>;

export const ElevenLabsKey = z
  .object({
    key: z
      .string()
      .trim()
      .regex(/^[\w-]{20,200}$/),
  })
  .strict();
export const CallKeyView = z.object({
  saved: z.boolean(),
  voices: z.array(
    z.object({
      voice: z.string(),
      cost: z.string().nullable(),
      why: z.string().nullable(),
      until: z.number().optional(),
    }),
  ),
});
export type CallKeyView = z.infer<typeof CallKeyView>;

export const CALL_POSITION_BYTES = 4;
export const CallSignal = z.discriminatedUnion("type", [
  z.object({ type: z.literal("played"), ms: z.number().nonnegative() }),
  z.object({ type: z.literal("cut") }),
  z.object({ type: z.literal("hold"), on: z.boolean() }),
]);
export type CallSignal = z.infer<typeof CallSignal>;

export const TimingClient = z.enum(["web", "android"]);
export type TimingClient = z.infer<typeof TimingClient>;

export const DEVICE_SIGN_IN_PATH = "/device-sign-in";
export const SESSION_EXPIRED_CODE = 4401;
export const DEVICE_REMOVED_CODE = 4403;
export const NATIVE_DEVICE_HEADER = "x-chitti-device";

export const WebDevice = DeviceRouteActivity.extend({
  id: z.uuid(),
  name: z.string(),
  route: z.enum(["access", "public", "android"]),
  addedAt: z.number(),
  lastUsedAt: z.number(),
  current: z.boolean(),
});
export type WebDevice = z.infer<typeof WebDevice>;
export const DevicePairingRequest = z.object({
  requestId: z.uuid(),
  name: z.string(),
  route: DeviceRoute,
  match: z.string().regex(/^\d{6}$/),
  expiresAt: z.number(),
  codeMadeAt: z.number(),
});
export const WebDevices = z.object({
  canEnroll: z.boolean(),
  devices: z.array(WebDevice),
  host: z.string().optional(),
  deviceRequests: z.array(DevicePairingRequest).optional(),
});
export const DeviceEnrollmentCode = z.object({
  code: z.string(),
  expiresAt: z.number(),
  url: z.url(),
  host: z.string().optional(),
});
export const DeviceEnrollmentCodeRequest = z.object({ purpose: z.enum(["android", "web"]).optional() });
export const DeviceEnrollment = z.object({ code: z.string().max(64), name: z.string().trim().min(1).max(60) });

export const RenameDeviceRequest = DeviceEnrollment.pick({ name: true });

export const NativeDeviceEnrol = DeviceEnrollment.extend({ publicKey: z.base64().max(256) });
export const NativeDeviceEnrolled = z.object({ deviceId: z.uuid() });
export const NativeDevicePairing = NativeDeviceEnrolled.extend({
  status: z.literal("pending"),
  requestId: z.uuid(),
  host: z.string(),
  route: DeviceRoute,
  expiresAt: z.number(),
});
export const NativeDevicePairingStatus = z.object({
  status: z.enum(["pending", "approved", "denied", "expired"]),
});
export const AndroidDevicePairing = NativeDevicePairing.extend({ match: DevicePairingRequest.shape.match });
export type AndroidDevicePairing = z.infer<typeof AndroidDevicePairing>;
export const NativeDeviceChallengeRequest = NativeDeviceEnrolled;
export const NativeDeviceChallenge = z.object({ challenge: z.base64().length(44), expiresAt: z.number() });
export const NativeDeviceSessionRequest = NativeDeviceChallengeRequest.extend({
  challenge: NativeDeviceChallenge.shape.challenge,
  signature: z.base64().max(128),
});
export const NativeDeviceAuthError = z.object({
  error: z.enum([
    "code_invalid",
    "challenge_invalid",
    "device_pending",
    "device_removed",
    "signature_invalid",
    "session_expired",
  ]),
});
export type NativeDeviceAuthError = z.infer<typeof NativeDeviceAuthError>;
export const NativeDeviceSession = z.object({ token: z.base64url().length(43), expiresAt: z.number() });

const deviceCredential = z.object({
  id: z.base64url(),
  rawId: z.base64url(),
  clientExtensionResults: z.object({}).loose(),
  type: z.literal("public-key"),
});
export const DeviceRegistrationProof = z.object({
  flow: z.uuid(),
  credential: deviceCredential.extend({
    response: z.object({
      clientDataJSON: z.base64url(),
      attestationObject: z.base64url(),
      transports: z.array(z.string()).optional(),
    }),
  }),
});
export const DeviceAssertionProof = z.object({
  flow: z.uuid(),
  credential: deviceCredential.extend({
    response: z.object({
      clientDataJSON: z.base64url(),
      authenticatorData: z.base64url(),
      signature: z.base64url(),
      userHandle: z.base64url().optional(),
    }),
  }),
});

export const TimingRoute = z.enum(["local", "tailscale", "access", "public"]);
export type TimingRoute = z.infer<typeof TimingRoute>;

export const TimingSpan = z.enum([
  "open",
  "open.prepare",
  "open.connect",
  "open.sync",
  "open.apply",
  "resume",
  "resume.connect",
  "resume.sync",
  "resume.apply",
  "reply",
  "reply.receipt",
  "reply.queue",
  "reply.start",
  "reply.text",
  "screen",
  "screen.input",
  "approval",
  "approval.decide",
  "approval.receipt",
  "approval.close",
]);
export type TimingSpan = z.infer<typeof TimingSpan>;

export const TimingSample = z.object({
  span: TimingSpan,
  ms: z
    .number()
    .min(0)
    .max(7 * 86_400_000),
});
export type TimingSample = z.infer<typeof TimingSample>;

export const TimingReport = z.object({
  type: z.literal("timings"),
  id: z.uuid(),
  client: TimingClient,
  samples: z.array(TimingSample).min(1).max(8),
});
export type TimingReport = z.infer<typeof TimingReport>;

export const NoticeFace = z.object({
  shape: z.string(),
  color: z.string(),
  values: z.array(z.number()),
  follows: z.enum(["eyes", "brow", "head", "body"]),
  marks: z.array(
    z.object({
      d: z.string(),
      fill: z.string().optional(),
      stroke: z.string().optional(),
      width: z.number().optional(),
      opacity: z.number().optional(),
    }),
  ),
});
export type NoticeFace = z.infer<typeof NoticeFace>;

export const NoticeAnswer = z.object({ label: z.string(), itemId: z.string(), answer: CardAnswer });
export const NoticeAction = z.union([z.object({ label: z.string(), path: z.string() }), NoticeAnswer]);
export type NoticeAction = z.infer<typeof NoticeAction>;

export const BotNotice = z.object({
  botId: BotId,
  name: z.string(),
  face: NoticeFace,
  at: z.number(),
  loudAt: z.number(),
  needsHim: z.boolean(),
  short: z.string(),
  path: z.string(),
  lines: z.array(z.object({ from: z.enum(["bot", "you"]), text: z.string(), at: z.number() })),
  actions: z.array(NoticeAction),
  choices: z.array(NoticeAnswer),
  reply: z.boolean(),
  count: z.number().int(),
});
export type BotNotice = z.infer<typeof BotNotice>;

export const LiveNotice = z.object({
  title: z.string(),
  text: z.string(),
  lines: z.array(z.string()),
  chip: z.string(),
  path: z.string(),
  startedAt: z.number(),
  since: z.number(),
  stops: z.array(z.object({ label: z.string(), botId: BotId })),
  counted: z
    .object({
      title: z.string(),
      text: z.string(),
      lines: z.array(z.string()),
      chip: z.string(),
      done: z.number().int().nonnegative().optional(),
      total: z.number().int().positive().optional(),
    })
    .optional(),
});
export type LiveNotice = z.infer<typeof LiveNotice>;

export const NoticesMessage = z.object({
  type: z.literal("notices"),
  ledgerId: z.string(),
  takenAt: z.number(),
  asOf: z.number().int().nonnegative(),
  bots: z.array(BotNotice),
  live: LiveNotice.nullable(),
});
export type NoticesMessage = z.infer<typeof NoticesMessage>;

export const RestView = z.enum(["approvals", "connections", "signIns", "usage", "devices", "subscriptions", "callKey"]);
export type RestView = z.infer<typeof RestView>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    after: z.number().int(),
    catchup: z.literal(true).optional(),
    cardLedger: z.literal(true).optional(),
    chatsOnOpen: z.literal(true).optional(),
    cardsWithChat: z.literal(true).optional(),
    open: BotId.optional(),
    notices: z.unknown().optional(),
    timings: z.literal(true).optional(),
  }),
  z.object({ type: z.literal("command"), commandId: z.string().min(8), command: Command }),
  z.object({ type: z.literal("chat"), botId: BotId }),
  TimingReport,
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export type Receipt =
  | { commandId: string; ok: true; itemId?: string; assist?: AssistResult }
  | { commandId: string; ok: false; error: string };

export type ChatAnswer = {
  bot: BotState;
  cards?: Record<string, Omit<CardState, "card"> & { card?: Card }>;
};

export type ServerMessage =
  | { type: "snapshot"; state: AppState; chat?: ChatAnswer; timings?: true }
  | { type: "catchup"; events: ChittiEvent[]; timings?: true }
  | { type: "event"; event: ChittiEvent }
  | ({ type: "chat" } & ChatAnswer)
  | { type: "changed"; views: RestView[] }
  | { type: "live"; live: Live | { botId: string; itemId: string; text: null } }
  | { type: "receipt"; receipt: Receipt }
  | { type: "phone" }
  | NoticesMessage;

export type BotState = {
  bot: Bot;
  createdSeq?: number;
  items: ChatItem[];
  turn: {
    id: string;
    origin?: RunOrigin;
    harness: HarnessName;
    subscription?: string;
    startedAt: number;
    stopped?: true;
  } | null;
  harness: HarnessName | null;
  subscription?: string;
  sessions: Record<string, SessionState>;
  works?: WorkState[];
  recentWork?: (WorkState & { status: "completed" | "interrupted" | "failed"; report?: string; error?: string })[];
  threads?: Record<string, ThreadState>;
  heardAt?: number;
  readAt?: number;
  finished?: { at: number; loud: boolean };
  resetAt?: number;
  queue?: QueuedMessage[];
  managerNotice?: string;
  cutOff?: string[];
  stoppedJobs?: StoppedJob[];
  lists?: JobList[];
  reports?: WorkerReport[];
  routineRan?: { title: string; at: number };
  signals?: { pending: PendingSignal[]; capped: number; runs: number[] };
  call?: {
    id: string;
    status: "ringing" | "live";
    at: number;
    opening?: ChatItemOf<"call">;
    results?: {
      turnId?: string;
      id: string;
      at: number;
      status: "completed" | "interrupted" | "failed";
      assignment?: WorkState["assignment"];
    }[];
  } | null;
  meeting?: z.infer<typeof ActiveMeeting> | null;
  partial?: true;
};

export type JobItem = {
  name: string;
  state: "left" | JobMark["state"];
  workId?: string;
  startedAt?: number;
  at?: number;
  note?: string;
  card?: string;
};

export type JobList = {
  id: string;
  botId: string;
  title: string;
  verb: string;
  startedAt: number;
  changedAt: number;
  endedAt?: number;
  items: JobItem[];
};

export type WorkState = {
  stopping?: true;
  revision?: number;
  assignment?: { worker?: string; label?: string };
  id: string;
  task: string;
  label?: string;
  worker: string;
  harness: HarnessName;
  startedAt: number;
};

export type ThreadState = { subscription: string; sessions: Record<string, string> };

export type SessionState = {
  voice?: true;
  session: string;
  startedAt: number;
  lastTurnAt: number;
  usedTokens: number;
  windowTokens: number | null;
};

export type AppState = {
  seq: number;
  subscriptions?: Subscription[];
  hostName?: string;
  publicOrigin?: string;
  bots: Record<string, BotState>;
  memory: Record<string, MemoryEntry[]>;
  routines: Record<string, Routine>;
  activeRoutineRuns?: Record<string, Pick<RoutineRun, "routineId" | "botId" | "title">>;
  failedRuns?: Record<string, FailedRun>;
  pages?: Record<string, LivePageState>;
  leases: Record<string, Lease>;
  cards: Record<string, CardState>;
  takeOvers: Record<
    string,
    {
      seq: number;
      epoch: number;
      since: number;
      botIds: string[];
      cards: string[];
    }
  >;
  rules: Record<string, Rule>;
  loginAccess: Record<string, LoginAccess>;
  signUps: Record<string, Exclude<SignUpState, "dropped">>;
  sitesOff: Record<string, true>;
  activity: ToolUse[];
  accountHealth: Record<string, AccountHealthRecord>;
  accountLabels: Record<string, string>;
  reconnectNotices?: Record<string, true>;
  devices: Record<string, Device>;
  plugins: Partial<Record<PluginId, boolean>>;
  notificationsOff?: boolean;
  notificationsOnAt?: number;
  handoffs: Record<string, Handoff>;
  t3Threads: Record<string, T3Thread>;
  t3Watch?: Record<string, { since: number }>;
  signalsSeen: { id: string; at: number }[];
  signalHorizons: Record<string, number>;
};

export type Lease = { holder: string; since: number; epoch: number };

export const HUMAN = "you";
export const DESKTOP = "desktop";
export const APPS = "apps";

export const BrowserInput = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("hover"), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
    z.object({ type: z.literal("selectAll") }),
    z.object({
      type: z.literal("hold"),
      claimId: z.uuid().optional(),
      epoch: z.number().int().positive(),
      takeoverSeq: z.number().int().positive().optional(),
      resume: z.literal(true).optional(),
    }),
    z.object({ type: z.literal("click"), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
    z.object({
      type: z.literal("scroll"),
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      deltaX: z.number().min(-3000).max(3000),
      deltaY: z.number().min(-3000).max(3000),
    }),
    z.object({ type: z.literal("text"), text: z.string().max(4000) }),
    z.object({
      type: z.literal("key"),
      key: z.enum(["Enter", "Backspace", "Tab", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Delete"]),
    }),
    z.object({ type: z.literal("back") }),
    z.object({ type: z.literal("goto"), url: z.url({ protocol: /^https?$/ }).max(2048) }),
    z.object({
      type: z.literal("dialog"),
      id: z.uuid(),
      accept: z.boolean(),
      text: z.string().max(2000).optional(),
    }),
    z.object({ type: z.literal("tab"), targetId: z.string().max(100) }),
  ])
  .and(
    z.object({
      timingId: z.number().int().positive().optional(),
      viewId: z.uuid().optional(),
      targetId: z.string().min(1).max(100).optional(),
    }),
  );
export type BrowserInput = z.infer<typeof BrowserInput>;

export const BrowserClientMessage = z.union([BrowserInput, z.object({ type: z.literal("frame.received") })]);

export const PageDialog = z.object({
  id: z.uuid(),
  targetId: z.string(),
  kind: z.enum(["alert", "confirm", "prompt", "beforeunload"]),
  message: z.string(),
  value: z.string().optional(),
});
export type PageDialog = z.infer<typeof PageDialog>;

export const PageSpot = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
export type PageSpot = z.infer<typeof PageSpot>;

export const BrowserMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("dialog"), dialog: PageDialog.nullable() }),
  z.object({
    type: z.literal("frame"),
    focus: PageSpot.optional(),
    acknowledge: z.literal(true).optional(),
    viewId: z.uuid().optional(),
    data: z.string(),
    width: z.number(),
    height: z.number(),
    targetId: z.string(),
    url: z.string(),
    title: z.string(),
  }),
  z.object({
    type: z.literal("tabs"),
    tabs: z.array(z.object({ id: z.string(), url: z.string(), title: z.string() })),
  }),
  z.object({ type: z.literal("status"), message: z.string(), tabClosed: z.literal(true).optional() }),
  z.object({ type: z.literal("control.lost"), claimId: z.uuid() }),
  z.object({ type: z.literal("keyboard"), open: z.boolean() }),
  z.object({ type: z.literal("input.applied"), timingId: z.number().int().positive() }),
]);
export type BrowserMessage = z.infer<typeof BrowserMessage>;

export const browserResource = (botId: string) => `browser:${botId}`;
