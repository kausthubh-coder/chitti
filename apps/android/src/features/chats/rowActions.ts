import { isPinned } from "@chitti/core/bots.logic";
import { unreadMark } from "@chitti/core/chat.logic";
import { botKey } from "@chitti/core/hidden.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { isUnread, recordRead, setReadAt } from "./read";
import { setHidden } from "./saved";

export type RowAction = {
  icon: "pin" | "unpin" | "read" | "unread" | "hide" | "show";
  label: string;
  run: () => Promise<string | null>;
};
export type RowActions = { pin: RowAction; read: RowAction | null; hide: RowAction | null };

export function stopBot(botId: string) {
  feel.stop();
  void getClient().send({ type: "turn.stop", botId });
}

export function rowActions(
  row: BotRow,
  hidden: readonly string[],
  onMove: (row: BotRow, hid: boolean) => void,
): RowActions {
  const { bot, items } = row.state;
  const pinned = isPinned(bot);
  const unread = isUnread(row.state);
  const mark = unreadMark(items);
  const away = hidden.includes(botKey(bot));
  return {
    pin: {
      icon: pinned ? "unpin" : "pin",
      label: pinned ? "Unpin" : "Pin",
      run: async () => {
        onMove(row, false);
        const receipt = await getClient().send({ type: "bot.pin", botId: bot.id, pinned: !pinned });
        if (receipt.ok) feel.commit();
        else feel.warn();
        return receipt.ok ? null : receipt.error;
      },
    },
    read:
      unread || mark !== null
        ? {
            icon: unread ? "read" : "unread",
            label: unread ? "Mark as read" : "Mark as unread",
            run: async () => {
              feel.toggle();
              if (unread) recordRead(bot, items.at(-1)?.at ?? 0);
              else if (mark !== null) setReadAt(bot, mark);
              return null;
            },
          }
        : null,
    hide:
      pinned || row.status === "need"
        ? null
        : {
            icon: away ? "show" : "hide",
            label: away ? "Show in the list" : "Hide until it needs you",
            run: async () => {
              feel.commit();
              setHidden(bot, !away);
              onMove(row, !away);
              return null;
            },
          },
  };
}
