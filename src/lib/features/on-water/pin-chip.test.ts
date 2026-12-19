import { expect, it } from 'vitest';
import { chipPlaces, gearMarks, pinItems, type ChipFace } from './pin-chip';

const marks = (names: string[]) =>
  pinItems(
    names.map((mark): ChipFace => ({
      mark,
      kind: 'pot',
      layer: 'in-water',
      day: null,
      uncollected: false
    }))
  ).map(({ mark }) => String(mark));

it('keeps a recognizable name on pins and uses the same excerpt when the strip needs one', () => {
  const names = ['Salty Dog', 'Harbor bell', 'Driftwood', 'Red👩‍🔧 offshore 🏳️‍🌈1'];
  expect(marks(names)).toEqual(['Salt…og', 'Harb…ll', 'Drif…od', 'Red👩‍🔧…🏳️‍🌈1']);
  const strip = gearMarks(names, 'strip');
  expect(names.map((name) => strip.get(name))).toEqual([
    'Salty Dog',
    'Harb…ll',
    'Driftwood',
    'Red👩‍🔧…🏳️‍🌈1'
  ]);
});

it('distinguishes both parts of similar names and repeats the mark for the same gear', () => {
  const names = [
    'TrapAEastRedZZ',
    'TrapBEastRedZZ',
    'TrapAEastBluZZ',
    'TrapBEastBluZZ'
  ];
  const shown = marks([...names, names[0]]);
  expect(new Set(shown).size).toBe(4);
  expect(shown[4]).toBe(shown[0]);
  expect(shown.every((mark) => mark.length <= 7)).toBe(true);
  expect(marks(names.toReversed())).toEqual(shown.slice(0, 4).reverse());
});

it('reserves literal names even when they match a generated excerpt', () => {
  const long = 'Northern scallop buoy near the lighthouse';
  const [excerpt] = marks([long]);
  const [short, other] = marks([excerpt, long]);
  expect(short).toBe(excerpt);
  expect(other).not.toBe(short);
});

it('keeps map footprints while a time label keeps its length, and resizes them as the label appears, widens or goes', () => {
  const placesOf = chipPlaces();
  const pot = (time: string | null) => [
    {
      id: 'pot-1',
      at: { lat: -47.123456, lon: -128.654321 },
      kind: 'pot' as const,
      layer: 'in-water' as const,
      mark: 1,
      day: null,
      uncollected: false,
      time
    }
  ];
  const hidden = placesOf(pot(null));
  const short = placesOf(pot('9m'));
  expect(short).not.toBe(hidden);
  expect(short[0]?.alone.down).toBeGreaterThan(hidden[0]?.alone.down ?? 0);
  expect(placesOf(pot('8m'))).toBe(short);
  const long = placesOf(pot('1h 05m'));
  expect(long).not.toBe(short);
  expect(long[0]?.alone.left).toBeGreaterThan(short[0]?.alone.left ?? 0);
  expect(placesOf(pot('1h 06m'))).toBe(long);
  const gone = placesOf(pot(null));
  expect(gone).not.toBe(long);
  expect(gone[0]?.alone).toEqual(hidden[0]?.alone);
  expect(placesOf(pot(null))).toBe(gone);
});

it('reserves space for a rough saved position on a single pin and a group lead, then releases it when moved to a precise fix', () => {
  const placesOf = chipPlaces();
  const gear = {
    id: 'pot-1',
    at: { lat: -47.123456, lon: -128.654321 },
    kind: 'pot' as const,
    layer: 'in-water' as const,
    mark: 'Blue',
    day: null,
    uncollected: false,
    time: null
  };
  const [rough] = placesOf([
    { ...gear, rough: { short: '980 ft', spoken: '980 feet' } }
  ]);
  const [precise] = placesOf([{ ...gear, rough: null }]);
  expect(rough.alone.left).toBeGreaterThan(precise.alone.left);
  expect(rough.leading(2).right).toBeGreaterThan(precise.leading(2).right);
});
