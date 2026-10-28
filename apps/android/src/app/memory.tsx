import { untilLabel } from "@chitti/core/memory.logic";
import { type Fact, TEAM } from "@chitti/core/protocol";
import { Pencil, Pin, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { getClient, useChitti, useNow } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Button, Divider, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";

const WEEK = 7 * 86_400_000;

export default function Memory() {
  const { c } = useTheme();
  const { state } = useChitti();
  const now = useNow();
  const [scope, setScope] = useState(TEAM);
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [destination, setDestination] = useState(TEAM);
  const [error, setError] = useState<string | null>(null);
  const facts = Object.values(state.facts);
  const shown = facts
    .filter((f) => f.scope === scope)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);
  const color = scope === TEAM ? c.ink3 : c[state.bots[scope]?.bot.color ?? "blue"];
  const date = (f: Fact) =>
    now - f.at < 86_400_000 ? "today" : new Date(f.at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <Page title="Memory">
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
      {Object.values(state.tidy).map((p) => (
        <View key={p.id} style={{ gap: 10, padding: 16, borderRadius: 14, backgroundColor: c.bubble }}>
          <T v="sub" style={{ fontSize: 16 }}>
            {p.kind === "merge"
              ? `Last night's tidy wants to merge ${p.factIds.length} facts`
              : p.kind === "forget"
                ? "Last night's tidy wants to forget this"
                : "Last night's tidy wants to reword this"}
          </T>
          {p.factIds
            .map((id) => state.facts[id])
            .filter((f): f is Fact => Boolean(f) && f!.text !== p.text)
            .map((f) => (
              <T key={f.id} color={c.ink3} style={{ textDecorationLine: "line-through" }}>
                {f.text}
              </T>
            ))}
          {p.text ? <T>{p.text}</T> : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              primary
              title={p.kind === "merge" ? "Merge" : p.kind === "forget" ? "Forget" : "Reword"}
              onPress={() => getClient().send({ type: "tidy.resolve", proposalId: p.id, accept: true })}
            />
            <Button
              title={p.kind === "merge" ? "Keep both" : "Keep it"}
              onPress={() => getClient().send({ type: "tidy.resolve", proposalId: p.id, accept: false })}
            />
          </View>
        </View>
      ))}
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
                  accessibilityLabel="Edit or move fact"
                  onPress={() => {
                    setEditing(f.id);
                    setText(f.text);
                    setDestination(f.scope);
                    setError(null);
                  }}
                  style={{ padding: 8 }}
                >
                  <Pencil size={16} color={c.ink3} strokeWidth={1.75} />
                </Pressable>
                <Pressable
                  accessibilityLabel={f.pinned ? "Unpin" : "Pin"}
                  hitSlop={6}
                  onPress={() => getClient().send({ type: "fact.update", factId: f.id, patch: { pinned: !f.pinned } })}
                  style={{ padding: 8 }}
                >
                  <Pin size={16} color={f.pinned ? c.ink : c.ink3} strokeWidth={1.75} />
                </Pressable>
                <Pressable
                  accessibilityLabel="Forget"
                  hitSlop={6}
                  onPress={() => getClient().send({ type: "fact.remove", factId: f.id })}
                  style={{ padding: 8 }}
                >
                  <Trash2 size={16} color={c.ink3} strokeWidth={1.75} />
                </Pressable>
              </View>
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
          const cur = s.harness ? s.sessions[s.harness] : undefined;
          if (!cur) return [];
          const pct = cur.windowTokens ? Math.round((cur.usedTokens / cur.windowTokens) * 100) : 0;
          return [
            <View key={s.bot.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <T v="label" style={{ fontSize: 15 }}>
                  {s.bot.id}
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
