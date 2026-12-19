import { Effect } from 'effect';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, assert, expect, it, vi } from 'vitest';
import {
  activeGear,
  type ActiveGear,
  type Kind,
  type SharedGearRecord
} from '#lib/features/trip/index.js';
import { NextDrop } from './next-drop.svelte';
import { OnWater } from './on-water.svelte';
import { gearEntry, GearRoster, type RosterGear } from './roster.svelte';

const ROSTER_KEY = 'krab.gear-roster';

const renameItem = async (
  roster: GearRoster,
  item: RosterGear,
  code: string,
  kind: Kind = item.kind,
  gear: ActiveGear | null = null
) => {
  const outcome = await roster.saveGear({
    item,
    code,
    kind,
    identityChanged: true,
    details: null,
    select: false,
    gear
  });
  if (outcome.kind === 'saved') return 'renamed';
  if (outcome.kind === 'empty' || outcome.kind === 'duplicate') {
    return outcome.kind;
  }
  return 'failed';
};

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

it('projects an alphabetical board with in-water, ready, available and extra active drops, advances selection, and returns no target when all gear is in water', async () => {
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
      ['Blue net', 'ready'],
      ['Red float', 'available']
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
    ['Blue net', 'in-water'],
    ['Red float', 'available']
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
  const [east, south] = roster.board(gear).slots;
  assert(south.state === 'in-water' && east.state === 'ready');
  expect(await renameItem(roster, east.item, '  ', east.item.kind, gear)).toBe(
    'empty'
  );
  expect(
    await renameItem(roster, east.item, '  wEST ', east.item.kind, gear)
  ).toBe('duplicate');
  expect(
    await renameItem(roster, east.item, ' eAST ', east.item.kind, gear)
  ).toBe('renamed');
  expect(roster.items[1].code).toBe('eAST');
  expect(new NextDrop().detailsFor('East')).toEqual(details);
  roster.remove('South');
  const [available] = roster.board(gear).slots;
  assert(available.state === 'ready');
  expect(
    await renameItem(
      roster,
      available.item,
      ' south ',
      available.item.kind,
      gear
    )
  ).toBe('duplicate');
  expect(
    await renameItem(
      roster,
      available.item,
      ' __proto__ ',
      available.item.kind,
      gear
    )
  ).toBe('renamed');
  const next = new NextDrop();
  const restored = new GearRoster(next);
  expect(restored.items).toEqual([
    { code: '__proto__', kind: 'net' },
    { code: 'West', kind: 'net' }
  ]);
  expect(restored.board(gear).selected?.code).toBe('West');
  const selected = restored.board(gear).slots[1];
  assert(selected.state === 'available');
  expect(
    await renameItem(
      restored,
      selected.item,
      'West buoy',
      selected.item.kind,
      gear
    )
  ).toBe('renamed');
  expect(new GearRoster(new NextDrop()).board(gear).selected?.code).toBe(
    'West buoy'
  );
  expect(next.isReadyFor('East')).toBe(false);
  expect(next.detailsFor('__proto__')).toEqual(details);
  expect(water.trip.gear.map(({ code }) => code)).toEqual(['East', 'South']);
});

const squid = { label: '', bait: 'Squid', depthFt: 0, notes: 'ledge' };

