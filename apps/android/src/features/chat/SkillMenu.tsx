import type { SharedSkill } from "@chitti/core/protocol";
import { type SkillOption, skillOptions } from "@chitti/core/skillMenu.logic";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { feel } from "../../lib/haptics";
import { fetchChitti, useApi } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { T, useFloat } from "../../ui/kit";

export function useSkillOptions(botId: string, query: string | null): SkillOption[] {
  const open = query !== null;
  const library = useApi<SharedSkill[]>("/api/skills", 300_000);
  const [installed, setInstalled] = useState<string[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetchChitti(`/api/bots/${botId}/skills`)
      .then((r) => (r.ok ? (r.json() as Promise<string[]>) : []))
      .then((names) => alive && setInstalled(names))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [botId, open]);
  return open && installed ? skillOptions(installed, library ?? [], query) : [];
}

function Row({ option, query, onPick }: { option: SkillOption; query: string; onPick: (name: string) => void }) {
  const { c } = useTheme();
  const at = query ? option.name.toLowerCase().indexOf(query.toLowerCase()) : -1;
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPick(option.name);
      }}
      accessibilityRole="button"
      accessibilityLabel={`Run /${option.name}`}
      accessibilityHint={option.description || undefined}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 56,
        paddingVertical: 6,
        paddingLeft: 8,
        paddingRight: 12,
        borderRadius: 16,
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: c.bubble,
        }}
      >
        <Text style={{ fontFamily: "monospace", fontWeight: "700", fontSize: 17, color: c.ink2 }}>/</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={{ fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21, color: c.ink }}>
          {at < 0 ? (
            `/${option.name}`
          ) : (
            <>
              <Text style={{ color: c.ink3 }}>/{option.name.slice(0, at)}</Text>
              <Text style={{ fontFamily: FONTS.bold }}>{option.name.slice(at, at + query.length)}</Text>
              <Text style={{ color: c.ink3 }}>{option.name.slice(at + query.length)}</Text>
            </>
          )}
        </Text>
        {option.builtIn ? null : (
          <T v="meta" color={c.ink3} lines={1}>
            {option.description || "No description"}
          </T>
        )}
      </View>
      {option.bundled ? (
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
            +{option.bundled} skills
          </T>
        </View>
      ) : null}
    </Pressable>
  );
}

export function SkillMenu({
  options,
  query,
  onPick,
}: {
  options: SkillOption[];
  query: string;
  onPick: (name: string) => void;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const chosen = options.filter((o) => !o.builtIn);
  const builtIn = options.filter((o) => o.builtIn);
  return (
    <View
      accessibilityLabel="Skills"
      style={[{ width: "100%", maxHeight: 320, borderRadius: 24, backgroundColor: c.field, overflow: "hidden" }, float]}
    >
      <ScrollView keyboardShouldPersistTaps="always" style={{ flexGrow: 0 }} contentContainerStyle={{ padding: 6 }}>
        {chosen.map((o) => (
          <Row key={o.name} option={o} query={query} onPick={onPick} />
        ))}
        {builtIn.length ? (
          <View
            style={
              chosen.length ? { marginTop: 4, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 4 } : undefined
            }
          >
            <T v="cap" color={c.ink3} style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: 2 }}>
              Built into Chitti
            </T>
            {builtIn.map((o) => (
              <Row key={o.name} option={o} query={query} onPick={onPick} />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
