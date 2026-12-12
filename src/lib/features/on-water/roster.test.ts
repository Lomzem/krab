import { IDBFactory } from 'fake-indexeddb';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { activeGear } from '#lib/features/trip/index.js';
import { NextDrop } from './next-drop.svelte';
import { OnWater } from './on-water.svelte';
import { GearRoster } from './roster.svelte';

const ROSTER_KEY = 'krab.gear-roster';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const phoneStorage = (entries: Record<string, string> = {}) => {
  const kept = new Map(Object.entries(entries));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      kept.set(key, value);
    }
  });
  return kept;
};

const onWater = async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const water = new OnWater({
    latest: () => ({ lat: 0, lon: -140, accuracyM: 5, at: Date.now() }),
    denied: () => false,
    subscribe: () => () => undefined
  });
  await vi.waitFor(() => {
    expect(water.load).toBe('ready');
  });
  return water;
};

it('starts empty, keeps arbitrary pot/net labels in fixed order across reload, rejects empty and case-insensitive duplicates, and ignores damaged storage', () => {
  phoneStorage();
  const roster = new GearRoster(new NextDrop());

  expect(roster.board(null).configured).toBe(false);
  expect(roster.items).toEqual([]);

  expect(roster.add('   ', 'pot')).toBe('empty');
  expect(roster.add('  Big red ', 'pot')).toBe('added');
  expect(roster.add('North ring', 'net')).toBe('added');
  expect(roster.add('big RED', 'net')).toBe('duplicate');
  expect(roster.items).toEqual([
    { code: 'Big red', kind: 'pot' },
    { code: 'North ring', kind: 'net' }
  ]);

  const reloaded = new GearRoster(new NextDrop());
  expect(reloaded.board(null).configured).toBe(true);
  expect(reloaded.items).toEqual([
    { code: 'Big red', kind: 'pot' },
    { code: 'North ring', kind: 'net' }
  ]);

  const target = reloaded.items[0];
  expect(
    reloaded
      .prepare(target)
      .onsave({ label: '', bait: 'Squid', depthFt: null, notes: '' })
  ).toBe(true);
  expect(reloaded.remove('BIG RED')).toBe(true);
  expect(new NextDrop().isReadyFor('Big red')).toBe(false);
  expect(new GearRoster(new NextDrop()).items).toEqual([
    { code: 'North ring', kind: 'net' }
  ]);

  phoneStorage({ [ROSTER_KEY]: '{broken' });
  expect(new GearRoster(new NextDrop()).items).toEqual([]);
});

it('projects a fixed-order board with in-water, ready, available and extra active drops, advances selection, and returns no target when all gear is in water', async () => {
  phoneStorage();
  const water = await onWater();
  const roster = water.roster;
  roster.add('Red float', 'pot');
  roster.add('Blue net', 'net');

  await water.drop('pot');
  water.next.saveFor('Blue net', {
    label: 'ignored',
    bait: 'Squid',
    depthFt: 45,
    notes: 'north ledge'
  });

  const gearBefore = water.trip
    ? activeGear(water.trip, null, Date.now(), 'all')
    : null;
  const boardBefore = roster.board(gearBefore);

  expect(boardBefore.slots.map((slot) => [slot.item.code, slot.state])).toEqual(
    [
      ['Red float', 'available'],
      ['Blue net', 'ready']
    ]
  );
  expect(boardBefore.prepared).toBe(true);
  expect(boardBefore.extraInWater.map((row) => row.name)).toEqual(['Pot 1']);
  expect(boardBefore.selected).toEqual({
    code: 'Blue net',
    kind: 'net'
  });

  await water.drop('net', 'Blue net');
  const blueDrop = water.trip?.drops.find((drop) => drop.bait === 'Squid');
  expect(blueDrop?.label).toBe('');
  expect(blueDrop?.depthFt).toBe(45);
  expect(water.next.isReadyFor('Blue net')).toBe(false);

  const gearMid = water.trip
    ? activeGear(water.trip, null, Date.now(), 'all')
    : null;
  const boardMid = roster.board(gearMid);
  expect(boardMid.slots.map((slot) => [slot.item.code, slot.state])).toEqual([
    ['Red float', 'available'],
    ['Blue net', 'in-water']
  ]);
  expect(boardMid.prepared).toBe(false);
  expect(boardMid.selected).toEqual({ code: 'Red float', kind: 'pot' });

  await water.drop('pot', 'Red float');
  const gearFull = water.trip
    ? activeGear(water.trip, null, Date.now(), 'all')
    : null;
  const boardFull = roster.board(gearFull);
  expect(boardFull.allInWater).toBe(true);
  expect(boardFull.available).toEqual([]);
  expect(boardFull.selected).toBeNull();
});

