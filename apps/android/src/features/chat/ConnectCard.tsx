import { connectTitle } from "@chitti/core/connections.logic";
import { mcpAddress } from "@chitti/core/mcp.logic";
import type { CardState, ConnectCard } from "@chitti/core/protocol";
import { useState } from "react";
import { Linking, View } from "react-native";
import { useTheme } from "../../lib/theme";
import { Brand } from "../../ui/Brand";
import { T } from "../../ui/kit";
import { useConnectionsView } from "../connections/connectionsApi";
import { McpSheet } from "../connections/McpSheet";
import { useConnect } from "../connections/useConnect";
import { ButtonRow, Buttons, CardButton, More, Problem, Quiet, useAnswer } from "./cardParts";

type Target<K extends ConnectCard["target"]["kind"]> = Extract<ConnectCard["target"], { kind: K }>;

export function ConnectAsk({ asked, card }: { asked: CardState; card: ConnectCard }) {
  const { target } = card;
  return (
    <>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Brand name={target.kind === "app" ? target.app : target.name} size={42} fetchLogo={target.kind === "app"} />
        <View style={{ flex: 1, gap: 3 }}>
          <T v="sub">{connectTitle(card)}</T>
          <Quiet>{card.why}</Quiet>
        </View>
      </View>
      {target.kind === "app" ? <AppAsk asked={asked} target={target} /> : <McpAsk asked={asked} target={target} />}
    </>
  );
}

function AppAsk({ asked, target }: { asked: CardState; target: Target<"app"> }) {
  const { busy, error, answer } = useAnswer(asked);
  const { connected, url, waiting, problem, start, cancel } = useConnect({
    app: target.app,
    name: target.name,
    card: asked.id,
  });
  const adding = connected !== undefined;
  return (
    <>
      {target.about ? <Quiet small>{target.about}</Quiet> : null}
      <Problem error={problem ?? error} />
      <Buttons
        no="Not now"
        yes={adding ? "Adding" : waiting ? "Waiting for you to sign in" : problem ? "Try again" : "Connect"}
        busy={busy || waiting || adding}
        onNo={() => answer({ type: "dismissed" })}
        onYes={start}
      />
      {url ? <More onPress={() => Linking.openURL(url)}>Open the sign-in page again</More> : null}
      {waiting ? <More onPress={cancel}>Cancel</More> : null}
    </>
  );
}

function McpAsk({ asked, target }: { asked: CardState; target: Target<"mcp"> }) {
  const { c } = useTheme();
  const view = useConnectionsView();
  const { busy, error, answer } = useAnswer(asked);
  const [open, setOpen] = useState(false);
  const { link, name } = target;
  const dismiss = () => answer({ type: "dismissed" });
  return (
    <>
      {link.type === "command" ? (
        <>
          <View style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: c.bubble2 }}>
            <T style={{ fontFamily: "monospace", fontSize: 14, lineHeight: 20 }}>{mcpAddress(link)}</T>
          </View>
          <Quiet small>A custom MCP. It runs on your Mac, so check it and add it from Chitti on your computer.</Quiet>
        </>
      ) : (
        <>
          <Quiet small>{mcpAddress(link)}</Quiet>
          <Quiet small>A custom MCP.</Quiet>
        </>
      )}
      <Problem error={error} />
      {link.type === "command" ? (
        <ButtonRow>
          <CardButton title="Not now" busy={busy} onPress={dismiss} />
        </ButtonRow>
      ) : (
        <Buttons no="Not now" yes="Review" busy={busy} onNo={dismiss} onYes={() => setOpen(true)} />
      )}
      {open && link.type === "url" ? (
        <McpSheet view={view} start={{ name, link }} card={asked.id} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
