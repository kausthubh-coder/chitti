import { botName } from "@chitti/core/bots.logic";
import { modeLabel } from "@chitti/core/coding.logic";
import type { BotState, T3Thread, ThreadDetail } from "@chitti/core/protocol";
import { modelLabel, threadCard, threadInProgress } from "@chitti/core/t3Card.logic";
import { composerHint, openMergeCard, type ThreadAct } from "@chitti/core/threadView.logic";
import { router, useLocalSearchParams } from "expo-router";
import { ArrowUp, ArrowUpRight, ChevronDown, ChevronLeft } from "lucide-react-native";
import { type ReactNode, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Card } from "../../../features/chat/Cards";
import { ThreadAsk } from "../../../features/threads/ThreadAsk";
import { ThreadFacts, ThreadStatus } from "../../../features/threads/ThreadFacts";
import { Files, Item, ThreadNote, Todo } from "../../../features/threads/ThreadItems";
import { useThreadAct, useThreadDetail } from "../../../features/threads/threadApi";
import { useChitti, useNow } from "../../../lib/store";
import { TYPE, useTheme } from "../../../lib/theme";
import { Button, Divider, Fab, Panel, T, useFloat } from "../../../ui/kit";
import { Offline } from "../../../ui/Offline";

const NEAR_END_PX = 120;

export default function ThreadRoute() {
  const { bot: botId, id } = useLocalSearchParams<{ bot: string; id: string }>();
  const { state, hasState } = useChitti();
  const thread = state.t3Threads[id];
  const bot = state.bots[botId];
  const back = () =>
    router.canGoBack() ? router.back() : router.replace({ pathname: "/b/[id]", params: { id: botId } });
  if (thread && bot && thread.botId === botId) return <Thread key={id} thread={thread} bot={bot} onBack={back} />;
  return (
    <Shell>
      <Head onBack={back} />
      <ThreadNote>{hasState ? "This thread is gone." : "Loading…"}</ThreadNote>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      {children}
    </KeyboardAvoidingView>
  );
}

function Head({ onBack, children }: { onBack: () => void; children?: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingTop: insets.top + 8,
          paddingBottom: 10,
          paddingHorizontal: 12,
        }}
      >
        <Fab label="Back to the chat" onPress={onBack}>
          <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
        </Fab>
        {children}
      </View>
      <Offline />
      <Divider />
    </>
  );
}

function Thread({ thread, bot, onBack }: { thread: T3Thread; bot: BotState; onBack: () => void }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const insets = useSafeAreaInsets();
  const now = useNow(30_000);
  const { detail, problem, reload } = useThreadDetail(thread);
  const { busy, error, act } = useThreadAct(thread.id, reload);
  const view = threadCard(thread, now);
  const working = threadInProgress(thread);
  const mergeCard = openMergeCard(state, thread);
  const scroll = useRef<ScrollView>(null);
  const atEnd = useRef(true);
  const follow = () =>
    requestAnimationFrame(() => {
      if (atEnd.current) scroll.current?.scrollToEnd({ animated: false });
    });
  const { next } = view;
  const todo = working && detail?.todo.length ? detail.todo : null;
  return (
    <Shell>
      <Head onBack={onBack}>
        <View style={{ flex: 1 }}>
          <T v="label" lines={1}>
            {thread.title}
          </T>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <ThreadStatus view={view} />
            <T v="meta" color={c.ink3} lines={1} style={{ flexShrink: 1 }}>
              · {view.project}
            </T>
          </View>
        </View>
        {view.canStop ? (
          <Button
            title={busy === "stop" ? "Stopping…" : "Stop"}
            disabled={busy !== null}
            onPress={() => act("stop", {})}
          />
        ) : null}
        {view.link ? (
          <Fab label="Open in T3 Code" onPress={() => Linking.openURL(view.link!)}>
            <ArrowUpRight size={20} color={c.ink2} strokeWidth={1.75} />
          </Fab>
        ) : null}
      </Head>
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 16, paddingHorizontal: 18, paddingTop: 20, paddingBottom: 24 }}
        onLayout={follow}
        onContentSizeChange={follow}
        scrollEventThrottle={32}
        onScrollEndDrag={({ nativeEvent: e }) => {
          atEnd.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < NEAR_END_PX;
        }}
        onMomentumScrollEnd={({ nativeEvent: e }) => {
          atEnd.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < NEAR_END_PX;
        }}
      >
        {detail?.earlier ? <ThreadNote>Earlier messages are in T3 Code.</ThreadNote> : null}
        {detail?.items.map((item, index) => (
          <Item
            key={item.id}
            item={item}
            botName={botName(bot.bot)}
            working={working && index === detail.items.length - 1}
          />
        ))}
        {detail && working && !detail.ask && detail.items.at(-1)?.kind !== "steps" ? (
          <T v="meta" color={c.ink3}>
            {view.stage === "queued" ? "Next in line" : "Working"}
          </T>
        ) : null}
        {detail && !working && detail.files.length ? <Files threadId={thread.id} files={detail.files} /> : null}
        {!detail && !problem ? <ThreadNote>Loading the thread…</ThreadNote> : null}
        {problem ? (
          <View accessibilityLiveRegion="polite" style={{ alignItems: "center", gap: 10 }}>
            <ThreadNote>{problem}</ThreadNote>
            <Button title="Try again" onPress={reload} />
          </View>
        ) : null}
        {mergeCard ? (
          <Card
            wide
            working={false}
            item={{
              kind: "card",
              id: mergeCard.id,
              botId: mergeCard.botId,
              card: mergeCard.card,
              at: mergeCard.postedAt ?? now,
              answer: null,
            }}
          />
        ) : null}
      </ScrollView>
      <View style={{ gap: 10, paddingHorizontal: 12, paddingTop: 8, paddingBottom: insets.bottom + 8 }}>
        {error ? (
          <View accessibilityLiveRegion="polite">
            <T v="meta" color={c.bad}>
              {error}
            </T>
          </View>
        ) : null}
        {detail?.ask ? (
          <ThreadAsk key={detail.ask.id} ask={detail.ask} busy={busy !== null} act={act} />
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 }}>
            <View style={{ flex: 1 }}>{todo ? <Todo todo={todo} /> : <ThreadFacts view={view} />}</View>
            {next && !mergeCard ? (
              <Button primary title={next.label} disabled={busy !== null} onPress={() => act(next.action, {})} />
            ) : null}
          </View>
        )}
        {detail?.ask?.kind === "question" ? null : (
          <Composer thread={thread} reachable={!problem || detail !== null} busy={busy === "reply"} act={act} />
        )}
        <Settings thread={thread} models={detail?.models ?? []} busy={busy !== null} act={act} />
      </View>
    </Shell>
  );
}

