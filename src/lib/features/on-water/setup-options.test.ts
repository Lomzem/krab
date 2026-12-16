import { expect, it } from 'vitest';
import { validDepth, type Drop } from '#lib/features/trip/index.js';
import {
  setupChoices,
  baitMatches,
  baitKey,
  baitLabel,
  savedBait,
  type BaitChoice,
  type SetupChoices
} from './setup-options';

const trip = (id: string, drops: [string, number, string][]) => ({
  id,
  drops: drops.map(([dropId, placedAt, bait]) => ({
    id: dropId,
    placedAt,
    depthFt: null,
    bait
  }))
});

const baitChoices = (
  trips: ReturnType<typeof trip>[],
  editedTripId: string,
  baits: string[] = []
) =>
  setupChoices(
    trips,
    editedTripId,
    baits.map((bait) => ({ bait, depthFt: null }))
  ).baits;

const labels = (choices: readonly BaitChoice[]) =>
  choices.map((choice) => choice.label);

const choice = (label: string): BaitChoice => ({
  key: label.toLowerCase(),
  label
});

it('ranks unique baits from the edited trip before more recent baits from other trips', () => {
  const older = trip('older', [
    ['o1', 100, 'Squid'],
    ['o2', 200, 'Herring']
  ]);
  const edited = trip('edited', [
    ['e1', 10, 'Chicken'],
    ['e2', 20, 'Mackerel'],
    ['e3', 20, 'Fish heads']
  ]);
  const newest = trip('newest', [
    ['n1', 900, 'Turkey'],
    ['n2', 300, 'CHICKEN']
  ]);

  expect(labels(baitChoices([newest, edited, older], 'edited'))).toEqual([
    'Mackerel',
    'Fish heads',
    'Chicken',
    'Turkey',
    'Herring',
    'Squid'
  ]);
  expect(labels(baitChoices([edited, older], 'older'))).toEqual([
    'Herring',
    'Squid',
    'Mackerel',
    'Fish heads',
    'Chicken'
  ]);
});

it('matches case, whitespace and Unicode variants as one bait without folding distinct names', () => {
  const choices = baitChoices(
    [
      trip('t', [
        ['a', 6, '  CHICKEN   necks '],
        ['b', 5, 'chicken necks'],
        ['c', 4, 'Jalapeño'],
        ['d', 3, 'jalapeño'],
        ['e', 2, 'Jalapeno'],
        ['f', 1, '   '],
        ['g', 0, "Mom's mix"],
        ['h', -1, 'Moms mix']
      ])
    ],
    't'
  );

  expect(labels(choices)).toEqual([
    'CHICKEN necks',
    'Jalapeño',
    'Jalapeno',
    "Mom's mix",
    'Moms mix'
  ]);
});

const choices = [
  choice('Fish heads'),
  choice('Chicken'),
  choice('Catfish'),
  choice('Fish')
];

it('offers every other bait in trip order until typing narrows the list', () => {
  expect(baitMatches(choices, '', false)).toEqual(choices);
  expect(labels(baitMatches(choices, 'chicken', false))).toEqual([
    'Fish heads',
    'Catfish',
    'Fish'
  ]);
  expect(labels(baitMatches(choices, 'Fish', true))).toEqual([
    'Fish heads',
    'Catfish'
  ]);
  expect(labels(baitMatches(choices, ' fish   h', true))).toEqual([
    'Fish heads'
  ]);
  expect(labels(baitMatches(choices, ' FISH  HEADS ', true))).toEqual([
    'Fish heads'
  ]);
  expect(baitMatches(choices, 'Eel', true)).toEqual([]);
  expect(baitMatches(choices, '  ', true)).toEqual(choices);
});

it('preserves existing spelling, reuses saved spelling, and accepts new bait directly', () => {
  expect(savedBait('fish heads', 'Fish  HEADS', choices)).toBe('Fish  HEADS');
  expect(savedBait(' FISH   HEADS ', '', choices)).toBe('Fish heads');
  expect(savedBait('  Fish   frames! ', 'Chicken', choices)).toBe(
    'Fish frames!'
  );
  expect(savedBait('  ', 'Chicken', choices)).toBe('');
});

it('includes normalized saved preparation baits before trip history and deduplicates variants', () => {
  const prior = trip('past', [
    ['p1', 100, 'Squid'],
    ['p2', 200, 'Chicken']
  ]);

  expect(
    labels(
      baitChoices([prior], '', [
        '  Fresh   herring ',
        'fresh herring',
        '  ',
        'SQUiD'
      ])
    )
  ).toEqual(['Fresh herring', 'SQUiD', 'Chicken']);
  expect(
    labels(baitChoices([], '', ['Jalapen\u0303o', 'jalape\u00f1o']))
  ).toEqual(['Jalapen\u0303o']);
});

