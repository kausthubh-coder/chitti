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
import { Plane } from "lucide-react";
import { Rows } from "../chat/CardFacts";
import "./booked.css";

function End({ end, next }: { end: FlightEnd; next?: string | null }) {
  const { code, time, day, where } = flightEnd(end);
  return (
    <div>
      <b>{code}</b>
      <span>{time}</span>
      <small>
        {day}
        {next ? <em>{next}</em> : null}
      </small>
      {where.map((part) => (
        <small key={part}>{part}</small>
      ))}
    </div>
  );
}

function Route({ block }: { block: FlightBlock }) {
  const length = flightLength(block);
  return (
    <div className="broute">
      <End end={block.from} />
      <p>
        <Plane className="i s" aria-hidden />
        {length ? <small>{length}</small> : null}
      </p>
      <End end={block.to} next={arrivalDay(block)} />
    </div>
  );
}

export function BookedFace({ block }: { block: Booked }) {
  const status = bookedStatus(block);
  return (
    <section className="booked" aria-label={bookedTitle(block)}>
      <header>
        <p className="ct">{bookedTitle(block)}</p>
        {status ? <strong data-good={status.good}>{status.text}</strong> : null}
      </header>
      {block.type === "booking" ? <p className="bwhen">{bookingWhen(block)}</p> : <Route block={block} />}
      <Rows rows={moreRows(block)} />
    </section>
  );
}
