import {
  compassPoint,
  dateInYear,
  distanceText,
  durationText,
  fullDate,
  shortDateRange,
  shortTime
} from './format';
import type { LatLon } from '#lib/shared/lat-lon.js';
import { bearingDeg, distanceFt, metresToFeet } from './geo';
import { catchText, NOTHING_CAUGHT, sameCatch, totalCatch } from './catch';
import { canUndoLift, isInWater, soakEndedAt } from './gear';
import { gearName } from './rules';
import type { Drop, Gear, Position, Trip } from './types';

const ROUGH_ACCURACY_M = 50;

type Origin = LatLon & { accuracyM?: number };

export type Direction =
  | {
      feet: number;
      proximity: 'At gear' | 'Within accuracy';
      bearingDeg: null;
      distance: string | null;
      distanceSpoken: string | null;
      point: null;
      pointShort: null;
    }
  | {
      feet: number;
      bearingDeg: number;
      distance: string;
      distanceSpoken: string;
      point: string;
      pointShort: string;
    };

export type SpokenText = { short: string; spoken: string };

export type Day = { number: number; text: string };

export type DaySelection = 'today' | 'earlier' | 'all';

const CALENDAR_DAY_MS = 86_400_000;

const localDate = (at: number) => {
  const local = new Date(at);
  return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
};

const dayNumber = (trip: Trip, at: number) =>
  (localDate(at) - localDate(trip.startedAt)) / CALENDAR_DAY_MS + 1;

const tripDays = (trip: Trip) =>
  [...new Set(trip.drops.map((drop) => dayNumber(trip, drop.placedAt)))].sort(
    (a, b) => a - b
  );

const isMultiDay = (trip: Trip) => tripDays(trip).length > 1;

const dayNamer =
  (trip: Trip, multiDay: boolean) =>
  (drop: Drop): Day | null => {
    if (!multiDay) return null;
    const number = dayNumber(trip, drop.placedAt);
    return { number, text: `Day ${String(number)}` };
  };

export const dayOf = (trip: Trip, drop: Drop): Day | null =>
  dayNamer(trip, isMultiDay(trip))(drop);

export const dayGroups = <Row extends { day: Day | null }>(
  rows: readonly Row[]
) => {
  const groups = new Map<number, { day: Day; rows: Row[] }>();
  for (const row of rows) {
    if (!row.day) continue;
    const group = groups.get(row.day.number);
    if (group) group.rows.push(row);
    else groups.set(row.day.number, { day: row.day, rows: [row] });
  }
  return [...groups.values()].sort((a, b) => a.day.number - b.day.number);
};

const dayFilter = (
  selection: DaySelection,
  multiDay: boolean,
  now: number
): ((drop: Drop) => boolean) => {
  if (selection === 'all' || !multiDay) return () => true;
  const today = localDate(now);
  return (drop: Drop) =>
    selection === 'today'
      ? localDate(drop.placedAt) === today
      : localDate(drop.placedAt) < today;
};

type Projected = { drop: Drop; gear: Gear; name: string; day: Day | null };

const zoneKey = (trip: Trip) => {
  const started = new Date(trip.startedAt);
  const year = started.getFullYear();
  return [new Date(year, 0, 1), new Date(year, 6, 1)]
    .map((at) => String(at.getTimezoneOffset()))
    .concat(started.toTimeString())
    .join(' ');
};

const projections = new WeakMap<
  Trip,
  { rows: Projected[]; multiDay: boolean; zone: string }
>();

const projection = (trip: Trip) => {
  const zone = zoneKey(trip);
  const cached = projections.get(trip);
  if (cached?.zone === zone) return cached;
  const gearById = new Map<string, Gear>();
  for (const gear of trip.gear) {
    if (!gearById.has(gear.id)) gearById.set(gear.id, gear);
  }
  const multiDay = isMultiDay(trip);
  const dayFor = dayNamer(trip, multiDay);
  const rows = trip.drops.flatMap((drop): Projected[] => {
    const gear = gearById.get(drop.gearId);
    return gear
      ? [{ drop, gear, name: gearName(gear), day: dayFor(drop) }]
      : [];
  });
  const projected = { rows, multiDay, zone };
  projections.set(trip, projected);
  return projected;
};

export type GearRow = {
  drop: Drop;
  gear: Gear;
  name: string;
  direction: Direction | null;
  rough: SpokenText | null;
  timeInWater: SpokenText;
  day: Day | null;
};

const degrees = (value: number, positive: string, negative: string) => {
  const side = value < 0 ? negative : positive;
  const shown = Math.abs(value).toFixed(5);
  return {
    short: `${shown}°\u00a0${side.slice(0, 1)}`,
    spoken: `${shown} degrees ${side}`
  };
};

export const coordinatesText = ({
  lat,
  lon,
  accuracyM
}: Position): SpokenText => {
  const north = degrees(lat, 'North', 'South');
  const east = degrees(lon, 'East', 'West');
  const within = distanceText(metresToFeet(accuracyM));
  return {
    short: `${north.short}, ${east.short} ±${within.short.replace(' ', '\u00a0')}`,
    spoken: `${north.spoken}, ${east.spoken}, within ${within.spoken}`
  };
};

