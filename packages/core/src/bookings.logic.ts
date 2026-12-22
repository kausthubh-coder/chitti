import { dateText, dayNumber, isRealDate, timeText } from "./dates.logic.ts";
import type { ApprovalCard, Booked, BookingBlock, FlightBlock, FlightEnd } from "./protocol.ts";

export type BookedStatus = { text: string; good: boolean };
export type BookedRow = [label: string, value: string];

const BOOKING_STATUS: Record<NonNullable<BookingBlock["status"]>, BookedStatus> = {
  confirmed: { text: "Confirmed", good: true },
  pending: { text: "Pending", good: false },
  changed: { text: "Changed", good: false },
  cancelled: { text: "Cancelled", good: false },
};

const FLIGHT_STATUS: Record<NonNullable<FlightBlock["status"]>, BookedStatus> = {
  on_time: { text: "On time", good: true },
  boarding: { text: "Boarding", good: true },
  departed: { text: "Departed", good: true },
  landed: { text: "Landed", good: true },
  delayed: { text: "Delayed", good: false },
  gate_changed: { text: "New gate", good: false },
  cancelled: { text: "Cancelled", good: false },
};

export const isBooked = (block: { type: string }): block is Booked =>
  block.type === "booking" || block.type === "flight";

export const bookedTitle = (block: Booked) =>
  block.type === "booking" ? block.place : `${block.airline} ${block.number}`;

export function bookedStatus(block: Booked): BookedStatus | null {
  if (!block.status) return null;
  return block.type === "booking" ? BOOKING_STATUS[block.status] : FLIGHT_STATUS[block.status];
}

const dayOf = ({ at }: FlightEnd) => at.slice(0, 10);
const clockOf = ({ at }: FlightEnd) => at.slice(11, 16);
const hasOffset = ({ at }: FlightEnd) => at.length > 16;

export function flightMinutes({ from, to }: FlightBlock): number | null {
  return hasOffset(from) && hasOffset(to) ? (Date.parse(to.at) - Date.parse(from.at)) / 60_000 : null;
}

export function flightLength(block: FlightBlock): string | null {
  const minutes = flightMinutes(block);
  if (minutes === null) return null;
  const hours = Math.floor(minutes / 60);
  return [hours ? `${hours}h` : "", minutes % 60 ? `${minutes % 60}m` : ""].filter(Boolean).join(" ");
}

export function arrivalDay({ from, to }: FlightBlock): string | null {
  const days = dayNumber(dayOf(to)) - dayNumber(dayOf(from));
  return days ? `${days > 0 ? "+" : "-"}${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"}` : null;
}

export const flightEnd = (end: FlightEnd) => ({
  code: end.code,
  time: timeText(clockOf(end)),
  day: dateText(dayOf(end), false),
  where: [
    end.city ?? "",
    [
      end.terminal ? `Terminal ${end.terminal.replace(/^terminal\s+/i, "")}` : "",
      end.gate ? `Gate ${end.gate.replace(/^gate\s+/i, "")}` : "",
    ]
      .filter(Boolean)
      .join(", "),
  ].filter(Boolean),
});

export function bookingWhen({ date, end_date, time }: BookingBlock, year = false): string {
  const days = end_date ? `${dateText(date, year)} to ${dateText(end_date, year)}` : dateText(date, year);
  return time ? `${days}, ${timeText(time)}` : days;
}

export function moreRows(block: Booked): BookedRow[] {
  const rows: [string, string | undefined][] =
    block.type === "booking"
      ? [
          ["People", block.people?.toString()],
          ["Details", block.details],
          ["Address", block.address],
        ]
      : [["Seat", block.seat]];
  return [...rows, ["Confirmation", block.confirmation], ["Price", block.price]].filter((row): row is BookedRow =>
    Boolean(row[1]),
  );
}

const endWords = (end: FlightEnd) => {
  const { code, time, where } = flightEnd(end);
  return [code, ...where, dateText(dayOf(end)), `${time} local time`].join(", ");
};

export function bookedRows(block: Booked): BookedRow[] {
  const status = bookedStatus(block);
  const head: BookedRow[] =
    block.type === "booking"
      ? [
          ["Place", block.place],
          ["When", bookingWhen(block, true)],
        ]
      : [
          ["Flight", bookedTitle(block)],
          ["Leaves", endWords(block.from)],
          ["Arrives", endWords(block.to)],
        ];
  return [...head, ...moreRows(block), ...(status ? [["Status", status.text] satisfies BookedRow] : [])];
}

export const bookedText = (block: Booked): string =>
  bookedRows(block)
    .map(([label, value]) => `- ${label}: ${value}`)
    .join("\n");

export function bookedProblem(block: Booked): string | null {
  if (block.type === "booking") {
    if (![block.date, block.end_date ?? block.date].every(isRealDate)) return `"${block.place}" needs a real date.`;
    return block.end_date && block.end_date <= block.date
      ? `"${block.place}" ends before its second day. Leave end_date out for one day.`
      : null;
  }
  const name = bookedTitle(block);
  if (![block.from, block.to].every((end) => isRealDate(dayOf(end)))) return `${name} needs real dates.`;
  if (block.from.code === block.to.code) return `${name} leaves and lands at the same airport.`;
  const minutes = flightMinutes(block);
  if (minutes === null ? dayNumber(dayOf(block.to)) < dayNumber(dayOf(block.from)) - 1 : minutes <= 0)
    return `${name} lands before it leaves. Give each time on the clock at its own airport, with that airport's offset.`;
  return null;
}

export function rowsWithoutBooking({ booking, rows }: ApprovalCard): ApprovalCard["rows"] {
  if (!booking) return rows;
  const said = new Set(bookedRows(booking).map((row) => JSON.stringify(row)));
  return rows.filter((row) => !said.has(JSON.stringify(row)));
}
