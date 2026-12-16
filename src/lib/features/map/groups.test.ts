import { expect, it } from 'vitest';
import { spotsAt, zoomToSeparate } from './groups';
import type { Box, MapPlace } from './types';

const SEA = { lat: -47.123456, lon: -128.654321 };
const CHIP: Box = { left: 30, right: 30, up: 15, down: 15 };
const LEADING: Box = { ...CHIP, right: CHIP.right + 30 };

const PAST = 2;
const COLLECTED = 3;
const IN_WATER = 4;

const at = (
  id: string,
  where: MapPlace['at'],
  priority = IN_WATER,
  alone: Box = CHIP
): MapPlace => ({
  id,
  at: where,
  priority,
  alone,
  leading: () => ({ ...alone, right: alone.right + 30 })
});

const eightPots: MapPlace[] = Array.from({ length: 8 }, (_, index) =>
  at(`pot-${String(index + 1)}`, {
    lat: SEA.lat + index * 0.001,
    lon: SEA.lon
  })
);

it('keeps eight drops about 70 px apart as eight spots at zoom 15 and one spot of all eight when zoomed out', () => {
  expect(spotsAt(eightPots, 15).map(({ ids }) => ids)).toEqual(
    eightPots.map(({ id }) => [id])
  );
  const [group, ...rest] = spotsAt(eightPots, 10);
  expect(rest).toEqual([]);
  expect(group.ids).toEqual(eightPots.map(({ id }) => id));
  expect(group.lead).toBe('pot-1');
  expect(group.at).toEqual(eightPots[0]?.at);
  expect(group.box).toEqual(LEADING);
});

it('puts every drop in exactly one spot at any zoom', () => {
  const mixed: MapPlace[] = eightPots.map((place, index) => ({
    ...place,
    priority: [PAST, COLLECTED, IN_WATER][index % 3] ?? PAST
  }));
  for (const zoom of [0, 8, 12, 13, 14, 15, 19]) {
    const ids = spotsAt(mixed, zoom).flatMap((spot) => spot.ids);
    expect(ids.toSorted()).toEqual(mixed.map(({ id }) => id).toSorted());
  }
});

it('draws every drop in a line once, alone or in a group of several, even where a time label reaches the next drop but a group chip would not', () => {
  const labelled: Box = { left: 22, right: 22, up: 22, down: 31 };
  const chip: Box = { left: 22, right: 60, up: 25, down: 22 };
  const line = (ids: string[], priorities: number[]): MapPlace[] =>
    ids.map((id, index) => ({
      id,
      at: { lat: SEA.lat + index * 0.0012, lon: SEA.lon + index * 0.0004 },
      priority: priorities[index % priorities.length] ?? IN_WATER,
      alone: labelled,
      leading: () => chip
    }));
  const ids = ['pot-1', 'pot-2', 'pot-3', 'pot-4', 'pot-5', 'net-1'];
  const lines = [
    line(ids, [IN_WATER]),
    line(ids, [IN_WATER]).toReversed(),
    line(ids, [IN_WATER, COLLECTED, PAST])
  ];
  for (const places of lines) {
    for (const first of [[], ['net-1'], ['pot-3'], ['pot-1', 'net-1']]) {
      for (let zoom = 12; zoom <= 17; zoom += 0.05) {
        const spots = spotsAt(places, zoom, first);
        expect(spots.flatMap((spot) => spot.ids).toSorted()).toEqual(
          ids.toSorted()
        );
        expect(spots.map(({ ids }) => ids[0])).toEqual(
          spots.map(({ lead }) => lead)
        );
      }
    }
  }
});

it('groups only drops whose drawn markers would touch', () => {
  const short: Box = { left: 34, right: 34, up: 12, down: 12 };
  const stacked = [0, 1, 2].map((index) =>
    at(`past-${String(index)}`, SEA, PAST, short)
  );
  const pxPerDegreeLat = 46_603 / Math.cos((SEA.lat * Math.PI) / 180);
  const apart = (px: number) =>
    stacked.map((place, index) => ({
      ...place,
      at: { ...SEA, lat: SEA.lat - (index * px) / pxPerDegreeLat }
    }));
  expect(spotsAt(apart(32), 15).map(({ ids }) => ids)).toEqual([
    ['past-0'],
    ['past-1'],
    ['past-2']
  ]);
  expect(spotsAt(apart(24), 15).map(({ ids }) => ids)).toEqual([
    ['past-0', 'past-1'],
    ['past-2']
  ]);

  const pxPerDegreeLon = 46_603;
  const across = [0, 40, 80, 150].map((px, index) =>
    at(`pot-${String(index + 1)}`, {
      ...SEA,
      lon: SEA.lon + px / pxPerDegreeLon
    })
  );
  expect(spotsAt(across, 15).map(({ ids }) => ids)).toEqual([
    ['pot-1', 'pot-2', 'pot-3'],
    ['pot-4']
  ]);
});

