import { MCP_CALLBACK, mcpAddress, mcpApp, mcpChanges, mcpNameFrom, mcpReads } from "@chitti/core/mcp.logic";
import { type ConnectionsView, McpLink, type McpResult, type McpServer } from "@chitti/core/protocol";
import { Check, Copy, KeyRound } from "lucide-react-native";
import { useState } from "react";
import { Clipboard, View } from "react-native";
import { getServer } from "../../lib/store";
import { Brand } from "../../ui/Brand";
import { ActRow, Big, Field, Group, Help, ItemHead, Problem, QuietButton } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";
import { saveMcp } from "./connectionsApi";
import { useClearOnLeave } from "./SecretSheet";
import { PageAgain, useSignIn } from "./SignIn";
import { useBackWithout } from "./useConnect";
import { WhoMayUse } from "./WhoMayUse";

type Start = { name: string; link: Extract<McpLink, { type: "url" }> };

function toolLine(server: McpServer) {
  const reads = mcpReads(server).length;
  const changes = mcpChanges(server).length;
  if (!reads && !changes) return "It hasn't listed any tools yet.";
  return `${reads} of its tools only read. ${changes} can change things, and ${changes === 1 ? "that one asks" : "those ask"} you first.`;
}

export function McpSheet({
  view,
  editing,
  start,
  card,
  onClose,
}: {
  view: ConnectionsView | null;
  editing?: McpServer;
  start?: Start;
  card?: string;
  onClose: () => void;
}) {
  const first = editing?.link.type === "url" ? editing.link.url : (start?.link.url ?? "");
  const [link, setLink] = useState(first);
  const [name, setName] = useState(editing?.name ?? start?.name ?? "");
  const [withKey, setWithKey] = useState(Boolean(editing?.secrets.length));
  const shownHeader = editing?.secrets[0] ?? "Authorization";
  const [header, setHeader] = useState(shownHeader);
  const [key, setKey] = useState("");
  const [clientId, setClientId] = useState(editing?.oauthClientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const redirect = `${getServer()}${MCP_CALLBACK}`;
  const [id, setId] = useState(editing?.id);
  const [result, setResult] = useState<McpResult>();
  const [wrong, setWrong] = useState<string | null>(null);
  const { opening, open, cancel } = useSignIn();
  useClearOnLeave(() => {
    if (opening) return;
    setKey("");
    setClientSecret("");
  });
  const server = view?.mcps.find((one) => one.id === id) ?? result?.server ?? editing;
  const tried = result !== undefined;
  const working = tried && server?.status === "working";
  const signingIn = result?.url !== undefined && !working;
  const late = useBackWithout(working, signingIn);
  const waiting = opening || (signingIn && !late) || (tried && server?.status === "connecting");
  const parsed = McpLink.safeParse({ type: "url", url: link.trim() });
  const guessed = parsed.success ? mcpNameFrom(parsed.data) : "";
  const askClient = server?.status === "needs-client" || Boolean(clientId);

  const connect = async () => {
    if (!parsed.success) return setWrong("Use a link that starts with https://.");
    const typed = withKey && key.trim() ? [{ name: header.trim(), value: key.trim() }] : [];
    const kept = (server?.secrets ?? [])
      .filter((saved) => (typed.length ? saved !== header.trim() && saved !== shownHeader : true))
      .map((saved) => ({ name: saved, value: null }));
    const oauthClient = clientId.trim() ? { id: clientId.trim(), secret: clientSecret || null } : null;
    setWrong(null);
    setResult(undefined);
    setKey("");
    setClientSecret("");
    const next = await open(() =>
      saveMcp({
        ...(id ? { id } : {}),
        name: name.trim() || guessed,
        link: parsed.data,
        secrets: [...typed, ...kept],
        oauthClient,
        ...(card ? { card } : {}),
      }),
    );
    if (next?.server) setId(next.server.id);
    if (next) setResult(next.server || next.url || next.error ? next : { error: "That didn't work. Try again." });
  };

  if (working && server)
    return (
      <ModalSheet
        title={`${server.name} is connected`}
        action={{ label: "Done", ready: true, run: onClose }}
        onClose={onClose}
      >
        <ItemHead
          art={<Brand name={mcpApp(server.id)} size={60} />}
          title={server.name}
          sub={mcpAddress(server.link)}
          done="Connected"
        />
        <WhoMayUse item={mcpApp(server.id)} view={view} />
        <Help>{toolLine(server)}</Help>
      </ModalSheet>
    );

  const problem =
    wrong ??
    result?.error ??
    (late ? `${server?.name ?? "It"} didn't finish connecting.` : null) ??
    (tried && server?.status !== "needs-client" && !waiting ? (server?.problem ?? null) : null);
  return (
    <ModalSheet
      title={editing ? `Change ${editing.name}` : start ? `Add ${start.name}` : "Add a custom MCP"}
      onClose={onClose}
    >
      <Group help={editing ? undefined : "Paste the link from the tool's own setup page."}>
        <Field
          label="Link"
          value={link}
          onChangeText={(text) => {
            setLink(text);
            setWrong(null);
          }}
          placeholder="https://mcp.example.com"
          keyboardType="url"
          autoFocus={!first}
          editable={!waiting}
          multiline={link.length > 34}
        />
        <Field
          label="Name"
          value={name}
          onChangeText={setName}
          placeholder={guessed || "Picked from the link"}
          autoCapitalize="words"
          maxLength={40}
          editable={!waiting}
        />
      </Group>
      {withKey ? (
        <Group label="Key" help="Kept locked on your Mac. It's never shown again, and bots can't see it.">
          <Field label="Header" value={header} onChangeText={setHeader} maxLength={100} editable={!waiting} />
          <Field
            label="Value"
            value={key}
            onChangeText={setKey}
            secureTextEntry
            placeholder={
              server?.secrets.includes(header.trim()) ? "Saved. Type to replace it" : "Bearer and then the key"
            }
            maxLength={8000}
            editable={!waiting}
          />
        </Group>
      ) : (
        <Group help="Skip this if it has a sign-in page. Chitti opens that for you.">
          <ActRow icon={KeyRound} title="It needs a key" disabled={waiting} onAct={() => setWithKey(true)} />
        </Group>
      )}
      {askClient ? (
        <Group
          label="An app you register"
          help={`${server?.name ?? "It"} only lets in apps you register yourself. Make one in its settings with this redirect address, then paste the ID it gives you.`}
        >
          <ActRow
            icon={copied ? Check : Copy}
            title={copied ? "Copied" : "Copy the redirect address"}
            sub={redirect}
            onAct={() => {
              Clipboard.setString(redirect);
              setCopied(true);
            }}
          />
          <Field label="Client ID" value={clientId} onChangeText={setClientId} maxLength={500} editable={!waiting} />
          <Field
            label="Client secret, if it gave you one"
            value={clientSecret}
            onChangeText={setClientSecret}
            secureTextEntry
            placeholder={server?.oauthClientId ? "Type to replace it" : undefined}
            maxLength={2000}
            editable={!waiting}
          />
        </Group>
      ) : null}
      <Problem>{problem}</Problem>
      <Big
        title={
          waiting
            ? signingIn
              ? "Waiting for you to sign in"
              : "Connecting"
            : problem && !wrong
              ? "Try again"
              : "Connect"
        }
        busy={waiting}
        disabled={!link.trim() || (withKey && !header.trim())}
        onPress={connect}
      />
      {result?.url ? (
        <View style={{ alignItems: "center" }}>
          <PageAgain url={result.url} />
        </View>
      ) : null}
      {waiting ? (
        <QuietButton
          title="Cancel"
          onPress={() => {
            cancel();
            setResult(undefined);
          }}
        />
      ) : null}
    </ModalSheet>
  );
}
