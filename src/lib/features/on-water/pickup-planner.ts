import {
  distanceFt,
  isInWater,
  metresToFeet,
  soakTarget,
  type GearRow
} from '#lib/features/trip/index.js';
import type { LatLon } from '#lib/shared/lat-lon.js';
import { compareGearRows } from './gear-order';

const MINUTE = 60_000;
const FEET_PER_NM = metresToFeet(1852);

export type StopEdit = {
  skipped?: boolean;
  fixed?: boolean;
  soak?: string;
  extra?: string;
};

export const planningNumber = (text: string) => {
  const value = Number(text.replace(',', '.'));
  return /^\d+(?:[.,]\d+)?$/.test(text) && Number.isFinite(value) ? value : NaN;
};

export const validSpeed = (knots: number) => knots >= 0.1 && knots <= 100;
export const validHaul = (minutes: number) => minutes >= 0 && minutes <= 1440;

export const pickupStops = (
  rows: readonly GearRow[],
  order: readonly string[],
  edits: ReadonlyMap<string, StopEdit>
) => {
  const rank = new Map(order.map((id, index) => [id, index]));
  let number = 0;
  return rows
    .filter(({ drop }) => isInWater(drop))
    .sort(
      (a, b) =>
        (rank.get(a.drop.id) ?? Infinity) - (rank.get(b.drop.id) ?? Infinity) ||
        a.drop.placedAt - b.drop.placedAt ||
        compareGearRows(a, b)
    )
    .map(({ drop, name, rough }) => {
      const edit = edits.get(drop.id) ?? {};
      const soak = planningNumber(edit.soak || '0');
      const extra = planningNumber(edit.extra || '0');
      const target = soakTarget(drop);
      const readyAt = Math.max(
        drop.placedAt + soak * MINUTE,
        target ?? drop.placedAt
      );
      return {
        id: drop.id,
        name,
        label: drop.label,
        position: drop.position,
        rough,
        edit,
        target,
        readyAt,
        extra,
        number: edit.skipped ? null : ++number,
        invalidSoak: !(soak <= 10080),
        invalidExtra: !(extra <= 1440)
      };
    });
};

type Stop = ReturnType<typeof pickupStops>[number];

const movable = (stop: Stop) => stop.number && !stop.edit.fixed;

const fillSlots = (stops: readonly Stop[], free: readonly Stop[]) => {
  let next = 0;
  return stops.map((stop) => (movable(stop) ? free[next++] : stop));
};

const readyFirst = (a: Stop, b: Stop) => a.readyAt - b.readyAt;

export const pickupOrder = (
  stops: readonly Stop[],
  move: { id: string; to: number } | 'ready'
) => {
  const free = stops.filter(movable);
  if (move === 'ready') {
    free.sort(readyFirst);
  } else {
    const from = free.findIndex((stop) => stop.id === move.id);
    const to = free.findIndex((stop) => stop.number === move.to);
    if (from >= 0 && to >= 0) free.splice(to, 0, ...free.splice(from, 1));
  }
  return fillSlots(stops, free).map((stop) => stop.id);
};

type Route = {
  start: LatLon | null;
  end: LatLon | null;
  now: number;
  knots: number;
  haul: number;
  deadline: number | null;
};

type Leg = { nm: number; at: number; wait: number; late: boolean };

const miles = (a: LatLon, b: LatLon) => distanceFt(a, b) / FEET_PER_NM;

const travel = (nm: number, knots: number) => (nm * 60 * MINUTE) / knots;

const pickupLeg = (from: LatLon, time: number, stop: Stop, knots: number) => {
  if (!stop.position) return null;
  const nm = miles(from, stop.position);
  const arrival = time + travel(nm, knots) + stop.extra * MINUTE;
  const at = Math.max(arrival, stop.readyAt);
  return { stop, nm, at, wait: at - arrival, position: stop.position };
};

export const estimatePickup = (
  stops: readonly Stop[],
  { start, end, now, knots, haul, deadline }: Route
) => {
  const selected = stops.filter((stop) => stop.number);
  if (
    !selected.length ||
    !start ||
    !end ||
    !validSpeed(knots) ||
    !validHaul(haul) ||
    (deadline !== null && !Number.isFinite(deadline))
  )
    return null;
  const legs = new Map<string, Leg>();
  let from = start;
  let time = now;
  let distance = 0;
  for (const stop of selected) {
    const leg = pickupLeg(from, time, stop, knots);
    if (!leg || stop.invalidSoak || stop.invalidExtra) return null;
    const { nm, at, wait, position } = leg;
    time = at + haul * MINUTE;
    from = position;
    distance += nm;
    legs.set(stop.id, {
      nm,
      at,
      wait,
      late:
        deadline !== null && time + travel(miles(from, end), knots) > deadline
    });
  }
  const home = miles(from, end);
  const returnAt = time + travel(home, knots);
  if (!Number.isFinite(new Date(returnAt).getTime())) return null;
  return {
    legs,
    home,
    distance: distance + home,
    returnAt,
    late: deadline !== null && returnAt > deadline
  };
};

const soonestPickups = (
  stops: readonly Stop[],
  start: LatLon,
  route: Route
) => {
  const remaining = new Set(stops.filter(movable));
  const free: Stop[] = [];
  let from = start;
  let time = route.now;
  for (const slot of stops) {
    if (!slot.number) continue;
    let next: ReturnType<typeof pickupLeg> = null;
    for (const stop of slot.edit.fixed ? [slot] : remaining) {
      const leg = pickupLeg(from, time, stop, route.knots);
      if (leg && (!next || leg.at < next.at)) next = leg;
    }
    if (!next) return null;
    time = next.at + route.haul * MINUTE;
    from = next.position;
    if (remaining.delete(next.stop)) free.push(next.stop);
  }
  return free;
};

export const comparePickup = (stops: readonly Stop[], route: Route) => {
  const plan = estimatePickup(stops, route);
  const ready = stops.filter(movable);
  if (!plan || !route.start || ready.length < 2)
    return { plan, suggestion: null };

  ready.sort(readyFirst);
  const soonest = soonestPickups(stops, route.start, route);
  if (!soonest) return { plan, suggestion: null };
  let best = plan;
  let bestOrder: Stop[] | null = null;
  for (const free of [ready, soonest, soonest.toReversed()]) {
    const estimate = estimatePickup(fillSlots(stops, free), route);
    if (!estimate || estimate.returnAt >= best.returnAt) continue;
    if (estimate.late === best.late && best.returnAt - estimate.returnAt < 1000)
      continue;
    best = estimate;
    bestOrder = free;
  }
  const suggestion = bestOrder && {
    ...best,
    order: fillSlots(stops, bestOrder).map((stop) => stop.id),
    readyFirst: bestOrder === ready
  };
  return { plan, suggestion };
};
