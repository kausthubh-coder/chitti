import {
  commandLine,
  MCP_STATUS,
  mcpAddress,
  mcpApp,
  mcpChanges,
  mcpNameFrom,
  mcpReads,
  splitCommand,
} from "@chitti/core/mcp.logic";
import { McpLink, type McpServer, type McpTool } from "@chitti/core/protocol";
import { ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import { navigate } from "../../lib/router";
import { Brand } from "../../ui/Brand";
import { CopyText } from "../../ui/CopyText";
import { ActRow, Alert, DoneChip, Field, Group, Problem, Row, Segments, Sheet, Spinner } from "../../ui/kit";
import { Frame } from "../settings/Frame";
import { ItemHead } from "./ItemHead";
import { SharedRules } from "./Rules";
import { SignInRow } from "./SignIn";
import { checkMcp, removeMcp, saveMcp, useConnections } from "./useConnections";
import { WhoMayUse } from "./WhoMayUse";

const CALLBACK = `${location.origin}/api/connections/mcp-callback`;
const KINDS = [
  { value: "url", label: "Link" },
  { value: "command", label: "Command" },
] as const;

type Secret = { id: number; name: string; value: string; saved: boolean };
type Suggested = { name?: string; link: McpLink };

const written = (link: McpLink | undefined) =>
  !link ? "" : link.type === "url" ? link.url : commandLine(link.command, link.args);

function readLink(kind: McpLink["type"], text: string): { link: McpLink } | { problem: string } {
  const asked = text.trim();
  if (!asked) return { problem: kind === "url" ? "Paste the server's link." : "Paste the command." };
  if (kind === "url") {
    const link = McpLink.safeParse({ type: "url", url: asked });
    return link.success ? { link: link.data } : { problem: "Use a link that starts with https://." };
  }
  const command = splitCommand(asked);
  const link = McpLink.safeParse({ type: "command", ...command });
  return link.success ? { link: link.data } : { problem: "That command has a quote that isn't closed." };
}

const newest = (saved: McpServer | null, live: McpServer | undefined) =>
  saved && live && (live.checkedAt ?? 0) >= (saved.checkedAt ?? 0) ? live : (saved ?? live ?? null);

export function OwnServer({
  server: editing,
  suggested,
  card,
  onClose,
}: {
  server?: McpServer;
  suggested?: Suggested;
  card?: string;
  onClose: (tried: boolean) => void;
}) {
  const view = useConnections();
  const first = editing?.link ?? suggested?.link;
  const [kind, setKind] = useState<McpLink["type"]>(first?.type ?? "url");
  const [text, setText] = useState(written(first));
  const [name, setName] = useState(editing?.name ?? suggested?.name ?? "");
  const [secrets, setSecrets] = useState<Secret[]>(() =>
    (editing?.secrets ?? []).map((saved, id) => ({ id, name: saved, value: "", saved: true })),
  );
  const [client, setClient] = useState({ id: editing?.oauthClientId ?? "", secret: "" });
  const [saved, setSaved] = useState<McpServer | null>(null);
  const [signIn, setSignIn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const server = saved
    ? newest(
        saved,
        view?.mcps.find(({ id }) => id === saved.id),
      )
    : null;
  const read = readLink(kind, text);
  const guess = "link" in read ? mcpNameFrom(read.link) : "";
  const wantsClient = server?.status === "needs-client" || Boolean(editing?.oauthClientId) || Boolean(client.id);
  const command = kind === "command";

  const connect = async () => {
    if ("problem" in read) return setRefused(read.problem);
    const kept = secrets.filter((secret) => secret.name.trim());
    setBusy(true);
    setRefused(null);
    setSignIn(null);
    const result = await saveMcp({
      id: server?.id ?? editing?.id,
      name: name.trim() || guess,
      link: read.link,
      secrets: kept.map((secret) => ({
        name: secret.name.trim(),
        value: secret.value || (secret.saved ? null : ""),
      })),
      oauthClient: client.id.trim() ? { id: client.id.trim(), secret: client.secret || null } : null,
      card,
    });
    setBusy(false);
    if (result.server) {
      setSaved(result.server);
      setSecrets(kept.map((secret) => ({ ...secret, value: "", saved: true })));
      setClient(({ id }) => ({ id, secret: "" }));
    }
    setSignIn(result.url ?? null);
    setRefused(result.error ?? null);
  };

  const close = () => onClose(Boolean(saved) || Boolean(refused));
  if (server?.status === "working")
    return (
      <Sheet
        title={`${server.name} is connected`}
        action={{ label: "Done", ready: true }}
        onClose={close}
        onSubmit={close}
      >
        <div className="connecthead">
          <Brand name={mcpApp(server.id)} />
          <p>{mcpAddress(server.link)}</p>
          <DoneChip>Connected</DoneChip>
        </div>
        <WhoMayUse item={mcpApp(server.id)} view={view} />
        <ServerTools server={server} />
      </Sheet>
    );

  if (server?.status === "signin" && signIn && !server.problem)
    return (
      <Sheet title={`Sign in to ${server.name}`} onClose={close}>
        <div className="connecthead">
          <Brand name={mcpApp(server.id)} />
          <p>{mcpAddress(server.link)}</p>
        </div>
        <a className="kbig" href={signIn} target="_blank" rel="noopener noreferrer">
          Open its sign-in page
        </a>
        <p className="connectnote" role="status">
          This changes by itself when {server.name} says yes.
        </p>
        <button type="button" className="quietbtn wide" onClick={() => setSignIn(null)}>
          Back
        </button>
      </Sheet>
    );

  const change = (id: number, patch: Partial<Secret>) =>
    setSecrets((list) => list.map((secret) => (secret.id === id ? { ...secret, ...patch } : secret)));
  return (
    <Sheet
      title={editing ? `Change ${editing.name}` : suggested?.name ? `Add ${suggested.name}` : "Add your own server"}
      onClose={close}
      onSubmit={connect}
    >
      {editing || suggested ? null : (
        <Segments
          label="How it connects"
          options={KINDS}
          picked={kind}
          onPick={(next) => {
            setKind(next);
            setText("");
            setSecrets([]);
            setRefused(null);
          }}
        />
      )}
      <Group
        help={
          command
            ? "This runs on your Mac as you, each time a bot uses it. Read all of it, and add only what you trust."
            : undefined
        }
      >
        {command ? (
          <label className="fieldrow">
            <span>Full command</span>
            <textarea
              className="writein mono"
              rows={2}
              spellCheck={false}
              autoCapitalize="none"
              placeholder="npx -y @company/mcp-server --read-only"
              value={text}
              onChange={(event) => setText(event.target.value.replace(/[\r\n]+/g, " "))}
            />
          </label>
        ) : (
          <Field
            label="Link"
            inputMode="url"
            placeholder="https://mcp.example.com/mcp"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
        <Field
          label="Name"
          autoCapitalize="words"
          maxLength={40}
          placeholder={guess || "Notes"}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Group>
      <Group
        label={secrets.length ? (command ? "Keys it needs" : "Key it needs") : undefined}
        help="Kept locked on your Mac. It's never shown again, and bots can't see it."
      >
        {secrets.map((secret) => (
          <div key={secret.id} className="keyrow">
            <Field
              label={command ? "Variable" : "Header"}
              value={secret.name}
              readOnly={secret.saved}
              placeholder={command ? "API_KEY" : "Authorization"}
              onChange={(event) => change(secret.id, { name: event.target.value })}
            />
            <Field
              label="Secret"
              type="password"
              autoComplete="new-password"
              value={secret.value}
              placeholder={secret.saved ? "Saved. Type to replace it" : command ? "" : "Bearer …"}
              onChange={(event) => change(secret.id, { value: event.target.value })}
            />
            <button
              type="button"
              className="quietbtn"
              aria-label={`Remove ${secret.name || "this key"}`}
              onClick={() => setSecrets((list) => list.filter(({ id }) => id !== secret.id))}
            >
              Remove
            </button>
          </div>
        ))}
        <ActRow
          icon={Plus}
          title={secrets.length ? "Add another key" : "It needs a key"}
          onAct={() =>
            setSecrets((list) => [
              ...list,
              {
                id: Date.now(),
                name: command || list.length ? "" : "Authorization",
                value: "",
                saved: false,
              },
            ])
          }
        />
      </Group>
      {wantsClient && !command ? (
        <Group
          label="Its sign-in"
          help={
            <>
              Make an OAuth client on its site and give it this address:
              <span className="copyline">
                <code>{CALLBACK}</code>
                <CopyText value={CALLBACK} kind="code" />
              </span>
            </>
          }
        >
          <Field
            label="Client ID"
            value={client.id}
            onChange={(event) => setClient({ ...client, id: event.target.value })}
          />
          <Field
            label="Client secret"
            type="password"
            autoComplete="new-password"
            placeholder={server?.oauthClientId || editing?.oauthClientId ? "Saved. Type to replace it" : ""}
            value={client.secret}
            onChange={(event) => setClient({ ...client, secret: event.target.value })}
          />
        </Group>
      ) : null}
      <Problem>{busy ? null : (refused ?? server?.problem)}</Problem>
      <button type="submit" className="kbig connectgo" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? "Connecting" : server ? "Try again" : command ? "Run it and connect" : "Connect"}
      </button>
    </Sheet>
  );
}

function ToolGroup({ label, tools }: { label: string; tools: McpTool[] }) {
  const [all, setAll] = useState(false);
  if (!tools.length) return null;
  const shown = all ? tools : tools.slice(0, 4);
  return (
    <Group label={`${label} · ${tools.length}`}>
      {shown.map((tool) => (
        <Row key={tool.name} title={tool.title} sub={<span className="clamp">{tool.about}</span>} />
      ))}
      {tools.length > shown.length ? (
        <ActRow icon={ChevronDown} title={`Show all ${tools.length}`} onAct={() => setAll(true)} />
      ) : null}
    </Group>
  );
}

function ServerTools({ server }: { server: McpServer }) {
  return (
    <>
      <ToolGroup label="Reads" tools={mcpReads(server)} />
      <ToolGroup label="Changes things" tools={mcpChanges(server)} />
    </>
  );
}

export const needsHim = ({ status }: McpServer) =>
  status === "failing" || status === "signin" || status === "needs-client";

export function BrokenServer({ server, main }: { server: McpServer; main?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const look = { brand: mcpApp(server.id), title: server.name, bad: server.problem ?? MCP_STATUS[server.status] };
  if (server.status === "signin")
    return (
      <SignInRow
        key={server.checkedAt}
        {...look}
        name={server.name}
        main={main}
        start={async () => {
          const { url, server: now, error } = await checkMcp(server.id);
          return url
            ? { url }
            : now?.status === "working"
              ? { connected: true }
              : { error: error ?? now?.problem ?? "" };
        }}
      />
    );
  const client = server.status === "needs-client";
  return (
    <>
      <Row
        {...look}
        end={
          <button
            type="button"
            className={`ksmall${main ? " main" : ""}`}
            disabled={busy}
            onClick={async () => {
              if (client) return setEditing(true);
              setBusy(true);
              await checkMcp(server.id);
              setBusy(false);
            }}
          >
            {busy ? "Trying" : client ? "Set up" : "Try again"}
          </button>
        }
      />
      {editing ? <OwnServer server={server} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

export function ServerPage({ id }: { id: string }) {
  const view = useConnections();
  const server = view?.mcps.find((one) => one.id === id);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const parent = { name: "accounts" } as const;
  if (!server)
    return (
      <Frame title="Server" parent={parent}>
        <p className="none">{view ? "This server isn't here any more." : "Loading…"}</p>
      </Frame>
    );
  const app = mcpApp(id);
  const remove = async () => {
    setBusy(true);
    const failed = await removeMcp(id);
    setBusy(false);
    setProblem(failed);
    if (!failed) navigate(parent);
  };
  return (
    <Frame
      title={server.name}
      parent={parent}
      hero={
        <ItemHead art={<Brand name={app} />} title={server.name}>
          <p className={server.link.type === "command" ? "mono" : undefined}>{mcpAddress(server.link)}</p>
          {server.status === "working" ? <DoneChip>Connected</DoneChip> : null}
        </ItemHead>
      }
    >
      {needsHim(server) ? (
        <Group>
          <BrokenServer server={server} main />
        </Group>
      ) : null}
      <WhoMayUse item={app} view={view} />
      <ServerTools server={server} />
      <SharedRules app={app} name={server.name} />
      <Group>
        <ActRow
          title={server.link.type === "url" ? "Change its link or key" : "Change its command or keys"}
          onAct={() => setEditing(true)}
        />
        <ActRow title="Remove from Chitti" onAct={() => setAsking(true)} />
      </Group>
      {editing ? <OwnServer server={server} onClose={() => setEditing(false)} /> : null}
      {asking ? (
        <Alert
          art={<Brand name={app} />}
          title={`Remove ${server.name}?`}
          act="Remove"
          busy={busy}
          problem={problem}
          onAct={remove}
          onClose={() => setAsking(false)}
        >
          Your bots lose it right away, and Chitti forgets its keys.
        </Alert>
      ) : null}
    </Frame>
  );
}
