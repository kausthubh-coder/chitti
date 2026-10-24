import { router, usePathname } from "expo-router";
import { Brain, Gauge, MessageCircle, Plug } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONTS, useTheme } from "../lib/theme";
import { T, useFloat } from "./kit";

const ITEMS = [
  { path: "/", label: "Bots", Icon: MessageCircle },
  { path: "/connections", label: "Connections", Icon: Plug },
  { path: "/memory", label: "Memory", Icon: Brain },
  { path: "/usage", label: "Usage", Icon: Gauge },
] as const;

export function NavPill({ need }: { need: number }) {
  const { c } = useTheme();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const float = useFloat();
  return (
    <View
      style={{ position: "absolute", left: 0, right: 0, bottom: insets.bottom + 16, alignItems: "center" }}
      pointerEvents="box-none"
    >
      <View style={[{ flexDirection: "row", gap: 4, padding: 5, borderRadius: 32, backgroundColor: c.field }, float]}>
        {ITEMS.map(({ path: p, label, Icon }) => {
          const on = path === p;
          return (
            <Pressable
              key={p}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: on }}
              onPress={() => (on ? null : router.replace(p))}
              style={{
                width: 58,
                height: 48,
                borderRadius: 24,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: on ? c.ink : "transparent",
              }}
            >
              <Icon size={22} color={on ? c.onInk : c.ink3} strokeWidth={1.75} />
              {p === "/" && need ? (
                <View
                  style={{
                    position: "absolute",
                    top: 5,
                    right: 9,
                    minWidth: 17,
                    height: 17,
                    borderRadius: 9,
                    paddingHorizontal: 4,
                    backgroundColor: c.need,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 2,
                    borderColor: on ? c.ink : c.field,
                  }}
                >
                  <T v="meta" color="#fff" style={{ fontFamily: FONTS.bold, fontSize: 10, lineHeight: 12 }}>
                    {need}
                  </T>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
