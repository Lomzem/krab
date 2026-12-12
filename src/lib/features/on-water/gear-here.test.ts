import { expect, it } from 'vitest';
import { chipBoxes, pinItems } from './pin-chip';
import { groupChip, spokenItem, type HereItem } from './gear-here';

const DAY_1 = { number: 1, text: 'Day 1' };
const DAY_2 = { number: 2, text: 'Day 2' };

const pot = (
  number: number,
  day: HereItem['day'],
  uncollected = false
): HereItem => ({
  id: `pot-${String(number)}`,
  kind: 'pot',
  layer: 'past',
  mark: number,
  day,
  uncollected,
  name: `Pot ${String(number)}`,
  label: '',
  details: [],
  summary: ''
});

it('names a group by its lead gear, how many more, and status counts', () => {
  const chip = groupChip(pot(8, null), [pot(7, null), pot(8, null)]);

  expect(chip.label).toBe('Pot 8 +1 more here');
  expect(chip.more).toBe(1);
  expect(chip.uncollected).toBe(false);
});

it('shows the day of a group whose gear all went in that day', () => {
  const chip = groupChip(pot(3, DAY_1), [pot(3, DAY_1), pot(4, DAY_1)]);

  expect(chip.face.day).toEqual(DAY_1);
  expect(chip.label).toBe('Pot 3 Day 1 +1 more here');
});

it('shows no day on a group that spans days and says which days it holds', () => {
  const chip = groupChip(pot(8, DAY_2), [
    pot(1, DAY_1),
    pot(2, DAY_1),
    pot(8, DAY_2)
  ]);

  expect(chip.face.day).toBeNull();
  expect(chip.label).toBe('Pot 8 +2 more here on Day 1 and Day 2');
});

it('marks a group once when some of it is uncollected, and says how many', () => {
  const lead = pot(1, DAY_1);
  const some = groupChip(lead, [lead, pot(2, DAY_1, true)]);
  const all = groupChip(pot(3, DAY_1, true), [
    pot(3, DAY_1, true),
    pot(4, DAY_1, true)
  ]);

  expect(some.uncollected).toBe(true);
  expect(some.face.uncollected).toBe(false);
  expect(some.label).toMatch(/; 1 of 2 uncollected$/);
  expect(all.uncollected).toBe(true);
  expect(all.face.uncollected).toBe(false);
  expect(all.label).toMatch(/; all uncollected$/);
});

it('borders the +N segment like the rest of the group and names how many of each status it holds when they differ', () => {
  const collected = { ...pot(2, null), layer: 'collected' as const };
  const wet = (number: number) => ({
    ...pot(number, null),
    layer: 'in-water' as const
  });
  const mixed = groupChip(collected, [wet(1), wet(3), collected]);
  const done = groupChip(collected, [
    collected,
    { ...collected, id: 'pot-4', name: 'Pot 4' }
  ]);
  const active = groupChip(wet(1), [wet(1), wet(3)]);

  expect(mixed.face.layer).toBe('collected');
  expect(mixed.others).toBe('in-water');
  expect(mixed.label).toBe('Pot 2 +2 more here; 2 in the water, 1 collected');
  expect(done.others).toBe('collected');
  expect(done.label).toBe('Pot 2 +1 more here');
  expect(active.others).toBe('in-water');
  expect(active.label).toBe('Pot 1 +1 more here');
});

it('says a group that spans more than one spot is in this area, not here', () => {
  expect(
    groupChip(pot(1, null), [pot(1, null), pot(2, null)], true).label
  ).toBe('Pot 1 +1 more in this area');
});

it('carries the saved label into each item', () => {
  expect(
    spokenItem({
      ...pot(2, null),
      label: 'Red float',
      details: ['12 min in the water']
    })
  ).toBe('Pot 2, Red float, 12 min in the water');
  expect(
    spokenItem({
      ...pot(2, null),
      label: '',
      details: ['12 min in the water']
    })
  ).toBe('Pot 2, 12 min in the water');
});

it('keeps the full gear name and the separate drop label when similar names share a pin', () => {
  const items = ['Johnny East Offshore', 'Johnny West Offshore'].map(
    (name, index) => ({
      ...pot(index + 1, null),
      name,
      mark: name,
      label: 'Yellow buoy'
    })
  );
  const [east, west] = pinItems(items);
  expect(groupChip(west, [east, west]).label).toBe(
    'Johnny West Offshore +1 more here'
  );
  expect(spokenItem(east)).toBe('Johnny East Offshore, Yellow buoy');
  expect(east.mark).not.toEqual(west.mark);
  expect(east.mark).toContain('East');
  expect(west.mark).toContain('West');
});

it('keeps short names and ad hoc numbers intact and fits long names inside a bounded tap area', () => {
  const base = pot(7, null);
  const [legacy, named, long] = pinItems([
    base,
    { ...base, mark: 'Charlie' },
    { ...base, mark: '🌊'.repeat(100) }
  ]);
  expect(legacy.mark).toBe(7);
  expect(named.mark).toBe('Charlie');
  expect(long.mark).toMatch(/^🌊+…🌊+$/u);
  const numbered = chipBoxes(legacy, null).alone;
  expect(numbered.left + numbered.right).toBeGreaterThanOrEqual(44);
  expect(numbered.up + numbered.down).toBeGreaterThanOrEqual(44);
  const wide = chipBoxes(long, null);
  expect(wide.alone.right).toBeGreaterThan(numbered.right);
  expect(wide.leading(10).right).toBeGreaterThan(wide.alone.right);
  expect(wide.leading(10).right).toBeLessThan(110);
});
