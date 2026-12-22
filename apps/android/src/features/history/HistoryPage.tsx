import { APPROVAL_PAGE_SIZE, readApprovalHistory } from "@chitti/core/approvalHistory";
import { nameOf } from "@chitti/core/bots.logic";
import { historyByDay, historyEntries } from "@chitti/core/history.logic";
import { Fragment, useCallback, useState } from "react";
import { View } from "react-native";
import { useApiResult, useChitti, useNow } from "../../lib/store";
import { Page } from "../../ui/Page";
import { ActRow, EmptyPage, Group, Note, Segments } from "../../ui/rows";
import { ApprovalBody } from "../chat/Card";
import { WrittenAnswers } from "../chat/WrittenAnswers";

const VIEWS = [
  { value: "all", label: "Everything" },
  { value: "you", label: "You decided" },
] as const;

const clock = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function HistoryPage() {
  const { state } = useChitti();
  const now = useNow(60_000);
  const [shown, setShown] = useState<(typeof VIEWS)[number]["value"]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(APPROVAL_PAGE_SIZE);
  const load = useCallback(
    (request: (path: string) => Promise<Response>) => readApprovalHistory(request, limit),
    [limit],
  );
  const { data, failed, loading, retry } = useApiResult("/api/approvals", 0, load);
  const entries = historyEntries(data?.records ?? [], shown === "all" ? state.activity : []);
  return (
    <Page title="History">
      <View style={{ alignSelf: "flex-start" }}>
        <Segments label="What to show" options={VIEWS} picked={shown} onPick={setShown} />
      </View>
      {historyByDay(entries, now).map(([day, list]) => (
        <Group key={day} label={day}>
          {list.map((entry) => {
            const result = `${nameOf(state, entry.botId)} · ${entry.result}`;
            const unfolded = open === entry.key ? entry.record : null;
            return (
              <Fragment key={entry.key}>
                <ActRow
                  bot={state.bots[entry.botId]}
                  title={entry.title}
                  sub={entry.bad ? undefined : result}
                  bad={entry.bad ? result : undefined}
                  value={clock(entry.at)}
                  expanded={entry.record ? unfolded !== null : undefined}
                  onAct={() => setOpen(open === entry.key ? null : entry.key)}
                />
                {unfolded ? (
                  <View style={{ gap: 10, paddingHorizontal: 16, paddingBottom: 14 }}>
                    <ApprovalBody card={unfolded.card} />
                    <WrittenAnswers card={unfolded.card} botId={unfolded.botId} written={unfolded.written} />
                  </View>
                ) : null}
              </Fragment>
            );
          })}
        </Group>
      ))}
      {failed ? (
        <Group>
          <ActRow title="Couldn't load your answers. Try again" onAct={retry} />
        </Group>
      ) : !data ? (
        <Group>
          <Note>Loading…</Note>
        </Group>
      ) : !entries.length ? (
        <EmptyPage title="Nothing here yet">
          When a bot asks you before it does something, your answer goes here.
        </EmptyPage>
      ) : data.next !== null ? (
        <Group>
          <ActRow
            title={loading ? "Loading…" : "Show older"}
            disabled={loading}
            onAct={() => setLimit(limit + APPROVAL_PAGE_SIZE)}
          />
        </Group>
      ) : null}
    </Page>
  );
}
