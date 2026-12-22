import type { SharedSkill } from "@chitti/core/protocol";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useApi } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Panel, Section, T } from "../../ui/kit";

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

export function BotSkills({ botId, chosen }: { botId: string; chosen: string[] }) {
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
    <Section action={action}>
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
