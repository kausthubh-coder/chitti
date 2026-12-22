import { accountRows, accountTitle } from "@chitti/core/connections.logic";
import { MCP_STATUS, mcpAddress, mcpApp, mcpIdOf } from "@chitti/core/mcp.logic";
import { PHONE_PLUGINS, phoneDevice, pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp, PLUGINS, pluginApp } from "@chitti/core/plugins.logic";
import type { ConnectionApp, ConnectionsView } from "@chitti/core/protocol";
import { accessTo, itemOf } from "@chitti/core/sharing.logic";
import { router } from "expo-router";
import { Plus, Search } from "lucide-react-native";
import { Fragment, useEffect, useState } from "react";
import { useChitti } from "../../lib/store";
import { Brand } from "../../ui/Brand";
import { Page } from "../../ui/Page";
import { ActRow, Faces, Group, ItemHead, Note, OpenRow, Row } from "../../ui/rows";
import { openSettings } from "../settings/pages";
import { AddAccount, AddApp } from "./AddAccount";
import { checkAccount, connectKriyan, removeAccount, useConnectionsView } from "./connectionsApi";
import { McpGone, McpPage } from "./McpPage";
import { McpSheet } from "./McpSheet";
import { NameRow } from "./NameAccount";
import { RemoveRow } from "./RemoveRow";
import { SharedRules } from "./Rules";
import { BrokenAccount, SignInRow } from "./SignIn";
import { WhoMayUse } from "./WhoMayUse";

export function AccountsPage({ item }: { item?: string }) {
  const view = useConnectionsView();
  const mcp = item && mcpIdOf(item);
  if (mcp && view) {
    const server = view.mcps.find(({ id }) => id === mcp);
    return server ? <McpPage server={server} view={view} /> : <McpGone />;
  }
  return item ? <OneAccount item={item} view={view} /> : <AllAccounts view={view} />;
}

function AllAccounts({ view }: { view: ConnectionsView | null }) {
  const { state } = useChitti();
  const [adding, setAdding] = useState<"app" | "mcp" | ConnectionApp | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const rows = accountRows(view?.apps ?? []);
  const broken = rows.filter(({ account }) => account.health !== "working");
  const apps = [...(view?.apps ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const servers = view?.mcps ?? [];
  const brokenServers = servers.filter(({ status }) => status !== "working" && status !== "connecting");
  const phone = phoneDevice(state);
  const users = (item: string) => {
    const using = bots.filter(accessTo(state, view, item).may);
    return using.length ? <Faces bots={using} /> : null;
  };
  return (
    <Page title="Accounts and plugins">
      {broken.length || brokenServers.length ? (
        <Group label="Needs you">
          {broken.map((row) => (
            <BrokenAccount key={itemOf(row)} row={row} />
          ))}
          {brokenServers.map((server) => (
            <OpenRow
              key={server.id}
              brand={mcpApp(server.id)}
              title={server.name}
              bad={server.problem ?? MCP_STATUS[server.status]}
              onOpen={() => openSettings("accounts", mcpApp(server.id))}
            />
          ))}
        </Group>
      ) : null}
      <Group label="Accounts" help={view?.accountsError}>
        {apps.map((app) => (
          <Fragment key={app.key}>
            {rows
              .filter((row) => row.app.key === app.key && row.account.health === "working")
              .map((row) => (
                <OpenRow
                  key={itemOf(row)}
                  brand={app.key}
                  fetchLogo
                  title={accountTitle(row)}
                  sub={row.account.identity ?? undefined}
                  value={users(itemOf(row))}
                  onOpen={() => openSettings("accounts", itemOf(row))}
                />
              ))}
            {app.accounts.length > 1 ? (
              <ActRow icon={Plus} title={`Add another ${app.name}`} onAct={() => setAdding(app)} />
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
        <ActRow icon={Search} title="Add an app" disabled={!view} onAct={() => setAdding("app")} />
      </Group>
      <Group label="Custom MCPs" help={servers.length ? undefined : "Any tool that gives you an MCP link."}>
        {servers
          .filter((server) => !brokenServers.includes(server))
          .map((server) => (
            <OpenRow
              key={server.id}
              brand={mcpApp(server.id)}
              title={server.name}
              sub={server.status === "working" ? mcpAddress(server.link) : MCP_STATUS[server.status]}
              value={users(mcpApp(server.id))}
              onOpen={() => openSettings("accounts", mcpApp(server.id))}
            />
          ))}
        <ActRow icon={Plus} title="Add a custom MCP" disabled={!view} onAct={() => setAdding("mcp")} />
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
          title="This phone"
          sub="Notifications, calendar, alarms and location"
          value={phone ? `${phone.plugins?.length ?? 0} of ${PHONE_PLUGINS.length}` : null}
          onOpen={() => router.push("/phone")}
        />
      </Group>
      {adding === "app" ? <AddApp onClose={() => setAdding(null)} /> : null}
      {adding === "mcp" ? <McpSheet view={view} onClose={() => setAdding(null)} /> : null}
      {adding && typeof adding === "object" ? (
        <AddAccount app={{ ...adding, connected: adding.accounts.length }} onClose={() => setAdding(null)} />
      ) : null}
    </Page>
  );
}

function OneAccount({ item, view }: { item: string; view: ConnectionsView | null }) {
  const [adding, setAdding] = useState(false);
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
          art={<Brand name={app} size={60} fetchLogo={row !== undefined} />}
          title={row ? row.app.name : title}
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
      {row ? (
        <Group>
          <NameRow app={row.app.key} account={row.account} />
          <ActRow icon={Plus} title={`Add another ${row.app.name}`} onAct={() => setAdding(true)} />
        </Group>
      ) : null}
      <WhoMayUse item={item} view={view} />
      <SharedRules app={app} name={tool?.name ?? row!.app.name} />
      {row ? (
        <RemoveRow
          item={item}
          title={title}
          remove={() => removeAccount(row.app.key, row.account.name)}
          onGone={() => router.back()}
        />
      ) : null}
      {adding && row ? (
        <AddAccount app={{ ...row.app, connected: row.app.accounts.length }} onClose={() => setAdding(false)} />
      ) : null}
    </Page>
  );
}
