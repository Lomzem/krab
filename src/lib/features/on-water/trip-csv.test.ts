import { Effect } from 'effect';
import { IDBFactory } from 'fake-indexeddb';
import { assert, expect, it } from 'vitest';
import { tripBook, type Drop, type Trip } from '#lib/features/trip/index.js';
import { tripsCsv } from './trip-csv';

const drop = {
  id: 'd1',
  gearId: 'g1',
  placedAt: 3000,
  position: { lat: -47.125, lon: -128.625, accuracyM: 8 },
  noPosition: null,
  label: 'Reef',
  bait: 'Squid',
  depthFt: 0,
  notes: '',
  collectedAt: null,
  catch: null
} satisfies Drop;

const trip: Trip = {
  id: 't1',
  startedAt: 0,
  endedAt: null,
  gear: [{ id: 'g1', kind: 'net', number: 2, code: 'Blue Star' }],
  next: { pot: 1, net: 3 },
  drops: [drop]
};

it('ends each previous soak at relocation and counts the catch only at collection', () => {
  const moved: Drop = {
    ...drop,
    moves: [
      { placedAt: 1000, position: null, noPosition: 'denied' },
      {
        placedAt: 2000,
        position: { lat: -47, lon: -128, accuracyM: 4 },
        noPosition: null
      }
    ],
    collectedAt: 4000,
    catch: {
      dungeness: { kept: 0, released: 1 },
      rock: { kept: 2, released: 3 },
      unspecified: { kept: 4, released: 5 }
    }
  };
  const csv = tripsCsv([{ ...trip, endedAt: 5000, drops: [moved] }]);
  const common =
    't1,1970-01-01T00:00:00.000Z,1970-01-01T00:00:05.000Z,g1,Blue Star,net,2,d1,';
  expect(csv.split('\r\n')).toEqual([
    'trip_id,trip_started_utc,trip_ended_utc,gear_id,gear_code,kind,gear_number,drop_id,soak_number,label,placed_utc,soak_ended_utc,status,latitude,longitude,accuracy_m,no_position,bait,depth_ft,notes,dungeness_kept,dungeness_released,rock_kept,rock_released,unspecified_kept,unspecified_released',
    common +
      '1,Reef,1970-01-01T00:00:01.000Z,1970-01-01T00:00:02.000Z,relocated,,,,denied,Squid,0,,,,,,,',
    common +
      '2,Reef,1970-01-01T00:00:02.000Z,1970-01-01T00:00:03.000Z,relocated,-47,-128,4,,Squid,0,,,,,,,',
    common +
      '3,Reef,1970-01-01T00:00:03.000Z,1970-01-01T00:00:04.000Z,collected,-47.125,-128.625,8,,Squid,0,,0,1,2,3,4,5',
    ''
  ]);
});

it('leaves latitude, longitude and accuracy out of every soak when asked, keeping notes and no-position reasons', () => {
  const moved: Drop = {
    ...drop,
    notes: 'Near -47.1',
    moves: [
      {
        placedAt: 1000,
        position: { lat: -47, lon: -128, accuracyM: 4 },
        noPosition: null
      }
    ]
  };
  const unmapped: Drop = {
    ...drop,
    id: 'd2',
    position: null,
    noPosition: 'denied'
  };
  const csv = tripsCsv([{ ...trip, drops: [moved, unmapped] }], false);
  const common = 't1,1970-01-01T00:00:00.000Z,,g1,Blue Star,net,2,';
  expect(csv.split('\r\n')).toEqual([
    'trip_id,trip_started_utc,trip_ended_utc,gear_id,gear_code,kind,gear_number,drop_id,soak_number,label,placed_utc,soak_ended_utc,status,no_position,bait,depth_ft,notes,dungeness_kept,dungeness_released,rock_kept,rock_released,unspecified_kept,unspecified_released',
    common +
      'd1,1,Reef,1970-01-01T00:00:01.000Z,1970-01-01T00:00:03.000Z,relocated,,Squid,0,Near -47.1,,,,,,',
    common +
      'd1,2,Reef,1970-01-01T00:00:03.000Z,,active,,Squid,0,Near -47.1,,,,,,',
    common + 'd2,1,Reef,1970-01-01T00:00:03.000Z,,active,denied,Squid,0,,,,,,,',
    ''
  ]);
});

