import { canUse, toggleAccount } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { andList } from "@chitti/core/chat.logic";
import { type AccountRow, accountRows, accountTitle } from "@chitti/core/connections.logic";
import {
  botMayUsePhone,
  PHONE_PLUGINS,
  phoneApp,
  phoneDevice,
  pluginOfApp,
  togglePhoneApp,
} from "@chitti/core/phone.logic";
import { botCanUsePlugin, chittiPluginOfApp, PLUGINS, pluginApp, togglePluginApp } from "@chitti/core/plugins.logic";
import type { AppState, Bot, Command, ConnectionsView } from "@chitti/core/protocol";
import { Plus } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Brand } from "../../ui/Brand";
import { ActRow, Alert, DoneChip, Faces, Group, OpenRow, Problem, Row, SwitchRow } from "../../ui/kit";
import { Frame } from "../settings/Frame";
import { AddAccount } from "./AddAccount";
import { SharedRules } from "./Rules";
import { BrokenAccount, SignInRow } from "./SignIn";
import { checkAccount, connectKriyan, removeAccount, useConnections } from "./useConnections";

type Use = { may: (bot: Bot) => boolean; change: (bot: Bot, on: boolean) => Command };

const setApps = (botId: string, apps: string[]): Command => ({ type: "bot.update", botId, patch: { apps } });

export function accessTo(state: AppState, view: ConnectionsView | null, item: string): Use {
  const plugin = chittiPluginOfApp(item);
  if (plugin)
    return {
      may: (bot) => botCanUsePlugin(state, bot, plugin.id),
      change: (bot, on) =>
        on
          ? { type: "plugin.give", plugin: plugin.id, botId: bot.id }
          : setApps(bot.id, togglePluginApp(bot.apps, plugin.id)),
    };
  const phone = pluginOfApp(item);
  if (phone)
    return {
      may: (bot) => botMayUsePhone(bot.apps, phone.id),
      change: (bot) => setApps(bot.id, togglePhoneApp(bot.apps, phone.id)),
    };
  const [app = "", account = ""] = item.split("/");
  const accounts = view?.apps.find(({ key }) => key === app)?.accounts.map(({ name }) => name) ?? [];
  return {
    may: (bot) => canUse(bot.apps, app, account),
    change: (bot) => setApps(bot.id, toggleAccount(bot.apps, app, account, [...new Set([...accounts, account])])),
  };
}

