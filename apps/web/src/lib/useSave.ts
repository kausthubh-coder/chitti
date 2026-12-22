import type { Command } from "@chitti/core/protocol";
import { useState } from "react";
import { client, useChitti } from "./store";

export function useSave() {
  const { status } = useChitti();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const online = status === "online";
  const save = async (command: Command | null) => {
    if (!command || busy) return false;
    if (!online) {
      setProblem("Can't reach your Mac. Try again when it's back.");
      return false;
    }
    setBusy(true);
    setProblem(null);
    const receipt = await client.send(command);
    setBusy(false);
    if (!receipt.ok) setProblem(receipt.error);
    return receipt.ok;
  };
  return { off: busy || !online, busy, online, problem, setProblem, save };
}