it('exports each soak’s bait and depth after reopening and keeps later edits on Undo', async () => {
  const idb = new IDBFactory();
  let at = 1000;
  const open = () =>
    tripBook({
      idb,
      clock: { now: () => at, sleepUntil: () => Effect.void },
      positions: {
        latest: () => ({ ...drop.position, at }),
        denied: () => false,
        subscribe: () => () => undefined
      },
      stored: () => undefined
    });
  const run = Effect.runPromise;
  const book = open();
  const { drop: pot } = await run(book.placeDrop({ kind: 'pot' }).result);
  at = 2000;
  await run(book.moveDrop(pot.id));
  const details = { label: 'Reef', bait: 'Squid', depthFt: 0, notes: '' };
  await run(book.saveDrop(pot.id, { details, catch: null }, null));
  at = 3000;
  const { move } = await run(book.moveDrop(pot.id));
  const latest = { label: 'Bay', bait: 'Fish', depthFt: 45, notes: 'Calm' };
  await run(book.saveDrop(pot.id, { details: latest, catch: null }, null));

  const reopened = open();
  const { active } = await run(reopened.trips());
  assert(active);
  const [, first, second, current] = tripsCsv([active]).split('\r\n');
  expect(first).toContain(',1,Bay,');
  expect(first).toContain(',relocated,-47.125,-128.625,8,,,,Calm,');
  expect(second).toContain(',relocated,-47.125,-128.625,8,,Squid,0,Calm,');
  expect(current).toContain(',active,-47.125,-128.625,8,,Fish,45,Calm,');

  const undone = await run(reopened.undoMove(move));
  expect(undone.trip.drops[0]).toMatchObject({ placedAt: 2000, ...latest });
});

it('leaves missing counts blank and keeps recorded zeroes and drop labels distinct from gear codes', () => {
  const csv = tripsCsv([
    {
      ...trip,
      gear: [{ id: 'g1', kind: 'pot', number: 1 }],
      drops: [
        {
          ...drop,
          id: 'aboard',
          placedAt: 1000,
          liftedAt: 2000,
          liftId: 'lift'
        },
        { ...drop, collectedAt: 4000 },
        {
          ...drop,
          id: 'd2',
          placedAt: 5000,
          collectedAt: 6000,
          catch: {
            dungeness: { kept: 0, released: 0 },
            rock: { kept: 0, released: 0 }
          }
        }
      ]
    }
  ]);
  expect(csv).toContain(',g1,,pot,1,d1,1,Reef,');
  expect(csv).toContain(
    ',aboard,1,Reef,1970-01-01T00:00:01.000Z,1970-01-01T00:00:02.000Z,lifted,-47.125,-128.625,8,,Squid,0,,,,,,,\r\n'
  );
  expect(csv).toContain(',collected,-47.125,-128.625,8,,Squid,0,,,,,,,\r\n');
  expect(csv).toContain(
    ',collected,-47.125,-128.625,8,,Squid,0,,0,0,0,0,,\r\n'
  );
});

it('escapes quoted multiline fields and neutralizes formulas without changing negative coordinates', () => {
  const csv = tripsCsv([
    {
      ...trip,
      gear: [{ id: 'g1', kind: 'net', number: 2, code: '=1+1' }],
      drops: [
        { ...drop, label: ' \t+1', bait: '-1', notes: '@sum(1,2)\r\n"雪"' }
      ]
    }
  ]);
  expect(csv).toContain(`,g1,'=1+1,net,2,d1,1,"' \t+1",`);
  expect(csv).toContain(
    `,active,-47.125,-128.625,8,,'-1,0,"'@sum(1,2)\r\n""雪""",`
  );
});
