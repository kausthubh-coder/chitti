import { APPROVAL_PAGE_SIZE, readApprovalHistory } from "@chitti/core/approvalHistory";
import { nameOf } from "@chitti/core/bots.logic";
import { historyByDay, historyEntries, startOf } from "@chitti/core/history.logic";
import type { ApprovalCard, ToolUse } from "@chitti/core/protocol";
import { draftOf } from "@chitti/core/ruleEdit.logic";
import { Fragment, useCallback, useState } from "react";
import { View } from "react-native";
import { openChat } from "../../lib/openChat";
import { fetchChitti, getClient, useApiResult, useChitti, useNow } from "../../lib/store";
import { T } from "../../ui/kit";
import { Page } from "../../ui/Page";
import { ActRow, EmptyPage, Group, Note, Segments } from "../../ui/rows";
import { opener } from "../bots/places";
import { ApprovalBody } from "../chat/Card";
import { MoreFacts } from "../chat/CardFacts";
import { More } from "../chat/cardParts";
import { WrittenAnswers } from "../chat/WrittenAnswers";
import { RuleSheet } from "../rules/RuleSheet";

const VIEWS = [
  { value: "all", label: "Everything" },
  { value: "you", label: "You decided" },
] as const;

const clock = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function RuleUsed({ card }: { card: ApprovalCard }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const rule = card.allowedBy && "rule" in card.allowedBy ? state.rules[card.allowedBy.rule] : undefined;
  if (!rule) return null;
  return (
    <>
      <More left onPress={() => setOpen(true)}>
        Change this rule
      </More>
      {open ? <RuleSheet start={draftOf(rule)} rule={rule} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function UseDetails({ use }: { use: ToolUse }) {
  const { state } = useChitti();
  const start = startOf(use, state);
  if (!start) return null;
  const { text, routine, itemId } = start;
  const showChat = () => {
    if (itemId) void getClient().openAt(use.botId, itemId, fetchChitti);
    openChat(use.botId, itemId);
  };
  return (
    <View style={{ gap: 4, paddingHorizontal: 16, paddingBottom: 14 }}>
      <T v="cap">{text}</T>
      {routine ? (
        <More left onPress={() => opener(routine.botId)("routine", { key: routine.id })}>
          Open the routine
        </More>
      ) : state.bots[use.botId] ? (
        <More left onPress={showChat}>
          Open the chat
        </More>
      ) : null}
    </View>
  );
}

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
            const opens = entry.record !== null || entry.use?.origin !== undefined;
            const unfolded = opens && open === entry.key;
            const { record } = entry;
            return (
              <Fragment key={entry.key}>
                <ActRow
                  bot={state.bots[entry.botId]}
                  title={entry.title}
                  sub={entry.bad ? undefined : result}
                  bad={entry.bad ? result : undefined}
                  value={clock(entry.at)}
                  expanded={opens ? unfolded : undefined}
                  onAct={() => setOpen(open === entry.key ? null : entry.key)}
                />
                {unfolded && record ? (
                  <View style={{ gap: 10, paddingHorizontal: 16, paddingBottom: 14 }}>
                    <ApprovalBody card={record.card} />
                    <MoreFacts card={record.card} />
                    <WrittenAnswers card={record.card} botId={record.botId} written={record.written} />
                    <RuleUsed card={record.card} />
                  </View>
                ) : null}
                {unfolded && entry.use ? <UseDetails use={entry.use} /> : null}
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
