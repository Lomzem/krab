import { expect, it } from 'vitest';
import { activeGear, type Drop, type Trip } from '#lib/features/trip/index.js';
import { DEFAULT_MAP_FILTER, filterHides } from './map-filter';

const DAY_1 = new Date(2031, 5, 10, 22).getTime();
const DAY_2 = new Date(2031, 5, 11, 1).getTime();

const drop = (
  id: string,
  placedAt: number,
  collectedAt: number | null,
  gearId = 'pot-1'
) =>
  ({
    id,
    gearId,
    placedAt,
    position: { lat: -47, lon: -128, accuracyM: 8 },
    noPosition: null,
    label: '',
    bait: '',
    depthFt: null,
    notes: '',
    collectedAt,
    catch: null
  }) as Drop;

const tripOf = (...drops: Drop[]): Trip => ({
  id: 'trip',
  startedAt: DAY_1,
  endedAt: null,
  gear: [{ id: 'pot-1', kind: 'pot', number: 1 }],
  drops,
  next: { pot: 2, net: 1 }
});

const gearOf = (...drops: Drop[]) =>
  activeGear(tripOf(...drops), null, DAY_2, 'all');

it('hides gear when a day choice narrows a multi-day trip', () => {
  const trip = tripOf(drop('a', DAY_1, null), drop('b', DAY_2, null));

  expect(
    filterHides(
      { ...DEFAULT_MAP_FILTER, days: 'today' },
      activeGear(trip, null, DAY_2, 'today')
    )
  ).toBe(true);
  expect(
    filterHides(DEFAULT_MAP_FILTER, activeGear(trip, null, DAY_2, 'all'))
  ).toBe(false);
});

it('hides nothing with a day choice on a one-day trip', () => {
  const gear = activeGear(
    tripOf(drop('a', DAY_1, null)),
    null,
    DAY_2,
    'earlier'
  );

  expect(filterHides({ ...DEFAULT_MAP_FILTER, days: 'earlier' }, gear)).toBe(
    false
  );
});

it('hides a collected pin by default until collected gear is shown', () => {
  const gear = gearOf(drop('a', DAY_1, DAY_1 + 1));
  expect(filterHides(DEFAULT_MAP_FILTER, gear)).toBe(true);
  expect(filterHides({ ...DEFAULT_MAP_FILTER, collected: true }, gear)).toBe(
    false
  );
  expect(filterHides(DEFAULT_MAP_FILTER, gearOf(drop('b', DAY_2, null)))).toBe(
    false
  );
});

it('does not offer to reveal drops with no pin', () => {
  const unplaced = gearOf({
    ...drop('a', DAY_1, DAY_1 + 1),
    position: null,
    noPosition: 'skipped'
  });
  expect(filterHides(DEFAULT_MAP_FILTER, unplaced)).toBe(false);

  const aboard = gearOf({
    ...drop('a', DAY_1, null),
    collectedAt: null,
    catch: null,
    liftId: 'lift',
    liftedAt: DAY_1 + 1
  });
  expect(aboard.aboard).toHaveLength(1);
  expect(filterHides(DEFAULT_MAP_FILTER, aboard)).toBe(false);

  const missing = gearOf(drop('a', DAY_1, DAY_1 + 1, 'pot-missing'));
  expect(missing.counts.collected).toBe('1 collected');
  expect(filterHides(DEFAULT_MAP_FILTER, missing)).toBe(false);
});

it('hides nothing without an active trip', () => {
  expect(filterHides({ ...DEFAULT_MAP_FILTER, days: 'today' }, null)).toBe(
    false
  );
});
