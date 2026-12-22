import { SERVICE_ACCOUNT_SETUP, savedLine } from "@chitti/core/logins.logic";
import type { OnePasswordStatus } from "@chitti/core/protocol";
import { useState } from "react";
import { ActRow, Alert, Group, Row, Sheet } from "../../ui/kit";
import { SecretSheet } from "./SecretSheet";
import { connectOnePassword, disconnectOnePassword } from "./useConnections";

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
        save={connectOnePassword}
        onClose={onClose}
      />
    );
  const disconnect = async () => {
    setBusy(true);
    const failed = await disconnectOnePassword();
    setBusy(false);
    setProblem(failed);
    if (!failed) onClose();
  };
  return (
    <Sheet title="1Password" onClose={onClose}>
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
    </Sheet>
  );
}
