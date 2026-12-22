import { MCP_STATUS, mcpAddress, mcpApp, mcpChanges, mcpReads } from "@chitti/core/mcp.logic";
import type { ConnectionsView, McpServer, McpTool } from "@chitti/core/protocol";
import { router } from "expo-router";
import { useState } from "react";
import { useTheme } from "../../lib/theme";
import { Brand } from "../../ui/Brand";
import { T } from "../../ui/kit";
import { Page } from "../../ui/Page";
import { ActRow, Group, ItemHead, Note, Row } from "../../ui/rows";
import { checkMcp, removeMcp } from "./connectionsApi";
import { McpSheet } from "./McpSheet";
import { RemoveRow } from "./RemoveRow";
import { SignInRow } from "./SignIn";
import { WhoMayUse } from "./WhoMayUse";

const SHOWN = 6;

export function McpPage({ server, view }: { server: McpServer; view: ConnectionsView }) {
  const [editing, setEditing] = useState(false);
  const { link } = server;
  return (
    <Page
      title={server.name}
      hero={
        <ItemHead
          art={<Brand name={mcpApp(server.id)} size={60} />}
          title={server.name}
          sub={link.type === "url" ? mcpAddress(link) : undefined}
          done={server.status === "working" ? MCP_STATUS.working : undefined}
        />
      }
    >
      <BrokenMcp server={server} main onClient={() => setEditing(true)} />
      {link.type === "command" ? (
        <Group label="Runs on your Mac" help="To change this command, open Chitti on your computer.">
          <Command line={mcpAddress(link)} />
        </Group>
      ) : (
        <Group>
          <ActRow title="Change its link or key" onAct={() => setEditing(true)} />
        </Group>
      )}
      <WhoMayUse item={mcpApp(server.id)} view={view} />
      <Tools label="Reads" help="It does these on its own." tools={mcpReads(server)} />
      <Tools
        label="Changes things"
        help="It asks you before each of these, unless a rule says otherwise."
        tools={mcpChanges(server)}
      />
      <RemoveRow
        item={mcpApp(server.id)}
        title={server.name}
        remove={() => removeMcp(server.id)}
        onGone={() => router.back()}
      />
      {editing ? <McpSheet view={view} editing={server} onClose={() => setEditing(false)} /> : null}
    </Page>
  );
}

export function BrokenMcp({ server, main, onClient }: { server: McpServer; main?: boolean; onClient?: () => void }) {
  const { status } = server;
  if (status === "working") return null;
  if (status === "connecting")
    return (
      <Group>
        <Row title="Connecting…" sub="This changes by itself." />
      </Group>
    );
  if (status === "needs-client" && onClient)
    return (
      <Group help={server.problem ?? undefined}>
        <ActRow title="Add its client ID" onAct={onClient} />
      </Group>
    );
  return (
    <Group>
      <SignInRow
        key={status}
        title={MCP_STATUS[status]}
        bad={server.problem}
        name={server.name}
        main={main}
        label={status === "signin" ? "Sign in" : "Try again"}
        start={async () => {
          const { url, error, server: checked } = await checkMcp(server.id);
          return { url, error, ...(checked && !url ? { connected: true as const } : {}) };
        }}
      />
    </Group>
  );
}

export function Command({ line }: { line: string }) {
  return (
    <T style={{ fontFamily: "monospace", fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 14 }}>
      {line}
    </T>
  );
}

function Tools({ label, help, tools }: { label: string; help: string; tools: McpTool[] }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  if (!tools.length) return null;
  return (
    <Group label={label} help={help}>
      {(all ? tools : tools.slice(0, SHOWN)).map((tool) => (
        <Row
          key={tool.name}
          title={tool.title}
          sub={
            tool.about ? (
              <T v="meta" color={c.ink3} lines={2}>
                {tool.about}
              </T>
            ) : undefined
          }
        />
      ))}
      {tools.length > SHOWN && !all ? <ActRow title={`Show all ${tools.length}`} onAct={() => setAll(true)} /> : null}
    </Group>
  );
}

export const McpGone = () => (
  <Page title="Custom MCP">
    <Group>
      <Note>This one isn't here any more.</Note>
    </Group>
  </Page>
);
