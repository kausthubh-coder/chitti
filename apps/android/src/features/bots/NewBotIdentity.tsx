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
  onChange,
}: Identity & { error: string | null; onChange: (change: Partial<Identity>) => void }) {
  const { c } = useTheme();
  const option = (label: string, checked: boolean, onPress: () => void, children: ReactNode) => (
    <Pressable
      key={label}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 2,
        borderColor: checked ? c.ink : "transparent",
      }}
    >
      {children}
    </Pressable>
  );
  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 12, flexDirection: "row", alignItems: "center" }}>
        <BlobFace blob={blob} color={color} status="done" size={72} delay={0} />
        <View style={{ flex: 1, gap: 6 }}>
          <T v="cap" color={c.ink3}>
            Name
          </T>
          <TextInput
            value={name}
            onChangeText={(name) => onChange({ name })}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={24}
            placeholder="money"
            placeholderTextColor={c.ink3}
            style={[
              TYPE.body,
              { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
            ]}
            accessibilityLabel="Name"
          />
        </View>
      </View>
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
      <View style={{ gap: 4 }}>
        <T v="cap" color={c.ink3}>
          Color
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {BotColor.options.map((value) =>
            option(
              value,
              color === value,
              () => onChange({ color: value }),
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c[value] }} />,
            ),
          )}
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <T v="cap" color={c.ink3} style={{ marginRight: 8 }}>
          Shape
        </T>
        {["Round", "Soft square", "Pebble"].map((label, index) =>
          option(
            label,
            blob === index,
            () => onChange({ blob: index }),
            <BlobFace blob={index} color={color} status="done" size={36} delay={0} />,
          ),
        )}
      </View>
    </View>
  );
}
