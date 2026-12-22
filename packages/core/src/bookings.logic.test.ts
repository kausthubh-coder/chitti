import { expect, test } from "bun:test";
import {
  arrivalDay,
  bookedProblem,
  bookedRows,
  bookedStatus,
  bookingWhen,
  flightEnd,
  flightLength,
  moreRows,
} from "./bookings.logic.ts";
import { cardFacts, detailRows } from "./cardFacts.logic.ts";
import { cardProblem, drawnBlocks, forEveryApp, namesItself } from "./dynamicCard.logic.ts";
import { ApprovalCard, Booked, DynamicCard, FlightBlock } from "./protocol.ts";

const flight = (from: object, to: object, more: object = {}) =>
  FlightBlock.parse({ type: "flight", airline: "United", number: "UA 838", from, to, ...more });

const overThePacific = flight(
  { code: "NRT", city: "Tokyo", at: "2027-01-10T17:05+09:00", terminal: "1", gate: "42" },
  { code: "SFO", city: "San Francisco", at: "2027-01-10T09:25-08:00", terminal: "Terminal G" },
  { seat: "23A", status: "on_time" },
);

const overnight = flight(
  { code: "SFO", at: "2027-01-09T22:40-08:00" },
  { code: "JFK", at: "2027-01-10T07:05-05:00" },
  { status: "delayed" },
);

const dinner = Booked.parse({
  type: "booking",
  place: "Thai Garden",
  date: "2027-01-09",
  time: "19:30",
  people: 4,
  confirmation: "TG-4471",
  status: "confirmed",
});

test("each time is the clock at its own airport, whatever the phone's time zone", () => {
  expect(flightEnd(overThePacific.from)).toEqual({
    code: "NRT",
    time: "5:05 PM",
    day: "Sun, Jan 10",
    where: ["Tokyo", "Terminal 1, Gate 42"],
  });
  expect(flightEnd(overThePacific.to)).toEqual({
    code: "SFO",
    time: "9:25 AM",
    day: "Sun, Jan 10",
    where: ["San Francisco", "Terminal G"],
  });
  expect(flightLength(overThePacific)).toBe("9h 20m");
  expect(arrivalDay(overThePacific)).toBeNull();
  expect(bookedProblem(overThePacific)).toBeNull();
});

test("a flight that lands on another date says how many days later or earlier", () => {
  expect([flightLength(overnight), arrivalDay(overnight)]).toEqual(["5h 25m", "+1 day"]);
  const back = flight({ code: "HND", at: "2027-01-10T00:05+09:00" }, { code: "LAX", at: "2027-01-09T17:00-08:00" });
  expect([flightLength(back), arrivalDay(back), bookedProblem(back)]).toEqual(["9h 55m", "-1 day", null]);
  const far = flight({ code: "LAX", at: "2027-01-09T22:30-08:00" }, { code: "SYD", at: "2027-01-11T08:30+11:00" });
  expect([flightLength(far), arrivalDay(far)]).toEqual(["15h", "+2 days"]);
});

test("without both offsets the length is left out, never guessed", () => {
  const bare = flight({ code: "RDU", at: "2027-01-09T08:05" }, { code: "SFO", at: "2027-01-09T10:15-08:00" });
  expect([flightLength(bare), arrivalDay(bare), bookedProblem(bare)]).toEqual([null, null, null]);
});

test("times that can't be right are sent back to the bot", () => {
  const wrong = flight({ code: "SFO", at: "2027-01-09T22:40-08:00" }, { code: "JFK", at: "2027-01-09T07:05-05:00" });
  expect(bookedProblem(wrong)).toContain("lands before it leaves");
  expect(bookedProblem(flight({ code: "SFO", at: "2027-02-30T22:40" }, { code: "JFK", at: "2027-03-01T07:05" }))).toBe(
    "United UA 838 needs real dates.",
  );
  expect(bookedProblem(flight({ code: "SFO", at: "2027-01-09T07:00" }, { code: "SFO", at: "2027-01-09T09:00" }))).toBe(
    "United UA 838 leaves and lands at the same airport.",
  );
  expect(FlightBlock.safeParse({ ...overnight, from: { code: "SFO", at: "2027-01-10T06:40Z" } }).success).toBe(false);
  expect(bookedProblem({ ...dinner, date: "2027-02-29" } as Booked)).toBe('"Thai Garden" needs a real date.');
  expect(bookedProblem({ ...dinner, end_date: "2027-01-09" } as Booked)).toContain("ends before its second day");
});

