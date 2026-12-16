import type { LatLon } from '#lib/shared/lat-lon.js';
import type { Box, MapPlace } from './types';

export type Spot = {
  key: string;
  at: LatLon;
  priority: number;
  lead: string;
  ids: string[];
  box: Box;
  apart: boolean;
};

export const MAX_ZOOM = 19;

const TILE_PX = 512;
const GAP_PX = 4;
const MAX_LAT = 85.051129;
const CELL_PX = 128;
const REACH_SLACK_PX = 1;

type Unit = { x: number; y: number };

const units = new WeakMap<LatLon, Unit>();

const unitOf = (at: LatLon): Unit => {
  const known = units.get(at);
  if (known) return known;
  const phi = (Math.max(-MAX_LAT, Math.min(MAX_LAT, at.lat)) * Math.PI) / 180;
  const unit = {
    x: (at.lon + 180) / 360,
    y: (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2
  };
  units.set(at, unit);
  return unit;
};

const worldAt = (zoom: number) => TILE_PX * 2 ** zoom;

const overlap = (
  a: { at: LatLon; box: Box },
  b: { at: LatLon; box: Box },
  world: number
) => {
  const from = unitOf(a.at);
  const to = unitOf(b.at);
  const across = to.x * world - from.x * world;
  const dx = across - world * Math.round(across / world);
  const dy = to.y * world - from.y * world;
  return (
    dx - b.box.left < a.box.right + GAP_PX &&
    -a.box.left < dx + b.box.right + GAP_PX &&
    dy - b.box.up < a.box.down + GAP_PX &&
    -a.box.up < dy + b.box.down + GAP_PX
  );
};

const sideOf = (box: Box) => Math.max(box.left, box.right);
const heightOf = (box: Box) => Math.max(box.up, box.down);

const largest = <T>(items: readonly T[], measure: (item: T) => number) => {
  let most = 0;
  for (const item of items) most = Math.max(most, measure(item));
  return most;
};

type Grid<T> = {
  near: (at: LatLon, reachX: number, reachY: number) => T[];
};

const gridOf = <T>(
  items: readonly T[],
  atOf: (item: T) => LatLon,
  world: number
): Grid<T> => {
  const columns = Math.max(1, Math.floor(world / CELL_PX));
  const size = world / columns;
  const cells = new Map<number, T[]>();
  const columnOf = (x: number) =>
    ((Math.floor(x / size) % columns) + columns) % columns;
  for (const item of items) {
    const unit = unitOf(atOf(item));
    const key =
      Math.floor((unit.y * world) / size) * columns + columnOf(unit.x * world);
    const cell = cells.get(key);
    if (cell) cell.push(item);
    else cells.set(key, [item]);
  }
  return {
    near: (at, reachX, reachY) => {
      const unit = unitOf(at);
      const x = unit.x * world;
      const y = unit.y * world;
      const spanX = reachX + REACH_SLACK_PX;
      const spanY = reachY + REACH_SLACK_PX;
      const west = Math.floor((x - spanX) / size);
      const east = Math.floor((x + spanX) / size);
      if (east - west + 1 >= columns || 2 * spanX >= world) return [...items];
      const north = Math.floor((y - spanY) / size);
      const south = Math.floor((y + spanY) / size);
      const found: T[] = [];
      for (let row = north; row <= south; row += 1) {
        for (let column = west; column <= east; column += 1) {
          const cell = cells.get(
            row * columns + (((column % columns) + columns) % columns)
          );
          if (cell) found.push(...cell);
        }
      }
      return found;
    }
  };
};

const alone = (place: MapPlace) => ({ at: place.at, box: place.alone });

const boxOf = (
  seed: MapPlace,
  crowded: boolean,
  members: readonly MapPlace[]
) => (crowded ? seed.leading(members.length - 1) : seed.alone);

type Grouped = {
  seed: MapPlace;
  crowded: boolean;
  box: Box;
  members: MapPlace[];
};

const inOrder = (rank: ReadonlyMap<MapPlace, number>) => (places: MapPlace[]) =>
  places.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));

const reachedFrom = (
  seed: MapPlace,
  reaching: readonly Box[],
  candidates: readonly MapPlace[],
  world: number,
  stackOf: (place: MapPlace) => readonly MapPlace[]
) => {
  const near = new Set<string>();
  for (const place of candidates) {
    if (
      reaching.some((box) => overlap({ at: seed.at, box }, alone(place), world))
    )
      for (const { id } of stackOf(place)) near.add(id);
  }
  return near;
};