it('anchors a group at the stored position of its highest-priority drop, ahead of lower-priority drops', () => {
  const places: MapPlace[] = [
    at('old', SEA, PAST),
    at('done', { ...SEA, lat: SEA.lat + 0.0002 }, COLLECTED),
    at('wet', { ...SEA, lat: SEA.lat + 0.0004 }, IN_WATER)
  ];
  expect(spotsAt(places, 12)).toEqual([
    {
      key: 'group:wet',
      at: places[2]?.at,
      priority: IN_WATER,
      lead: 'wet',
      ids: ['wet', 'done', 'old'],
      box: LEADING,
      apart: true
    }
  ]);
});

it('leads a group with the drop asked for, at its own stored position, even when it is a past drop sharing that position', () => {
  const places: MapPlace[] = [
    at('old', SEA, PAST),
    at('wet', SEA, IN_WATER),
    at('done', SEA, COLLECTED)
  ];
  const [featured] = spotsAt(places, 15, ['old']);
  expect(featured).toMatchObject({
    key: 'group:old',
    at: SEA,
    priority: PAST,
    lead: 'old',
    ids: ['old', 'wet', 'done']
  });
  expect(spotsAt(places, 15, ['missing', 'done'])[0]?.lead).toBe('done');
});

it('keeps drops that share a spot together even when a nearby drop leads, and says the group spans more than one spot', () => {
  const pxPerDegreeLon = 46_603;
  const east = (id: string, px: number) =>
    at(id, { ...SEA, lon: SEA.lon + px / pxPerDegreeLon });
  const shared = [east('pot-1', 0), east('pot-2', 0), east('pot-3', 1)];
  const nearby = east('pot-4', 64.5);

  expect(
    spotsAt([...shared, nearby], 15, ['pot-4']).map(({ ids, apart }) => ({
      ids,
      apart
    }))
  ).toEqual([{ ids: ['pot-4', 'pot-1', 'pot-2', 'pot-3'], apart: true }]);
  expect(spotsAt(shared, 15).map(({ ids, apart }) => ({ ids, apart }))).toEqual(
    [{ ids: ['pot-1', 'pot-2', 'pot-3'], apart: false }]
  );
});

it('joins two groups whose markers would touch into one, from either side, with every drop once', () => {
  const alone: Box = { left: 22, right: 22, up: 22, down: 22 };
  const leading: Box = { ...alone, right: 63.035 };
  const pxPerDegreeLon = 46_603 * 2 ** 4;
  const pair = (side: string, px: number): MapPlace[] =>
    [1, 2].map((index) => ({
      id: `${side}-${String(index)}`,
      at: { ...SEA, lon: SEA.lon + px / pxPerDegreeLon },
      priority: COLLECTED,
      alone,
      leading: () => leading
    }));
  const east = pair('east', 49);
  const west = pair('west', 0);
  for (const places of [
    [...east, ...west],
    [...west, ...east]
  ]) {
    const spots = spotsAt(places, 19);
    expect(spots.map(({ ids, key, apart }) => ({ ids, key, apart }))).toEqual([
      {
        ids: places.map(({ id }) => id),
        key: `group:${places[0]?.id ?? ''}`,
        apart: false
      }
    ]);
  }
});

it('groups drops either side of the 180th meridian', () => {
  const places: MapPlace[] = [
    at('east', { lat: 0, lon: 179.9999 }, PAST),
    at('west', { lat: 0, lon: -179.9999 }, PAST)
  ];
  expect(spotsAt(places, 10).map(({ ids }) => ids)).toEqual([['east', 'west']]);
});

it('finds the first zoom at or above the start that separates a drop, and keeps the start when drops share a position', () => {
  expect(zoomToSeparate(eightPots, 'pot-3', 15, 19)).toBe(15);
  expect(zoomToSeparate(eightPots, 'pot-3', 12.4, 19)).toBe(14);
  expect(zoomToSeparate(eightPots, 'pot-3', 13, 19)).toBe(14);
  const twins: MapPlace[] = [at('a', SEA), at('b', SEA)];
  expect(zoomToSeparate(twins, 'a', 15, 19)).toBe(15);
});