export const roughness = (position: Position | null): SpokenText | null =>
  position && position.accuracyM > ROUGH_ACCURACY_M
    ? distanceText(metresToFeet(position.accuracyM))
    : null;

export const timeInWater = (drop: Drop, at: number) =>
  durationText((soakEndedAt(drop) ?? at) - drop.placedAt);

export const directionTo = (
  from: Origin | null,
  drop: Pick<Drop, 'position'>
): Direction | null => {
  if (!from || !drop.position) return null;
  const feet = distanceFt(from, drop.position);
  const accuracy = metresToFeet(
    (from.accuracyM ?? 0) + drop.position.accuracyM
  );
  const uncertain = accuracy > 0 && feet <= accuracy;
  const text = Math.round(feet) === 0 ? null : distanceText(feet);
  if (uncertain || !text) {
    return {
      feet,
      proximity: uncertain ? 'Within accuracy' : 'At gear',
      bearingDeg: null,
      distance: text?.short ?? null,
      distanceSpoken: text?.spoken ?? null,
      point: null,
      pointShort: null
    };
  }
  const bearing = bearingDeg(from, drop.position);
  const [point, pointShort] = compassPoint(bearing);
  return {
    feet,
    bearingDeg: bearing,
    distance: text.short,
    distanceSpoken: text.spoken,
    point,
    pointShort
  };
};

const byDistance = (a: GearRow, b: GearRow) =>
  (a.direction?.feet ?? Number.POSITIVE_INFINITY) -
  (b.direction?.feet ?? Number.POSITIVE_INFINITY);

export type DropState = 'in-water' | 'aboard' | 'collected';

export const dropState = (drop: Drop): DropState => {
  if (drop.liftedAt !== undefined) return 'aboard';
  return isInWater(drop) ? 'in-water' : 'collected';
};

export const inWaterCount = (trip: Trip) => trip.drops.filter(isInWater).length;

export const collectedCount = (trip: Trip) =>
  trip.drops.filter((drop) => drop.collectedAt !== null).length;

const gearCounts = (trip: Trip) => {
  const inWater = inWaterCount(trip);
  const collected = collectedCount(trip);
  return {
    collectedCount: collected,
    counts: {
      inWater:
        inWater === 0
          ? 'Nothing in the water'
          : `${String(inWater)} in the water`,
      collected:
        collected === 0 ? 'Nothing collected' : `${String(collected)} collected`
    }
  };
};

export type CollectedRow = {
  drop: Drop;
  gear: Gear;
  name: string;
  collectedAt: number;
  catchText: string;
  day: Day | null;
};

export type AboardRow = Projected & { timeInWater: SpokenText };

export type ActiveGear = {
  inWater: GearRow[];
  aboard: AboardRow[];
  collected: CollectedRow[];
  inDays: ReadonlySet<string>;
  nearest: GearRow | null;
  counts: { inWater: string; collected: string };
  collectedCount: number;
  multiDay: boolean;
};

type Standing = Pick<
  ActiveGear,
  'aboard' | 'collected' | 'counts' | 'collectedCount' | 'multiDay'
> & { wet: Projected[] };

const standings = new WeakMap<Trip, { standing: Standing; zone: string }>();

const standingOf = (trip: Trip): Standing => {
  const cached = standings.get(trip);
  const { rows, multiDay, zone } = projection(trip);
  if (cached?.zone === zone) return cached.standing;
  const collected = rows
    .flatMap(({ drop, ...row }): CollectedRow[] =>
      drop.collectedAt === null
        ? []
        : [
            {
              ...row,
              drop,
              collectedAt: drop.collectedAt,
              catchText: catchText(drop.catch)
            }
          ]
    )
    .sort((a, b) => b.collectedAt - a.collectedAt);
  const standing = {
    wet: rows.filter(({ drop }) => isInWater(drop)),
    aboard: rows
      .filter(({ drop }) => canUndoLift(trip, drop))
      .map((row) => ({
        ...row,
        timeInWater: timeInWater(row.drop, Infinity)
      })),
    collected,
    ...gearCounts(trip),
    multiDay
  };
  standings.set(trip, { standing, zone });
  return standing;
};

export const activeGear = (
  trip: Trip,
  from: Origin | null,
  at: number,
  days: DaySelection
): ActiveGear => {
  const { wet, ...standing } = standingOf(trip);
  const inWater = wet
    .map(({ drop, ...row }): GearRow => ({
      ...row,
      drop,
      direction: directionTo(from, drop),
      rough: roughness(drop.position),
      timeInWater: timeInWater(drop, at)
    }))
    .sort(byDistance);
  const inDays = new Set(
    trip.drops
      .filter(dayFilter(days, standing.multiDay, at))
      .map(({ id }) => id)
  );
  return {
    ...standing,
    inWater,
    inDays,
    nearest:
      inWater.find(
        (row) => row.direction !== null && inDays.has(row.drop.id)
      ) ?? null
  };
};