it('takes two distinct saved depths, preferring preparations and the edited trip including earlier soaks', () => {
  const previous = {
    id: 'other',
    drops: [{ id: 'blue', placedAt: 900, bait: '', depthFt: 185 }]
  };
  const current = {
    id: 'here',
    drops: [
      {
        id: 'red',
        placedAt: 300,
        bait: '',
        depthFt: 97,
        moves: [
          {
            placedAt: 100,
            position: null,
            noPosition: 'skipped' as const,
            depthFt: 62.5
          }
        ]
      },
      { id: 'yellow', placedAt: 250, bait: '', depthFt: 0 },
      { id: 'white', placedAt: 200, bait: '', depthFt: 0 }
    ]
  };
  expect(setupChoices([previous, current], 'here', [], 'red').depths).toEqual([
    0, 62.5
  ]);
  expect(
    setupChoices([previous, current], 'here', [{ bait: '', depthFt: 113.5 }])
      .depths
  ).toEqual([113.5, 97]);
  expect(setupChoices([previous], 'here').depths).toEqual([185]);
});

type History = {
  id: string;
  drops: Pick<Drop, 'id' | 'placedAt' | 'bait' | 'depthFt' | 'moves'>[];
};

const exhaustiveChoices = (
  trips: readonly History[],
  editedTripId: string,
  prepared: readonly Pick<Drop, 'bait' | 'depthFt'>[],
  editedDropId?: string
): SetupChoices => {
  const baits = new Map<string, BaitChoice>();
  const depths = new Set<number>();
  const add = (bait: string, depth: number | null) => {
    const key = baitKey(bait);
    if (key !== '' && !baits.has(key)) {
      baits.set(key, { key, label: baitLabel(bait) });
    }
    if (depths.size < 2 && depth !== null && validDepth(depth))
      depths.add(depth);
  };
  for (const { bait, depthFt } of prepared) add(bait, depthFt);
  const placements = [];
  for (const one of trips) {
    const edited = one.id === editedTripId;
    for (const { id, placedAt, bait, depthFt, moves } of one.drops) {
      placements.push({
        id,
        edited,
        placedAt,
        bait,
        depthFt: edited && id === editedDropId ? null : depthFt
      });
      for (const move of moves ?? [])
        placements.push({
          id,
          edited,
          placedAt: move.placedAt,
          bait: move.bait ?? '',
          depthFt: move.depthFt ?? null
        });
    }
  }
  placements.sort(
    (a, b) =>
      Number(b.edited) - Number(a.edited) ||
      b.placedAt - a.placedAt ||
      (a.id < b.id ? -1 : Number(a.id > b.id))
  );
  for (const { bait, depthFt } of placements) add(bait, depthFt);
  return { baits: [...baits.values()], depths: [...depths] };
};

it('matches an exhaustive ranking of every placement across 2000 random histories, reused and changed', () => {
  let seed = 41;
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const pick = <T>(items: readonly T[]) =>
    items[Math.floor(next() * items.length)] ?? items[0];
  const baits = [
    'Squid',
    'squid ',
    'Herring',
    ' HERRING',
    'Clam',
    '',
    'Fish  heads'
  ];
  const depths = [null, 0, 40, 40, 70, -3, 1234.5];
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const randomDrop = () => ({
    id: pick(ids),
    placedAt: pick([100, 200, 300]),
    bait: pick(baits),
    depthFt: pick(depths),
    ...(next() < 0.3 && {
      moves: [
        {
          placedAt: pick([50, 100, 200]),
          position: null,
          noPosition: 'skipped' as const,
          ...(next() < 0.5 && { bait: pick(baits) }),
          ...(next() < 0.5 && { depthFt: pick(depths) })
        }
      ]
    })
  });
  const histories = Array.from({ length: 6 }, (_, index) => ({
    id: pick(['t1', 't2', 't3', `t${String(index + 4)}`]),
    drops: Array.from({ length: Math.floor(next() * 6) }, randomDrop)
  }));
  for (let round = 0; round < 2000; round += 1) {
    const trips = histories.filter(() => next() < 0.7);
    if (next() < 0.2) {
      const index = Math.floor(next() * histories.length);
      const changed = histories.at(index);
      if (changed)
        histories[index] = { ...changed, drops: changed.drops.slice(1) };
    }
    const prepared = Array.from({ length: Math.floor(next() * 3) }, () => ({
      bait: pick(baits),
      depthFt: pick(depths)
    }));
    const edited = pick(['t1', 't2', 't3', 'none']);
    const dropId = next() < 0.5 ? pick(ids) : undefined;
    expect(setupChoices(trips, edited, prepared, dropId)).toEqual(
      exhaustiveChoices(trips, edited, prepared, dropId)
    );
  }
});

it('shows at most 50 bait suggestions, and typing still finds a rare older bait', () => {
  const many = Array.from({ length: 80 }, (_, index) =>
    choice(`Bait ${String(index + 1)}`)
  );
  expect(labels(baitMatches(many, '', false))).toEqual(
    many.slice(0, 50).map(({ label }) => label)
  );
  expect(labels(baitMatches(many, 'bait 7', true))).toEqual([
    'Bait 7',
    'Bait 70',
    'Bait 71',
    'Bait 72',
    'Bait 73',
    'Bait 74',
    'Bait 75',
    'Bait 76',
    'Bait 77',
    'Bait 78',
    'Bait 79'
  ]);
  expect(labels(baitMatches(many, 'BAIT 80', true))).toEqual(['Bait 80']);
});