export function WhoMayUse({ item, view }: { item: string; view: ConnectionsView | null }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const { may, change } = accessTo(state, view, item);
  const bots = Object.values(state.bots);
  return (
    <>
      <Group
        label="Who may use it"
        help={pluginOfApp(item) ? "Any other bot shows you a card first." : bots.length ? undefined : "No bots yet."}
      >
        {bots.map((s) => (
          <SwitchRow
            key={s.bot.id}
            bot={s}
            title={botName(s.bot)}
            on={may(s.bot)}
            disabled={off}
            onChange={(on) => save(change(s.bot, on))}
          />
        ))}
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}

export function AccountsPage({ item }: { item?: string }) {
  const view = useConnections();
  if (item === "phone") return <PhonePage />;
  if (item) return <OneAccount key={item} item={item} view={view} />;
  return <AllAccounts view={view} />;
}

const itemOf = ({ app, account }: AccountRow) => `${app.key}/${account.name}`;

function AllAccounts({ view }: { view: ConnectionsView | null }) {
  const { state } = useChitti();
  const [adding, setAdding] = useState(false);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const rows = accountRows(view?.apps ?? []);
  const broken = rows.filter(({ account }) => account.health !== "working");
  const phone = phoneDevice(state);
  const users = (item: string) => {
    const using = bots.filter(accessTo(state, view, item).may);
    return using.length ? <Faces bots={using} /> : null;
  };
  const open = (item: string) => () => navigate({ name: "accounts", item });
  return (
    <Frame title="Accounts and plugins">
      {broken.length ? (
        <Group label="Sign in again">
          {broken.map((row) => (
            <BrokenAccount key={itemOf(row)} row={row} />
          ))}
        </Group>
      ) : null}
      <Group label="Accounts" help={view?.accountsError}>
        {rows
          .filter(({ account }) => account.health === "working")
          .map((row) => (
            <OpenRow
              key={itemOf(row)}
              brand={row.app.key}
              title={accountTitle(row)}
              sub={row.account.identity}
              value={users(itemOf(row))}
              onOpen={open(itemOf(row))}
            />
          ))}
        {view?.kriyan?.connected ? (
          <Row brand="kriyan" title="Kriyan" sub="Assignments, classes and exams for every bot" />
        ) : view?.kriyan ? (
          <SignInRow
            brand="kriyan"
            title="Kriyan"
            sub="Not connected"
            name="Kriyan"
            label="Connect"
            start={connectKriyan}
          />
        ) : null}
        <ActRow icon={Plus} title="Add an app" disabled={!view} onAct={() => setAdding(true)} />
      </Group>
      <Group label="On this Mac">
        {PLUGINS.map(({ id, name, about }) => (
          <OpenRow
            key={id}
            brand={pluginApp(id)}
            title={name}
            sub={about}
            value={users(pluginApp(id))}
            onOpen={open(pluginApp(id))}
          />
        ))}
      </Group>
      <Group label="Your phone" help={phone ? undefined : "Open Chitti on your Android phone to connect it."}>
        <OpenRow
          brand="phone.device"
          title={phone?.name ?? "Your phone"}
          sub="Notifications, calendar, alarms and location"
          value={phone ? `${phone.plugins?.length ?? 0} of ${PHONE_PLUGINS.length}` : null}
          onOpen={open("phone")}
        />
      </Group>
      {adding && view ? <AddAccount view={view} onClose={() => setAdding(false)} /> : null}
    </Frame>
  );
}

function PhonePage() {
  const { state } = useChitti();
  const phone = phoneDevice(state);
  const bots = Object.values(state.bots).map((s) => s.bot);
  return (
    <Frame title={phone?.name ?? "Your phone"} parent={{ name: "accounts" }}>
      <p className="lead">
        You turn these on in Chitti on your phone. Codes in texts and notifications stay hidden from bots.
      </p>
      <Group>
        {PHONE_PLUGINS.map(({ id, name }) => {
          const using = bots.filter((bot) => botMayUsePhone(bot.apps, id));
          return (
            <OpenRow
              key={id}
              brand={phoneApp(id)}
              title={name}
              sub={phone?.plugins?.includes(id) ? "On" : "Off on your phone"}
              value={using.length ? <Faces bots={using} /> : null}
              onOpen={() => navigate({ name: "accounts", item: phoneApp(id) })}
            />
          );
        })}
      </Group>
    </Frame>
  );
}

export function ItemHead({ art, title, children }: { art: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="itemhead">
      {art}
      <h1>{title}</h1>
      {children}
    </div>
  );
}

function OneAccount({ item, view }: { item: string; view: ConnectionsView | null }) {
  const plugin = chittiPluginOfApp(item);
  const phone = pluginOfApp(item);
  const row = accountRows(view?.apps ?? []).find((r) => itemOf(r) === item);
  const parent = { name: "accounts", ...(phone ? { item: "phone" } : {}) } as const;
  const known = row !== undefined;
  useEffect(() => {
    const [app, account] = item.split("/");
    if (known && app && account) void checkAccount(app, account);
  }, [item, known]);
  const tool = plugin ?? phone;
  const title = tool?.name ?? (row ? accountTitle(row) : "");
  const app = tool ? item : item.split("/")[0]!;
  if (!tool && !row)
    return (
      <Frame title="Account" parent={parent}>
        <p className="none">{view ? "This account isn't connected." : "Loading…"}</p>
      </Frame>
    );
  return (
    <Frame
      title={title}
      parent={parent}
      hero={
        <ItemHead art={<Brand name={app} />} title={title}>
          <p>{tool ? tool.about : row?.account.identity}</p>
          {row?.account.health === "working" ? <DoneChip>Connected</DoneChip> : null}
        </ItemHead>
      }
    >
      {row && row.account.health !== "working" ? (
        <Group>
          <BrokenAccount row={row} main />
        </Group>
      ) : null}
      <WhoMayUse item={item} view={view} />
      <SharedRules app={app} name={tool?.name ?? row!.app.name} />
      {row ? <RemoveAccount row={row} /> : null}
    </Frame>
  );
}

function RemoveAccount({ row }: { row: AccountRow }) {
  const { state } = useChitti();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const title = accountTitle(row);
  const losing = Object.values(state.bots)
    .filter((s) => canUse(s.bot.apps, row.app.key, row.account.name))
    .map((s) => botName(s.bot));
  const remove = async () => {
    setBusy(true);
    const failed = await removeAccount(row.app.key, row.account.name);
    setBusy(false);
    setProblem(failed);
    if (!failed) navigate({ name: "accounts" });
  };
  return (
    <Group>
      <ActRow title="Remove from Chitti" danger onAct={() => setAsking(true)} />
      {asking ? (
        <Alert
          art={<Brand name={row.app.key} />}
          title={`Remove ${title}?`}
          act="Remove"
          busy={busy}
          problem={problem}
          onAct={remove}
          onClose={() => setAsking(false)}
        >
          {losing.length ? `${andList(losing)} ${losing.length === 1 ? "loses" : "lose"} it right away. ` : ""}You can
          add it again later.
        </Alert>
      ) : null}
    </Group>
  );
}