function Composer({
  thread,
  reachable,
  busy,
  act,
}: {
  thread: T3Thread;
  reachable: boolean;
  busy: boolean;
  act: ThreadAct;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const [text, setText] = useState("");
  const hint = composerHint(thread, reachable);
  const off = !text.trim() || busy;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 8,
        minHeight: 52,
        padding: 4,
        paddingLeft: 18,
        borderRadius: 26,
        backgroundColor: c.field,
        ...float,
      }}
    >
      <TextInput
        multiline
        maxLength={12000}
        value={text}
        onChangeText={setText}
        placeholder={hint}
        placeholderTextColor={c.ink3}
        accessibilityLabel={hint}
        style={[TYPE.body, { flex: 1, maxHeight: 160, paddingVertical: 10, color: c.ink }]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send"
        accessibilityState={{ disabled: off }}
        disabled={off}
        onPress={async () => {
          if (await act("reply", { text: text.trim() })) setText("");
        }}
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: off ? c.sunken : c.ink,
        }}
      >
        <ArrowUp size={20} color={off ? c.ink3 : c.onInk} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

function Settings({
  thread,
  models,
  busy,
  act,
}: {
  thread: T3Thread;
  models: ThreadDetail["models"];
  busy: boolean;
  act: ThreadAct;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const current = models.find((m) => m.id === thread.model);
  const efforts = current?.efforts ?? [];
  const line = [
    current?.label ?? (thread.model ? modelLabel(thread.model) : null),
    efforts.find((o) => o.id === thread.effort)?.label,
    thread.mode ? modeLabel(thread.mode) : null,
    thread.worktree,
  ].filter(Boolean);
  const chips = (
    label: string,
    options: { id: string; label: string }[],
    value: string | undefined,
    pick: (id: string) => void,
  ) => (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 6 }}>
      <T v="cap" color={c.ink3}>
        {label}
      </T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {options.map((option) => {
          const on = option.id === value;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: busy }}
              disabled={busy}
              onPress={() => pick(option.id)}
              style={{
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 14,
                borderRadius: 16,
                backgroundColor: on ? c.ink : c.field,
                opacity: busy ? 0.6 : 1,
              }}
            >
              <T v="meta" color={on ? c.onInk : c.ink}>
                {option.label}
              </T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
  if (!line.length) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Model settings: ${line.join(", ")}`}
        accessibilityState={{ expanded: open, disabled: !current }}
        disabled={!current}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 6 }}
      >
        <T v="meta" color={c.ink2} lines={1} style={{ flexShrink: 1 }}>
          {line.join(" · ")}
        </T>
        {current ? <ChevronDown size={14} color={c.ink3} strokeWidth={1.75} /> : null}
      </Pressable>
      {open && current ? (
        <Panel style={{ maxHeight: 300 }}>
          <ScrollView contentContainerStyle={{ padding: 14, gap: 14 }}>
            {chips("Model", models, thread.model, (model) => {
              const kept = models.find((m) => m.id === model)?.efforts.some((o) => o.id === thread.effort);
              void act("model", { model, ...(kept && thread.effort ? { effort: thread.effort } : {}) });
            })}
            {efforts.length
              ? chips("Effort", efforts, thread.effort, (effort) => void act("model", { model: current.id, effort }))
              : null}
          </ScrollView>
        </Panel>
      ) : null}
    </>
  );
}
