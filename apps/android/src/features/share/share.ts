import { botRows } from "@chitti/core/state.logic";
import { router } from "expo-router";
import { useEffect } from "react";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { openChatLink } from "../../lib/openChat";
import { getClient, useChitti } from "../../lib/store";
import { startWriting } from "../chat/Composer";
import { drafts } from "../chat/drafts";
import type { DraftOwner } from "../chat/drafts.logic";
import { uploads } from "../chat/uploads";
import { draftWith, lookOf, type Shared, shareTarget } from "./share.logic";

let incoming: Shared | null = null;
export const lastShared = () => incoming;

export function giveShared(bot: DraftOwner, shared: Shared) {
  startWriting(bot, draftWith(drafts.read(bot).text, shared));
  drafts.save();
  void uploads.attach(bot, shared.files);
}

export async function openShared() {
  const shared = await ChittiNotifications?.takeShared();
  if (!shared) return;
  const bot = shared.botId ? getClient().getSnapshot().state.bots[shared.botId]?.bot : undefined;
  if (!bot || uploads.read(bot.id).busy) {
    incoming = shared;
    router.push("/share");
    return;
  }
  giveShared(bot, shared);
  if (!openChatLink(`chitti://b/${bot.id}`, false)) router.push(`/b/${bot.id}`);
}

export function useShareTargets() {
  const { state, hasState } = useChitti();
  const looks = hasState
    ? Object.values(state.bots)
        .map(({ bot }) => lookOf(bot))
        .join("\n")
    : null;
  useEffect(() => {
    if (looks === null) return;
    const bots = botRows(getClient().getSnapshot().state).map((row) => shareTarget(row.state.bot));
    ChittiNotifications?.setShareTargets(JSON.stringify(bots));
  }, [looks]);
}
