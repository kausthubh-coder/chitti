import { optionLetter } from "@chitti/core/dynamicCard.logic";
import { threadCard } from "@chitti/core/t3Card.logic";
import { router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useFromChitti, useNow } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { ButtonRow, Buttons, CardButton, Choice, Choices, Frame, More, Problem, Quiet } from "../chat/cardParts";
import { ThreadFacts, ThreadStatus } from "./ThreadFacts";
import { useThreadAct } from "./threadApi";

export function ThreadCard({ threadId, fallback }: { threadId: string; fallback: string }) {
  const { c } = useTheme();
  const now = useNow(30_000);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const { busy, error, act } = useThreadAct(threadId);
  const thread = useFromChitti(({ state }) => state.t3Threads[threadId]);
  if (!thread)
    return (
      <T v="meta" color={c.ink3} style={{ alignSelf: "center", textAlign: "center", paddingVertical: 6 }}>
        {fallback}
      </T>
    );
  const view = threadCard(thread, now);
  const { ask } = thread;
  const { next } = view;
  const { stage } = view;
  const mayReply = view.tone !== "need" || stage === "waiting";
  const open = () => router.push({ pathname: "/thread/[bot]/[id]", params: { bot: thread.botId, id: threadId } });
  const send = async () => {
    if (!(await act("reply", { text: text.trim() }))) return;
    setText("");
    setReplying(false);
  };
  const buttons = () => {
    if (replying)
      return (
        <>
          <TextInput
            autoFocus
            multiline
            maxLength={12000}
            value={text}
            onChangeText={setText}
            accessibilityLabel={`Message ${view.title}`}
            placeholder="Message this thread"
            placeholderTextColor={c.ink3}
            cursorColor={c.ink}
            selectionHandleColor={c.ink}
            style={[
              TYPE.body,
              {
                minHeight: 72,
                borderRadius: 14,
                backgroundColor: c.bubble2,
                paddingHorizontal: 14,
                paddingTop: 12,
                color: c.ink,
                textAlignVertical: "top",
              },
            ]}
          />
          <Buttons
            no="Cancel"
            yes="Send"
            busy={busy === "reply"}
            off={!text.trim()}
            onNo={() => setReplying(false)}
            onYes={send}
          />
        </>
      );
    if (stage === "question" && ask?.question && ask.options) {
      const { id, question, options } = ask;
      return (
        <Choices label={question}>
          {options.map((label, i) => (
            <Choice
              key={label}
              role="button"
              mark={optionLetter(i)}
              title={label}
              first={!i}
              off={busy !== null}
              onPress={() => act("answer", { ask: id, answers: { [question]: label } })}
            />
          ))}
        </Choices>
      );
    }
    if (stage === "question") return <Buttons yes="Answer" onYes={open} />;
    if (stage === "approval" && ask) {
      const decide = (decision: "accept" | "decline") => act("answer", { ask: ask.id, decision });
      return (
        <Buttons
          no="Don't allow"
          yes="Allow"
          busy={busy !== null}
          onNo={() => decide("decline")}
          onYes={() => decide("accept")}
        />
      );
    }
    if (next)
      return (
        <Buttons
          no={mayReply ? "Reply" : undefined}
          yes={next.label}
          busy={busy === next.action}
          onNo={() => setReplying(true)}
          onYes={() => act(next.action, {})}
        />
      );
    return mayReply ? (
      <ButtonRow>
        <CardButton title="Reply" onPress={() => setReplying(true)} />
      </ButtonRow>
    ) : null;
  };
  return (
    <Frame label={`Coding thread ${view.title}: ${view.status}`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flexShrink: 1 }}>
          <Quiet small lines={1}>
            {view.place}
          </Quiet>
        </View>
        <ThreadStatus view={view} />
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={open}
        hitSlop={8}
        style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        <T v="sub" lines={2} style={{ flex: 1 }}>
          {view.title}
        </T>
        <ChevronRight size={16} color={c.ink3} strokeWidth={1.75} />
      </Pressable>
      <Quiet lines={4}>{view.line}</Quiet>
      <ThreadFacts view={view} />
      {view.ago ? <Quiet small>{view.ago}</Quiet> : null}
      {buttons()}
      {view.canStop && !replying ? (
        <More off={busy !== null} onPress={() => act("stop", {})}>
          {busy === "stop" ? "Stopping" : "Stop"}
        </More>
      ) : null}
      <Problem error={error} />
    </Frame>
  );
}
