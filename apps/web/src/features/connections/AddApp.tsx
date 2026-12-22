import { McpLink } from "@chitti/core/protocol";
import { Plus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Group, OpenRow, Problem, Row, Sheet, Spinner } from "../../ui/kit";
import { type AppToConnect, ConnectApp } from "./ConnectApp";
import { OwnServer } from "./OwnServer";
import { useAppSearch } from "./useConnections";

export function AddApp({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<AppToConnect | null>(null);
  const [own, setOwn] = useState(false);
  const asked = query.trim();
  const { data, failed, loading, retry } = useAppSearch(useDeferredValue(asked));
  const link = McpLink.safeParse({ type: "url", url: asked });

  if (own) return <OwnServer suggested={link.success ? { link: link.data } : undefined} onClose={onClose} />;
  if (picked) return <ConnectApp app={picked} onClose={onClose} />;
  return (
    <Sheet title="Add an app" onClose={onClose}>
      <label className="searchbox">
        <Search className="i s" aria-hidden />
        <input
          className="writein"
          type="search"
          aria-label="Search apps"
          placeholder="Search every app"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        />
      </label>
      {failed ? (
        <Group>
          <Row
            title="Couldn't load the apps"
            end={
              <button type="button" className="ksmall" onClick={retry}>
                Try again
              </button>
            }
          />
        </Group>
      ) : !data ? (
        <p className="none waitline">
          <Spinner /> Loading apps
        </p>
      ) : link.success ? null : data.apps.length ? (
        <Group label={asked ? undefined : "Popular"} help={data.problem}>
          {data.apps.map((app) => (
            <Row
              key={app.key}
              brand={app.key}
              title={app.name}
              sub={app.about}
              end={
                <button
                  type="button"
                  className="ksmall"
                  aria-label={`Add ${app.connected ? "another " : ""}${app.name}`}
                  onClick={() => setPicked({ ...app, another: app.connected > 0 })}
                >
                  {app.connected ? "Add another" : "Add"}
                </button>
              }
            />
          ))}
        </Group>
      ) : loading ? null : (
        <p className="none">No app called "{asked}".</p>
      )}
      <Problem>{data && !data.apps.length ? data.problem : null}</Problem>
      <Group label={link.success ? undefined : "Not in the list?"}>
        <OpenRow
          icon={Plus}
          title={link.success ? "Add this custom MCP" : "Add a custom MCP"}
          sub={link.success ? asked : "Paste an MCP link or a command"}
          onOpen={() => setOwn(true)}
        />
      </Group>
    </Sheet>
  );
}
