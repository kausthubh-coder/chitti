import { CALL_SOUND, ELEVENLABS_KEY_SETUP, voiceRows } from "@chitti/core/callRunning.logic";
import type { CallKeyView } from "@chitti/core/protocol";
import { useState } from "react";
import { useRestView } from "../../lib/useRestView";
import { ActRow, Group, Problem, Row } from "../../ui/kit";
import { SecretSheet } from "../connections/SecretSheet";
import { postPrivate } from "../connections/useConnections";
import { Frame } from "../settings/Frame";

export const useCallKey = () => useRestView<CallKeyView>("callKey", "/api/calls/key").data;

export function CallsPage() {
  const view = useCallKey();
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const forget = async () =>
    setProblem(await postPrivate("/api/calls/key/forget", {}, "Couldn't remove the key. Try again."));
  return (
    <Frame title="Calls">
      {view ? (
        <>
          {view.voices.length ? (
            <Group label="Voices" help={CALL_SOUND}>
              {voiceRows(view).map(({ name, line }) => (
                <Row key={name} title={name} sub={line} />
              ))}
            </Group>
          ) : null}
          <Group label="ElevenLabs key">
            <ActRow title={view.saved ? "Replace the key" : "Add a key"} onAct={() => setAdding(true)} />
            {view.saved ? <ActRow title="Remove the key" onAct={forget} /> : null}
          </Group>
          <Problem>{problem}</Problem>
        </>
      ) : (
        <p className="none">Loading…</p>
      )}
      {adding ? (
        <SecretSheet
          title="ElevenLabs key"
          setup={ELEVENLABS_KEY_SETUP}
          open="Open ElevenLabs"
          field="API key"
          max={200}
          save={(key) => postPrivate("/api/calls/key", { key }, "Couldn't save the key. Try again.")}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </Frame>
  );
}
