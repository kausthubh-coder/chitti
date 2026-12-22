import { appLogo, BRANDS } from "@chitti/core/brands";
import { pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp } from "@chitti/core/plugins.logic";
import { ArrowLeftRight, Code2, Smartphone } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import Svg, { Path, SvgXml } from "react-native-svg";
import { FONTS } from "../lib/theme";
import { drawableLogo } from "./logo.logic";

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
        <FetchedLogo key={name} name={name} size={size} />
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

const logos = new Map<string, Promise<string | null>>();

function loadLogo(name: string) {
  const known = logos.get(name);
  if (known) return known;
  const loading = fetch(appLogo(name))
    .then(async (response) => (response.ok ? drawableLogo(await response.text()) : null))
    .catch(() => {
      logos.delete(name);
      return null;
    });
  logos.set(name, loading);
  return loading;
}

function FetchedLogo({ name, size }: { name: string; size: number }) {
  const [svg, setSvg] = useState<string | null>();
  useEffect(() => {
    let here = true;
    void loadLogo(name).then((loaded) => here && setSvg(loaded));
    return () => {
      here = false;
    };
  }, [name]);
  const letter = <Letter name={name} size={size} />;
  if (svg === undefined) return null;
  if (svg === null) return letter;
  return <SvgXml xml={svg} width={size * 0.56} height={size * 0.56} onError={ignore} fallback={letter} />;
}

const ignore = () => {};
