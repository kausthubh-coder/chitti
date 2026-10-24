import { BRANDS } from "@chitti/core/brands";
import { Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { FONTS } from "../lib/theme";

export function Brand({ name, size = 32 }: { name: string; size?: number }) {
  const mark = BRANDS[name];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        backgroundColor: "#fff",
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: "rgba(0,0,0,0.08)",
      }}
    >
      {mark ? (
        <Svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24">
          <Path d={mark[1]} fill={`#${mark[0]}`} />
        </Svg>
      ) : (
        <Text style={{ fontFamily: FONTS.semibold, fontSize: size * 0.4, color: "#333" }}>
          {name[0]?.toUpperCase()}
        </Text>
      )}
    </View>
  );
}
