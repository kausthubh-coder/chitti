import { avatarFace } from "@chitti/core/avatar.logic";
import { botMemory } from "@chitti/core/botAccess.logic";
import { botName } from "@chitti/core/bots.logic";
import type { SharedSkill } from "@chitti/core/protocol";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { isWatch, watchStopReason } from "@chitti/core/signals.logic";
import { summarize } from "@chitti/core/state.logic";
import { router, useLocalSearchParams } from "expo-router";
import {
  Bell,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CirclePlay,
  Mail,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  Search,
  Trash2,
  X,
  Zap,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { BotAccess, BotPermissions } from "../../features/bots/BotAccess";
import { BotChat } from "../../features/bots/BotChat";
import { BotCoding } from "../../features/bots/BotCoding";
import { BotVoice } from "../../features/bots/BotVoice";
import { CallHistory } from "../../features/bots/CallHistory";
import { ChromeHistory } from "../../features/bots/ChromeHistory";
import { Models } from "../../features/bots/Models";
import { Sheet } from "../../features/sheet/Sheet";
import { feel } from "../../lib/haptics";
import { getClient, useApi, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Button, Divider, NavRow, Panel, Section, SettingRow, T } from "../../ui/kit";

function MemorySources({ memory }: { memory: ReturnType<typeof botMemory> }) {
  const { status } = useChitti();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = status === "online";
  const save = async (choice: (typeof memory.choices)[number]) => {
    if (!online || busy) return;
    setBusy(true);
    const receipt = await getClient().send(choice.command);
    setBusy(false);
    setError(receipt.ok ? null : receipt.error);
    setSelected(null);
  };
  const toggle = () => {
    setOpen(!open);
    setSelected(null);
    setError(null);
  };
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T v="meta">{memory.readers}</T>
      {memory.choices.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={toggle}
          style={{ flexDirection: "row", alignItems: "center", minHeight: 52, gap: 8 }}
        >
          <View style={{ flex: 1 }}>
            <T v="label">Memory sources</T>
            <T v="meta" color={c.ink2}>
              {memory.sources}
            </T>
          </View>
          <ChevronRight size={17} color={c.ink3} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
        </Pressable>
      ) : (
        <T v="meta">{memory.sources}</T>
      )}
      {open
        ? memory.choices.map((choice) => {
            const active = choice.key === selected;
            return (
              <View key={choice.id} style={{ borderTopWidth: 1, borderColor: c.line }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: active, disabled: busy }}
                  disabled={busy}
                  style={{ flexDirection: "row", alignItems: "center", minHeight: 48, gap: 8 }}
                  onPress={() => {
                    setError(null);
                    setSelected(active ? null : choice.key);
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <T v="label">{choice.name}</T>
                  </View>
                  <T v="meta" color={c.ink2}>
                    {choice.on ? "Reading" : "Off"}
                  </T>
                  <ChevronRight
                    size={17}
                    color={c.ink3}
                    style={{ transform: [{ rotate: active ? "90deg" : "0deg" }] }}
                  />
                </Pressable>
                {active ? (
                  <View style={{ gap: 10, padding: 14, borderRadius: 16, backgroundColor: c.bubble }}>
                    <T v="meta">{choice.impact}</T>
                    {online ? (
                      <Button title={choice.action} primary={!choice.on} disabled={busy} onPress={() => save(choice)} />
                    ) : (
                      <T v="meta" color={c.need}>
                        Reconnect to change access.
                      </T>
                    )}
                    <Button title="Cancel" quiet disabled={busy} onPress={() => setSelected(null)} />
                  </View>
                ) : null}
              </View>
            );
          })
        : null}
      {error ? (
        <View accessibilityLiveRegion="polite">
          <T color={c.need}>{error}</T>
        </View>
      ) : null}
    </View>
  );
}

