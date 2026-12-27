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
} from "lucide-react";
import { useState } from "react";
import { ChatImage } from "../files/ChatImage";
import { CardLink } from "./CardLink";
import "./customBlock.css";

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

function Picture({ part, botId }: { part: Extract<CustomPart, { type: "picture" }>; botId: string }) {
  const [lost, setLost] = useState(false);
  const src = assetPath(botId, part.url);
  return (
    <span className={`xpic ${part.shape}`}>
      {src && !lost ? (
        <ChatImage src={src} alt={part.alt} onError={() => setLost(true)} />
      ) : (
        <b role="img" aria-label={part.alt}>
          {part.alt.charAt(0).toUpperCase()}
        </b>
      )}
    </span>
  );
}

export const Bar = ({ share }: { share: number }) => (
  <i aria-hidden="true">{share > 0 ? <i style={{ width: `${share * 100}%` }} /> : null}</i>
);

const TREND = { width: 100, height: 40 };

function Part({ part, botId }: { part: CustomPart; botId: string }) {
  switch (part.type) {
    case "text":
      return (
        <p className={`x${part.size}`} data-tone={part.tone}>
          {part.text}
        </p>
      );
    case "badge":
      return (
        <span className="cbadge" data-tone={part.tone}>
          {part.text}
        </span>
      );
    case "icon": {
      const Icon = ICONS[part.name];
      return (
        <span className="xicon" data-tone={part.tone} aria-hidden="true">
          <Icon />
        </span>
      );
    }
    case "picture":
      return <Picture part={part} botId={botId} />;
    case "meter":
      return (
        <div className="cmeter" data-tone={part.tone}>
          <span>{part.label}</span>
          <span>{part.text}</span>
          <Bar share={part.share} />
        </div>
      );
    case "trend":
      return (
        <figure className="xtrend" data-tone={part.tone}>
          <svg
            viewBox={`0 0 ${TREND.width} ${TREND.height}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`${part.label}, from ${part.values[0]} to ${part.values.at(-1)}`}
          >
            <polyline points={trendPoints(part.values, TREND.width, TREND.height).join(" ")} />
          </svg>
          <figcaption>{part.label}</figcaption>
        </figure>
      );
  }
}

function Row({ row, botId }: { row: CustomRow; botId: string }) {
  const tracks = columnWidths(row).map((width) => (width === "fill" ? "minmax(0, 1fr)" : "minmax(0, max-content)"));
  const top = startsAtTop(row);
  const inside = (
    <div className="xcols" style={{ gridTemplateColumns: [...tracks, ...(row.url ? ["16px"] : [])].join(" ") }}>
      {row.columns.map((column, i) => (
        <div key={i} data-align={column.align} data-top={top[i] || undefined}>
          {column.parts.map((part, p) => (
            <Part key={p} part={part} botId={botId} />
          ))}
        </div>
      ))}
      {row.url ? <ChevronRight className="i s" aria-hidden /> : null}
    </div>
  );
  return (
    <li data-style={row.style}>
      {row.url ? (
        <CardLink botId={botId} url={row.url}>
          {inside}
        </CardLink>
      ) : (
        inside
      )}
    </li>
  );
}

export function Custom({ block, botId }: { block: CustomBlock; botId: string }) {
  return (
    <ul className="custom">
      {block.rows.map((row, i) => (
        <Row key={i} row={row} botId={botId} />
      ))}
    </ul>
  );
}