it('keeps a nearby drop clear of a group whose count gains a digit, by joining it into the group', () => {
  const alone: Box = { left: 22, right: 22, up: 22, down: 22 };
  const leading = (more: number): Box => ({
    ...alone,
    right: 40 + 8 * Math.max(2, String(more).length)
  });
  const pxPerDegreeLon = 46_603 * 2 ** 4;
  const stack = (count: number): MapPlace[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `pot-${String(index + 1)}`,
      at: SEA,
      priority: PAST,
      alone,
      leading
    }));
  const nearby: MapPlace = {
    id: 'net-1',
    at: { ...SEA, lon: SEA.lon + 86 / pxPerDegreeLon },
    priority: PAST,
    alone,
    leading
  };

  expect(
    spotsAt([...stack(100), nearby], 19).map(({ ids, box }) => ({
      size: ids.length,
      box
    }))
  ).toEqual([
    { size: 100, box: leading(99) },
    { size: 1, box: alone }
  ]);
  const [group, ...rest] = spotsAt([...stack(101), nearby], 19);
  expect(rest).toEqual([]);
  expect(group.ids).toEqual([...stack(101), nearby].map(({ id }) => id));
  expect(group.box).toEqual(leading(101));
});

const ORACLE_TILE_PX = 512;
const ORACLE_GAP_PX = 4;
const ORACLE_MAX_LAT = 85.051129;

