import { SERVICE_ACCOUNT_SETUP, savedLine } from "@chitti/core/logins.logic";
import type { OnePasswordStatus } from "@chitti/core/protocol";
import { useState } from "react";
import { postPrivate } from "../../lib/store";
import { Alert } from "../../ui/Alert";
import { ActRow, Group, Row } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";
import { SecretSheet } from "./SecretSheet";

export function OnePassword({ status, onClose }: { status: OnePasswordStatus; onClose: () => void }) {
  const [connecting, setConnecting] = useState(status.state !== "connected");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (connecting)
    return (
      <SecretSheet
        title="Connect 1Password"
        setup={SERVICE_ACCOUNT_SETUP}
        open="Open 1Password"
        field="Service account token"
        placeholder="ops_…"
        max={3500}
        save={(token) =>
          postPrivate("/api/one-password/connect", { token }, "Couldn't connect 1Password. Try again.")
        }
        onClose={onClose}
      />
    );
  const disconnect = async () => {
    setBusy(true);
    const failed = await postPrivate(
      "/api/one-password/disconnect",
      {},
      "Couldn't disconnect 1Password. Try again.",
    );
    setBusy(false);
    setProblem(failed);
    if (!failed) onClose();
  };
  return (
    <ModalSheet title="1Password" onClose={onClose}>
      <Group label="Vaults bots can use" help={SERVICE_ACCOUNT_SETUP.change}>
        {status.vaults.map((vault) => (
          <Row key={vault.name} title={vault.name} value={savedLine(vault)} />
        ))}
        <ActRow title="Change vaults" onAct={() => setConnecting(true)} />
      </Group>
      <Group>
        <ActRow title="Disconnect" onAct={() => setAsking(true)} />
      </Group>
      {asking ? (
        <Alert
          title="Disconnect 1Password?"
          act="Disconnect"
          busy={busy}
          problem={problem}
          onAct={disconnect}
          onClose={() => setAsking(false)}
        >
          {SERVICE_ACCOUNT_SETUP.disconnect}
        </Alert>
      ) : null}
    </ModalSheet>
  );
}