function BotMemory({ botId, name }: { botId: string; name: string }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const [fact, setFact] = useState("");
  const [error, setError] = useState<string | null>(null);
  const s = state.bots[botId];
  if (!s) return null;
  const memory = botMemory(state, s.bot);
  return (
    <Section title="Memory">
      <Panel>
        <NavRow
          icon={<Brain size={18} color={c.ink2} strokeWidth={1.75} />}
          title={`What ${name} remembers`}
          line={memory.summary}
          expanded={open}
          onPress={() => setOpen(!open)}
        />
        {open ? (
          <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 14 }}>
            <MemorySources memory={memory} />
            <TextInput
              value={fact}
              accessibilityLabel="New fact"
              maxLength={500}
              placeholder={`Tell ${name} something`}
              onChangeText={setFact}
              placeholderTextColor={c.ink3}
              style={[
                TYPE.body,
                { minHeight: 48, borderRadius: 14, backgroundColor: c.field, paddingHorizontal: 14, color: c.ink },
              ]}
            />
            {fact.trim() ? (
              <Button
                title="Add fact"
                primary
                onPress={async () => {
                  const result = await getClient().send({ type: "fact.add", scope: botId, text: fact.trim() });
                  if (result.ok) setFact("");
                  setError(result.ok ? null : result.error);
                }}
              />
            ) : null}
            {error ? <T color={c.need}>{error}</T> : null}
            {memory.own.map((f) => (
              <View
                key={f.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingTop: 8,
                  borderTopWidth: 1,
                  borderColor: c.line,
                }}
              >
                <View style={{ flex: 1 }}>
                  <T>{f.text}</T>
                  <T v="meta" color={c.ink2}>
                    {f.workLog ? "Work log" : f.source} · {new Date(f.workLog?.at ?? f.at).toLocaleDateString()}
                  </T>
                </View>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={`Pin ${f.text}`}
                  accessibilityState={{ checked: f.pinned }}
                  style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
                  onPress={async () => {
                    const result = await getClient().send({
                      type: "fact.update",
                      factId: f.id,
                      patch: { pinned: !f.pinned },
                    });
                    setError(result.ok ? null : result.error);
                  }}
                >
                  <Pin size={18} color={c.ink} fill={f.pinned ? c.ink : "none"} />
                </Pressable>
              </View>
            ))}
            <Button title="Manage all memory" quiet onPress={() => router.replace("/memory")} />
          </View>
        ) : null}
      </Panel>
    </Section>
  );
}

function Instructions({ botId, saved }: { botId: string; saved: string }) {
  const { c } = useTheme();
  const [instructions, setInstructions] = useState(saved);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <Section title="Instructions">
      <TextInput
        value={instructions}
        onChangeText={(v) => {
          setInstructions(v);
          setMessage(null);
        }}
        multiline
        maxLength={12000}
        accessibilityLabel="Instructions"
        placeholder="How this bot should work, what to check, and when to ask you."
        placeholderTextColor={c.ink3}
        style={[
          TYPE.body,
          {
            minHeight: 120,
            borderRadius: 16,
            backgroundColor: c.card,
            paddingHorizontal: 16,
            paddingVertical: 12,
            color: c.ink,
            textAlignVertical: "top",
          },
        ]}
      />
      {instructions !== saved ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            primary
            title="Save instructions"
            onPress={async () => {
              const result = await getClient().send({ type: "bot.update", botId, patch: { instructions } });
              setMessage(result.ok ? "Saved. It uses them from its next message." : result.error);
            }}
          />
          <Button
            title="Cancel"
            onPress={() => {
              setInstructions(saved);
              setMessage(null);
            }}
          />
        </View>
      ) : null}
      {message ? (
        <View style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.ink2}>
            {message}
          </T>
        </View>
      ) : null}
    </Section>
  );
}

