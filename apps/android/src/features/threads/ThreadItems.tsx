import type { ThreadDetail, ThreadItem } from "@chitti/core/protocol";
import { filesLine, stepsLine } from "@chitti/core/threadView.logic";
import {
  Check,
  ChevronDown,
  CircleAlert,
  FileDiff,
  FileSearch,
  Globe,
  ListChecks,
  PencilLine,
  SquareTerminal,
  Wrench,
} from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { fetchChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Divider, Panel, T, useMessageBody } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { Delta } from "./ThreadFacts";
import { threadPath } from "./threadApi";

const STEP_ICON = {
  command: SquareTerminal,
  tool: Wrench,
  search: FileSearch,
  edit: PencilLine,
  browse: Globe,
  think: Wrench,
  you: Check,
};

const SHOWN_STEP_LINES = 3;
const LONG_CHARS = 420;

export function ThreadNote({ children, bad = false }: { children: ReactNode; bad?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: bad ? "flex-start" : "center", alignItems: "center", gap: 6 }}>
      {bad ? <CircleAlert size={14} color={c.bad} strokeWidth={1.75} /> : null}
      <T v="meta" color={bad ? c.bad : c.ink3} style={{ flexShrink: 1, textAlign: bad ? "left" : "center" }}>
        {children}
      </T>
    </View>
  );
}

