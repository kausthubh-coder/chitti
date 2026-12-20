import { BotColor } from "@chitti/core/protocol";
import type { ReactNode } from "react";
import { Pressable, TextInput, View } from "react-native";
import { TYPE, useTheme } from "../../lib/theme";
import { BlobFace } from "../../ui/Avatar";
import { T } from "../../ui/kit";

type Identity = { name: string; color: BotColor; blob: number };

export function NewBotIdentity({
  name,
  color,
  blob,
  error,
  suggested,
  onChange,
  onSubmit,
}: Identity & {
  error: string | null;
  suggested: boolean;
  onChange: (change: Partial<Identity>) => void;
  onSubmit: () => void;
}) {
  const { c } = useTheme();
  const option = (label: string, checked: boolean, onPress: () => void, children: ReactNode) => (
    <Pressable
      key={label}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={{
        width: 40,
        height: 44,
        borderRadius: 14,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: checked ? c.select : "transparent",
      }}
    >
      {children}
    </Pressable>
  );
  return (
    <View style={{ alignItems: "center", gap: 6 }}>
      <BlobFace blob={blob} color={color} status="done" size={76} delay={0} />
      <TextInput
        value={name}
        onChangeText={(name) => onChange({ name })}
        onSubmitEditing={onSubmit}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        maxLength={24}
        placeholder="money"
        placeholderTextColor={c.ink3}
        style={[
          TYPE.title,
          {
            minWidth: 180,
            minHeight: 48,
            marginTop: 4,
            borderRadius: 14,
            paddingHorizontal: 16,
            textAlign: "center",
            color: c.ink,
            backgroundColor: c.select,
          },
        ]}
        accessibilityLabel="Name"
        accessibilityHint={suggested ? "Named from what it's for. Type to change it." : undefined}
      />
      <T v="meta" color={error ? c.need : c.ink3} style={{ textAlign: "center" }}>
        {error ?? (suggested ? "Named from what it's for. Type to change it." : "A short name you'll call it by.")}
      </T>
      <View accessibilityRole="radiogroup" accessibilityLabel="Bot color" style={{ flexDirection: "row" }}>
        {BotColor.options.map((value) =>
          option(
            value,
            color === value,
            () => onChange({ color: value }),
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                backgroundColor: c[value],
                borderWidth: color === value ? 2 : 0,
                borderColor: c.ink2,
              }}
            />,
          ),
        )}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Bot shape" style={{ flexDirection: "row", gap: 4 }}>
        {["Round", "Soft square", "Pebble"].map((label, index) =>
          option(
            label,
            blob === index,
            () => onChange({ blob: index }),
            <BlobFace blob={index} color={color} status="done" size={28} delay={0} />,
          ),
        )}
      </View>
    </View>
  );
}