function BotRoutines({ botId }: { botId: string }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const s = state.bots[botId];
  const routines = Object.values(state.routines).filter((r) => r.botId === botId);
  return (
    <Section title="Routines">
      {routines.length ? (
        <Panel>
          {routines.map((r, i) => {
            const why = r.enabled ? watchStopReason(state, s?.bot.apps ?? [], r.schedule) : null;
            return (
              <View key={r.id}>
                {i ? <Divider /> : null}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    minHeight: 56,
                    paddingLeft: 16,
                    paddingRight: 6,
                    paddingVertical: 6,
                  }}
                >
                  {r.schedule.kind === "gmail" ? (
                    <Mail size={18} color={c.ink2} strokeWidth={1.75} />
                  ) : r.schedule.kind === "phone.notification" ? (
                    <Bell size={18} color={c.ink2} strokeWidth={1.75} />
                  ) : (
                    <Zap size={18} color={c.ink2} strokeWidth={1.75} />
                  )}
                  <View style={{ flex: 1 }}>
                    <T v="label" color={r.enabled ? c.ink : c.ink3}>
                      {r.title}
                    </T>
                    <T v="meta" color={c.ink3}>
                      {r.enabled ? "" : "Paused · "}
                      {describeTrigger(r.schedule)}
                    </T>
                    {why ? (
                      <Pressable
                        accessibilityRole="link"
                        onPress={() => router.replace(why.app === "gmail" ? "/connections" : "/phone")}
                        hitSlop={6}
                      >
                        <T v="meta" color={c.need} style={{ textDecorationLine: "underline" }}>
                          {why.text}
                        </T>
                      </Pressable>
                    ) : null}
                  </View>
                  {r.schedule.kind === "webhook" || isWatch(r.schedule) ? null : (
                    <Pressable
                      accessibilityLabel={`Run ${r.title} now`}
                      hitSlop={8}
                      onPress={() => getClient().send({ type: "routine.run", routineId: r.id })}
                      style={{ padding: 10 }}
                    >
                      <Play size={17} color={c.ink3} strokeWidth={1.75} />
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityLabel={r.enabled ? `Pause ${r.title}` : `Resume ${r.title}`}
                    hitSlop={8}
                    onPress={() =>
                      getClient().send({ type: "routine.update", routineId: r.id, patch: { enabled: !r.enabled } })
                    }
                    style={{ padding: 10 }}
                  >
                    {r.enabled ? (
                      <Pause size={17} color={c.ink3} strokeWidth={1.75} />
                    ) : (
                      <CirclePlay size={17} color={c.ink3} strokeWidth={1.75} />
                    )}
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Delete ${r.title}`}
                    hitSlop={8}
                    onPress={() => getClient().send({ type: "routine.remove", routineId: r.id })}
                    style={{ padding: 10 }}
                  >
                    <Trash2 size={17} color={c.ink3} strokeWidth={1.75} />
                  </Pressable>
                </View>
              </View>
            );
          })}
        </Panel>
      ) : (
        <View style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.ink3}>
            None yet. Ask in chat: "every morning at 7…"
          </T>
        </View>
      )}
    </Section>
  );
}

function DeleteBot({ botId, name }: { botId: string; name: string }) {
  const { c } = useTheme();
  const [confirming, setConfirming] = useState(false);
  return (
    <Panel>
      {confirming ? (
        <SettingRow title={`Delete ${name}?`} line="Its chat, folder and memory go too. This can't be undone" stack>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Button small quiet title="Keep it" onPress={() => setConfirming(false)} />
            <Button
              small
              primary
              title="Delete"
              accessibilityLabel={`Delete ${name} and its chat`}
              onPress={async () => {
                feel.warn();
                const r = await getClient().send({ type: "bot.delete", botId });
                if (r.ok) router.replace("/bots");
              }}
            />
          </View>
        </SettingRow>
      ) : (
        <Pressable
          onPress={() => setConfirming(true)}
          accessibilityRole="button"
          android_ripple={{ color: c.line2 }}
          style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16 }}
        >
          <Trash2 size={18} color={c.bad} strokeWidth={1.75} />
          <T v="label" color={c.bad}>
            Delete bot
          </T>
        </Pressable>
      )}
    </Panel>
  );
}

export default function Details() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { state } = useChitti();
  const s = state.bots[id];
  const [name, setName] = useState(s?.bot.name ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const [about, setAbout] = useState(s?.bot.about ?? "");
  const [editing, setEditing] = useState(false);
  if (!s) return null;
  const summary = summarize(s);
  const shownName = botName(s.bot);
  const edit = () => {
    setName(s.bot.name ?? "");
    setAbout(s.bot.about);
    setNameError(null);
    setEditing(true);
  };
  const saveProfile = async () => {
    const patch = {
      ...(name.trim() !== (s.bot.name ?? "") ? { name: name.trim() } : {}),
      ...(about.trim() !== s.bot.about ? { about: about.trim() } : {}),
    };
    if (!Object.keys(patch).length) return setEditing(false);
    const result = await getClient().send({ type: "bot.update", botId: id, patch });
    if (!result.ok) return setNameError(result.error);
    feel.commit();
    setEditing(false);
  };
  const field = {
    borderRadius: 16,
    backgroundColor: c.card,
    paddingHorizontal: 16,
    color: c.ink,
  };
  return (
    <Sheet grouped>
      <View style={{ gap: 28 }}>
        <View style={{ alignItems: "center", gap: 8 }}>
          <Avatar bot={s.bot} face={avatarFace(s, summary)} size={64} ring={c.field} />
          <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 40 }}>
            <T v="title" style={{ textAlign: "center", flexShrink: 1 }}>
              {shownName}
            </T>
            <Pressable
              accessibilityLabel={`Rename ${shownName}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: editing }}
              onPress={editing ? () => setEditing(false) : edit}
              style={{ height: 40, width: 40, alignItems: "center", justifyContent: "center" }}
            >
              <Pencil size={16} color={c.ink3} />
            </Pressable>
          </View>
          {summary.line ? (
            <T v="meta" color={c.ink2} style={{ textAlign: "center" }}>
              {summary.line}
            </T>
          ) : null}
          {editing ? (
            <View style={{ gap: 8, alignSelf: "stretch", marginTop: 6 }}>
              <T v="cap" color={c.ink2} style={{ paddingHorizontal: 4 }}>
                Name
              </T>
              <TextInput
                value={name}
                onChangeText={(v) => {
                  setName(v);
                  setNameError(null);
                }}
                returnKeyType="done"
                maxLength={40}
                placeholder={id}
                placeholderTextColor={c.ink3}
                accessibilityLabel="Name"
                style={[TYPE.body, field, { minHeight: 48 }]}
              />
              <T v="meta" color={nameError ? c.need : c.ink3} style={{ paddingHorizontal: 4 }}>
                {nameError ?? `Clear it to go back to ${id}.`}
              </T>
              <T v="cap" color={c.ink2} style={{ paddingHorizontal: 4 }}>
                What it's for
              </T>
              <TextInput
                value={about}
                onChangeText={setAbout}
                maxLength={400}
                multiline
                placeholder="What this bot is for"
                placeholderTextColor={c.ink3}
                style={[TYPE.body, field, { minHeight: 72, paddingVertical: 12, textAlignVertical: "top" }]}
                accessibilityLabel="What it's for"
              />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                <Button primary title="Save" onPress={saveProfile} />
                <Button title="Cancel" onPress={() => setEditing(false)} />
              </View>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={s.bot.about ? `What it's for: ${s.bot.about}. Edit` : "Add what it's for"}
              onPress={edit}
              style={{
                alignSelf: "stretch",
                marginTop: 6,
                paddingHorizontal: 16,
                paddingVertical: 12,
                borderRadius: 16,
                backgroundColor: c.card,
              }}
            >
              <T color={s.bot.about ? c.ink : c.ink3}>{s.bot.about || "Add what it's for"}</T>
            </Pressable>
          )}
        </View>
        <BotChat key={`chat:${id}:${s.createdSeq}`} target={s} />
        <BotAccess bot={s.bot} />
        <BotCoding key={`coding-${id}-${s.createdSeq}`} bot={s.bot} />
        <BotPermissions bot={s.bot} />
        <Instructions key={`${id}-${s.bot.instructions ?? ""}`} botId={id} saved={s.bot.instructions ?? ""} />
        <BotVoice key={`voice-${id}-${s.createdSeq}`} bot={s.bot} />
        <CallHistory key={`calls-${id}-${s.createdSeq}`} botId={id} createdSeq={s.createdSeq} />
        <BotMemory botId={id} name={shownName} />
        <BotSkills botId={s.bot.id} chosen={s.bot.skills} />
        <BotRoutines botId={id} />
        <Section title="Advanced">
          <Panel>
            <Models key={`models-${id}`} bot={s.bot} />
            <Divider />
            <ChromeHistory key={`chrome-${id}`} botId={id} />
          </Panel>
        </Section>
        <DeleteBot botId={id} name={shownName} />
      </View>
    </Sheet>
  );
}

function SkillTile({ on = false }: { on?: boolean }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        width: 36,
        height: 36,
        borderRadius: 12,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: on ? c.ink : c.bubble,
      }}
    >
      <Text style={{ fontFamily: "monospace", fontWeight: "700", fontSize: 17, color: on ? c.onInk : c.ink2 }}>/</Text>
    </View>
  );
}

function SkillTag({ children }: { children: string }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        height: 24,
        paddingHorizontal: 9,
        borderRadius: 12,
        justifyContent: "center",
        backgroundColor: c.bubble,
      }}
    >
      <T v="cap" color={c.ink2} style={{ fontSize: 12, lineHeight: 16 }}>
        {children}
      </T>
    </View>
  );
}

