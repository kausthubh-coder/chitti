import { botName } from "@chitti/core/bots.logic";
import { andList } from "@chitti/core/chat.logic";
import { accessTo } from "@chitti/core/sharing.logic";
import { useState } from "react";
import { useChitti } from "../../lib/store";
import { Alert } from "../../ui/Alert";
import { Brand } from "../../ui/Brand";
import { ActRow, Group } from "../../ui/rows";
import { useConnectionsView } from "./connectionsApi";

export function RemoveRow({
  item,
  title,
  remove,
  onGone,
}: {
  item: string;
  title: string;
  remove: () => Promise<string | null>;
  onGone: () => void;
}) {
  const { state } = useChitti();
  const view = useConnectionsView();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const losing = Object.values(state.bots)
    .map(({ bot }) => bot)
    .filter(accessTo(state, view, item).may)
    .map(botName);
  return (
    <Group>
      <ActRow title="Remove from Chitti" onAct={() => setAsking(true)} />
      {asking ? (
        <Alert
          art={<Brand name={item.split("/")[0]!} size={44} fetchLogo={item.includes("/")} />}
          title={`Remove ${title}?`}
          act="Remove"
          busy={busy}
          problem={problem}
          onAct={async () => {
            setBusy(true);
            const failed = await remove();
            setBusy(false);
            setProblem(failed);
            if (!failed) onGone();
          }}
          onClose={() => setAsking(false)}
        >
          {`${losing.length ? `${andList(losing)} ${losing.length === 1 ? "loses" : "lose"} it right away. ` : ""}You can add it again later.`}
        </Alert>
      ) : null}
    </Group>
  );
}
