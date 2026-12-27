import { Clock, Gauge, KeyRound, type LucideIcon, Monitor, Phone, Plug, Repeat, ShieldCheck } from "lucide-react";

export const PAGES: {
  name: "devices" | "accounts" | "passwords" | "rules" | "routines" | "usage" | "history" | "calls";
  label: string;
  words: string;
  icon: LucideIcon;
}[] = [
  { name: "devices", label: "Mac and devices", words: "phones browsers signed in connection", icon: Monitor },
  { name: "accounts", label: "Accounts and plugins", words: "connections gmail github phone t3 sign in", icon: Plug },
  { name: "passwords", label: "Passwords", words: "1password logins sign in vault", icon: KeyRound },
  {
    name: "rules",
    label: "Rules",
    words: "permissions approvals allow ask never without asking",
    icon: ShieldCheck,
  },
  { name: "routines", label: "Routines", words: "schedule repeat runs paused failed", icon: Repeat },
  { name: "usage", label: "Usage", words: "subscriptions plans claude chatgpt limits", icon: Gauge },
  { name: "history", label: "History", words: "approvals approved denied log tools activity", icon: Clock },
  { name: "calls", label: "Calls", words: "voice elevenlabs key phone", icon: Phone },
];