export function Item({ item, botName, working }: { item: ThreadItem; botName: string; working: boolean }) {
  const { c } = useTheme();
  switch (item.kind) {
    case "message":
      return item.who === "agent" ? (
        <Markdown text={item.text} color={c.ink} />
      ) : (
        <Said who={item.who} botName={botName} text={item.text} />
      );
    case "steps":
      return (
        <Fold label={stepsLine(item, working)}>
          {item.steps.map((step, index) => {
            const Icon = STEP_ICON[step.kind];
            return (
              <View key={`${index}-${step.title}`} style={{ flexDirection: "row", gap: 8 }}>
                <Icon size={14} color={c.ink3} strokeWidth={1.75} style={{ marginTop: 2 }} />
                <T v="meta" color={c.ink2} lines={SHOWN_STEP_LINES} style={{ flex: 1 }}>
                  {step.title}
                </T>
                {step.failed ? (
                  <T v="meta" color={c.bad}>
                    Failed
                  </T>
                ) : null}
              </View>
            );
          })}
        </Fold>
      );
    case "answered":
      return (
        <View style={{ alignSelf: "flex-end", alignItems: "flex-end", maxWidth: "84%", gap: 2 }}>
          <T v="meta" color={c.ink3} style={{ textAlign: "right" }}>
            {item.asked}
          </T>
          <T v="label" style={{ textAlign: "right" }}>
            {item.answer}
          </T>
        </View>
      );
    case "plan":
      return (
        <Panel style={{ padding: 16, gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <ListChecks size={16} color={c.ink3} strokeWidth={1.75} />
            <T v="label">Plan</T>
          </View>
          <Markdown text={item.text} color={c.ink} />
        </Panel>
      );
    case "notice":
      return <ThreadNote bad={item.bad}>{item.text}</ThreadNote>;
  }
}

function Said({ who, botName, text }: { who: "you" | "bot"; botName: string; text: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const mine = who === "you";
  const body = useMessageBody(mine);
  const long = text.length > LONG_CHARS || text.split("\n").length > 8;
  return (
    <View style={{ alignSelf: "flex-end", alignItems: "flex-end", maxWidth: "84%", gap: 4 }}>
      <T v="cap" color={c.ink3} style={{ paddingHorizontal: 6 }}>
        {mine ? "You" : botName}
      </T>
      <View
        style={[
          { borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
          body,
          long && !open ? { maxHeight: 168, overflow: "hidden" } : null,
        ]}
      >
        <Markdown text={text} color={mine ? c.onMe : c.ink} />
      </View>
      {long ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={8}
          onPress={() => setOpen(!open)}
        >
          <T v="cap" color={c.ink2} style={{ paddingHorizontal: 6 }}>
            {open ? "Show less" : "Show all"}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}

function Fold({ label, lead, children }: { label: string; lead?: string; children: ReactNode }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 8, flexShrink: 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={lead ? `${lead}, ${label}` : label}
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 }}
      >
        {lead ? (
          <T v="meta" color={c.ink2}>
            {lead}
          </T>
        ) : null}
        <T v="meta" color={c.ink3} lines={1} style={{ flexShrink: 1 }}>
          {label}
        </T>
        <ChevronDown
          size={14}
          color={c.ink3}
          strokeWidth={1.75}
          style={open ? { transform: [{ rotate: "180deg" }] } : undefined}
        />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

export function Todo({ todo }: { todo: ThreadDetail["todo"] }) {
  const { c } = useTheme();
  const now = todo.find((t) => t.status === "running") ?? todo.find((t) => t.status === "pending");
  const done = todo.filter((t) => t.status === "completed").length;
  return (
    <Fold lead={`${done} of ${todo.length}`} label={now ? now.text : "All steps done"}>
      {todo.map((step, index) => (
        <View key={`${index}-${step.text}`} style={{ flexDirection: "row", gap: 8 }}>
          {step.status === "completed" ? (
            <Check size={14} color={c.ink3} strokeWidth={1.75} style={{ marginTop: 2 }} />
          ) : (
            <View
              style={{
                width: 14,
                height: 14,
                marginTop: 2,
                borderRadius: 7,
                borderWidth: 1.5,
                borderColor: step.status === "running" ? c.blue : c.line2,
              }}
            />
          )}
          <T v="meta" color={step.status === "running" ? c.ink : c.ink2} style={{ flex: 1 }}>
            {step.text}
          </T>
        </View>
      ))}
    </Fold>
  );
}

export function Files({ threadId, files }: { threadId: string; files: ThreadDetail["files"] }) {
  const { c } = useTheme();
  const [open, setOpen] = useState<string | null>(null);
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return (
    <Panel>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingHorizontal: 14 }}>
        <FileDiff size={16} color={c.ink3} strokeWidth={1.75} />
        <T v="label" lines={1} style={{ flex: 1 }}>
          {filesLine(files)}
        </T>
        <Delta additions={additions} deletions={deletions} />
      </View>
      {files.map((file) => {
        const slash = file.path.lastIndexOf("/") + 1;
        const expanded = open === file.path;
        return (
          <View key={file.path}>
            <Divider />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${file.path}, ${file.change}, ${file.additions} added, ${file.deletions} removed`}
              accessibilityState={{ expanded }}
              android_ripple={{ color: c.line2 }}
              onPress={() => setOpen(expanded ? null : file.path)}
              style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 14 }}
            >
              <View style={{ flex: 1 }}>
                <T v="meta" lines={1}>
                  {file.path.slice(slash)}
                </T>
                {slash ? (
                  <T v="meta" color={c.ink3} lines={1} style={{ fontSize: 12, lineHeight: 16 }}>
                    {file.path.slice(0, slash - 1)}
                  </T>
                ) : null}
              </View>
              {file.change === "changed" ? null : (
                <T v="meta" color={c.ink3}>
                  {file.change}
                </T>
              )}
              <Delta additions={file.additions} deletions={file.deletions} />
              <ChevronDown
                size={14}
                color={c.ink3}
                strokeWidth={1.75}
                style={expanded ? { transform: [{ rotate: "180deg" }] } : undefined}
              />
            </Pressable>
            {expanded ? <Diff threadId={threadId} path={file.path} /> : null}
          </View>
        );
      })}
    </Panel>
  );
}

function Diff({ threadId, path }: { threadId: string; path: string }) {
  const { c } = useTheme();
  const [lines, setLines] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const request = new AbortController();
    fetchChitti(`${threadPath(threadId)}/diff?path=${encodeURIComponent(path)}`, {
      signal: request.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const body = (await response.json()) as { lines?: string[]; error?: string };
        if (body.lines) setLines(body.lines);
        else setProblem(body.error ?? "Couldn't load this file.");
      })
      .catch(() => {
        if (!request.signal.aborted) setProblem("Couldn't load this file.");
      });
    return () => request.abort();
  }, [threadId, path]);
  if (problem || !lines)
    return (
      <View style={{ padding: 12 }}>
        <ThreadNote>{problem ?? "Loading…"}</ThreadNote>
      </View>
    );
  return (
    <ScrollView nestedScrollEnabled style={{ maxHeight: 420, backgroundColor: c.sunken }}>
      <ScrollView horizontal contentContainerStyle={{ minWidth: "100%", paddingVertical: 10 }}>
        <View style={{ minWidth: "100%" }}>
          {lines.map((line, index) => (
            <T
              key={`${index}-${line.slice(0, 12)}`}
              v="meta"
              color={line.startsWith("@@") ? c.ink3 : /^[+-]/.test(line) ? c.ink : c.ink2}
              style={{
                fontFamily: "monospace",
                fontSize: 12,
                paddingHorizontal: 14,
                backgroundColor: line.startsWith("+")
                  ? `${c.good}22`
                  : line.startsWith("-")
                    ? `${c.bad}22`
                    : "transparent",
              }}
            >
              {line || " "}
            </T>
          ))}
        </View>
      </ScrollView>
    </ScrollView>
  );
}
