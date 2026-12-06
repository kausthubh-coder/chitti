import type { TimingClient, TimingRoute, TimingSpan } from "./protocol.ts";

export type TimingSummary = {
  days: 1 | 7;
  client: TimingClient;
  route: TimingRoute;
  span: TimingSpan;
  count: number;
  median: number;
  p90: number;
};
