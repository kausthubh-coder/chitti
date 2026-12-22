import type { ConnectionAccount, ConnectionsView } from "@chitti/core/protocol";
import { useDeferredValue, useState } from "react";
import { View } from "react-native";
import { Brand } from "../../ui/Brand";
import { Big, Group, Help, ItemHead, Note, OpenRow, Problem, QuietButton } from "../../ui/rows";
import { SearchBox } from "../../ui/SearchBox";
import { ModalSheet } from "../../ui/Sheet";
import { useAppSearch } from "./connectionsApi";
import { useAccountName } from "./NameAccount";
import { PageAgain } from "./SignIn";
import { useConnect } from "./useConnect";
import { WhoMayUse } from "./WhoMayUse";

export type NewApp = { key: string; name: string; about: string | null; connected: number };

export function AddApp({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<NewApp | null>(null);
  const asked = useDeferredValue(query.trim());
  const { data, failed, loading } = useAppSearch(asked);
  if (picked) return <AddAccount app={picked} onClose={onClose} />;
  const problem = data?.problem ?? (failed ? "Couldn't load the apps. Try again." : null);
  return (
    <ModalSheet title="Add an app" tall onClose={onClose}>
      <SearchBox label="Search apps" query={query} onQuery={setQuery} />
      <Problem>{problem}</Problem>
      {data?.apps.length ? (
        <Group>
          {data.apps.map((app) => (
            <OpenRow
              key={app.key}
              brand={app.key}
              fetchLogo
              title={app.name}
              sub={app.about ?? undefined}
              value={app.connected ? "Add another" : undefined}
              onOpen={() => setPicked(app)}
            />
          ))}
        </Group>
      ) : problem ? null : (
        <Group>
          <Note>{loading || !data ? "Looking…" : `No app called "${asked}".`}</Note>
        </Group>
      )}
    </ModalSheet>
  );
}

export function AddAccount({ app, onClose }: { app: NewApp; onClose: () => void }) {
  const { view, connected, url, waiting, problem, start, cancel } = useConnect({ app: app.key, name: app.name });
  if (connected && view) return <Added app={app} account={connected} view={view} onClose={onClose} />;
  const another = app.connected > 0;
  return (
    <ModalSheet title={another ? `Another ${app.name}` : `Add ${app.name}`} onClose={onClose}>
      <ItemHead
        art={<Brand name={app.key} size={60} fetchLogo />}
        title={app.name}
        sub={another ? `Pick the other account on ${app.name}'s page.` : (app.about ?? undefined)}
      />
      <Problem>{problem}</Problem>
      <Big
        title={waiting ? "Waiting for you to sign in" : problem ? "Try again" : `Sign in to ${app.name}`}
        busy={waiting}
        onPress={start}
      />
      {url ? (
        <View style={{ alignItems: "center" }}>
          <PageAgain url={url} />
        </View>
      ) : null}
      {waiting ? (
        <QuietButton title="Cancel" onPress={cancel} />
      ) : (
        <Help>You sign in on its own page. Your bots never see the password.</Help>
      )}
    </ModalSheet>
  );
}

function Added({
  app,
  account,
  view,
  onClose,
}: {
  app: NewApp;
  account: ConnectionAccount;
  view: ConnectionsView;
  onClose: () => void;
}) {
  const { field, off, problem, store } = useAccountName({ app: app.key, account });
  return (
    <ModalSheet
      title={`${app.name} is connected`}
      action={{ label: "Done", ready: !off, run: async () => void ((await store()) && onClose()) }}
      onClose={onClose}
    >
      <ItemHead
        art={<Brand name={app.key} size={60} fetchLogo />}
        title={app.name}
        sub={account.identity ?? undefined}
        done="Connected"
      />
      <Group help="So you and your bots can tell it from another one.">{field}</Group>
      <Problem>{problem}</Problem>
      <WhoMayUse item={`${app.key}/${account.name}`} view={view} />
      <Help>A bot asks before it sends or posts, unless a rule says otherwise. Payments always ask.</Help>
    </ModalSheet>
  );
}