const oracleScreen = (where: MapPlace['at'], zoom: number) => {
  const world = ORACLE_TILE_PX * 2 ** zoom;
  const clamped = Math.max(
    -ORACLE_MAX_LAT,
    Math.min(ORACLE_MAX_LAT, where.lat)
  );
  const phi = (clamped * Math.PI) / 180;
  return {
    world,
    x: ((where.lon + 180) / 360) * world,
    y: ((1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2) * world
  };
};

type Footprint = { at: MapPlace['at']; box: Box };

const oracleOverlap = (a: Footprint, b: Footprint, zoom: number) => {
  const from = oracleScreen(a.at, zoom);
  const to = oracleScreen(b.at, zoom);
  const across = to.x - from.x;
  const dx = across - from.world * Math.round(across / from.world);
  const dy = to.y - from.y;
  return (
    dx - b.box.left < a.box.right + ORACLE_GAP_PX &&
    -a.box.left < dx + b.box.right + ORACLE_GAP_PX &&
    dy - b.box.up < a.box.down + ORACLE_GAP_PX &&
    -a.box.up < dy + b.box.down + ORACLE_GAP_PX
  );
};

type OracleGroup = {
  seed: MapPlace;
  crowded: boolean;
  box: Box;
  members: MapPlace[];
};

const oracleBox = (seed: MapPlace, crowded: boolean, members: MapPlace[]) =>
  crowded ? seed.leading(members.length - 1) : seed.alone;

const oracleAlone = (place: MapPlace) => ({ at: place.at, box: place.alone });

const oracleReaches = (seed: MapPlace, zoom: number) => (place: MapPlace) =>
  [seed.alone, seed.leading(1)].some((box) =>
    oracleOverlap({ at: seed.at, box }, oracleAlone(place), zoom)
  );

const oracleIds = (places: readonly MapPlace[]) => places.map(({ id }) => id);

const oracleGreedy = (
  ordered: readonly MapPlace[],
  zoom: number,
  stackOf: (place: MapPlace) => readonly MapPlace[]
): OracleGroup[] => {
  const taken = new Set<string>();
  return ordered.flatMap((seed) => {
    if (taken.has(seed.id)) return [];
    const others = ordered.filter(
      (place) => place.id !== seed.id && !taken.has(place.id)
    );
    const crowded =
      stackOf(seed).length > 1 ||
      others.some((place) =>
        oracleOverlap(oracleAlone(seed), oracleAlone(place), zoom)
      );
    const near = new Set(
      crowded
        ? [seed, ...others]
            .filter(oracleReaches(seed, zoom))
            .flatMap((place) => oracleIds(stackOf(place)))
        : [seed.id]
    );
    const members = ordered.filter(
      (place) => !taken.has(place.id) && near.has(place.id)
    );
    for (const member of members) taken.add(member.id);
    return [{ seed, crowded, box: oracleBox(seed, crowded, members), members }];
  });
};

const oracleFootprint = ({ seed, box }: OracleGroup) => ({ at: seed.at, box });

const oracleClear = (
  grouped: readonly OracleGroup[],
  ordered: readonly MapPlace[],
  zoom: number
): OracleGroup[] => {
  for (const [later, spot] of grouped.entries()) {
    const earlier = grouped
      .slice(0, later)
      .find((other) =>
        oracleOverlap(oracleFootprint(other), oracleFootprint(spot), zoom)
      );
    if (!earlier) continue;
    const joining = new Set([...earlier.members, ...spot.members]);
    const members = ordered.filter((place) => joining.has(place));
    const joined = {
      seed: earlier.seed,
      crowded: true,
      box: oracleBox(earlier.seed, true, members),
      members
    };
    return oracleClear(
      grouped
        .filter((other) => other !== spot)
        .map((other) => (other === earlier ? joined : other)),
      ordered,
      zoom
    );
  }
  return [...grouped];
};

const oracleSpots = (
  places: readonly MapPlace[],
  zoom: number,
  first: readonly string[]
) => {
  const featured = (place: MapPlace) => {
    const index = first.indexOf(place.id);
    return index === -1 ? first.length : index;
  };
  const ordered = places.toSorted(
    (a, b) => featured(a) - featured(b) || b.priority - a.priority
  );
  const stacks = new Map<string, readonly MapPlace[]>();
  for (const { members } of oracleClear(
    oracleGreedy(ordered, 19, (place) => [place]),
    ordered,
    19
  )) {
    for (const member of members) stacks.set(member.id, members);
  }
  const stackOf = (place: MapPlace) => stacks.get(place.id) ?? [place];
  return oracleClear(oracleGreedy(ordered, zoom, stackOf), ordered, zoom).map(
    ({ seed, crowded, box, members }) => ({
      key: crowded ? `group:${seed.id}` : seed.id,
      at: seed.at,
      priority: seed.priority,
      lead: seed.id,
      ids: members.map(({ id }) => id),
      box,
      apart: members.some((member) => !stackOf(seed).includes(member))
    })
  );
};

const seeded = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

type Scatter = {
  name: string;
  count: number;
  where: (random: () => number) => MapPlace['at'];
};

const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

const ANTIMERIDIAN: Scatter = {
  name: 'antimeridian',
  count: 40,
  where: (random) => ({
    lat: SEA.lat + (random() - 0.5) * 0.02,
    lon: wrapLon(179.99 + (random() - 0.5) * 0.04)
  })
};

const SCATTERS: Scatter[] = [
  {
    name: 'dense',
    count: 48,
    where: (random) => ({
      lat: SEA.lat + (random() - 0.5) * 0.01,
      lon: SEA.lon + (random() - 0.5) * 0.01
    })
  },
  {
    name: 'sparse',
    count: 40,
    where: (random) => ({
      lat: SEA.lat + (random() - 0.5) * 6,
      lon: SEA.lon + (random() - 0.5) * 6
    })
  },
  ANTIMERIDIAN
];

const randomBox = (random: () => number): Box => ({
  left: 14 + Math.floor(random() * 30),
  right: 14 + Math.floor(random() * 30),
  up: 10 + Math.floor(random() * 20),
  down: 10 + Math.floor(random() * 24)
});

const scattered = (scatter: Scatter, seed: number): MapPlace[] => {
  const random = seeded(seed);
  const places: MapPlace[] = [];
  for (let index = 0; places.length < scatter.count; index += 1) {
    const alone = randomBox(random);
    const digitPx = 6 + Math.floor(random() * 4);
    const stack = random() < 0.2 ? 2 + Math.floor(random() * 3) : 1;
    const where = scatter.where(random);
    for (let layer = 0; layer < stack; layer += 1) {
      places.push({
        id: `${scatter.name}-${String(index)}-${String(layer)}`,
        at: layer % 2 === 0 ? where : { ...where },
        priority: [PAST, COLLECTED, IN_WATER][Math.floor(random() * 3)] ?? 0,
        alone,
        leading: (more) => ({
          ...alone,
          right: alone.right + 12 + digitPx * String(more).length
        })
      });
    }
  }
  return places;
};

const featuredOf = (places: readonly MapPlace[], seed: number) => {
  const random = seeded(seed * 7 + 1);
  return places.filter(() => random() < 0.08).map(({ id }) => id);
};

it.each(
  SCATTERS.flatMap((scatter) =>
    [11, 23, 37].map((seed) => ({ scatter, seed, name: scatter.name }))
  )
)(
  'matches the plain pairwise grouping for $name scatter $seed at every zoom from 0 to 19, with and without featured drops',
  ({ scatter, seed }) => {
    const places = scattered(scatter, seed);
    const featured = featuredOf(places, seed);
    for (let zoom = 0; zoom <= 19; zoom += 1) {
      for (const first of [[], featured]) {
        expect(spotsAt(places, zoom, first), `zoom ${String(zoom)}`).toEqual(
          oracleSpots(places, zoom, first)
        );
      }
    }
  }
);

it('compares across the 180th meridian in the antimeridian scatter, so wrapped neighbours share a spot', () => {
  const places = scattered(ANTIMERIDIAN, 11);
  const east = places.filter(({ at }) => at.lon > 0);
  const west = places.filter(({ at }) => at.lon < 0);
  expect(east.length).toBeGreaterThan(0);
  expect(west.length).toBeGreaterThan(0);
  const isEast = (id: string) => east.some((place) => place.id === id);
  const mixed = spotsAt(places, 10).filter(
    ({ ids }) => new Set(ids.map(isEast)).size === 2
  );
  expect(mixed.length).toBeGreaterThan(0);
});
