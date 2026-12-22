import { botName } from "@chitti/core/bots.logic";
import { skillTitle } from "@chitti/core/skillMenu.logic";
import { router, useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { ModelChoice, VoiceChoice } from "../../../features/bots/BotChoices";
import { Askers, CanUse, ThingPage } from "../../../features/bots/CanUse";
import { opener, type PlaceName } from "../../../features/bots/places";
import { AddSkill, SkillPage } from "../../../features/bots/Skills";
import { RoutinePage } from "../../../features/routines/RoutinePage";
import { BotRules } from "../../../features/rules/BotRules";
import { useChitti } from "../../../lib/store";
import { Page } from "../../../ui/Page";
import { Group, Note } from "../../../ui/rows";

export default function ProfilePlace() {
  const {
    id,
    place,
    key = "",
    title = "",
  } = useLocalSearchParams<{
    id: string;
    place: PlaceName;
    key?: string;
    title?: string;
  }>();
  const { state } = useChitti();
  const bot = state.bots[id]?.bot;
  if (!bot) return null;
  const name = botName(bot);
  const page = (title: string, body: ReactNode) => <Page title={title}>{body}</Page>;
  switch (place) {
    case "uses":
      return page(`What ${name} can use`, <CanUse bot={bot} open={opener(id)} />);
    case "askers":
      return page(`Who may message ${name}`, <Askers bot={bot} />);
    case "rules":
      return page("Rules", <BotRules bot={bot} />);
    case "voice":
      return page("Voice", <VoiceChoice bot={bot} />);
    case "model":
      return page("Model", <ModelChoice bot={bot} />);
    case "skills":
      return page("Add a skill", <AddSkill bot={bot} />);
    case "skill":
      return page(skillTitle(key, bot.skillTitles), <SkillPage bot={bot} name={key} onGone={router.back} />);
    case "thing":
      return page(title, <ThingPage bot={bot} thing={key} onGone={router.back} />);
    case "routine": {
      const routine = state.routines[key];
      return routine
        ? page(routine.title, <RoutinePage routine={routine} onGone={router.back} />)
        : page(
            "Routine",
            <Group>
              <Note>This routine is gone.</Note>
            </Group>,
          );
    }
  }
}
