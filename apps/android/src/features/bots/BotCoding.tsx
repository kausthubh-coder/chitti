import {
  botThreads,
  CODING_MODES,
  codingAccessOf,
  codingCommand,
  codingSwitch,
  projectsLabel,
  toggleProject,
} from "@chitti/core/coding.logic";
import type { Bot, CodingAccess } from "@chitti/core/protocol";
import { threadCard } from "@chitti/core/t3Card.logic";
import { router } from "expo-router";
import { Check, Code2, FolderGit2, Hand, Play, ShieldCheck } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { feel } from "../../lib/haptics";
import { fetchChitti, useApiResult, useChitti, useNow } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { GlassSegments } from "../../ui/GlassSegments";
import { Button, Divider, NavRow, Panel, Section, SettingRow, T } from "../../ui/kit";
import { useSave } from "./BotAccess";

const RECENT = 4;

const openThread = (bot: string, id: string) => router.push({ pathname: "/thread/[bot]/[id]", params: { bot, id } });

export function BotCoding({ bot }: { bot: Bot }) {
  const { state } = useChitti();
  const { c } = useTheme();
  const now = useNow(30_000);
  const { online, busy, error, save } = useSave();
  const [open, setOpen] = useState<"mode" | "projects" | "start" | null>(null);
  const { on, hint, command } = codingSwitch(state, bot);
  const access = codingAccessOf(bot);
  const pick = (coding: CodingAccess) => save(codingCommand(bot.id, coding));
  const mode = CODING_MODES.find((m) => m.value === access.mode)!;
  const toggle = (section: "mode" | "projects" | "start") => setOpen(open === section ? null : section);
  const icon = { size: 18, color: c.ink2, strokeWidth: 1.75 };
  const disabled = busy || !online;
  return (
    <Section title="Coding">
      <Panel>
        <SettingRow icon={<Code2 {...icon} />} title="Coding work" line={hint}>
          <GlassSegments
            value={on ? "on" : "off"}
            segments={[
              { value: "on", label: "On", a11y: "Coding work: On" },
              { value: "off", label: "Off", a11y: "Coding work: Off" },
            ]}
            onPick={(value) => {
              if ((value === "on") !== on) void save(command);
            }}
          />
        </SettingRow>
        {on ? (
          <>
            <Divider />
            <SettingRow
              icon={<Hand {...icon} />}
              title="Starting work"
              line={access.unasked ? "Starts without asking you" : "Shows you a card before it starts"}
            >
              <GlassSegments
                value={access.unasked ? "allow" : "ask"}
                segments={[
                  { value: "ask", label: "Ask", a11y: "Starting work: Ask" },
                  { value: "allow", label: "Allow", a11y: "Starting work: Allow" },
                ]}
                onPick={(value) => {
                  if ((value === "allow") !== access.unasked) void pick({ ...access, unasked: value === "allow" });
                }}
              />
            </SettingRow>
            <Divider />
            <NavRow
              icon={<ShieldCheck {...icon} />}
              title="Thread permissions"
              value={mode.label}
              expanded={open === "mode"}
              onPress={() => toggle("mode")}
            />
            {open === "mode" ? (
              <Choices>
                {CODING_MODES.map((m) => (
                  <Choice
                    key={m.value}
                    title={m.label}
                    line={m.detail}
                    on={m.value === access.mode}
                    role="radio"
                    disabled={disabled}
                    onPress={() => pick({ ...access, mode: m.value })}
                  />
                ))}
                <T v="meta" color={c.ink3}>
                  Applies to new threads.
                </T>
              </Choices>
            ) : null}
            <Divider />
            <NavRow
              icon={<FolderGit2 {...icon} />}
              title="Projects"
              value={projectsLabel(access)}
              expanded={open === "projects"}
              onPress={() => toggle("projects")}
            />
            {open === "projects" ? <Projects access={access} disabled={disabled} onPick={pick} /> : null}
            <Divider />
            <NavRow
              icon={<Play {...icon} />}
              title="Start a thread yourself"
              expanded={open === "start"}
              onPress={() => toggle("start")}
            />
            {open === "start" ? <StartWork bot={bot} access={access} /> : null}
          </>
        ) : null}
        {botThreads(state, bot.id)
          .slice(0, RECENT)
          .map((thread) => {
            const view = threadCard(thread, now);
            return (
              <View key={thread.id}>
                <Divider />
                <NavRow
                  title={view.title}
                  line={`${view.project} · ${view.status}`}
                  onPress={() => openThread(bot.id, thread.id)}
                />
              </View>
            );
          })}
      </Panel>
      <View style={{ gap: 4, paddingHorizontal: 4 }}>
        {on ? (
          <T v="meta" color={c.ink3}>
            Merging always asks you first. It can only see threads it started.
          </T>
        ) : null}
        {error ? (
          <View accessibilityLiveRegion="polite">
            <T v="meta" color={c.need}>
              {error}
            </T>
          </View>
        ) : null}
      </View>
    </Section>
  );
}