function ChosenSkill({ skill, onRemove }: { skill: SharedSkill; onRemove: () => void }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const bundled = skill.bundledSkills.length;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 10 }}>
      <SkillTile />
      <View style={{ flex: 1, gap: 2 }}>
        <T v="label" style={{ fontSize: 15, lineHeight: 21 }}>
          {skill.name}
        </T>
        {skill.description ? (
          <T v="meta" color={c.ink3}>
            {skill.description}
          </T>
        ) : null}
        {skill.typedOnly || bundled ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
            {skill.typedOnly ? <SkillTag>{`Runs when you type /${skill.name}`}</SkillTag> : null}
            {bundled ? (
              <Pressable
                onPress={() => setOpen(!open)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                hitSlop={8}
                style={{
                  height: 24,
                  paddingLeft: 9,
                  paddingRight: 6,
                  borderRadius: 12,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                  backgroundColor: c.bubble,
                }}
              >
                <T v="cap" color={c.ink2} style={{ fontSize: 12, lineHeight: 16 }}>
                  Comes with {bundled} skills
                </T>
                <ChevronDown size={14} color={c.ink2} style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {open ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 8 }}>
            {skill.bundledSkills.map((name) => (
              <View
                key={name}
                style={{
                  height: 24,
                  paddingHorizontal: 8,
                  borderRadius: 12,
                  justifyContent: "center",
                  backgroundColor: c.bubble,
                }}
              >
                <T v="meta" color={c.ink2} style={{ fontSize: 12, lineHeight: 16 }}>
                  {name}
                </T>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <Pressable
        onPress={onRemove}
        accessibilityRole="button"
        accessibilityLabel={`Remove ${skill.name}`}
        hitSlop={6}
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: "center",
          justifyContent: "center",
          marginRight: -6,
        }}
      >
        <X size={17} color={c.ink3} strokeWidth={1.75} />
      </Pressable>
    </View>
  );
}

function SkillPicker({
  all,
  chosen,
  onToggle,
}: {
  all: SharedSkill[];
  chosen: string[];
  onToggle: (name: string) => void;
}) {
  const { c } = useTheme();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const byName = all.filter((s) => s.name.toLowerCase().includes(q));
  const shown = q
    ? [...byName, ...all.filter((s) => !byName.includes(s) && s.description.toLowerCase().includes(q))]
    : all;
  return (
    <View style={{ gap: 4 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          height: 44,
          paddingHorizontal: 14,
          borderRadius: 22,
          backgroundColor: c.bubble,
        }}
      >
        <Search size={17} color={c.ink3} strokeWidth={1.75} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={`Search ${all.length} skills`}
          placeholderTextColor={c.ink3}
          accessibilityLabel="Search skills"
          autoCorrect={false}
          autoCapitalize="none"
          style={[TYPE.body, { flex: 1, color: c.ink, paddingVertical: 0 }]}
        />
      </View>
      {shown.map((skill) => {
        const on = chosen.includes(skill.name);
        return (
          <Pressable
            key={skill.name}
            onPress={() => {
              feel.toggle();
              onToggle(skill.name);
            }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityHint={skill.description}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              minHeight: 60,
              paddingVertical: 8,
              paddingHorizontal: 8,
              marginHorizontal: -8,
              borderRadius: 14,
              backgroundColor: pressed ? c.select : "transparent",
            })}
          >
            <SkillTile on={on} />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <T v="label" style={{ fontSize: 15, lineHeight: 21 }}>
                  {skill.name}
                </T>
                {skill.typedOnly ? <SkillTag>Type to run</SkillTag> : null}
                {skill.bundledSkills.length ? <SkillTag>{`+${skill.bundledSkills.length}`}</SkillTag> : null}
              </View>
              {skill.description ? (
                <T v="meta" color={c.ink3} lines={2}>
                  {skill.description}
                </T>
              ) : null}
            </View>
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: on ? c.ink : "transparent",
                borderWidth: on ? 0 : 1.5,
                borderColor: c.line2,
              }}
            >
              {on ? <Check size={14} color={c.onInk} strokeWidth={3} /> : null}
            </View>
          </Pressable>
        );
      })}
      {!shown.length ? (
        <T v="meta" color={c.ink3} style={{ paddingVertical: 8 }}>
          No skill matches “{query}”.
        </T>
      ) : null}
    </View>
  );
}

