import { ACCESSORIES, type Accessory } from "@chitti/core/accessories.logic";
import { BotColor } from "@chitti/core/protocol";
import type { Look } from "@chitti/core/readyBots.logic";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { feel } from "../../lib/haptics";
import { useTheme } from "../../lib/theme";
import { BlobFace } from "../../ui/Avatar";
import { Group, Line } from "../../ui/rows";

const SHAPES = [0, 1, 2];
const WEARS = [null, ...(Object.keys(ACCESSORIES) as Accessory[])];

export function LookPicker({ look, onPick }: { look: Look; onPick: (look: Look) => void }) {
  const { c } = useTheme();
  const pick = (next: Partial<Look>) => {
    feel.toggle();
    onPick({ ...look, ...next });
  };
  const face = (key: string, label: string, on: boolean, next: Partial<Look>, art: ReactNode) => (
    <Pressable
      key={key}
      onPress={() => pick(next)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      style={{
        width: 56,
        height: 56,
        borderRadius: 18,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 2,
        borderColor: on ? c.ink : "transparent",
      }}
    >
      {art}
    </Pressable>
  );
  return (
    <Group>
      <View
        style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 10 }}
      >
        {BotColor.options.map((color) => (
          <Pressable
            key={color}
            onPress={() => pick({ color })}
            accessibilityRole="button"
            accessibilityLabel={color}
            accessibilityState={{ selected: color === look.color }}
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              padding: 3,
              borderWidth: 2,
              borderColor: color === look.color ? c.ink : "transparent",
            }}
          >
            <View style={{ flex: 1, borderRadius: 18, backgroundColor: c[color] }} />
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 26, paddingVertical: 12 }}>
        <Line />
        {SHAPES.map((blob) =>
          face(
            `${blob}`,
            `Shape ${blob + 1}`,
            blob === look.blob,
            { blob },
            <BlobFace blob={blob} color={look.color} face="resting" size={42} />,
          ),
        )}
      </View>
      <View>
        <Line />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 12 }}
        >
          {WEARS.map((accessory) =>
            face(
              accessory ?? "nothing",
              accessory ? ACCESSORIES[accessory].label : "Nothing",
              accessory === look.accessory,
              { accessory },
              <BlobFace blob={look.blob} color={look.color} accessory={accessory} face="resting" size={42} />,
            ),
          )}
        </ScrollView>
      </View>
    </Group>
  );
}
