import { approvalBadge } from "@chitti/core/approval.logic";
import { approvalCovers, historyDays, historyResult } from "@chitti/core/approvalGroupView.logic";
import { APPROVAL_PAGE_SIZE, readApprovalHistory } from "@chitti/core/approvalHistory";
import { nameOf } from "@chitti/core/bots.logic";
import type { ApprovalRecord } from "@chitti/core/protocol";
import { ChevronDown } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { ApprovalBody } from "../features/chat/Cards";
import { feel } from "../lib/haptics";
import { useApiResult, useChitti, useNow } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Button, Divider, Panel, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";

const WEEK = 7 * 24 * 60 * 60_000;

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function dayLabel(at: number, now: number) {
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return "Today";
  if (day === new Date(now - 24 * 60 * 60_000).toDateString()) return "Yesterday";
  return new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

function Row({ record, color, name }: { record: ApprovalRecord; color: string; name: string }) {
  const { c, dark } = useTheme();
  const [open, setOpen] = useState(false);
  const covers = approvalCovers(record.card);
  const denied = record.result === "denied";
  const approvedColor = dark ? c.ok : c.answer;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          feel.toggle();
          setOpen(!open);
        }}
        style={({ pressed }) => ({ padding: 14, gap: 3, opacity: pressed ? 0.7 : 1 })}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
          <T v="label" style={{ flex: 1 }} lines={2}>
            {name} {approvalBadge(record.card)} {record.card.title}
          </T>
          <T v="cap" color={denied ? c.need : approvedColor}>
            {denied ? "Denied" : "Approved"}
          </T>
          <T v="meta" color={c.ink3}>
            {timeLabel(record.decidedAt)}
          </T>
        </View>
        {covers ? (
          <T color={c.ink2} style={{ fontSize: 15, paddingLeft: 16 }} lines={1}>
            {covers}
          </T>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 16 }}>
          <T v="meta" color={c.ink3}>
            {historyResult(record)} · asked {timeLabel(record.askedAt)}
          </T>
          <ChevronDown
            size={14}
            color={c.ink3}
            strokeWidth={1.75}
            style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
          />
        </View>
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 14, gap: 10 }}>
          <ApprovalBody card={record.card} heading={false} />
        </View>
      ) : null}
    </View>
  );
}

export default function Approvals() {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow(60_000);
  const [limit, setLimit] = useState(APPROVAL_PAGE_SIZE);
  const load = useCallback(
    (request: (path: string) => Promise<Response>) => readApprovalHistory(request, limit),
    [limit],
  );
  const { data, failed, loading, retry } = useApiResult("/api/approvals", undefined, load);
  const { records, weekly, next = null } = data ?? {};
  const error = failed ? "Couldn't load your approvals. Try again in a moment." : null;
  const older = () => {
    const more = (records?.length ?? 0) + APPROVAL_PAGE_SIZE;
    if (more === limit) retry();
    else setLimit(more);
  };
  const week = weekly ? [] : (records ?? []).filter((r) => now - r.decidedAt < WEEK);
  return (
    <Page
      title="Approvals"
      lead="What you approved or denied for your bots, and when. Tap one to see exactly what it covered."
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 28 }}>
        <View>
          <T v="big">{weekly?.approved ?? (records ? week.filter((r) => r.result === "approved").length : "–")}</T>
          <T color={c.ink3} style={{ fontSize: 15 }}>
            approved this week
          </T>
        </View>
        <View>
          <T v="big">{weekly?.denied ?? (records ? week.filter((r) => r.result === "denied").length : "–")}</T>
          <T color={c.ink3} style={{ fontSize: 15 }}>
            denied
          </T>
        </View>
      </View>
      {records && !records.length ? (
        <T color={c.ink3}>Nothing yet. Each time you approve or deny something a bot asked for, it shows here.</T>
      ) : null}
      {historyDays(records ?? []).map(({ day, records: list }) => (
        <Section key={day} title={dayLabel(list[0]!.decidedAt, now)}>
          <Panel>
            {list.map((record, index) => {
              const bot = state.bots[record.botId]?.bot;
              return (
                <View key={record.seq}>
                  {index ? <Divider /> : null}
                  <Row record={record} color={bot ? c[bot.color] : c.ink3} name={nameOf(state, record.botId)} />
                </View>
              );
            })}
          </Panel>
        </Section>
      ))}
      {error ? <T color={c.need}>{error}</T> : null}
      {next !== null ? <Button title={loading ? "Loading…" : "Older"} disabled={loading} onPress={older} /> : null}
    </Page>
  );
}
