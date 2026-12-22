import type { AppSearch, ConnectionsView } from "@chitti/core/protocol";
import { useDeferredValue, useState } from "react";
import { useApi } from "../../lib/store";
import { Group, Help, Note, Problem, Row, Small } from "../../ui/rows";
import { SearchBox } from "../../ui/SearchBox";
import { ModalSheet } from "../../ui/Sheet";
import { addAccount } from "./connectionsApi";
import { PageAgain, SIGN_IN_NOTICE, useSignIn } from "./SignIn";
import { WhoMayUse } from "./WhoMayUse";

type FoundApp = AppSearch["apps"][number];
type Target = { app: FoundApp; account?: string; url?: string };

export function AddAccount({ view, onClose }: { view: ConnectionsView; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const asked = useDeferredValue(query.trim());
  const search = useApi<AppSearch>(`/api/connections/apps?q=${encodeURIComponent(asked)}`);
  const [target, setTarget] = useState<Target | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { opening, open, cancel } = useSignIn();
  const app = view.apps.find(({ key }) => key === target?.app.key);
  const connected = app?.accounts.find(({ name, health }) => name === target?.account && health === "working");
  const start = async (picked: FoundApp) => {
    setProblem(null);
    setTarget({ app: picked });
    const result = await open(() => addAccount(picked.key));
    if (!result) return;
    if (result.url) return setTarget({ app: picked, account: result.account, url: result.url });
    setTarget(null);
    setProblem(result.error ?? "That didn't work. Try again.");
  };

  if (target?.account && connected)
    return (
      <ModalSheet
        title={`${target.app.name} is connected`}
        action={{ label: "Done", ready: true, run: onClose }}
        onClose={onClose}
      >
        <WhoMayUse item={`${target.app.key}/${target.account}`} view={view} />
        <Help>A bot asks before it sends or posts, unless a rule says otherwise. Payments always ask.</Help>
      </ModalSheet>
    );

  if (target)
    return (
      <ModalSheet title={target.app.name} onClose={onClose}>
        <Group help={target.url ? SIGN_IN_NOTICE : undefined}>
          <Row
            brand={target.app.key}
            title={opening ? "Opening the sign-in page…" : "Finish signing in"}
            sub={opening ? undefined : `In your browser. This changes by itself when ${target.app.name} says yes.`}
            end={
              <Small
                title="Cancel"
                onPress={() => {
                  cancel();
                  setTarget(null);
                }}
              />
            }
          />
          {target.url ? <PageAgain url={target.url} /> : null}
        </Group>
      </ModalSheet>
    );

  return (
    <ModalSheet title="Add an app" onClose={onClose}>
      <SearchBox label="Search apps" query={query} onQuery={setQuery} />
      <Problem>{problem ?? search?.problem ?? null}</Problem>
      <Group>
        {search?.apps.length ? (
          search.apps.map((one) => (
            <Row
              key={one.key}
              brand={one.key}
              title={one.name}
              sub={one.about ?? undefined}
              end={
                <Small
                  title={one.connected ? "Add another" : "Add"}
                  label={`Add ${one.connected ? "another " : ""}${one.name}`}
                  onPress={() => void start(one)}
                />
              }
            />
          ))
        ) : (
          <Note>{search ? `No app called "${asked}".` : "Looking…"}</Note>
        )}
      </Group>
    </ModalSheet>
  );
}