it('keeps legacy names, selection and preparations together through refused edits and retries', async () => {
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
  const slot = roster.board(null).slots[0];
  assert(slot.state === 'ready');
  const writes = refuseWrites();
  expect(roster.add('West', 'net')).toBe('failed');
  expect(await renameItem(roster, slot.item, 'Blue')).toBe('failed');
  expect(roster.remove('__proto__')).toBe(false);
  expect(roster.prepare(roster.items[0]).onsave(squid)).toBe(false);
  expect(roster.prepare(roster.items[1]).onclear()).toBe(false);
  checkOriginal(roster);
  checkOriginal(new GearRoster(new NextDrop()));
  writes.mockRestore();

  expect(await renameItem(roster, slot.item, 'Blue')).toBe('renamed');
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

it('changes kind with a ready name and refuses a stale edit without losing the preparation', async () => {
  phoneStorage();
  const roster = new GearRoster(new NextDrop());
  roster.add('South', 'pot');
  roster.prepare(roster.items[0]).onsave(squid);
  const slot = roster.board(null).slots[0];
  assert(slot.state === 'ready');
  expect(await renameItem(roster, slot.item, 'South', 'net')).toBe('renamed');
  expect(roster.items).toEqual([{ code: 'South', kind: 'net' }]);
  expect(await renameItem(roster, slot.item, 'Old')).toBe('failed');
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
  expect(await renameItem(roster, free.item, ' BLUE ', 'net', gear)).toBe(
    'duplicate'
  );
  expect(writes).not.toHaveBeenCalled();
  expect(roster.items).toEqual([{ code: 'Big red', kind: 'pot' }]);
});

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
    for (const target of targets) {
      expect(roster.prepare(target).onsave(prepared)).toBe(true);
    }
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

it('saves added gear once in order across reload, handling special names while preserving other drafts', () => {
  const kept = phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  next.save(squid);
  roster.add('🐙 6', 'net');
  roster.add('Other', 'net');
  roster.prepare(roster.items[0]).onsave(squid);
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
  expect(JSON.parse(kept.get(ROSTER_KEY) ?? 'null')).toEqual({
    items,
    selected: '🐙 6',
    drafts: { '🐙 6': squid }
  });
  const reloaded = new NextDrop();
  expect(new GearRoster(reloaded).items).toEqual(items);
  expect(reloaded.detailsFor('🐙 6')).toEqual(squid);
  expect(reloaded.isReadyFor('Other')).toBe(false);
  expect(reloaded.details).toEqual(squid);
});

it('keeps the roster, drafts, selection and Undo intact after a refused addMany write', () => {
  phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  roster.addMany('First\nSecond\nThird', 'pot', null);
  next.saveFor('First', squid);
  next.placed(next.detailsFor('First'), 'drop', 'First');
  roster.select('Third');
  const writes = refuseWrites();
  expect(roster.addMany('Fourth\nFifth', 'net', null)).toBe('failed');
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
});

it('sorts board slots and available gear naturally by name without mutating persisted insertion order', () => {
  phoneStorage();
  const roster = new GearRoster(new NextDrop());
  const seeded = ['C3', 'C2', 'B1', 'C1', 'Pot 10', 'Pot 2'];
  expect(roster.addMany(seeded.join('\n'), 'pot', null)).toBe('added');

  expect(roster.items.map(({ code }) => code)).toEqual(seeded);

  const board = roster.board(null);
  const expected = ['B1', 'C1', 'C2', 'C3', 'Pot 2', 'Pot 10'];
  expect(board.slots.map(({ item }) => item.code)).toEqual(expected);
  expect(board.available.map(({ item }) => item.code)).toEqual(expected);
  expect(board.selected?.code).toBe('B1');
});

it('keeps an Available item Available and selection unchanged on identity-only save', async () => {
  phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  roster.addMany('Alpha\nBeta', 'pot', null);
  roster.select('Alpha');

  const beta = roster.items[1];
  expect(
    await roster.saveGear({
      item: beta,
      code: 'Gamma',
      kind: 'net',
      identityChanged: true,
      details: null,
      select: true,
      currentSelected: roster.board(null).selected,
      gear: null
    })
  ).toEqual({ kind: 'saved', code: 'Gamma' });

  for (const current of [roster, new GearRoster(new NextDrop())]) {
    const board = current.board(null);
    expect(
      board.slots.map(({ item, state }) => [item.code, item.kind, state])
    ).toEqual([
      ['Alpha', 'pot', 'available'],
      ['Gamma', 'net', 'available']
    ]);
    expect(board.selected?.code).toBe('Alpha');
    expect(board.prepared).toBe(false);
  }
});

it('commits combined solo rename and preparation in one write and mutates nothing on failure', async () => {
  phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  roster.addMany('Alpha\nBeta', 'pot', null);
  const beta = roster.items[1];

  const refused = refuseWrites();
  expect(
    await roster.saveGear({
      item: beta,
      code: 'Beta net',
      kind: 'net',
      identityChanged: true,
      details: squid,
      select: true,
      currentSelected: roster.board(null).selected,
      gear: null
    })
  ).toEqual({ kind: 'prep-failed' });
  expect(roster.items).toEqual([
    { code: 'Alpha', kind: 'pot' },
    { code: 'Beta', kind: 'pot' }
  ]);
  expect(next.isReadyFor('Beta')).toBe(false);
  expect(next.isReadyFor('Beta net')).toBe(false);
  expect(new GearRoster(new NextDrop()).items).toEqual(roster.items);
  refused.mockRestore();

  const writes = vi.spyOn(localStorage, 'setItem');
  expect(
    await roster.saveGear({
      item: beta,
      code: 'Beta net',
      kind: 'net',
      identityChanged: true,
      details: squid,
      select: true,
      currentSelected: roster.board(null).selected,
      gear: null
    })
  ).toEqual({ kind: 'saved', code: 'Beta net' });
  expect(writes).toHaveBeenCalledTimes(1);

  for (const current of [roster, new GearRoster(new NextDrop())]) {
    const board = current.board(null);
    expect(
      board.slots.map(({ item, state }) => [item.code, item.kind, state])
    ).toEqual([
      ['Alpha', 'pot', 'available'],
      ['Beta net', 'net', 'ready']
    ]);
    expect(board.selected?.code).toBe('Beta net');
  }
});

it('validates before writing, skips landed prep on shared retry, and sends captured expectedRev', async () => {
  phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  let records: SharedGearRecord[] = [
    {
      gearId: 'g1',
      code: 'R1',
      kind: 'pot',
      number: 0,
      inRoster: true,
      deleted: false,
      kindRev: 0,
      rev: 3,
      updatedBy: 'host'
    },
    {
      gearId: 'g2',
      code: 'R2',
      kind: 'pot',
      number: 0,
      inRoster: true,
      deleted: false,
      kindRev: 0,
      rev: 1,
      updatedBy: 'host'
    }
  ];
  let liveRev = 3;
  let renameSucceeds = false;
  const renameCalls: {
    gearId: string;
    code: string;
    kind: Kind;
    expectedRev?: number;
  }[] = [];

  next.setSharedSession('sess-1', records);
  roster.setSharedBridge({
    active: () => true,
    revOf: (gearId) => (gearId === 'g1' ? liveRev : 1),
    upsert: () => Promise.resolve(true),
    rename: (gearId, code, kind, expectedRev) => {
      renameCalls.push({ gearId, code, kind, expectedRev });
      if (!renameSucceeds) return Promise.resolve(false);
      records = records.map((entry) =>
        entry.gearId === gearId
          ? { ...entry, code, kind, rev: entry.rev + 1 }
          : entry
      );
      next.setSharedSession('sess-1', records);
      return Promise.resolve(true);
    },
    remove: () => Promise.resolve(true)
  });

  const openedItem = roster.items[0];
  const openedRev = roster.sharedRevOf(openedItem.gearId);
  expect(openedRev).toBe(3);

  const writesBeforeDup = vi.spyOn(localStorage, 'setItem');
  expect(
    await roster.saveGear({
      item: openedItem,
      code: 'R2',
      kind: 'net',
      identityChanged: true,
      details: squid,
      select: true,
      currentSelected: roster.board(null).selected,
      gear: null,
      expectedRev: openedRev
    })
  ).toEqual({ kind: 'duplicate' });
  expect(writesBeforeDup).not.toHaveBeenCalled();
  expect(renameCalls).toEqual([]);
  writesBeforeDup.mockRestore();

  const refused = refuseWrites();
  expect(
    await roster.saveGear({
      item: openedItem,
      code: 'R10',
      kind: 'net',
      identityChanged: true,
      details: squid,
      select: true,
      currentSelected: roster.board(null).selected,
      gear: null,
      expectedRev: openedRev
    })
  ).toEqual({ kind: 'prep-failed' });
  expect(renameCalls).toEqual([]);
  refused.mockRestore();

  liveRev = 4;
  expect(
    await roster.saveGear({
      item: openedItem,
      code: 'R10',
      kind: 'net',
      identityChanged: true,
      details: squid,
      select: true,
      currentSelected: roster.board(null).selected,
      gear: null,
      expectedRev: openedRev
    })
  ).toEqual({ kind: 'rename-failed', prepSaved: squid });
  expect(next.isReadyFor('R1', 'g1')).toBe(true);
  expect(next.detailsFor('R1', 'g1')).toEqual(squid);
  expect(renameCalls).toEqual([
    { gearId: 'g1', code: 'R10', kind: 'net', expectedRev: 3 }
  ]);

  renameSucceeds = true;
  const retryWrites = vi.spyOn(localStorage, 'setItem');
  expect(
    await roster.saveGear({
      item: openedItem,
      code: 'R10',
      kind: 'net',
      identityChanged: true,
      details: squid,
      select: true,
      currentSelected: roster.board(null).selected,
      gear: null,
      expectedRev: openedRev
    })
  ).toEqual({ kind: 'saved', code: 'R10' });
  expect(retryWrites).not.toHaveBeenCalled();
  expect(renameCalls).toHaveLength(2);
  expect(renameCalls[1]).toEqual({
    gearId: 'g1',
    code: 'R10',
    kind: 'net',
    expectedRev: 3
  });
  expect(next.isReadyFor('R10', 'g1')).toBe(true);
  expect(next.detailsFor('R10', 'g1')).toEqual(squid);

  liveRev = 4;
  expect(roster.snapshotOf(openedItem)).toEqual({
    item: { code: 'R10', kind: 'net', gearId: 'g1' },
    expectedRev: 4
  });
  records = records.filter((entry) => entry.gearId !== 'g1');
  next.setSharedSession('sess-1', records);
  expect(roster.snapshotOf(openedItem)).toBeNull();
});

const batch = (item: RosterGear, ...also: RosterGear[]) => ({
  item,
  also,
  code: item.code,
  kind: item.kind,
  identityChanged: false,
  details: { ...squid, label: 'Do not copy' },
  select: true,
  gear: null
});

it('prepares selected gear in one write without copying a name or type and keeps edits independent', async () => {
  phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  roster.addMany('A\nB\nC', 'pot', null);
  roster.add('D', 'net');
  const [a, b, , d] = roster.items;
  const input = batch(b, a, d);
  const refused = refuseWrites();
  expect(await roster.saveGear(input)).toEqual({ kind: 'prep-failed' });
  expect(
    roster.board(null).slots.every((slot) => slot.state === 'available')
  ).toBe(true);
  refused.mockRestore();
  const writes = vi.spyOn(localStorage, 'setItem');
  expect(await roster.saveGear(input)).toEqual({ kind: 'saved', code: 'B' });
  expect(writes).toHaveBeenCalledTimes(1);
  const restored = new NextDrop();
  const board = new GearRoster(restored).board(null);
  expect(board.selected?.code).toBe('B');
  expect(
    board.slots.map(({ item, state }) => [item.code, item.kind, state])
  ).toEqual([
    ['A', 'pot', 'ready'],
    ['B', 'pot', 'ready'],
    ['C', 'pot', 'available'],
    ['D', 'net', 'ready']
  ]);
  expect(restored.detailsFor('D')).toEqual(squid);
  next.saveFor('A', { ...squid, depthFt: 120 });
  next.placed(next.detailsFor('D'), 'drop-D', 'D');
  expect(next.isReadyFor('D')).toBe(false);
  next.undone('drop-D', 'D');
  expect(next.detailsFor('A').depthFt).toBe(120);
  expect(next.detailsFor('B')).toEqual(squid);
  expect(next.detailsFor('D')).toEqual(squid);
});

it('refuses the entire preparation if any gear is already ready, replaced, deployed, or being renamed', async () => {
  phoneStorage();
  const water = await onWater();
  const roster = water.roster;
  roster.addMany('A\nB\nC\nD\nE', 'pot', null);
  const [a, b, c, d, e] = roster.items;
  roster.remove('B');
  roster.add('B', 'pot');
  roster.prepare(c).onsave(prepared);
  await water.drop('pot', 'D');
  assert(water.trip);
  const gear = activeGear(water.trip, null, Date.now(), 'all');
  const writes = vi.spyOn(localStorage, 'setItem');
  for (const input of [
    batch(a, e, e),
    batch(a, e, b),
    batch(a, e, c),
    batch(a, e, d),
    batch(d, e),
    { ...batch(a, e), identityChanged: true, code: 'Z' }
  ]) {
    expect((await roster.saveGear({ ...input, gear })).kind).not.toBe('saved');
  }
  expect(writes).not.toHaveBeenCalled();
  expect(water.next.detailsFor('C')).toEqual(prepared);
});

it('rechecks shared identities and writes all preparations only to the current device session', async () => {
  const kept = phoneStorage();
  const next = new NextDrop();
  const roster = new GearRoster(next);
  const records: SharedGearRecord[] = ['A', 'B', 'C'].map((code) => ({
    gearId: 'id-' + code,
    code,
    kind: 'pot',
    number: 0,
    inRoster: true,
    deleted: false,
    kindRev: 0,
    rev: 1,
    updatedBy: 'host'
  }));
  next.setSharedSession('one', records);
  const send = vi.fn(() => Promise.resolve(true));
  roster.setSharedBridge({
    active: () => true,
    upsert: send,
    rename: send,
    remove: send
  });
  roster.prepare(roster.items[1]).onsave(squid);
  const selection = () =>
    batch(roster.items[1], roster.items[0], roster.items[2]);
  const writes = vi.spyOn(localStorage, 'setItem');
  for (const change of [
    { code: 'New' },
    { kind: 'net' as const },
    { gearId: 'replacement' },
    { deleted: true }
  ]) {
    next.setSharedSession('one', records);
    const input = selection();
    next.setSharedSession('one', [
      records[0],
      records[1],
      { ...records[2], ...change }
    ]);
    expect((await roster.saveGear(input)).kind).not.toBe('saved');
  }
  next.setSharedSession('one', records);
  const renamed = selection();
  next.setSharedSession('one', [
    records[0],
    { ...records[1], code: 'New' },
    records[2]
  ]);
  expect((await roster.saveGear(renamed)).kind).not.toBe('saved');
  expect(writes).not.toHaveBeenCalled();
  writes.mockRestore();
  next.setSharedSession('one', records);
  const input = selection();
  next.setSharedSession('one', records);
  const refused = refuseWrites();
  expect(await roster.saveGear(input)).toEqual({ kind: 'prep-failed' });
  expect(roster.board(null).slots.map((slot) => slot.state)).toEqual([
    'available',
    'ready',
    'available'
  ]);
  refused.mockRestore();
  const saved = vi.spyOn(localStorage, 'setItem');
  expect(await roster.saveGear(input)).toEqual({ kind: 'saved', code: 'B' });
  expect(saved).toHaveBeenCalledTimes(1);
  expect(JSON.parse(kept.get('krab.shared-prep.one') ?? 'null')).toEqual({
    selectedGearId: 'id-B',
    drafts: { 'id-A': squid, 'id-B': squid, 'id-C': squid }
  });
  expect(send).not.toHaveBeenCalled();
  next.setSharedSession('two', records);
  expect((await roster.saveGear(input)).kind).not.toBe('saved');
  expect(saved).toHaveBeenCalledTimes(1);
  expect(
    roster.board(null).slots.every((slot) => slot.state === 'available')
  ).toBe(true);
});
