import { assert, expect, it } from 'vitest';
import type { Drop, DropEdit } from '#lib/features/trip/index.js';
import {
  catchDraftOf,
  checkDraft,
  depthAccepted,
  draftChanged,
  emptyDraft,
  type CatchDraft,
  type GearDraft
} from './details-draft';

const counts = (
  dungenessKept: string,
  dungenessReleased: string,
  rockKept = '0',
  rockReleased = '0'
): CatchDraft => ({
  'dungeness-kept': dungenessKept,
  'dungeness-released': dungenessReleased,
  'rock-kept': rockKept,
  'rock-released': rockReleased
});

const typed = (changes: Partial<GearDraft> = {}): GearDraft => ({
  details: emptyDraft(),
  catch: null,
  kind: 'pot',
  baitQuery: '',
  ...changes
});

const editOf = (draft: GearDraft): DropEdit => {
  const checked = checkDraft(draft, 'pot');
  assert(checked.valid);
  return checked.edit;
};

it.each([
  ['', null],
  ['   ', null],
  ['12,5', 12.5],
  [' 30.25 ', 30.25],
  ['0', 0]
])('a depth typed as %j converts to %j', (depth, depthFt) => {
  const draft = typed({ details: { ...emptyDraft(), depth } });
  expect(editOf(draft).details.depthFt).toBe(depthFt);
  expect(depthAccepted(depth)).toBe(true);
});

it.each(['deep', '12 ft', '1,2,3', '-4', 'Infinity'])(
  'a depth typed as %j is refused before it reaches the trip',
  (depth) => {
    expect(
      checkDraft(typed({ details: { ...emptyDraft(), depth } }), 'pot')
    ).toEqual({ valid: false, invalid: ['depth'] });
    expect(depthAccepted(depth)).toBe(false);
  }
);

it.each([
  [null, null],
  [
    counts('0', '0'),
    { dungeness: { kept: 0, released: 0 }, rock: { kept: 0, released: 0 } }
  ],
  [
    counts(' 12 ', '007', '3', ' 1'),
    { dungeness: { kept: 12, released: 7 }, rock: { kept: 3, released: 1 } }
  ],
  [
    counts('0', '0', '1400', '0'),
    { dungeness: { kept: 0, released: 0 }, rock: { kept: 1400, released: 0 } }
  ]
])('a catch typed as %j converts to %j', (recorded, expected) => {
  expect(editOf(typed({ catch: recorded })).catch).toEqual(expected);
});

it('keeps earlier counts with no species when editing details or adding a known catch', () => {
  const recorded = {
    dungeness: { kept: 0, released: 0 },
    rock: { kept: 0, released: 0 },
    unspecified: { kept: 3, released: 2 }
  };
  const draft = catchDraftOf(recorded);
  assert(draft);
  const details = { ...emptyDraft(), label: 'red' };
  expect(editOf(typed({ details, catch: draft })).catch).toEqual(recorded);
  const changed = { ...draft, 'rock-kept': '1' };
  expect(editOf(typed({ catch: changed })).catch).toEqual({
    ...recorded,
    rock: { kept: 1, released: 0 }
  });
});

it.each<[CatchDraft, string[]]>([
  [counts('', '3'), ['dungeness-kept']],
  [counts('2.5', '0'), ['dungeness-kept']],
  [counts('-1', '0'), ['dungeness-kept']],
  [counts('1e3', '0'), ['dungeness-kept']],
  [counts('4', 'four'), ['dungeness-released']],
  [counts('0', '0', '1.5'), ['rock-kept']],
  [counts('0', '0', '2', ''), ['rock-released']],
  [counts('99999999999999999999', '0'), ['dungeness-kept']],
  [
    counts('', '', '', ''),
    ['dungeness-kept', 'dungeness-released', 'rock-kept', 'rock-released']
  ]
])('a catch typed as %j is refused on %j with no edit', (recorded, invalid) => {
  expect(checkDraft(typed({ catch: recorded }), 'pot')).toEqual({
    valid: false,
    invalid
  });
});

it('refuses unchosen bait search text first, then the depth and catch it also finds', () => {
  expect(
    checkDraft(
      typed({
        baitQuery: ' squid ',
        details: { ...emptyDraft(), depth: 'deep' },
        catch: counts('x', '1', '2', 'y')
      }),
      'pot'
    )
  ).toEqual({
    valid: false,
    invalid: ['bait', 'depth', 'dungeness-kept', 'rock-released']
  });
  expect(checkDraft(typed({ baitQuery: '   ' }), 'pot').valid).toBe(true);
});

it('sends a kind only when it differs from the stored kind', () => {
  expect(checkDraft(typed({ kind: 'pot' }), 'pot')).toMatchObject({
    kind: null
  });
  expect(checkDraft(typed({ kind: 'net' }), 'pot')).toMatchObject({
    kind: 'net'
  });
});

it('detects unsaved changes to the gear, details, bait search and catch', () => {
  const drop: Drop = {
    id: 'drop',
    gearId: 'gear',
    placedAt: 1,
    collectedAt: 2,
    position: null,
    noPosition: 'denied',
    label: '',
    bait: '',
    depthFt: null,
    notes: '',
    catch: null
  };
  const recorded = {
    dungeness: { kept: 2, released: 1 },
    rock: { kept: 0, released: 3 }
  };

  expect(draftChanged(drop, 'pot', typed())).toBe(false);
  for (const change of [
    { kind: 'net' },
    { baitQuery: 'squid' },
    { details: { ...emptyDraft(), notes: 'tangled' } },
    { catch: counts('0', '0') }
  ] as const) {
    expect(draftChanged(drop, 'pot', typed(change))).toBe(true);
  }

  const caught = { ...drop, catch: recorded };
  expect(
    draftChanged(caught, 'pot', typed({ catch: counts('2', '1', '0', '3') }))
  ).toBe(false);
  expect(
    draftChanged(caught, 'pot', typed({ catch: counts('2', '1', '1', '3') }))
  ).toBe(true);
  expect(draftChanged(caught, 'pot', typed())).toBe(true);
});
