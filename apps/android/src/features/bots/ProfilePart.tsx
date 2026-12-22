import type { BotState } from "@chitti/core/protocol";
import { AudioLines, FileText, type LucideIcon, Plug, SlidersHorizontal, Sparkles, Zap } from "lucide-react-native";
import { useChitti } from "../../lib/store";
import { Panel } from "../../ui/kit";
import { Page } from "../../ui/Page";
import { BotAccess, BotPermissions } from "./BotAccess";
import { BotCoding } from "./BotCoding";
import { BotRoutines } from "./BotRoutines";
import { BotSkills } from "./BotSkills";
import { BotVoice } from "./BotVoice";
import { CallHistory } from "./CallHistory";
import { Instructions } from "./Instructions";
import { Models } from "./Models";
import { PrimaryBot } from "./PrimaryBot";

export type ProfilePartName = "access" | "instructions" | "routines" | "skills" | "voice" | "advanced";

export const PROFILE_PARTS: { name: ProfilePartName; label: string; Icon: LucideIcon }[] = [
  { name: "access", label: "Access and plugins", Icon: Plug },
  { name: "instructions", label: "Instructions", Icon: FileText },
  { name: "routines", label: "Routines", Icon: Zap },
  { name: "skills", label: "Skills", Icon: Sparkles },
  { name: "voice", label: "Voice and calls", Icon: AudioLines },
  { name: "advanced", label: "Advanced", Icon: SlidersHorizontal },
];

function PartBody({ part, s }: { part: ProfilePartName; s: BotState }) {
  const { bot, createdSeq } = s;
  switch (part) {
    case "access":
      return (
        <>
          <BotAccess bot={bot} />
          <BotCoding bot={bot} />
          <BotPermissions bot={bot} />
        </>
      );
    case "instructions":
      return <Instructions botId={bot.id} saved={bot.instructions ?? ""} />;
    case "routines":
      return <BotRoutines botId={bot.id} />;
    case "skills":
      return <BotSkills botId={bot.id} chosen={bot.skills} />;
    case "voice":
      return (
        <>
          <BotVoice key={`voice-${createdSeq}`} bot={bot} />
          <CallHistory key={`calls-${createdSeq}`} botId={bot.id} createdSeq={createdSeq} />
        </>
      );
    case "advanced":
      return (
        <>
          <PrimaryBot target={s} />
          <Panel>
            <Models bot={bot} />
          </Panel>
        </>
      );
  }
}

export function ProfilePart({ botId, part }: { botId: string; part: ProfilePartName }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const found = PROFILE_PARTS.find((p) => p.name === part);
  if (!s || !found) return null;
  return (
    <Page title={found.label}>
      <PartBody part={found.name} s={s} />
    </Page>
  );
}
