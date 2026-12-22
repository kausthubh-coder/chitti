import { threadAskLabel, threadCard } from "@chitti/core/t3Card.logic";
import { router } from "expo-router";
import { ChevronRight, Code2 } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useChitti, useNow } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, T, useCardFrame } from "../../ui/kit";
import { ThreadFacts, ThreadStatus } from "./ThreadFacts";
import { useThreadAct } from "./threadApi";

export function ThreadCard({ threadId, fallback }: { threadId: string; fallback: string }) {
  const { c } = useTheme();
  const frame = useCardFrame();
  const { state } = useChitti();
  const now = useNow(30_000);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const { busy, error, act } = useThreadAct(threadId);
  const thread = state.t3Threads[threadId];
  if (!thread)
    return (
      <T v="meta" color={c.ink3} style={{ alignSelf: "center", textAlign: "center", paddingVertical: 6 }}>
        {fallback}
      </T>
    );
  const view = threadCard(thread, now);
  const { ask } = thread;
  const { next } = view;
  const answers = view.stage === "question" && ask?.question && ask.options ? ask.options : null;
  const open = () => router.push({ pathname: "/thread/[bot]/[id]", params: { bot: thread.botId, id: threadId } });
  const send = async () => {
    if (!(await act("reply", { text: text.trim() }))) return;
    setText("");
    setReplying(false);
  };
  return (
    <View style={{ alignSelf: "flex-start", width: "92%", gap: 8, ...frame }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Coding thread ${view.title}: ${view.status}. ${view.line}`}
        onPress={open}
        style={{ gap: 8 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Code2 size={14} color={c.ink3} strokeWidth={1.75} />
          <T v="cap" color={c.ink3} lines={1} style={{ flex: 1 }}>
            Coding in {view.project}
          </T>
          <ThreadStatus view={view} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <T v="sub" lines={2} style={{ flex: 1 }}>
            {view.title}
          </T>
          <ChevronRight size={16} color={c.ink3} strokeWidth={1.75} />
        </View>
        <T lines={4}>{view.line}</T>
      </Pressable>
      <ThreadFacts view={view} />
      <T v="meta" color={c.ink3} lines={1}>
        {view.meta.join(" · ")}
      </T>
      {replying ? (
        <View style={{ gap: 8 }}>
          <TextInput
            autoFocus
            multiline
            maxLength={12000}
            value={text}
            onChangeText={setText}
            accessibilityLabel={`Message ${view.title}`}
            placeholder="Message this thread"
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
              onPress={send}
            />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {answers?.map((label) => (
            <Button
              key={label}
              title={label}
              disabled={busy !== null}
              onPress={() => act("answer", { ask: ask!.id, answers: { [ask!.question!]: label } })}
            />
          ))}
          {view.stage === "question" && !answers ? <Button primary title="Answer" onPress={open} /> : null}
          {view.stage === "approval" && ask ? (
            <>
              <Button
                primary
                title="Allow"
                disabled={busy !== null}
                onPress={() => act("answer", { ask: ask.id, decision: "accept" })}
              />
              <Button
                title="Don't allow"
                disabled={busy !== null}
                onPress={() => act("answer", { ask: ask.id, decision: "decline" })}
              />
            </>
          ) : null}
          {next ? (
            <Button primary title={next.label} disabled={busy !== null} onPress={() => act(next.action, {})} />
          ) : null}
          {view.tone === "need" && view.stage !== "waiting" ? null : (
            <Button title="Reply" onPress={() => setReplying(true)} />
          )}
          {view.canStop ? (
            <Button
              quiet
              title={busy === "stop" ? "Stopping…" : "Stop"}
              disabled={busy !== null}
              onPress={() => act("stop", {})}
            />
          ) : null}
        </View>
      )}
      {error ? (
        <View accessibilityLiveRegion="polite">
          <T v="meta" color={c.need}>
            {error}
          </T>
        </View>
      ) : null}
    </View>
  );
}

export function AskedBy({ title, botName }: { title: string; botName: string }) {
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
