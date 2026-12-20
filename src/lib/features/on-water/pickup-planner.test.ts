import { assert, expect, it } from 'vitest';
import type { GearRow } from '#lib/features/trip/index.js';
import {
  comparePickup,
  estimatePickup,
  pickupOrder,
  pickupStops,
  planningNumber,
  type StopEdit
} from './pickup-planner';

const minute = 60_000;
const start = { lat: 0, lon: -145 };
const route = {
  start,
  end: start,
  now: 0,
  knots: 6,
  haul: 2,
  deadline: 60 * minute
};

const row = (id: string, lon = start.lon): GearRow => ({
  name: id,
  gear: { id, kind: 'pot', number: 1 },
  drop: {
    id,
    gearId: id,
    placedAt: 0,
    position: { ...start, lon, accuracyM: 4 },
    noPosition: null,
    label: '',
    bait: '',
    notes: '',
    depthFt: null,
    collectedAt: null,
    catch: null
  },
  day: null,
  direction: null,
  rough: null,
  timeInWater: { short: '', spoken: '' }
});

it('charges travel, passage allowances, waiting, hauling and the final return to launch', () => {
  const a = row('a', -144.95);
  const alarm = { id: 'bell', at: 0, minutes: 40, snoozedUntil: 90 * minute };
  const stops = pickupStops(
    [{ ...a, drop: { ...a.drop, alarm } }, row('b', -144.95)],
    [],
    new Map([['b', { extra: '3' }]])
  );
  const plan = estimatePickup(stops, {
    ...route,
    end: { ...start, lon: -145.05 }
  });
  assert.isNotNull(plan);
  const first = plan.legs.get('a');
  assert.isDefined(first);
  expect(first.at).toBe(40 * minute);
  expect(first.wait / minute).toBeCloseTo(9.98, 2);
  expect(plan.legs.get('b')?.at).toBe(45 * minute);
  expect(plan.home).toBeCloseTo(6.004, 3);
  expect(plan.distance).toBeCloseTo(9.006, 3);
  expect(plan.returnAt / minute).toBeCloseTo(107.04, 2);
  expect(plan.late).toBe(true);
  expect(first.late).toBe(true);
});

it('recomputes the later soak limit after a move and removes lifted gear', () => {
  const a = row('a');
  const b = row('b');
  const edits = new Map([['a', { soak: '45' }]]);
  const moved = {
    ...a,
    drop: {
      ...a.drop,
      placedAt: 10 * minute,
      alarm: {
        id: 'alarm',
        at: 10 * minute,
        minutes: 30,
        acknowledged: true as const
      }
    }
  };
  const lifted: GearRow = {
    ...b,
    drop: {
      ...b.drop,
      liftedAt: minute,
      liftId: 'lift',
      collectedAt: null,
      catch: null
    }
  };
  const stops = pickupStops([moved, lifted], ['b', 'a'], edits);
  const plan = estimatePickup(stops, { ...route, now: 12 * minute });
  assert.isNotNull(plan);
  expect([...plan.legs.keys()]).toEqual(['a']);
  expect(plan.legs.get('a')?.at).toBe(55 * minute);
  expect(plan.returnAt).toBe(57 * minute);
});

it('moves across a fixed stop without displacing it and reconciles live changes by drop ID', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => row(id));
  const edits = new Map<string, StopEdit>([
    ['b', { fixed: true }],
    ['c', { skipped: true }]
  ]);
  const stops = pickupStops(rows, [], edits);
  const order = pickupOrder(stops, { id: 'd', to: 1 });
  expect(order).toEqual(['d', 'b', 'c', 'a']);
  const changed = pickupStops(
    [row('a'), row('e'), row('d', -146), row('c')],
    order,
    edits
  );
  expect(changed.map((stop) => [stop.id, stop.number])).toEqual([
    ['d', 1],
    ['c', null],
    ['a', 2],
    ['e', 3]
  ]);
  expect(changed[0].position?.lon).toBe(-146);
});

it('withholds a circuit when selected gear or a required input has no usable position or value', () => {
  const b = row('b');
  const rows: GearRow[] = [
    row('a'),
    { ...b, drop: { ...b.drop, position: null, noPosition: 'skipped' } }
  ];
  expect(estimatePickup(pickupStops(rows, [], new Map()), route)).toBeNull();
  const selected = pickupStops(rows, [], new Map([['b', { skipped: true }]]));
  expect(estimatePickup(selected, route)?.returnAt).toBe(2 * minute);
  for (const bad of [{ soak: '-1' }, { extra: 'invalid' }]) {
    const stops = pickupStops([row('a')], [], new Map([['a', bad]]));
    expect(estimatePickup(stops, route)).toBeNull();
  }
  for (const bad of [
    { start: null },
    { end: null },
    { knots: 0 },
    { knots: planningNumber('2e3') },
    { haul: -1 }
  ])
    expect(estimatePickup(selected, { ...route, ...bad })).toBeNull();
});