function BotSkills({ botId, chosen }: { botId: string; chosen: string[] }) {
  const { c } = useTheme();
  const [picking, setPicking] = useState(false);
  const all = useApi<SharedSkill[]>("/api/skills", 300_000);
  const toggle = (name: string) =>
    getClient().send({
      type: "bot.update",
      botId,
      patch: { skills: chosen.includes(name) ? chosen.filter((n) => n !== name) : [...chosen, name] },
    });
  const mine = (all ?? []).filter((skill) => chosen.includes(skill.name));
  const action = all?.length ? (
    picking ? (
      <Pressable
        onPress={() => setPicking(false)}
        accessibilityRole="button"
        accessibilityLabel="Done choosing skills"
        style={{
          height: 34,
          paddingHorizontal: 16,
          borderRadius: 17,
          justifyContent: "center",
          backgroundColor: c.ink,
        }}
      >
        <T v="cap" color={c.onInk}>
          Done
        </T>
      </Pressable>
    ) : (
      <Pressable
        onPress={() => setPicking(true)}
        accessibilityRole="button"
        accessibilityLabel="Add skills"
        hitSlop={6}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: "center",
          justifyContent: "center",
          marginRight: -8,
        }}
      >
        <Plus size={20} color={c.ink3} strokeWidth={1.75} />
      </Pressable>
    )
  ) : null;
  return (
    <Section title="Skills" action={action}>
      <View style={{ paddingHorizontal: 4 }}>
        <T v="meta" color={c.ink3}>
          Adding a skill leaves app permissions unchanged.
        </T>
      </View>
      {picking && all ? (
        <SkillPicker all={all} chosen={chosen} onToggle={toggle} />
      ) : !all ? (
        <T v="meta" color={c.ink3}>
          Loading…
        </T>
      ) : mine.length ? (
        <>
          <Panel style={{ paddingHorizontal: 16 }}>
            {mine.map((skill, i) => (
              <View key={skill.name} style={i ? { borderTopWidth: 1, borderTopColor: c.line } : undefined}>
                <ChosenSkill skill={skill} onRemove={() => toggle(skill.name)} />
              </View>
            ))}
          </Panel>
          <View style={{ paddingHorizontal: 4 }}>
            <T v="meta" color={c.ink3}>
              Type / in chat to run one.
            </T>
          </View>
        </>
      ) : all.length ? (
        <Panel>
          <Pressable
            onPress={() => setPicking(true)}
            accessibilityRole="button"
            android_ripple={{ color: c.line2 }}
            style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16 }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.field,
              }}
            >
              <Plus size={17} color={c.ink3} strokeWidth={1.75} />
            </View>
            <View style={{ flex: 1, paddingVertical: 10 }}>
              <T v="label">Add skills</T>
              <T v="meta" color={c.ink3}>
                Pick from {all.length} in your library. Type / in chat to run one.
              </T>
            </View>
          </Pressable>
        </Panel>
      ) : (
        <T v="meta" color={c.ink3}>
          No skills on this Mac.
        </T>
      )}
    </Section>
  );
}
