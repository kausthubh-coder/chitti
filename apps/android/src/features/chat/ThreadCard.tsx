import { threadAskLabel, threadCard } from "@chitti/core/t3Card.logic";
import { ArrowUpRight, Code2, GitPullRequest } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Linking, Pressable, TextInput, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { feel } from "../../lib/haptics";
import { fetchChitti, useChitti, useNow } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, T, useCardFrame } from "../../ui/kit";

async function postThread(threadId: string, action: "reply" | "stop", text?: string): Promise<string | null> {
  try {
    const response = await fetchChitti(`/api/t3/threads/${encodeURIComponent(threadId)}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(text === undefined ? {} : { text }),
    });
    const result = (await response.json()) as { ok: boolean; error?: string };
    return result.ok ? null : (result.error ?? "T3 Code didn't take it.");
  } catch {
    return "Couldn't reach Chitti. Try again.";
  }
}

function StatusDot({ color, live }: { color: string; live: boolean }) {
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = live
      ? withRepeat(withSequence(withTiming(0.4, { duration: 800 }), withTiming(1, { duration: 800 })), -1)
      : 1;
  }, [live, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }, style]} />;
}

export function ThreadCard({ threadId, fallback }: { threadId: string; fallback: string }) {
  const { c } = useTheme();
  const frame = useCardFrame();
  const { state } = useChitti();
  const now = useNow(30_000);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"reply" | "stop" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const thread = state.t3Threads[threadId];
  if (!thread)
    return (
      <T v="meta" color={c.ink3} style={{ alignSelf: "center", textAlign: "center", paddingVertical: 6 }}>
        {fallback}
      </T>
    );
  const view = threadCard(thread, now);
  const dot = { busy: c.blue, need: c.need, done: c.ok, stopped: c.ink3 }[view.tone];
  const act = async (action: "reply" | "stop", body?: string) => {
    if (busy) return;
    feel.commit();
    setBusy(action);
    setError(null);
    const failed = await postThread(threadId, action, body);
    setBusy(null);
    if (failed) setError(failed);
    else {
      feel.success();
      if (action === "reply") {
        setText("");
        setReplying(false);
      }
    }
  };
  return (
    <View
      accessibilityLabel={`T3 thread ${view.title}: ${view.status}`}
      style={{ alignSelf: "flex-start", width: "92%", gap: 8, ...frame }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Code2 size={14} color={c.ink3} strokeWidth={1.75} />
        <T v="cap" color={c.ink3} lines={1} style={{ flexShrink: 1 }}>
          T3 · {view.project}
        </T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginLeft: "auto" }}>
          <StatusDot color={dot} live={view.tone === "busy"} />
          <T v="cap" color={view.tone === "need" ? c.need : c.ink2}>
            {view.status}
          </T>
        </View>
      </View>
      <T v="sub" lines={2}>
        {view.title}
      </T>
      <T>{view.line}</T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10, rowGap: 2 }}>
        <T v="meta" color={c.ink3}>
          {view.meta.join(" · ")}
        </T>
        {view.pr ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => Linking.openURL(view.pr!.url)}
            style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 32 }}
          >
            <GitPullRequest size={13} color={c.ink2} strokeWidth={1.75} />
            <T v="meta" color={c.ink2}>
              {view.pr.label}
            </T>
          </Pressable>
        ) : null}
      </View>
      {replying ? (
        <View style={{ gap: 8 }}>
          <TextInput
            autoFocus
            multiline
            maxLength={12000}
            value={text}
            onChangeText={setText}
            accessibilityLabel={`Reply to ${view.title}`}
            placeholder={`Reply to ${view.title}`}
            placeholderTextColor={c.ink3}
            style={[
              TYPE.body,
              {
                minHeight: 72,
                borderRadius: 14,
                backgroundColor: c.field,
                paddingHorizontal: 14,
                paddingTop: 12,
                color: c.ink,
                textAlignVertical: "top",
              },
            ]}
          />
          <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
            <Button title="Cancel" disabled={busy === "reply"} onPress={() => setReplying(false)} />
            <Button
              primary
              title={busy === "reply" ? "Sending…" : "Send"}
              disabled={!text.trim() || busy === "reply"}
              onPress={() => act("reply", text.trim())}
            />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {view.link ? (
            <Button
              title="Open in T3"
              icon={<ArrowUpRight size={15} color={c.ink2} strokeWidth={1.75} />}
              onPress={() => Linking.openURL(view.link!)}
            />
          ) : null}
          <Button title="Reply" primary={view.tone === "need"} onPress={() => setReplying(true)} />
          {view.canStop ? (
            <Button
              quiet
              title={busy === "stop" ? "Stopping…" : "Stop"}
              disabled={busy === "stop"}
              onPress={() => act("stop")}
            />
          ) : null}
        </View>
      )}
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
    </View>
  );
}

export function ThreadAsk({ title, botName }: { title: string; botName: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4, paddingTop: 6 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.need }} />
      <T v="cap" color={c.ink2} lines={1} style={{ flexShrink: 1 }}>
        {threadAskLabel(title, botName)}
      </T>
    </View>
  );
}