it('suggests an earlier return to launch from the current fix without changing the manual order', () => {
  const rows = [row('a', -144.95), row('b', -144.99), row('c', -144.97)];
  const stops = pickupStops(rows, ['a', 'b', 'c'], new Map());
  const end = { ...start, lon: -144.94 };
  const { plan, suggestion } = comparePickup(stops, { ...route, end });
  expect(plan?.late).toBe(true);
  assert.isNotNull(suggestion);
  expect(suggestion.order).toEqual(['b', 'c', 'a']);
  expect(suggestion.distance).toBeCloseTo(3.602, 3);
  expect(suggestion.returnAt / minute).toBeCloseTo(42.024, 3);
  expect(suggestion.late).toBe(false);
  expect(stops.map((stop) => stop.id)).toEqual(['a', 'b', 'c']);
  const back = comparePickup(stops, { ...route, start: end });
  expect(back.suggestion?.order).toEqual(['a', 'c', 'b']);
});

it('uses travel time during a soak and keeps fixed slots, skipped gear and extra travel in the preview', () => {
  const rows = [
    row('a', -144.98),
    row('x'),
    row('b', -144.985),
    row('c', -144.984),
    row('d', -144.99)
  ];
  const edits = new Map<string, StopEdit>([
    ['x', { skipped: true }],
    ['b', { fixed: true }],
    ['c', { soak: '27' }],
    ['d', { extra: '3' }]
  ]);
  const stops = pickupStops(rows, ['a', 'x', 'b', 'c', 'd'], edits);
  const trip = {
    ...route,
    end: { ...start, lon: -144.96 },
    deadline: 43 * minute
  };
  const { suggestion } = comparePickup(stops, trip);
  assert.isNotNull(suggestion);
  expect(suggestion.order).toEqual(['d', 'x', 'b', 'a', 'c']);
  expect(suggestion.returnAt / minute).toBeCloseTo(43.41, 2);
  expect(suggestion.late).toBe(true);
  const applied = pickupStops(rows, suggestion.order, edits);
  const { plan, suggestion: next } = comparePickup(applied, trip);
  expect(plan?.legs.get('d')?.at).toBeCloseTo(9.004 * minute, -2);
  expect(plan?.legs.get('c')?.at).toBe(27 * minute);
  expect(plan?.returnAt).toBe(suggestion.returnAt);
  expect(next).toBeNull();
});

it('can leave the nearest pot for the return leg when it is beside the launch', () => {
  const stops = pickupStops(
    [row('a', -144.99), row('b', -145.02)],
    [],
    new Map()
  );
  const { suggestion } = comparePickup(stops, {
    ...route,
    end: { ...start, lon: -144.99 }
  });
  assert.isNotNull(suggestion);
  expect(suggestion.order).toEqual(['b', 'a']);
  expect(suggestion.returnAt / minute).toBeCloseTo(34.02, 2);
});

it('keeps a better manual route when ready first would add a long return leg', () => {
  const stops = pickupStops(
    [row('a', -144.99), row('b', -144.95)],
    [],
    new Map([['a', { soak: '5' }]])
  );
  const end = { ...start, lon: -144.95 };
  expect(comparePickup(stops, { ...route, end }).suggestion).toBeNull();
  expect(comparePickup(stops, { ...route, start: null }).suggestion).toBeNull();
  expect(comparePickup(stops, route).suggestion).toBeNull();
});

it('accounts for every pickup in a full 300-drop circuit', () => {
  const rows = Array.from({ length: 300 }, (_, i) => row(String(i)));
  const edits = new Map([['0', { soak: '20' }]]);
  const { plan, suggestion } = comparePickup(
    pickupStops(rows, [], edits),
    route
  );
  expect(plan?.legs.size).toBe(300);
  expect(plan?.returnAt).toBe(620 * minute);
  assert.isNotNull(suggestion);
  expect(new Set(suggestion.order)).toEqual(
    new Set(rows.map(({ drop }) => drop.id))
  );
  expect(suggestion.returnAt).toBe(600 * minute);
});

const orders = ['abc', 'acb', 'bac', 'bca', 'cab', 'cba'];

it('preserves every fixed slot and honors every minimum across all three-drop orders, selections and readiness states', () => {
  const rows = ['a', 'b', 'c'].map((id) => row(id));
  for (const order of orders)
    for (let state = 0; state < 216; state++)
      checkCircuit(rows, order.split(''), state);
});

const checkCircuit = (rows: GearRow[], order: string[], state: number) => {
  const edits = new Map<string, StopEdit>();
  for (const id of order) {
    const choice = state % 6;
    edits.set(id, {
      skipped: choice < 2,
      fixed: choice >= 4,
      soak: choice % 2 ? '60' : '0'
    });
    state = Math.floor(state / 6);
  }
  const next = pickupOrder(pickupStops(rows, order, edits), 'ready');
  const selected = order.filter((id) => !edits.get(id)?.skipped);
  const plan = estimatePickup(pickupStops(rows, next, edits), {
    ...route,
    haul: 0
  });
  if (!selected.length) {
    assert.isNull(plan);
    return;
  }
  assert.isNotNull(plan);
  const ids = [...plan.legs.keys()];
  assert.sameMembers(ids, selected);
  let waiting = false;
  let lastFree = 0;
  for (const [index, id] of ids.entries()) {
    const edit = edits.get(id);
    const minimum = Number(edit?.soak);
    if (edit?.fixed) assert.equal(id, selected[index]);
    else {
      assert.isAtLeast(minimum, lastFree);
      lastFree = minimum;
    }
    waiting ||= minimum > 0;
    assert.equal(plan.legs.get(id)?.at, waiting ? 60 * minute : 0);
  }
  assert.equal(plan.returnAt, waiting ? 60 * minute : 0);
  assert.isFalse(plan.late);
};
