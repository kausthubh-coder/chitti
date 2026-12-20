import { botName } from "@chitti/core/bots.logic";
import { callHistoryPath, readCallPage } from "@chitti/core/callHistory";
import type { CallHistoryPage } from "@chitti/core/protocol";
import { type Conversation, conversations, dayLabel } from "@chitti/core/voice.logic";
import { router } from "expo-router";
import { AudioLines, Check, ChevronRight, Phone, PhoneMissed } from "lucide-react-native";
import { Fragment, useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { useApiResult, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, Divider, Section, T } from "../../ui/kit";
import { calls, onCall, useCall } from "../call/callStore";
import { ProfileCard } from "./ScreenAccess";

const SHOWN = 5;
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function Row({
  entry,
  name,
  open,
  onToggle,
  onCallBack,
}: {
  entry: Conversation;
  name: string;
  open: boolean;
  onToggle: () => void;
  onCallBack: (() => void) | null;
}) {
  const { c } = useTheme();
  const tone = entry.missed ? c.decline : c.answer;
  const Icon = entry.kind === "assistant" ? AudioLines : entry.missed ? PhoneMissed : Phone;
  const when = `${dayLabel(entry.at, Date.now())}, ${time(entry.at)}`;
  return (
    <View>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${entry.title}${entry.live ? ", now" : ""}, ${when}${entry.preview ? `, ${entry.preview}` : ""}`}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 64,
          paddingVertical: 10,
          paddingHorizontal: 14,
          backgroundColor: pressed ? c.select : "transparent",
        })}
      >
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: `${tone}22`,
          }}
        >
          <Icon size={16} color={tone} strokeWidth={2} />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <T v="label" style={{ fontSize: 15 }}>
              {entry.title}
            </T>
            {entry.live ? (
              <View style={{ paddingHorizontal: 7, borderRadius: 9, backgroundColor: `${c.answer}22` }}>
                <T v="cap" color={c.answer} style={{ fontSize: 11, lineHeight: 18 }}>
                  Now
                </T>
              </View>
            ) : null}
          </View>
          <T v="meta" color={c.ink3} lines={1}>
            {when}
            {entry.preview ? ` · ${entry.preview}` : ""}
          </T>
        </View>
        <ChevronRight size={17} color={c.ink3} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
      </Pressable>
      {open ? (
        <View style={{ gap: 12, paddingLeft: 58, paddingRight: 14, paddingBottom: 14 }}>
          {entry.lines.length ? (
            entry.lines.map((line, i) => (
              <View key={i} style={{ gap: 1 }}>
                <T v="cap" color={c.ink3}>
                  {line.role === "you" ? "You" : name}
                </T>
                <T color={line.role === "you" ? c.ink : c.ink2} style={{ fontSize: 15, lineHeight: 22 }}>
                  {line.text}
                </T>
              </View>
            ))
          ) : (
            <T v="meta" color={c.ink3}>
              Nothing was said on this call.
            </T>
          )}
          {entry.done.length ? (
            <View style={{ gap: 4, paddingTop: 8, borderTopWidth: 1, borderTopColor: c.line }}>
              {entry.done.map((d, i) => (
                <View key={i} style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                  <Check size={14} color={c.ok} strokeWidth={2} />
                  <T v="meta" color={c.ink2} style={{ flexShrink: 1 }}>
                    {d}
                  </T>
                </View>
              ))}
            </View>
          ) : null}
          {onCallBack ? (
            <Button
              small
              title="Call back"
              icon={<Phone size={15} color={c.ink} strokeWidth={1.75} />}
              onPress={onCallBack}
              style={{ alignSelf: "flex-start" }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function CallHistory({ botId, createdSeq }: { botId: string; createdSeq?: number }) {
  const { c } = useTheme();
  const { state, status } = useChitti();
  const call = useCall();
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [earlier, setEarlier] = useState<CallHistoryPage | null>(null);
  const load = useCallback(
    (request: (path: string) => Promise<Response>, path: string) => readCallPage(request, path, earlier),
    [earlier],
  );
  const { data, failed, loading, retry } = useApiResult(callHistoryPath(botId, createdSeq ?? 0), 0, load);
  const s = state.bots[botId];
  if (!s) return null;
  const bot = s.bot;
  const name = botName(bot);
  const list = conversations(s.items, name, data?.createdSeq === createdSeq ? data?.records : []);
  const busy = onCall(call);
  const here = busy && call.botId === botId;
  const canCall = !busy && status === "online";
  const shown = all ? list : list.slice(0, SHOWN);
  return (
    <Section title="Calls and assistant">
      {here ? (
        <Pressable
          onPress={() => {
            calls.show(true);
            router.navigate(`/b/${botId}`);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Return to call with ${name}`}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            minHeight: 52,
            paddingHorizontal: 16,
            borderRadius: 18,
            backgroundColor: c.answer,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <Phone size={16} color="#fff" strokeWidth={2} />
          <T v="label" color="#fff" style={{ flex: 1, fontSize: 15 }}>
            On a call with {name}
          </T>
          <T v="label" color="#fff" style={{ fontSize: 15 }}>
            Return
          </T>
        </Pressable>
      ) : null}
      {list.length ? (
        <ProfileCard>
          {shown.map((entry, i) => (
            <Fragment key={entry.id}>
              {i ? <Divider /> : null}
              <Row
                entry={entry}
                name={name}
                open={open === entry.id}
                onToggle={() => setOpen(open === entry.id ? null : entry.id)}
                onCallBack={entry.canCallBack && canCall ? () => calls.start(bot) : null}
              />
            </Fragment>
          ))}
        </ProfileCard>
      ) : failed || loading || data?.next ? null : (
        <View style={{ padding: 14, borderRadius: 18, backgroundColor: c.select }}>
          <T v="meta" color={c.ink2} style={{ lineHeight: 20 }}>
            No calls yet. Calls with {name} and what you ask it through the assistant show up here with their
            transcripts.
          </T>
        </View>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {list.length > SHOWN ? (
          <Button
            quiet
            title={all ? "Show fewer" : data?.next ? "Show more" : `Show all ${list.length}`}
            onPress={() => setAll(!all)}
          />
        ) : null}
        {failed ? (
          <Button quiet title="Retry call history" onPress={retry} />
        ) : loading ? (
          <T v="meta" color={c.ink2}>
            Loading calls…
          </T>
        ) : data?.next && (all || list.length <= SHOWN) ? (
          <Button
            quiet
            title="Older calls"
            onPress={() => {
              setAll(true);
              setEarlier(data);
            }}
          />
        ) : null}
        {canCall ? (
          <Button
            quiet
            title={`Call ${name}`}
            icon={<Phone size={15} color={c.ink2} strokeWidth={1.75} />}
            onPress={() => calls.start(bot)}
          />
        ) : null}
      </View>
    </Section>
  );
}
