import { expect, it } from 'vitest';
import { emptyDraft } from './details-draft';
import {
  applySetup,
  canReuseSetup,
  latestDropSetup,
  nextUnpreparedTarget,
  priorSetup,
  setupOf,
  setupSummary
} from './next-drop-prep';
import type { BoardSlot, RosterGear } from './roster.svelte';

const gear = (code: string, kind: 'pot' | 'net' = 'pot'): RosterGear => ({
  code,
  kind
});

const slot = (
  item: RosterGear,
  state: 'available' | 'ready' | 'in-water'
): BoardSlot => {
  if (state === 'available') {
    return { state, item, rename: () => 'renamed' };
  }
  if (state === 'ready') {
    return { state, item, summary: '', rename: () => 'renamed' };
  }
  return {
    state,
    item,
    row: {} as Extract<BoardSlot, { state: 'in-water' }>['row']
  };
};

it('wraps roster order for the next unprepared available gear while skipping ready and deployed slots', () => {
  const a = gear('Alpha');
  const b = gear('Bravo', 'net');
  const c = gear('Charlie');
  const d = gear('Delta', 'net');

  expect(
    nextUnpreparedTarget(
      [
        slot(a, 'available'),
        slot(b, 'ready'),
        slot(c, 'in-water'),
        slot(d, 'available')
      ],
      a
    )
  ).toEqual(d);

  expect(
    nextUnpreparedTarget(
      [
        slot(a, 'available'),
        slot(b, 'ready'),
        slot(c, 'in-water'),
        slot(d, 'available')
      ],
      d
    )
  ).toEqual(a);

  expect(
    nextUnpreparedTarget(
      [slot(a, 'ready'), slot(b, 'in-water'), slot(c, 'available')],
      c
    )
  ).toBeNull();

  expect(nextUnpreparedTarget([slot(a, 'available')], null)).toBeNull();
});

it('chooses the latest batch prep or latest actual drop when meaningful and preserves explicit zero depth', () => {
  const dropSetup = latestDropSetup([
    {
      drops: [
        { id: 'd1', placedAt: 100, bait: 'Squid', depthFt: 70 },
        { id: 'd2', placedAt: 200, bait: 'Herring', depthFt: 0 }
      ]
    }
  ]);
  expect(dropSetup).toEqual({
    setup: { bait: 'Herring', depthFt: 0 },
    at: 200
  });
  expect(dropSetup?.setup ? setupSummary(dropSetup.setup) : '').toBe(
    'Herring · 0 ft'
  );

  const batch = {
    setup: setupOf({ bait: '  Mackerel ', depthFt: 140 }),
    at: 250
  };
  expect(priorSetup(batch, dropSetup)).toEqual({
    bait: 'Mackerel',
    depthFt: 140
  });
  expect(priorSetup({ setup: batch.setup, at: 150 }, dropSetup)).toEqual({
    bait: 'Herring',
    depthFt: 0
  });

  const blankDrop = latestDropSetup([
    {
      drops: [
        { id: 'd1', placedAt: 100, bait: 'Squid', depthFt: 70 },
        { id: 'd2', placedAt: 300, bait: '', depthFt: null }
      ]
    }
  ]);
  expect(priorSetup(batch, blankDrop)).toBeNull();
});

it('applies only prior bait and depth without touching label, notes, or omitted fields', () => {
  const setup = { bait: 'Squid', depthFt: 0 };
  const draft = {
    ...emptyDraft(),
    label: 'North buoy',
    notes: 'Check line'
  };

  expect(canReuseSetup(draft, setup)).toBe(true);
  const applied = applySetup(draft, setup);
  expect(applied).toEqual({
    label: 'North buoy',
    bait: 'Squid',
    depth: '0',
    notes: 'Check line'
  });
  expect(canReuseSetup(applied, setup)).toBe(false);
  expect(canReuseSetup({ ...applied, depth: '0.0' }, setup)).toBe(false);

  const baitOnly = { bait: 'Chicken', depthFt: null };
  expect(applySetup({ ...draft, depth: '140' }, baitOnly)).toEqual({
    label: 'North buoy',
    bait: 'Chicken',
    depth: '140',
    notes: 'Check line'
  });
  expect(
    canReuseSetup({ ...draft, bait: 'CHICKEN', depth: '140' }, baitOnly)
  ).toBe(false);
});
