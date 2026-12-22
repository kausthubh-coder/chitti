import { botName, isPinned } from "@chitti/core/bots.logic";
import { unreadMark } from "@chitti/core/chat.logic";
import { botKey } from "@chitti/core/hidden.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { Eye, EyeOff, Mail, MailOpen, Pin, PinOff, Square } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { recordRead, setReadAt } from "../../lib/read";
import { client } from "../../lib/store";
import { Pane } from "../../ui/bubbles";
import { setHidden } from "./saved";

export type MenuAt = { botId: string; x: number; y: number; from: HTMLElement };

const ICONS = { pin: Pin, unpin: PinOff, read: MailOpen, unread: Mail, hide: EyeOff, show: Eye, stop: Square } as const;

export type RowAction = {
  icon: Exclude<keyof typeof ICONS, "stop">;
  label: string;
  run: () => Promise<string | null> | null;
};

export function rowActions(
  row: BotRow,
  unread: boolean,
  hidden: readonly string[],
  onMove: (row: BotRow, hid: boolean) => void,
) {
  const { bot, items } = row.state;
  const pinned = isPinned(bot);
  const mark = unreadMark(items);
  const away = hidden.includes(botKey(bot));
  const pin: RowAction = {
    icon: pinned ? "unpin" : "pin",
    label: pinned ? "Unpin" : "Pin",
    run: async () => {
      onMove(row, false);
      const receipt = await client.send({ type: "bot.pin", botId: bot.id, pinned: !pinned });
      return receipt.ok ? null : receipt.error;
    },
  };
  const read: RowAction | null =
    unread || mark !== null
      ? {
          icon: unread ? "read" : "unread",
          label: unread ? "Mark as read" : "Mark as unread",
          run: () => {
            if (unread) recordRead(bot, items.at(-1)?.at ?? 0);
            else if (mark !== null) setReadAt(bot, mark);
            return null;
          },
        }
      : null;
  const hide: RowAction | null =
    pinned || row.status === "need"
      ? null
      : {
          icon: away ? "show" : "hide",
          label: away ? "Show in the list" : "Hide until it needs you",
          run: () => {
            setHidden(bot, !away);
            onMove(row, !away);
            return null;
          },
        };
  return { pin, read, hide };
}

export function RowMenu({
  row,
  at,
  actions,
  onClose,
}: {
  row: BotRow;
  at: MenuAt;
  actions: ReturnType<typeof rowActions>;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const [refusal, setRefusal] = useState("");
  const { bot } = row.state;
  const close = () => {
    at.from.focus({ preventScroll: true });
    onClose();
  };
  useLayoutEffect(() => {
    const node = menu.current;
    if (!node) return;
    const { offsetWidth: width, offsetHeight: height } = node;
    node.style.left = `${Math.max(8, Math.min(at.x, innerWidth - width - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(at.y, innerHeight - height - 8))}px`;
  }, [at]);
  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + by + items.length) % items.length]?.focus();
  };
  const item = (icon: keyof typeof ICONS, label: string, run: () => Promise<string | null> | null) => {
    const Icon = ICONS[icon];
    return (
      <button
        type="button"
        role="menuitem"
        className="mi"
        onClick={async () => {
          const error = await run();
          if (error) setRefusal(error);
          else close();
        }}
      >
        <span className="grow">{label}</span>
        <Icon className="i s" />
      </button>
    );
  };
  return (
    <>
      <div
        className="menuscrim"
        aria-hidden="true"
        onPointerDown={close}
        onContextMenu={(event) => event.preventDefault()}
      />
      <Pane
        ref={menu}
        family="menu"
        radius={20}
        className="menu rowmenu"
        role="menu"
        aria-label={botName(bot)}
        onKeyDown={onKeyDown}
        onPointerDown={() => {
          pressed.current = true;
        }}
        onClickCapture={(event: MouseEvent) => {
          if (event.detail && !pressed.current) event.stopPropagation();
        }}
      >
        {item(actions.pin.icon, actions.pin.label, actions.pin.run)}
        {refusal ? (
          <p className="refusal" role="alert">
            {refusal}
          </p>
        ) : null}
        {actions.read ? item(actions.read.icon, actions.read.label, actions.read.run) : null}
        {actions.hide ? item(actions.hide.icon, actions.hide.label, actions.hide.run) : null}
        {row.status === "work"
          ? item("stop", "Stop", () => {
              client.send({ type: "turn.stop", botId: bot.id });
              return null;
            })
          : null}
      </Pane>
    </>
  );
}