test("facts the bot doesn't have are left out", () => {
  expect(moreRows(dinner)).toEqual([
    ["People", "4"],
    ["Confirmation", "TG-4471"],
  ]);
  expect(moreRows(overnight)).toEqual([]);
  expect(flightEnd(overnight.from).where).toEqual([]);
  expect(bookedStatus(Booked.parse({ type: "booking", place: "Thai Garden", date: "2027-01-09" }))).toBeNull();
});

test("only good news is green", () => {
  expect([overThePacific, overnight, dinner].map(bookedStatus)).toEqual([
    { text: "On time", good: true },
    { text: "Delayed", good: false },
    { text: "Confirmed", good: true },
  ]);
});

test("a stay shows its first and last day", () => {
  const stay = { type: "booking" as const, place: "Hotel Vera", date: "2026-12-30", end_date: "2027-01-02" };
  expect(bookingWhen(stay)).toBe("Wed, Dec 30 to Sat, Jan 2");
  expect(bookingWhen(stay, true)).toBe("Wed, Dec 30, 2026 to Sat, Jan 2, 2027");
});

test("an older app reads the card as text and a newer one draws it", () => {
  const card = DynamicCard.parse({ type: "dynamic", title: "Your flight home", blocks: [overThePacific, dinner] });
  const sent = forEveryApp(card);
  expect(sent.blocks).toEqual([
    {
      type: "text",
      text: [
        "- Flight: United UA 838",
        "- Leaves: NRT, Tokyo, Terminal 1, Gate 42, Sun, Jan 10, 2027, 5:05 PM local time",
        "- Arrives: SFO, San Francisco, Terminal G, Sun, Jan 10, 2027, 9:25 AM local time",
        "- Seat: 23A",
        "- Status: On time",
      ].join("\n"),
    },
    {
      type: "text",
      text: [
        "- Place: Thai Garden",
        "- When: Sat, Jan 9, 2027, 7:30 PM",
        "- People: 4",
        "- Confirmation: TG-4471",
        "- Status: Confirmed",
      ].join("\n"),
    },
  ]);
  expect(drawnBlocks(sent)).toEqual([overThePacific, dinner]);
  expect([namesItself(sent), namesItself({ ...sent, drawn: [dinner] })]).toEqual([false, true]);
});

test("a block this app has never heard of falls back to the card's text", () => {
  const card = DynamicCard.parse({
    type: "dynamic",
    title: "Your train",
    blocks: [{ type: "text", text: "- Train: 74" }],
    drawn: [{ type: "train", number: "74" }],
  });
  expect(drawnBlocks(card)).toEqual([{ type: "text", text: "- Train: 74" }]);
});

test("show_card refuses a flight with impossible times", () => {
  const card = DynamicCard.parse({
    type: "dynamic",
    title: "Your flight",
    blocks: [{ ...overnight, to: { code: "JFK", at: "2027-01-09T07:05-05:00" } }],
  });
  expect(cardProblem(card)).toContain("Give each time on the clock at its own airport");
});

const approval = ApprovalCard.parse({
  type: "approval",
  action: "other",
  title: "Book Thai Garden?",
  rows: [...bookedRows(dinner), ["Note", "Window table"]],
  booking: dinner,
  confirm: "Book it",
  decline: "Not now",
});

test("an approval says each booking fact once here, and keeps them all for older apps and notifications", () => {
  expect(cardFacts(approval).shown.map(({ label, value }) => [label, value])).toEqual([["Note", "Window table"]]);
  const older = ApprovalCard.omit({ booking: true }).parse(approval);
  expect(older).not.toHaveProperty("booking");
  expect(
    cardFacts(older)
      .shown.concat(cardFacts(older).folded)
      .map(({ label }) => label)
      .sort(),
  ).toEqual(["Confirmation", "Note", "People", "Place", "Status", "When"]);
  expect(detailRows(approval).map(({ label }) => label)).toContain("When");
});

test("a row that differs from the booking is still shown", () => {
  const odd = { ...approval, rows: [...approval.rows, ["People", "40"] as [string, string]] };
  expect(cardFacts(odd).shown.map(({ label, value }) => [label, value])).toContainEqual(["People", "40"]);
});
