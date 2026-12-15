import { Effect } from 'effect';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { activeGear } from '#lib/features/trip/index.js';
import { NextDrop } from './next-drop.svelte';
import { OnWater } from './on-water.svelte';
import { gearEntry, GearRoster } from './roster.svelte';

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

const refuseWrites = () =>
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    Effect.runSync(Effect.die(new DOMException('Full', 'QuotaExceededError')));
  });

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
  expect(reloaded.summaryFor('Big red')).toBe('Chicken · 32\u00a0ft');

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

const squid = { label: '', bait: 'Squid', depthFt: 0, notes: 'ledge' };

it('keeps legacy names, selection and preparations together through refused edits and retries', () => {
  const items = [
    { code: 'North', kind: 'pot' },
    { code: '__proto__', kind: 'net' }
  ];
  phoneStorage({
    [ROSTER_KEY]: JSON.stringify(items),
    'krab.drop-gear': '__proto__',
    'krab.next-drop-gear': JSON.stringify({ ['__proto__']: squid })
  });
  const next = new NextDrop();
  const roster = new GearRoster(next);
  const checkOriginal = (current: GearRoster) => {
    expect(current.items).toEqual(items);
    expect(current.board(null).selected?.code).toBe('__proto__');
    expect(current.prepare(current.items[1]).details).toEqual(squid);
    expect(current.prepare(current.items[0]).prepared).toBe(false);
  };
  checkOriginal(roster);
  const slot = roster.board(null).slots[1];
  assert(slot.state === 'ready');
  const writes = refuseWrites();
  expect(roster.add('West', 'net')).toBe('failed');
  expect(slot.rename('Blue')).toBe('failed');
  expect(roster.remove('__proto__')).toBe(false);
  expect(roster.prepare(roster.items[0]).onsave(squid)).toBe(false);
  expect(roster.prepare(roster.items[1]).onclear()).toBe(false);
  checkOriginal(roster);
  checkOriginal(new GearRoster(new NextDrop()));
  writes.mockRestore();

  expect(slot.rename('Blue')).toBe('renamed');
  const restored = new GearRoster(new NextDrop());
  expect(restored.board(null).selected?.code).toBe('Blue');
  expect(restored.prepare(restored.items[1]).details).toEqual(squid);
  expect(restored.remove('Blue')).toBe(true);
  const fresh = new NextDrop();
  expect(new GearRoster(fresh).items).toEqual([items[0]]);
  expect(fresh.isReadyFor('__proto__')).toBe(false);
  expect(fresh.isReadyFor('Blue')).toBe(false);
});

it('keeps a preparation with its selected name when storage fills after one write', () => {
  const kept = phoneStorage();
  const roster = new GearRoster(new NextDrop());
  roster.add('First', 'pot');
  roster.add('Second', 'net');
  roster.select('First');
  refuseWrites().mockImplementationOnce((key, value) => {
    kept.set(key, value);
  });
  expect(roster.prepare(roster.items[1]).onsave(squid)).toBe(true);
  const restored = new GearRoster(new NextDrop());
  expect(restored.board(null).selected?.code).toBe('Second');
  expect(restored.prepare(restored.items[1]).details).toEqual(squid);
});

it('stages another preparation without switching the drop target after reload', async () => {
  phoneStorage();
  const water = await onWater();
  const roster = water.roster;
  roster.add('First', 'pot');
  roster.add('Second', 'net');
  expect(roster.prepare(roster.items[1]).onsave(squid, false)).toBe(true);
  expect(roster.board(null).selected?.code).toBe('First');
  const restored = new GearRoster(new NextDrop());
  expect(restored.board(null).selected?.code).toBe('First');
  expect(restored.prepare(restored.items[1]).details).toEqual(squid);

  roster.add('Third', 'net');
  await water.drop('pot', 'First');
  assert(water.trip);
  const gear = activeGear(water.trip, null, Date.now(), 'all');
  expect(roster.prepare(roster.items[1]).onclear()).toBe(true);
  const selected = roster.board(gear).selected;
  expect(selected?.code).toBe('Second');
  expect(roster.prepare(roster.items[2], selected).onsave(squid, false)).toBe(
    true
  );
  expect(new GearRoster(new NextDrop()).board(gear).selected?.code).toBe(
    'Second'
  );
});