const latestDrop = (trip: Trip) => {
  let latest = trip.startedAt;
  for (const drop of trip.drops) latest = Math.max(latest, drop.placedAt);
  return latest;
};

const earliestDrop = (trip: Trip) => {
  let earliest = latestDrop(trip);
  for (const drop of trip.drops)
    earliest = Math.min(earliest, drop.moves?.[0]?.placedAt ?? drop.placedAt);
  return earliest;
};

const tripSpan = (trip: Trip) => ({
  first: earliestDrop(trip),
  last: latestDrop(trip)
});

const datesOf = (first: number, last: number) => {
  if (localDate(first) === localDate(last)) return fullDate(first);
  if (new Date(first).getFullYear() === new Date(last).getFullYear()) {
    return `${dateInYear(first)} to ${fullDate(last)}`;
  }
  return `${fullDate(first)} to ${fullDate(last)}`;
};

export const tripDates = (trip: Trip) => {
  const { first, last } = tripSpan(trip);
  return datesOf(first, last);
};

const dropCount = (trip: Trip) => {
  const drops = trip.drops.length;
  return `${String(drops)} ${drops === 1 ? 'drop' : 'drops'}`;
};

const pastTripCounts = (trip: Trip) => {
  const uncollected = inWaterCount(trip);
  const total = dropCount(trip);
  return uncollected === 0
    ? total
    : `${total}, ${String(uncollected)} uncollected`;
};

export type PastTripSummary = {
  trip: Trip;
  dates: string;
  shortDates: string;
  startTime: string | null;
  counts: string;
  dropCount: string;
  catchTotal: string | null;
};

const tripCatch = (trip: Trip) => {
  const collected = trip.drops.flatMap((drop) =>
    drop.collectedAt === null ? [] : [drop.catch]
  );
  const total = totalCatch(collected);
  if (!total) return collected.length === 0 ? null : catchText(null);
  const recorded = collected.filter(Boolean).length;
  if (recorded === collected.length) return catchText(total);
  const coverage = `${String(recorded)}/${String(collected.length)} recorded`;
  return sameCatch(total, NOTHING_CAUGHT)
    ? coverage
    : `${coverage}: ${catchText(total)}`;
};

type Archive = Pick<PastTripSummary, 'counts' | 'dropCount' | 'catchTotal'> & {
  first: number;
  last: number;
};

const archives = new WeakMap<Trip, Archive>();

const archiveOf = (trip: Trip): Archive => {
  const cached = archives.get(trip);
  if (cached) return cached;
  const archive = {
    ...tripSpan(trip),
    counts: pastTripCounts(trip),
    dropCount: dropCount(trip),
    catchTotal: tripCatch(trip)
  };
  archives.set(trip, archive);
  return archive;
};

export const pastTripSummaries = (
  trips: readonly Trip[]
): PastTripSummary[] => {
  const rows = trips.map((trip) => {
    const { first, last, ...counted } = archiveOf(trip);
    return {
      trip,
      dates: datesOf(first, last),
      shortDates: shortDateRange(first, last),
      ...counted
    };
  });
  const byDate = new Map<string, number>();
  const byMinute = new Map<string, number>();
  const minuteOf = (row: (typeof rows)[number]) =>
    row.dates + String(Math.floor(row.trip.startedAt / 60_000));
  for (const row of rows) {
    byDate.set(row.dates, (byDate.get(row.dates) ?? 0) + 1);
    const minute = minuteOf(row);
    byMinute.set(minute, (byMinute.get(minute) ?? 0) + 1);
  }
  return rows.map((row) => ({
    ...row,
    startTime:
      byDate.get(row.dates) === 1
        ? null
        : shortTime(row.trip.startedAt, byMinute.get(minuteOf(row)) !== 1)
  }));
};

export type PastDaySelection = 'last' | 'earlier' | 'all';

export type PastDropRow = {
  drop: Drop;
  gear: Gear;
  name: string;
  status: string;
  day: Day | null;
};

const DAY_OF_PAST: Record<PastDaySelection, DaySelection> = {
  last: 'today',
  earlier: 'earlier',
  all: 'all'
};

type PastGear = { rows: PastDropRow[]; multiDay: boolean };

const PAST_STATUS = {
  aboard: () => 'Brought aboard',
  'in-water': () => 'Uncollected',
  collected: (drop: Drop) => catchText(drop.catch)
} satisfies Record<DropState, (drop: Drop) => string>;

const pastStatus = (drop: Drop) => PAST_STATUS[dropState(drop)](drop);

export const pastGear = (trip: Trip, selection: PastDaySelection): PastGear => {
  const { rows, multiDay } = projection(trip);
  const shown = dayFilter(DAY_OF_PAST[selection], multiDay, latestDrop(trip));
  return {
    rows: rows
      .filter(({ drop }) => shown(drop))
      .map((row) => ({
        ...row,
        status: pastStatus(row.drop)
      })),
    multiDay
  };
};
