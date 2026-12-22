import { Gauge, History, KeyRound, type LucideIcon, ShieldCheck, Smartphone } from "lucide-react-native";

export const PLACES: {
  path: "/passwords" | "/approvals" | "/usage" | "/phone" | "/activity";
  label: string;
  words: string;
  Icon: LucideIcon;
}[] = [
  { path: "/passwords", label: "Passwords", words: "1password logins sign in vault", Icon: KeyRound },
  { path: "/approvals", label: "Approvals", words: "approved denied always allow rules", Icon: ShieldCheck },
  { path: "/usage", label: "Subscriptions", words: "usage claude codex limits logins", Icon: Gauge },
  { path: "/phone", label: "Phone", words: "alarms calendar texts contacts location", Icon: Smartphone },
  { path: "/activity", label: "Tool activity", words: "log history calls tools", Icon: History },
];
