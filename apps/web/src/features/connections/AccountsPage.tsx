import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { andList } from "@chitti/core/chat.logic";
import { type AccountRow, accountLabel, accountRows, accountTitle } from "@chitti/core/connections.logic";
import { MCP_STATUS, mcpAddress, mcpApp, mcpIdOf } from "@chitti/core/mcp.logic";
import { botMayUsePhone, PHONE_PLUGINS, phoneApp, phoneDevice, pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp, PLUGINS, pluginApp } from "@chitti/core/plugins.logic";
import type { ConnectionsView } from "@chitti/core/protocol";
import { accessTo, itemOf } from "@chitti/core/sharing.logic";
import { Plus } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { Brand } from "../../ui/Brand";
import { ActRow, Alert, DoneChip, Faces, Group, OpenRow, Row } from "../../ui/kit";
import { AppRules } from "../rules/AppRules";
import { Frame } from "../settings/Frame";
import { AddApp } from "./AddApp";
import { type AppToConnect, ConnectApp, NameSheet } from "./ConnectApp";
import { ItemHead } from "./ItemHead";
import { BrokenServer, needsHim, OwnServer, ServerPage } from "./OwnServer";
import { BrokenAccount, SignInRow } from "./SignIn";
import { checkAccount, connectKriyan, removeAccount, useConnections } from "./useConnections";
import { WhoMayUse } from "./WhoMayUse";

export function AccountsPage({ item }: { item?: string }) {
  const view = useConnections();
  if (item === "phone") return <PhonePage />;
  const server = item ? mcpIdOf(item) : null;
  if (server) return <ServerPage key={server} id={server} />;
  if (item) return <OneAccount key={item} item={item} view={view} />;
  return <AllAccounts view={view} />;
}

function AllAccounts({ view }: { view: ConnectionsView | null }) {
  const { state } = useChitti();
  const [adding, setAdding] = useState<"app" | "server" | AppToConnect | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const rows = accountRows(view?.apps ?? []);
  const broken = rows.filter(({ account }) => account.health !== "working");
  const servers = view?.mcps ?? [];
  const brokenServers = servers.filter(needsHim);
  const working = (view?.apps ?? [])
    .map((app) => ({ app, accounts: app.accounts.filter(({ health }) => health === "working") }))
    .filter(({ accounts }) => accounts.length)
    .sort((a, b) => a.app.name.localeCompare(b.app.name));
  const phone = phoneDevice(state);
  const users = (item: string) => {
    const using = bots.filter(accessTo(state, view, item).may);
    return using.length ? <Faces bots={using} /> : null;
  };
  const open = (item: string) => () => navigate({ name: "accounts", item });
  return (
    <Frame title="Accounts and plugins">
      {broken.length || brokenServers.length ? (
        <Group label="Needs you">
          {broken.map((row) => (
            <BrokenAccount key={itemOf(row)} row={row} />
          ))}
          {brokenServers.map((server) => (
            <BrokenServer key={server.id} server={server} />
          ))}
        </Group>
      ) : null}
      <Group label="Accounts" help={view?.accountsError}>
        {working.map(({ app, accounts }) => (
          <Fragment key={app.key}>
            {accounts.map((account) => {
              const row = { app, account };
              return (
                <OpenRow
                  key={account.name}
                  brand={app.key}
                  title={accountTitle(row)}
                  sub={account.identity}
                  value={users(itemOf(row))}
                  onOpen={open(itemOf(row))}
                />
              );
            })}
            {app.accounts.length > 1 ? (
              <button type="button" className="gr another" onClick={() => setAdding({ ...app, another: true })}>
                Add another {app.name}
              </button>
            ) : null}
          </Fragment>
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
        <ActRow icon={Plus} title="Add an app" disabled={!view} onAct={() => setAdding("app")} />
      </Group>
      <Group label="Custom MCPs">
        {servers
          .filter((server) => !needsHim(server))
          .map((server) => (
            <OpenRow
              key={server.id}
              brand={mcpApp(server.id)}
              title={server.name}
              sub={
                <span className="clamp">
                  {server.status === "working" ? mcpAddress(server.link) : MCP_STATUS[server.status]}
                </span>
              }
              value={users(mcpApp(server.id))}
              onOpen={open(mcpApp(server.id))}
            />
          ))}
        <ActRow
          icon={Plus}
          title="Add a custom MCP"
          sub={servers.length ? undefined : "From a link or a command"}
          disabled={!view}
          onAct={() => setAdding("server")}
        />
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
      {adding === "app" ? (
        <AddApp onClose={() => setAdding(null)} />
      ) : adding === "server" ? (
        <OwnServer onClose={() => setAdding(null)} />
      ) : adding ? (
        <ConnectApp app={adding} onClose={() => setAdding(null)} />
      ) : null}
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

function OneAccount({ item, view }: { item: string; view: ConnectionsView | null }) {
  const { state } = useChitti();
  const plugin = chittiPluginOfApp(item);
  const phone = pluginOfApp(item);
  const row = accountRows(view?.apps ?? []).find((r) => itemOf(r) === item);
  const parent = { name: "accounts", ...(phone ? { item: "phone" } : {}) } as const;
  const known = row !== undefined;
  const [sheet, setSheet] = useState<"name" | "another" | null>(null);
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
      {row ? (
        <Group>
          <OpenRow
            title="Name"
            value={accountLabel(state, row.app.key, row.account.name) ?? "Add one"}
            onOpen={() => setSheet("name")}
          />
          <ActRow title={`Add another ${row.app.name}`} onAct={() => setSheet("another")} />
        </Group>
      ) : null}
      <WhoMayUse item={item} view={view} />
      <AppRules app={app} account={row?.account.name} />
      {row ? <RemoveAccount row={row} /> : null}
      {row && sheet === "name" ? <NameSheet row={row} onClose={() => setSheet(null)} /> : null}
      {row && sheet === "another" ? (
        <ConnectApp app={{ ...row.app, another: true }} onClose={() => setSheet(null)} />
      ) : null}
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
      <ActRow title="Remove from Chitti" onAct={() => setAsking(true)} />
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
