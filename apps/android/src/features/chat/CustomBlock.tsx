import { columnWidths, startsAtTop, trendPoints } from "@chitti/core/customCard.logic";
import { assetPath } from "@chitti/core/dynamicCard.logic";
import type { CustomBlock, CustomIcon, CustomPart, CustomRow } from "@chitti/core/protocol";
import {
  Bed,
  Bell,
  Bike,
  BookOpen,
  Briefcase,
  Bus,
  Calendar,
  Car,
  ChartColumn,
  Check,
  ChevronRight,
  Clock,
  Cloud,
  CloudLightning,
  CloudRain,
  Code,
  Coffee,
  CreditCard,
  Dumbbell,
  FileText,
  Flag,
  Flame,
  Gift,
  GraduationCap,
  Headphones,
  Heart,
  House,
  Lightbulb,
  type LucideIcon,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Plane,
  ShoppingBag,
  Snowflake,
  Star,
  Sun,
  Target,
  Ticket,
  TrainFront,
  TriangleAlert,
  Trophy,
  Truck,
  User,
  Users,
  Utensils,
  Wallet,
  Wind,
  X,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Polyline } from "react-native-svg";
import { feel } from "../../lib/haptics";
import { FONTS, useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { T } from "../../ui/kit";
import { Badge, Detail, Meter, toneColor } from "./cardParts";

const ICONS: Record<CustomIcon, LucideIcon> = {
  alert: TriangleAlert,
  bed: Bed,
  bell: Bell,
  bike: Bike,
  book: BookOpen,
  briefcase: Briefcase,
  bus: Bus,
  calendar: Calendar,
  car: Car,
  card: CreditCard,
  chart: ChartColumn,
  check: Check,
  clock: Clock,
  cloud: Cloud,
  code: Code,
  coffee: Coffee,
  dumbbell: Dumbbell,
  file: FileText,
  fire: Flame,
  flag: Flag,
  food: Utensils,
  gift: Gift,
  graduation: GraduationCap,
  heart: Heart,
  home: House,
  idea: Lightbulb,
  mail: Mail,
  message: MessageCircle,
  music: Headphones,
  package: Package,
  people: Users,
  person: User,
  phone: Phone,
  pin: MapPin,
  plane: Plane,
  rain: CloudRain,
  shopping: ShoppingBag,
  snow: Snowflake,
  star: Star,
  storm: CloudLightning,
  sun: Sun,
  target: Target,
  ticket: Ticket,
  train: TrainFront,
  trophy: Trophy,
  truck: Truck,
  wallet: Wallet,
  wind: Wind,
  x: X,
};

type PartOf<Type extends CustomPart["type"]> = Extract<CustomPart, { type: Type }>;

const SIZE = {
  big: { fontFamily: FONTS.semibold, fontSize: 32, lineHeight: 36, letterSpacing: -0.8 },
  title: { fontFamily: FONTS.semibold, fontSize: 16, lineHeight: 22 },
  body: { fontFamily: FONTS.regular, fontSize: 15, lineHeight: 21 },
  small: { fontFamily: FONTS.regular, fontSize: 14, lineHeight: 20 },
};
const TREND = 44;
const EDGE = 2;
const SIDE = { start: "flex-start", center: "center", end: "flex-end" } as const;
const TEXT_SIDE = { start: "left", center: "center", end: "right" } as const;
const PICTURE = {
  square: { width: 48, height: 48, borderRadius: 10 },
  round: { width: 48, height: 48, borderRadius: 24 },
  wide: { width: "100%", aspectRatio: 16 / 9, borderRadius: 12 },
} as const;

function Picture({ part, botId }: { part: PartOf<"picture">; botId: string }) {
  const { c } = useTheme();
  const [lost, setLost] = useState(false);
  const path = assetPath(botId, part.url);
  const frame = { ...PICTURE[part.shape], backgroundColor: c.sunken };
  return path && !lost ? (
    <ChittiImage
      path={path}
      accessibilityLabel={part.alt}
      resizeMode="cover"
      onError={() => setLost(true)}
      style={frame}
    />
  ) : (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={part.alt}
      style={[frame, { alignItems: "center", justifyContent: "center" }]}
    >
      <T v="sub" color={c.ink2}>
        {part.alt.charAt(0).toUpperCase()}
      </T>
    </View>
  );
}

function Trend({ part }: { part: PartOf<"trend"> }) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const points = trendPoints(part.values, Math.max(width - EDGE * 2, 0), TREND - EDGE * 2)
    .map(([x, y]) => `${x + EDGE},${y + EDGE}`)
    .join(" ");
  return (
    <View
      accessible
      accessibilityLabel={`${part.label}, from ${part.values[0]} to ${part.values.at(-1)}`}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      style={{ alignSelf: "stretch", gap: 4 }}
    >
      <Svg width="100%" height={TREND}>
        {width ? (
          <Polyline
            points={points}
            fill="none"
            stroke={toneColor(part.tone, c)}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
      </Svg>
      <Detail>{part.label}</Detail>
    </View>
  );
}

function Part({ part, align, botId }: { part: CustomPart; align: keyof typeof SIDE; botId: string }) {
  const { c } = useTheme();
  switch (part.type) {
    case "text":
      return (
        <T
          color={toneColor(part.tone, c)}
          lines={part.size === "big" ? 1 : undefined}
          style={[SIZE[part.size], { textAlign: TEXT_SIDE[align], fontVariant: ["tabular-nums"] }]}
        >
          {part.text}
        </T>
      );
    case "badge":
      return <Badge word={part.text} tone={part.tone} />;
    case "icon": {
      const Icon = ICONS[part.name];
      return (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}
        >
          <Icon size={22} color={toneColor(part.tone, c)} strokeWidth={1.75} />
        </View>
      );
    }
    case "picture":
      return <Picture part={part} botId={botId} />;
    case "meter":
      return (
        <View style={{ alignSelf: "stretch" }}>
          <Meter label={part.label} text={part.text} share={part.share} tone={part.tone} />
        </View>
      );
    case "trend":
      return <Trend part={part} />;
  }
}

function Row({ row, botId, open }: { row: CustomRow; botId: string; open: (url: string) => void }) {
  const { c } = useTheme();
  const widths = columnWidths(row);
  const top = startsAtTop(row);
  const url = row.url;
  const inside = (
    <>
      {row.columns.map((column, i) => (
        <View
          key={i}
          style={[
            { gap: 2, alignItems: SIDE[column.align], alignSelf: top[i] ? "flex-start" : "center" },
            widths[i] === "fill" ? { flex: 1 } : { flexGrow: 0, flexShrink: 1 },
          ]}
        >
          {column.parts.map((part, p) => (
            <Part key={p} part={part} align={column.align} botId={botId} />
          ))}
        </View>
      ))}
      {url ? <ChevronRight size={16} color={c.ink3} strokeWidth={1.75} /> : null}
    </>
  );
  const across = { flexDirection: "row", alignItems: "center", gap: 12 } as const;
  return (
    <View
      style={[
        row.style === "divided" && { paddingTop: 12, borderTopWidth: 1, borderTopColor: c.line },
        row.style === "panel" && { padding: 12, borderRadius: 12, backgroundColor: c.bubble2 },
      ]}
    >
      {url ? (
        <Pressable
          onPress={() => {
            feel.toggle();
            open(url);
          }}
          accessibilityRole="link"
          hitSlop={6}
          style={({ pressed }) => [across, { opacity: pressed ? 0.6 : 1 }]}
        >
          {inside}
        </Pressable>
      ) : (
        <View style={across}>{inside}</View>
      )}
    </View>
  );
}

export function Custom({ block, botId, open }: { block: CustomBlock; botId: string; open: (url: string) => void }) {
  return (
    <View style={{ gap: 12 }}>
      {block.rows.map((row, i) => (
        <Row key={i} row={row} botId={botId} open={open} />
      ))}
    </View>
  );
}