it('persists coded next-drop preparation across reload and restores it on Undo unless cleared or replaced', async () => {
  phoneStorage();
  const water = await onWater();

  expect(
    water.next.saveFor('Big red', {
      label: 'duplicate',
      bait: 'Chicken',
      depthFt: 32,
      notes: 'west edge'
    })
  ).toBe(true);

  const reloaded = new NextDrop();
  expect(reloaded.isReadyFor('big red')).toBe(true);
  expect(reloaded.detailsFor('BIG RED')).toEqual({
    label: '',
    bait: 'Chicken',
    depthFt: 32,
    notes: 'west edge'
  });
  expect(reloaded.summaryFor('Big red')).toBe('Chicken · 32 ft');

  await water.drop('pot', 'Big red');
  expect(water.next.isReadyFor('Big red')).toBe(false);
  const offer = water.notice?.offer;
  assert(offer?.action === 'undo-drop');
  await water.undo(offer);
  expect(water.next.isReadyFor('Big red')).toBe(true);
  expect(water.next.detailsFor('Big red').bait).toBe('Chicken');

  water.next.clearFor('Big red');
  expect(water.next.isReadyFor('Big red')).toBe(false);
  expect(new NextDrop().isReadyFor('Big red')).toBe(false);
});

it('renames in place without changing history, taking a deployed name or moving selection', async () => {
  phoneStorage();
  const water = await onWater();
  const roster = water.roster;
  roster.add('South', 'pot');
  roster.add('East', 'net');
  roster.add('West', 'net');
  await water.drop('net', 'East');
  const first = water.trip?.drops[0];
  assert(first);
  await water.collect(first.id);
  await water.drop('pot', 'South');
  const trip = water.trip;
  assert(trip);
  const gear = activeGear(trip, null, Date.now(), 'all');
  const details = { label: '', bait: 'Fish', depthFt: 30, notes: 'ledge' };
  roster.prepare(roster.items[1]).onsave(details);
  roster.select('West');
  const [south, east] = roster.board(gear).slots;
  assert(south.state === 'in-water' && east.state === 'ready');
  expect(east.rename('  ')).toBe('empty');
  expect(east.rename('  wEST ')).toBe('duplicate');
  expect(east.rename(' eAST ')).toBe('renamed');
  expect(roster.items[1].code).toBe('eAST');
  expect(new NextDrop().detailsFor('East')).toEqual(details);
  roster.remove('South');
  const [available] = roster.board(gear).slots;
  assert(available.state === 'ready');
  expect(available.rename(' south ')).toBe('duplicate');
  expect(available.rename(' __proto__ ')).toBe('renamed');
  const next = new NextDrop();
  const restored = new GearRoster(next);
  expect(restored.items).toEqual([
    { code: '__proto__', kind: 'net' },
    { code: 'West', kind: 'net' }
  ]);
  expect(restored.board(gear).selected?.code).toBe('West');
  const selected = restored.board(gear).slots[1];
  assert(selected.state === 'available');
  expect(selected.rename('West buoy')).toBe('renamed');
  expect(new GearRoster(new NextDrop()).board(gear).selected?.code).toBe(
    'West buoy'
  );
  expect(next.isReadyFor('East')).toBe(false);
  expect(next.detailsFor('__proto__')).toEqual(details);
  expect(water.trip.gear.map(({ code }) => code)).toEqual(['East', 'South']);
});
