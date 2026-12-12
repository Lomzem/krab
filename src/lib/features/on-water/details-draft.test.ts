import { Effect } from 'effect';
import { IDBFactory } from 'fake-indexeddb';
import { assert, expect, it } from 'vitest';
import { tripBook, type DropEdit } from '#lib/features/trip/index.js';
import {
  catchDraftOf,
  checkDraft,
  depthAccepted,
  draftChanged,
  emptyDraft,
  type CatchDraft,
  type GearDraft
} from './details-draft';

const T0 = Date.UTC(2026, 5, 1, 13, 0, 0);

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

const placedBook = async () => {
  const book = tripBook({
    clock: { now: () => T0, sleepUntil: () => Effect.succeed(undefined) },
    positions: {
      latest: () => null,
      denied: () => true,
      subscribe: () => () => undefined
    },
    idb: new IDBFactory(),
    stored: () => undefined
  });
  const placed = await Effect.runPromise(
    book.placeDrop({ kind: 'pot' }).result
  );
  return { book, dropId: placed.drop.id };
};

const saved = async (draft: GearDraft, collected = false) => {
  const { book, dropId } = await placedBook();
  if (collected) await Effect.runPromise(book.collect(dropId));
  await Effect.runPromise(book.saveDrop(dropId, editOf(draft), null));
  return (await Effect.runPromise(book.trips())).active?.drops[0];
};

it.each([
  ['', null],
  ['   ', null],
  ['12,5', 12.5],
  [' 30.25 ', 30.25],
  ['0', 0]
])('a depth typed as %j is saved as %j', async (depth, depthFt) => {
  const draft = typed({ details: { ...emptyDraft(), depth } });
  expect((await saved(draft))?.depthFt).toBe(depthFt);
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
])('a catch typed as %j is saved as %j', async (recorded, expected) => {
  expect((await saved(typed({ catch: recorded }), true))?.catch).toEqual(
    expected
  );
});

it('keeps earlier counts with no species when saving details or adding a known catch', async () => {
  const recorded = {
    dungeness: { kept: 0, released: 0 },
    rock: { kept: 0, released: 0 },
    unspecified: { kept: 3, released: 2 }
  };
  const draft = catchDraftOf(recorded);
  assert(draft);
  const details = { ...emptyDraft(), label: 'red' };
  expect((await saved(typed({ details, catch: draft }), true))?.catch).toEqual(
    recorded
  );
  const changed = { ...draft, 'rock-kept': '1' };
  expect((await saved(typed({ catch: changed }), true))?.catch).toEqual({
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

it('counts kind, bait search text, details and catch as unsaved changes', async () => {
  const { book, dropId } = await placedBook();
  await Effect.runPromise(book.collect(dropId));
  const drop = (await Effect.runPromise(book.trips())).active?.drops[0];
  assert(drop);
  expect(draftChanged(drop, 'pot', typed())).toBe(false);
  expect(draftChanged(drop, 'pot', typed({ kind: 'net' }))).toBe(true);
  expect(draftChanged(drop, 'pot', typed({ baitQuery: 'squid' }))).toBe(true);
  expect(
    draftChanged(
      drop,
      'pot',
      typed({ details: { ...emptyDraft(), notes: 'tangled' } })
    )
  ).toBe(true);
  expect(draftChanged(drop, 'pot', typed({ catch: counts('0', '0') }))).toBe(
    true
  );
});

it('counts a changed Rock count against a saved catch as an unsaved change', async () => {
  const recorded = counts('2', '1', '0', '3');
  const drop = await saved(typed({ catch: recorded }), true);
  assert(drop);
  expect(draftChanged(drop, 'pot', typed({ catch: recorded }))).toBe(false);
  expect(
    draftChanged(drop, 'pot', typed({ catch: counts('2', '1', '1', '3') }))
  ).toBe(true);
  expect(draftChanged(drop, 'pot', typed())).toBe(true);
});
