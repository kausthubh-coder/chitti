import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { andList } from "@chitti/core/chat.logic";
import { type AccountRow, accountRows, accountTitle } from "@chitti/core/connections.logic";
import { PHONE_PLUGINS, phoneDevice, pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp, PLUGINS, pluginApp } from "@chitti/core/plugins.logic";
import type { ConnectionsView } from "@chitti/core/protocol";
import { accessTo, itemOf } from "@chitti/core/sharing.logic";
import { router } from "expo-router";
import { Plus } from "lucide-react-native";
import { useEffect, useState } from "react";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Alert } from "../../ui/Alert";
import { Brand } from "../../ui/Brand";
import { Page } from "../../ui/Page";
import { ActRow, Faces, Group, ItemHead, Note, OpenRow, Problem, Row, SwitchRow } from "../../ui/rows";
import { openSettings } from "../settings/pages";
import { AddAccount } from "./AddAccount";
import { checkAccount, connectKriyan, removeAccount, useConnectionsView } from "./connectionsApi";
import { SharedRules } from "./Rules";
import { BrokenAccount, SignInRow } from "./SignIn";

export function WhoMayUse({ item, view }: { item: string; view: ConnectionsView | null }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const { may, change } = accessTo(state, view, item);
  const bots = Object.values(state.bots);
  return (
    <>
      <Group label="Who may use it" help={pluginOfApp(item) ? "Any other bot shows you a card first." : undefined}>
        {bots.length ? (
          bots.map((s) => (
            <SwitchRow
              key={s.bot.id}
              bot={s}
              title={botName(s.bot)}
              on={may(s.bot)}
              disabled={off}
              onChange={(on) => save(change(s.bot, on))}
            />
          ))
        ) : (
          <Note>No bots yet.</Note>
        )}
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}

export function AccountsPage({ item }: { item?: string }) {
  const view = useConnectionsView();
  return item ? <OneAccount item={item} view={view} /> : <AllAccounts view={view} />;
}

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
  return (
    <Page title="Accounts and plugins">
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
              sub={row.account.identity ?? undefined}
              value={users(itemOf(row))}
              onOpen={() => openSettings("accounts", itemOf(row))}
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
            onOpen={() => openSettings("accounts", pluginApp(id))}
          />
        ))}
      </Group>
      <Group label="Your phone">
        <OpenRow
          brand="phone.device"
          title={phone?.name ?? "This phone"}
          sub="Notifications, calendar, alarms and location"
          value={phone ? `${phone.plugins?.length ?? 0} of ${PHONE_PLUGINS.length}` : null}
          onOpen={() => router.push("/phone")}
        />
      </Group>
      {adding && view ? <AddAccount view={view} onClose={() => setAdding(false)} /> : null}
    </Page>
  );
}

function OneAccount({ item, view }: { item: string; view: ConnectionsView | null }) {
  const tool = chittiPluginOfApp(item) ?? pluginOfApp(item);
  const row = accountRows(view?.apps ?? []).find((r) => itemOf(r) === item);
  const known = row !== undefined;
  useEffect(() => {
    const [app, account] = item.split("/");
    if (known && app && account) void checkAccount(app, account);
  }, [item, known]);
  const title = tool?.name ?? (row ? accountTitle(row) : "Account");
  const app = tool ? item : item.split("/")[0]!;
  if (!tool && !row)
    return (
      <Page title={title}>
        <Group>
          <Note>{view ? "This account isn't connected." : "Loading…"}</Note>
        </Group>
      </Page>
    );
  return (
    <Page
      title={title}
      hero={
        <ItemHead
          art={<Brand name={app} size={60} />}
          title={title}
          sub={tool ? tool.about : (row?.account.identity ?? undefined)}
          done={row?.account.health === "working" ? "Connected" : undefined}
        />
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
    </Page>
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
    if (!failed) router.back();
  };
  return (
    <Group>
      <ActRow title="Remove from Chitti" onAct={() => setAsking(true)} />
      {asking ? (
        <Alert
          art={<Brand name={row.app.key} size={44} />}
          title={`Remove ${title}?`}
          act="Remove"
          busy={busy}
          problem={problem}
          onAct={remove}
          onClose={() => setAsking(false)}
        >
          {`${losing.length ? `${andList(losing)} ${losing.length === 1 ? "loses" : "lose"} it right away. ` : ""}You can add it again later.`}
        </Alert>
      ) : null}
    </Group>
  );
}