const greedy = (
  ordered: readonly MapPlace[],
  rank: ReadonlyMap<MapPlace, number>,
  world: number,
  stackOf: (place: MapPlace) => readonly MapPlace[]
): Grouped[] => {
  const taken = new Set<string>();
  const byId = Map.groupBy(ordered, ({ id }) => id);
  const grid = gridOf(ordered, ({ at }) => at, world);
  const aloneX = largest(ordered, (place) => sideOf(place.alone));
  const aloneY = largest(ordered, (place) => heightOf(place.alone));
  const sort = inOrder(rank);
  const grouped: Grouped[] = [];
  for (const seed of ordered) {
    if (taken.has(seed.id)) continue;
    const reaching = [seed.alone, seed.leading(1)];
    const others = grid
      .near(
        seed.at,
        largest(reaching, sideOf) + aloneX + GAP_PX,
        largest(reaching, heightOf) + aloneY + GAP_PX
      )
      .filter((place) => place.id !== seed.id && !taken.has(place.id));
    const crowded =
      stackOf(seed).length > 1 ||
      others.some((place) => overlap(alone(seed), alone(place), world));
    const near = crowded
      ? reachedFrom(seed, reaching, [seed, ...others], world, stackOf)
      : new Set([seed.id]);
    const members = sort(
      [...near].flatMap((id) =>
        taken.has(id) ? [] : (byId.get(id) ?? []).slice()
      )
    );
    for (const member of members) taken.add(member.id);
    grouped.push({
      seed,
      crowded,
      box: boxOf(seed, crowded, members),
      members
    });
  }
  return grouped;
};

const footprint = ({ seed, box }: Grouped) => ({ at: seed.at, box });

const clear = (
  grouped: readonly Grouped[],
  rank: ReadonlyMap<MapPlace, number>,
  world: number
): Grouped[] => {
  const slots: (Grouped | null)[] = [...grouped];
  const slotOf = new Map(grouped.map((spot, index) => [spot.seed, index]));
  const grid = gridOf(grouped, ({ seed }) => seed.at, world);
  const sort = inOrder(rank);
  let widest = largest(grouped, ({ box }) => sideOf(box));
  let tallest = largest(grouped, ({ box }) => heightOf(box));
  let later = 0;
  while (later < slots.length) {
    const spot = slots[later];
    if (!spot) {
      later += 1;
      continue;
    }
    let earliest = -1;
    for (const { seed } of grid.near(
      spot.seed.at,
      sideOf(spot.box) + widest + GAP_PX,
      heightOf(spot.box) + tallest + GAP_PX
    )) {
      const index = slotOf.get(seed) ?? -1;
      const other = slots[index];
      if (
        other &&
        index < later &&
        (earliest === -1 || index < earliest) &&
        overlap(footprint(other), footprint(spot), world)
      )
        earliest = index;
    }
    const earlier = slots[earliest];
    if (!earlier) {
      later += 1;
      continue;
    }
    const members = sort([...new Set([...earlier.members, ...spot.members])]);
    const joined: Grouped = {
      seed: earlier.seed,
      crowded: true,
      box: boxOf(earlier.seed, true, members),
      members
    };
    widest = Math.max(widest, sideOf(joined.box));
    tallest = Math.max(tallest, heightOf(joined.box));
    slots[earliest] = joined;
    slots[later] = null;
    later = earliest;
  }
  return slots.filter((spot) => spot !== null);
};

export const spotsAt = (
  places: readonly MapPlace[],
  zoom: number,
  first: readonly string[] = []
): Spot[] => {
  const featured = (place: MapPlace) => {
    const index = first.indexOf(place.id);
    return index === -1 ? first.length : index;
  };
  const ordered = places.toSorted(
    (a, b) => featured(a) - featured(b) || b.priority - a.priority
  );
  const rank = new Map(ordered.map((place, index) => [place, index]));
  const deepest = worldAt(MAX_ZOOM);
  const stacks = new Map<string, readonly MapPlace[]>();
  for (const { members } of clear(
    greedy(ordered, rank, deepest, (place) => [place]),
    rank,
    deepest
  )) {
    for (const member of members) stacks.set(member.id, members);
  }
  const stackOf = (place: MapPlace) => stacks.get(place.id) ?? [place];
  const world = worldAt(zoom);
  return clear(greedy(ordered, rank, world, stackOf), rank, world).map(
    ({ seed, crowded, box, members }) => {
      const stack = new Set(stackOf(seed));
      return {
        key: crowded ? `group:${seed.id}` : seed.id,
        at: seed.at,
        priority: seed.priority,
        lead: seed.id,
        ids: members.map(({ id }) => id),
        box,
        apart: members.some((member) => !stack.has(member))
      };
    }
  );
};

export const zoomToSeparate = (
  places: readonly MapPlace[],
  id: string,
  from: number,
  max: number
) => {
  const target = places.find((place) => place.id === id);
  if (!target) return from;
  const separate = (zoom: number) =>
    places.every(
      (place) =>
        place.id === id || !overlap(alone(target), alone(place), worldAt(zoom))
    );
  const steps = [from];
  for (let zoom = Math.ceil(from); zoom <= max; zoom += 1) steps.push(zoom);
  return steps.find(separate) ?? from;
};
