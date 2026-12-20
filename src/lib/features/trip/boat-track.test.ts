import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readBoatTrack, updateBoatTrack } from './boat-track';

const trip = {
  tripId: 'bay',
  startedAt: 1,
  identity: 'account:blue',
  shared: false
};
const fix = (at: number) => ({
  at,
  lat: 2,
  lon: 3 + at / 100_000_000,
  accuracyM: 5
});
const start = { kind: 'start', writer: 'red', fix: fix(100) } as const;

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps launch and fixes private across owner changes and readback', async () => {
  await updateBoatTrack(trip, start);
  expect((await readBoatTrack(trip))?.points[0]).toMatchObject(fix(100));
  expect(await readBoatTrack({ ...trip, identity: null })).toBeNull();
  expect(
    await readBoatTrack({ ...trip, identity: 'account:green' })
  ).toBeNull();
  expect(await readBoatTrack({ ...trip, tripId: 'inlet' })).toBeNull();
});

it('preserves launch and breaks the path across lost fixes, suspended watches and recording restarts', async () => {
  await updateBoatTrack(trip, start);
  const append = (at: number, gap = false) =>
    updateBoatTrack(trip, { kind: 'fix', writer: 'red', fix: fix(at), gap });
  await append(20000);
  await append(18000);
  await append(80000);
  await append(96000, true);
  await updateBoatTrack(trip, { ...start, writer: 'blue', fix: fix(112000) });
  await append(130000);
  expect((await readBoatTrack(trip))?.points.map((p) => [p.at, p.gap])).toEqual(
    [
      [100, true],
      [20000, false],
      [80000, true],
      [96000, true],
      [112000, true]
    ]
  );
});

it('checks every short sequence of competing writers and clears: stale GPS cannot recreate deleted tracks', async () => {
  const alphabet = ['red', 'blue', 'fix', 'clear'] as const;
  for (let seed = 0; seed < 64; seed++) {
    const ref = { ...trip, tripId: String(seed) };
    let owner: string | null = null;
    let count = 0;
    for (let step = 0; step < 3; step++) {
      const action = alphabet[Math.floor(seed / 4 ** step) % 4];
      const point = fix(20000 * (step + 1));
      if (action === 'clear') {
        await updateBoatTrack(ref, { kind: 'clear' });
        count = 0;
        owner = null;
      } else if (action === 'fix') {
        await updateBoatTrack(ref, {
          kind: 'fix',
          writer: 'red',
          fix: point,
          gap: false
        });
        count += Number(owner === 'red');
      } else {
        await updateBoatTrack(ref, {
          kind: 'start',
          writer: action,
          fix: point
        });
        count++;
        owner = action;
      }
      const restored = await readBoatTrack(ref);
      expect(restored?.points.length ?? 0).toBe(count);
      expect(restored?.writer ?? null).toBe(owner);
    }
  }
});

it('adopts a saved launch at most once across every pair of competing trips and principals', async () => {
  const candidates = [
    { tripId: 'local', startedAt: 200 },
    { tripId: 'second', startedAt: 300 },
    { tripId: 'earlier', startedAt: 10 },
    { tripId: 'other', startedAt: 200, identity: 'account:other' },
    { tripId: 'joined', startedAt: 200, shared: true }
  ];
  let run = 0;
  for (const first of candidates) {
    for (const second of candidates) {
      const identity = 'account:launch-' + String(++run);
      const ramp = { ...trip, tripId: null, startedAt: null, identity };
      await updateBoatTrack(ramp, start);
      await Promise.all(
        [first, second].map((choice) =>
          updateBoatTrack({ ...trip, identity, ...choice }, { kind: 'adopt' })
        )
      );
      const winner = [first, second].find(
        (choice) => choice.tripId === 'local' || choice.tripId === 'second'
      );
      expect((await readBoatTrack(ramp))?.writer).toBe(
        winner ? undefined : 'red'
      );
      for (const candidate of candidates) {
        expect(
          (await readBoatTrack({ ...trip, identity, ...candidate }))?.writer
        ).toBe(candidate === winner ? 'red' : undefined);
      }
    }
  }
});
