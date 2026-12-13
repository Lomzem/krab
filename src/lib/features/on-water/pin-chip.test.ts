import { expect, it } from 'vitest';
import { gearMarks, pinItems, type ChipFace } from './pin-chip';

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