function Choices({ children }: { children: ReactNode }) {
  return <View style={{ gap: 6, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 14 }}>{children}</View>;
}

function Choice({
  title,
  line,
  on,
  role,
  disabled = false,
  onPress,
}: {
  title: string;
  line?: string;
  on: boolean;
  role: "radio" | "checkbox";
  disabled?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, opacity: disabled ? 0.6 : 1 }}
    >
      <View style={{ flex: 1 }}>
        <T v="label" lines={1}>
          {title}
        </T>
        {line ? (
          <T v="meta" color={c.ink3}>
            {line}
          </T>
        ) : null}
      </View>
      {on ? <Check size={18} color={c.ink} strokeWidth={1.75} /> : null}
    </Pressable>
  );
}

const useProjects = () => {
  const { data, failed, loading, retry } = useApiResult<{ projects: string[] }>("/api/t3/projects", 0);
  return { projects: data?.projects ?? [], failed: failed || (!loading && !data), loading, retry };
};

function Projects({
  access,
  disabled,
  onPick,
}: {
  access: CodingAccess;
  disabled: boolean;
  onPick: (next: CodingAccess) => void;
}) {
  const { projects, failed, loading, retry } = useProjects();
  const known = [...new Set([...projects, ...(access.projects ?? [])])].sort();
  const all = access.projects === null;
  return (
    <Choices>
      {failed ? <Button title="Couldn't load projects. Try again" onPress={retry} /> : null}
      {loading && !projects.length ? <T v="meta">Loading projects…</T> : null}
      <Choice
        title="All projects, including new ones"
        on={all}
        role="checkbox"
        disabled={disabled}
        onPress={() => onPick({ ...access, projects: all ? [] : null })}
      />
      {known.map((project) => (
        <Choice
          key={project}
          title={project}
          on={all || !!access.projects?.includes(project)}
          role="checkbox"
          disabled={disabled}
          onPress={() => onPick(toggleProject(access, project, known))}
        />
      ))}
    </Choices>
  );
}

function StartWork({ bot, access }: { bot: Bot; access: CodingAccess }) {
  const { c } = useTheme();
  const { projects, failed } = useProjects();
  const offered = access.projects ?? projects;
  const [picked, setPicked] = useState<string | null>(null);
  const project = picked ?? offered[0];
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetchChitti("/api/t3/threads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ botId: bot.id, project, text }),
      });
      const result = (await response.json()) as { threadId?: string; error?: string };
      if (result.threadId) {
        feel.success();
        openThread(bot.id, result.threadId);
      } else setError(result.error ?? "T3 Code didn't start it.");
    } catch {
      setError("Couldn't reach Chitti. Try again.");
    }
    setBusy(false);
  };
  return (
    <Choices>
      {offered.map((name) => (
        <Choice key={name} title={name} on={name === project} role="radio" onPress={() => setPicked(name)} />
      ))}
      <TextInput
        multiline
        maxLength={12000}
        value={text}
        onChangeText={setText}
        accessibilityLabel="What to do"
        placeholder="The goal, and how to tell it's done"
        placeholderTextColor={c.ink3}
        style={[
          TYPE.body,
          {
            minHeight: 96,
            borderRadius: 14,
            backgroundColor: c.field,
            paddingHorizontal: 14,
            paddingTop: 12,
            color: c.ink,
            textAlignVertical: "top",
          },
        ]}
      />
      {error || failed ? (
        <T v="meta" color={c.need}>
          {error ?? "Couldn't load projects."}
        </T>
      ) : null}
      <Button
        primary
        title={busy ? "Starting…" : "Start"}
        disabled={busy || !project || text.trim().length < 10}
        onPress={start}
      />
    </Choices>
  );
}
