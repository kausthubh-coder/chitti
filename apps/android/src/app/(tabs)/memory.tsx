import { botName } from "@chitti/core/bots.logic";
import { importPreview, latestImportDraft, untilLabel } from "@chitti/core/memory.logic";
import { type Fact, TEAM } from "@chitti/core/protocol";
import { router } from "expo-router";
import { ChevronRight, Download, MoreHorizontal } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { getClient, useChitti, useNow } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, Divider, Section, T } from "../../ui/kit";
import { Page } from "../../ui/Page";

const WEEK = 7 * 86_400_000;

export default function Memory() {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow();
  const [scope, setScope] = useState(TEAM);
  const [adding, setAdding] = useState("");
  const [actions, setActions] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [destination, setDestination] = useState(TEAM);
  const [error, setError] = useState<string | null>(null);
  const facts = Object.values(state.facts);
  const waiting = latestImportDraft(state, now);
  const waitingCount = waiting ? importPreview(state, waiting).saving : 0;
  const shown = facts
    .filter((f) => f.scope === scope)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);
  const color = scope === TEAM ? c.ink3 : c[state.bots[scope]?.bot.color ?? "blue"];
  const date = (f: Fact) =>
    now - f.at < 86_400_000 ? "today" : new Date(f.at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <Page title="Memory" tab>
      <View style={{ flexDirection: "row", gap: 20, flexWrap: "wrap" }}>
        <T color={c.ink3} style={{ fontSize: 15 }}>
          <T style={{ fontSize: 15 }}>{facts.length}</T> facts
        </T>
        <T color={c.ink3} style={{ fontSize: 15 }}>
          <T style={{ fontSize: 15 }}>{facts.filter((f) => now - f.at < WEEK).length}</T> new this week
        </T>
        <T color={c.ink3} style={{ fontSize: 15 }}>
          tidied <T style={{ fontSize: 15 }}>3:00 AM</T>
        </T>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: "/import/[id]", params: { id: waiting?.id ?? "new" } })}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          padding: 14,
          borderRadius: 16,
          backgroundColor: c.bubble,
        }}
      >
        <Download size={18} color={c.ink2} strokeWidth={1.75} />
        <View style={{ flex: 1, gap: 1 }}>
          <T v="label">{waiting ? "An import is waiting" : "Import facts"}</T>
          <T v="meta" color={c.ink3}>
            {waiting
              ? `${waitingCount} ${waitingCount === 1 ? "fact" : "facts"} from ${waiting.source.name}. Nothing is saved yet.`
              : "From another assistant, a notes file or pasted text."}
          </T>
        </View>
        <ChevronRight size={18} color={c.ink3} strokeWidth={1.75} />
      </Pressable>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {[TEAM, ...Object.keys(state.bots)].map((s) => {
            const on = s === scope;
            return (
              <Pressable
                key={s}
                onPress={() => setScope(s)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  height: 38,
                  paddingHorizontal: 14,
                  borderRadius: 19,
                  backgroundColor: on ? c.ink : c.bubble,
                }}
              >
                {s !== TEAM ? (
                  <View
                    style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c[state.bots[s]!.bot.color] }}
                  />
                ) : null}
                <T v="label" color={on ? c.onInk : c.ink2} style={{ fontSize: 15 }}>
                  {s === TEAM ? "Everyone" : s}
                </T>
              </Pressable>
            );
          })}
        </View>
        <View>
          {shown.map((f, i) => (
            <View key={f.id}>
              {i ? <Divider /> : null}
              <View style={{ flexDirection: "row", gap: 10, paddingVertical: 12 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, marginTop: 8 }} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T>
                    {f.text}
                    {now - f.at < WEEK ? (
                      <T v="cap" color={c.need}>
                        {"  New"}
                      </T>
                    ) : null}
                  </T>
                  <T v="meta" color={c.ink3}>
                    {f.source} · {date(f)}
                    {untilLabel(f, now)}
                    {f.pinned ? " · pinned" : ""}
                  </T>
                </View>
                <Pressable
                  accessibilityLabel={`Actions for: ${f.text.slice(0, 40)}`}
                  accessibilityState={{ expanded: actions === f.id }}
                  hitSlop={8}
                  onPress={() => setActions(actions === f.id ? null : f.id)}
                  style={{ padding: 8 }}
                >
                  <MoreHorizontal size={18} color={c.ink3} strokeWidth={1.75} />
                </Pressable>
              </View>
              {actions === f.id ? (
                <View style={{ flexDirection: "row", gap: 8, paddingBottom: 12, paddingLeft: 18 }}>
                  <Button
                    title={f.pinned ? "Unpin" : "Pin"}
                    onPress={() => {
                      setActions(null);
                      getClient().send({ type: "fact.update", factId: f.id, patch: { pinned: !f.pinned } });
                    }}
                  />
                  <Button
                    title="Edit"
                    onPress={() => {
                      setActions(null);
                      setEditing(f.id);
                      setText(f.text);
                      setDestination(f.scope);
                      setError(null);
                    }}
                  />
                  <Button
                    title="Forget"
                    onPress={() => {
                      setActions(null);
                      getClient().send({ type: "fact.remove", factId: f.id });
                    }}
                  />
                </View>
              ) : null}
              {editing === f.id ? (
                <View style={{ gap: 10, paddingBottom: 16 }}>
                  <TextInput
                    value={text}
                    onChangeText={setText}
                    multiline
                    maxLength={500}
                    accessibilityLabel="Edit fact"
                    style={[TYPE.body, { color: c.ink, backgroundColor: c.bubble, padding: 12, borderRadius: 14 }]}
                  />
                  <T v="meta" color={c.ink3}>
                    Belongs to
                  </T>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {[TEAM, ...Object.keys(state.bots)].map((target) => (
                      <Button
                        key={target}
                        title={target === TEAM ? "Everyone" : target}
                        primary={destination === target}
                        onPress={() => setDestination(target)}
                      />
                    ))}
                  </View>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Button
                      title="Save fact"
                      primary
                      onPress={async () => {
                        const result = await getClient().send({
                          type: "fact.update",
                          factId: f.id,
                          patch: { text: text.trim(), scope: destination },
                        });
                        if (!result.ok) {
                          setError(result.error);
                          return;
                        }
                        setEditing(null);
                        setError(null);
                      }}
                    />
                    <Button title="Cancel" onPress={() => setEditing(null)} />
                  </View>
                </View>
              ) : null}
            </View>
          ))}
        </View>
        <TextInput
          value={adding}
          onChangeText={setAdding}
          onSubmitEditing={async () => {
            if (!adding.trim()) return;
            const result = await getClient().send({ type: "fact.add", scope, text: adding.trim() });
            if (!result.ok) {
              setError(result.error);
              return;
            }
            setError(null);
            setAdding("");
          }}
          placeholder={scope === TEAM ? "Tell every bot something" : `Tell ${scope} something`}
          placeholderTextColor={c.ink3}
          returnKeyType="done"
          style={[
            TYPE.body,
            { minHeight: 46, borderRadius: 23, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
          ]}
        />
      </View>
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
      <Section title="Conversations" aside="fresh at a long pause or 85%">
        {Object.values(state.bots).flatMap((s) => {
          const cur = s.harness ? s.sessions[s.subscription ?? s.harness] : undefined;
          if (!cur) return [];
          const pct = cur.windowTokens ? Math.round((cur.usedTokens / cur.windowTokens) * 100) : 0;
          return [
            <View key={s.bot.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <T v="label" style={{ fontSize: 15 }}>
                  {botName(s.bot)}
                </T>
                <T v="meta" color={c.ink3}>
                  {pct}%
                </T>
              </View>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: c.line2 }}>
                <View style={{ width: `${pct}%`, height: 4, borderRadius: 2, backgroundColor: c[s.bot.color] }} />
                <View
                  style={{
                    position: "absolute",
                    left: "85%",
                    top: -4,
                    bottom: -4,
                    width: 2,
                    borderRadius: 1,
                    backgroundColor: c.ink3,
                  }}
                />
              </View>
            </View>,
          ];
        })}
      </Section>
    </Page>
  );
}
