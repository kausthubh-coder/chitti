import { appLogo, BRANDS } from "@chitti/core/brands";
import { pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp } from "@chitti/core/plugins.logic";
import { ArrowLeftRight, Code2, Smartphone } from "lucide-react-native";
import { Text, View } from "react-native";
import Svg, { Path, SvgUri } from "react-native-svg";
import { FONTS } from "../lib/theme";

export function Brand({
  name,
  size = 32,
  alone,
  fetchLogo = false,
}: {
  name: string;
  size?: number;
  alone?: boolean;
  fetchLogo?: boolean;
}) {
  const mark = BRANDS[name];
  const phone = pluginOfApp(name);
  const plugin = chittiPluginOfApp(name);
  const PluginIcon = plugin?.id === "t3" ? Code2 : ArrowLeftRight;
  return (
    <View
      importantForAccessibility={alone ? "yes" : "no-hide-descendants"}
      accessibilityLabel={phone ? `${phone.name} on your phone` : (plugin?.name ?? name)}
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
      {plugin ? (
        <PluginIcon size={size * 0.56} color="#333" strokeWidth={1.75} />
      ) : phone ? (
        <Smartphone size={size * 0.56} color="#333" strokeWidth={1.75} />
      ) : mark ? (
        <Svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24">
          <Path d={mark[1]} fill={`#${mark[0]}`} />
        </Svg>
      ) : fetchLogo ? (
        <SvgUri
          key={name}
          uri={appLogo(name)}
          width={size * 0.56}
          height={size * 0.56}
          onError={ignore}
          fallback={<Letter name={name} size={size} />}
        />
      ) : (
        <Letter name={name} size={size} />
      )}
    </View>
  );
}

function Letter({ name, size }: { name: string; size: number }) {
  return (
    <Text style={{ fontFamily: FONTS.semibold, fontSize: size * 0.4, color: "#333" }}>
      {name.replace(/^mcp\./, "")[0]?.toUpperCase()}
    </Text>
  );
}

const ignore = () => {};
