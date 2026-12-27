import {
  Bell,
  Clock,
  Gauge,
  KeyRound,
  type LucideIcon,
  Monitor,
  Phone,
  Plug,
  Settings,
  ShieldCheck,
  SunMoon,
} from "lucide-react";

export const PAGES: {
  name: "devices" | "accounts" | "passwords" | "rules" | "usage" | "history" | "calls";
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
  { name: "usage", label: "Usage", words: "subscriptions plans claude chatgpt limits", icon: Gauge },
  { name: "history", label: "History", words: "approvals approved denied log tools activity", icon: Clock },
  { name: "calls", label: "Calls", words: "voice elevenlabs key phone", icon: Phone },
];

export const PLACES: {
  name: "settings" | (typeof PAGES)[number]["name"];
  label: string;
  words: string;
  icon: LucideIcon;
  line?: string;
}[] = [
  {
    name: "settings",
    label: "Settings",
    words: "preferences options plugins accounts phone dashboard t3",
    icon: Settings,
  },
  {
    name: "settings",
    label: "Notifications",
    words: "sound banner alerts mute quiet",
    icon: Bell,
    line: "Sound and banners",
  },
  {
    name: "settings",
    label: "Look",
    words: "theme appearance dark light mode system",
    icon: SunMoon,
    line: "Light or dark",
  },
  ...PAGES,
];
