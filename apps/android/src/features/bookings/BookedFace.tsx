import {
  arrivalDay,
  bookedStatus,
  bookedTitle,
  bookingWhen,
  flightEnd,
  flightLength,
  moreRows,
} from "@chitti/core/bookings.logic";
import type { Booked, FlightBlock, FlightEnd } from "@chitti/core/protocol";
import { Plane } from "lucide-react-native";
import { View } from "react-native";
import { FONTS, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { Rows } from "../chat/CardFacts";

const NUMBERS = { fontVariant: ["tabular-nums" as const] };

function End({ end, next, right = false }: { end: FlightEnd; next?: string | null; right?: boolean }) {
  const { c } = useTheme();
  const { code, time, day, where } = flightEnd(end);
  const side = { textAlign: right ? ("right" as const) : ("left" as const) };
  return (
    <View style={{ flex: 1 }}>
      <T v="head" style={[side, { lineHeight: 32 }]}>
        {code}
      </T>
      <T style={[side, NUMBERS, { fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21 }]}>{time}</T>
      <T v="meta" color={c.ink3} style={side}>
        {day}
        {next ? <T v="cap">{`  ${next}`}</T> : null}
      </T>
      {where.map((part) => (
        <T key={part} v="meta" color={c.ink3} style={side}>
          {part}
        </T>
      ))}
    </View>
  );
}

function Route({ block }: { block: FlightBlock }) {
  const { c } = useTheme();
  const length = flightLength(block);
  return (
    <View style={{ flexDirection: "row", gap: 10 }}>
      <End end={block.from} />
      <View style={{ alignItems: "center", gap: 2, paddingTop: 9 }}>
        <Plane size={16} color={c.ink3} strokeWidth={1.75} style={{ transform: [{ rotate: "45deg" }] }} />
        {length ? (
          <T v="meta" color={c.ink3} style={NUMBERS}>
            {length}
          </T>
        ) : null}
      </View>
      <End end={block.to} next={arrivalDay(block)} right />
    </View>
  );
}

export function BookedFace({ block, divided = false }: { block: Booked; divided?: boolean }) {
  const { c } = useTheme();
  const status = bookedStatus(block);
  return (
    <View style={[{ gap: 10 }, divided && { paddingTop: 12, borderTopWidth: 1, borderTopColor: c.line }]}>
      <View>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 12 }}>
          <T v="sub" style={{ flex: 1 }}>
            {bookedTitle(block)}
          </T>
          {status ? (
            <T v="cap" color={status.good ? c.good : c.need}>
              {status.text}
            </T>
          ) : null}
        </View>
        {block.type === "booking" ? (
          <T color={c.ink2} style={[NUMBERS, { fontSize: 15, lineHeight: 21 }]}>
            {bookingWhen(block)}
          </T>
        ) : null}
      </View>
      {block.type === "flight" ? <Route block={block} /> : null}
      <Rows rows={moreRows(block)} />
    </View>
  );
}
