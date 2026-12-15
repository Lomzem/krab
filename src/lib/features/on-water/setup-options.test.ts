import { expect, it } from 'vitest';
import {
  setupChoices,
  baitMatches,
  savedBait,
  type BaitChoice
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