it('reports selection failures but keeps the new selection until reload or retry', () => {
  phoneStorage();
  const roster = new GearRoster(new NextDrop());
  roster.add('First', 'net');
  roster.add('Second', 'pot');
  const writes = refuseWrites();
  expect(roster.select(' SECOND ')).toBe(false);
  expect(roster.board(null).selected?.code).toBe('Second');
  expect(new GearRoster(new NextDrop()).board(null).selected?.code).toBe(
    'First'
  );
  writes.mockRestore();
  expect(roster.select('Second')).toBe(true);
  expect(roster.select('Unknown')).toBe(false);
  expect(new GearRoster(new NextDrop()).board(null).selected?.code).toBe(
    'Second'
  );
});

it('changes kind with a ready name and refuses a stale edit without losing the preparation', () => {
  phoneStorage();
  const roster = new GearRoster(new NextDrop());
  roster.add('South', 'pot');
  roster.prepare(roster.items[0]).onsave(squid);
  const slot = roster.board(null).slots[0];
  assert(slot.state === 'ready');
  expect(slot.rename('South', 'net')).toBe('renamed');
  expect(roster.items).toEqual([{ code: 'South', kind: 'net' }]);
  expect(slot.rename('Old')).toBe('failed');
  const restored = new GearRoster(new NextDrop());
  expect(restored.board(null).selected).toEqual({ code: 'South', kind: 'net' });
  expect(restored.prepare(restored.items[0]).details).toEqual(squid);
});

it('previews and rejects the whole paste on repeated, saved or deployed names', async () => {
  phoneStorage();
  const water = await onWater();
  const roster = water.roster;
  roster.add('Big red', 'pot');
  await water.drop('net', 'Blue');
  await water.drop('pot');
  assert(water.trip);
  const gear = activeGear(water.trip, null, Date.now(), 'all');
  const writes = vi.spyOn(localStorage, 'setItem');
  const text = ' New\r\n big RED \nNEW\rnew\n Blue \n\t';
  expect(gearEntry(text, roster.items, gear)).toEqual({
    names: ['New', 'big RED', 'NEW', 'new', 'Blue'],
    duplicates: ['big RED', 'NEW', 'Blue']
  });
  expect(roster.addMany(' \n\t ', 'net', gear)).toBe('empty');
  for (const conflict of [' new ', ' BIG red', ' blue ', ' POT 1 ']) {
    expect(roster.addMany(`New\n${conflict}`, 'pot', gear)).toBe('duplicate');
  }
  const free = roster.board(gear).slots[0];
  assert(free.state === 'available');
  expect(free.rename(' BLUE ', 'net')).toBe('duplicate');
  expect(writes).not.toHaveBeenCalled();
  expect(roster.items).toEqual([{ code: 'Big red', kind: 'pot' }]);
});

const setup = { bait: ' Crab ', depthFt: 0 };
const prepared = { label: '', bait: 'Crab', depthFt: 0, notes: '' };

it.each(['prepared drop', 'unprepared drop', 'Drop again'])(
  'keeps the next ready pot selected on collection after %s',
  async (action) => {
    phoneStorage();
    const water = await onWater();
    const roster = water.roster;
    roster.addMany('Alpha\nBeta', 'pot', null);
    const [alpha, beta] = roster.items;
    let previous: string | undefined;
    if (action === 'Drop again') {
      await water.drop('pot', 'Beta');
      assert(water.trip);
      previous = water.trip.drops[0].id;
      await water.collect(previous);
    }
    const targets = action === 'prepared drop' ? [alpha, beta] : [alpha];
    expect(roster.prepareMany(targets, setup, null)).toBe('saved');
    roster.select('Beta');
    expect(roster.board(null).selected).toEqual(beta);

    if (previous) await water.dropAgain(previous);
    else await water.drop('pot', 'Beta');
    assert(water.trip);
    const deployed = activeGear(water.trip, null, Date.now(), 'all');
    expect(roster.board(deployed).selected).toEqual(alpha);
    await water.collect(deployed.inWater[0].drop.id);
    const collected = activeGear(water.trip, null, Date.now(), 'all');
    for (const current of [roster, new GearRoster(new NextDrop())]) {
      const board = current.board(collected);
      expect(board.slots.map((slot) => slot.state)).toEqual([
        'ready',
        'available'
      ]);
      expect(board.selected).toEqual(alpha);
    }
  }
);

it('saves each batch once, keeps request order for selection, and preserves other drafts across reload', () => {
  phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  next.save(squid);
  roster.add('🐙 6', 'net');
  roster.add('Other', 'net');
  const writes = vi.spyOn(localStorage, 'setItem');
  expect(
    roster.addMany(' __proto__ \r\n 南,  A \n\n constructor ', 'pot', null)
  ).toBe('added');
  expect(writes).toHaveBeenCalledTimes(1);
  const items = [
    { code: '🐙 6', kind: 'net' },
    { code: 'Other', kind: 'net' },
    { code: '__proto__', kind: 'pot' },
    { code: '南,  A', kind: 'pot' },
    { code: 'constructor', kind: 'pot' }
  ];
  expect(new GearRoster(new NextDrop()).items).toEqual(items);
  const [net, other, proto, south, last] = roster.items;
  writes.mockClear();
  expect(roster.prepareMany([south, net, proto], squid, null)).toBe('saved');
  expect(writes).toHaveBeenCalledTimes(1);
  expect(new GearRoster(new NextDrop()).board(null).selected).toEqual(items[3]);
  expect(roster.prepareMany([last], setup, null)).toBe('saved');
  const reloaded = new NextDrop();
  expect(new GearRoster(reloaded).board(null).selected).toEqual(items[3]);
  for (const code of ['南,  A', '🐙 6', '__proto__']) {
    expect(reloaded.detailsFor(code)).toEqual({ ...squid, notes: '' });
  }
  expect(reloaded.isReadyFor(other.code)).toBe(false);
  expect(reloaded.detailsFor('constructor')).toEqual(prepared);
  expect(reloaded.details).toEqual(squid);
});

it('refuses a whole preparation if a target is repeated, changed, missing, deployed or already ready', async () => {
  phoneStorage();
  const water = await onWater();
  const roster = water.roster;
  roster.addMany('Free\nRemoved\nEdited\nWet\nReady', 'net', null);
  const [free, removed, edited, wet, ready] = roster.items;
  const slot = roster.board(null).slots[2];
  assert(slot.state === 'available');
  slot.rename('Edited', 'pot');
  roster.remove(removed.code);
  roster.prepare(ready).onsave(squid);
  await water.drop('net', wet.code);
  assert(water.trip);
  const gear = activeGear(water.trip, null, Date.now(), 'all');
  const writes = vi.spyOn(localStorage, 'setItem');
  expect(roster.prepareMany([], setup, gear)).toBe('stale');
  for (const target of [
    free,
    removed,
    edited,
    wet,
    ready,
    { ...free, kind: 'pot' } as const
  ]) {
    expect(roster.prepareMany([free, target], setup, gear)).toBe('stale');
  }
  expect(roster.prepareMany([free], { ...setup, depthFt: -1 }, gear)).toBe(
    'failed'
  );
  expect(writes).not.toHaveBeenCalled();
  expect(roster.prepare(free).prepared).toBe(false);
  expect(roster.prepare(ready).details).toEqual(squid);
  expect(roster.board(gear).selected).toEqual(ready);
});

it('keeps the roster, drafts, selection and Undo intact after refused batches, then lets a newer batch replace Undo', () => {
  phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  roster.addMany('First\nSecond\nThird', 'pot', null);
  const [first, second] = roster.items;
  next.saveFor('First', squid);
  next.placed(next.detailsFor('First'), 'drop', 'First');
  roster.select('Third');
  const writes = refuseWrites();
  expect(roster.addMany('Fourth\nFifth', 'net', null)).toBe('failed');
  expect(roster.prepareMany([first, second], setup, null)).toBe('failed');
  for (const current of [roster, new GearRoster(new NextDrop())]) {
    const board = current.board(null);
    expect(board.slots.map(({ item, state }) => [item.code, state])).toEqual([
      ['First', 'available'],
      ['Second', 'available'],
      ['Third', 'available']
    ]);
    expect(board.selected?.code).toBe('Third');
  }
  writes.mockRestore();
  next.undone('drop');
  expect(new NextDrop().detailsFor('First')).toEqual(squid);
  next.placed(next.detailsFor('First'), 'again', 'First');
  expect(roster.prepareMany([first, second], setup, null)).toBe('saved');
  next.undone('again');
  expect(new NextDrop().detailsFor('First')).toEqual(prepared);
});
