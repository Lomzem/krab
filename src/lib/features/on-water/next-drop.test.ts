import { Effect } from 'effect';
import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { activeGear } from '#lib/features/trip/index.js';
import { NextDrop } from './next-drop.svelte';
import { OnWater } from './on-water.svelte';

const KEY = 'krab.next-drop';

const PREPARED = {
  label: 'red float',
  bait: 'squid',
  depthFt: 40,
  notes: 'by the rock'
};

const NOTHING = { label: '', bait: '', depthFt: null, notes: '' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const phoneStorage = (entries: Record<string, string> = {}) => {
  const kept = new Map(Object.entries(entries));
  vi.stubGlobal('localStorage', {
    ...entries,
    removeItem: (key: string) => kept.delete(key),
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

const onWater = async (idb = new IDBFactory()) => {
  vi.stubGlobal('indexedDB', idb);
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

const abortNextTransaction = () => {
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
  spy.mockImplementationOnce(function (
    this: IDBDatabase,
    ...args: Parameters<IDBDatabase['transaction']>
  ) {
    spy.mockRestore();
    const tx = this.transaction(...args);
    queueMicrotask(() => {
      tx.abort();
    });
    return tx;
  });
};

const undoOffer = (water: OnWater) => {
  const offer = water.notice?.offer;
  assert(offer?.action === 'undo-drop');
  return offer;
};

it('keeps a saved next drop trimmed across a reload, and refuses a bad depth or a damaged stored draft', () => {
  const kept = phoneStorage();
  const next = new NextDrop();

  expect(next.save({ ...PREPARED, label: '  red float ' })).toBe(true);
  expect(next.save({ ...PREPARED, depthFt: -1 })).toBe(false);
  expect(JSON.parse(kept.get(KEY) ?? 'null')).toEqual(PREPARED);
  const reloaded = new NextDrop();
  expect(reloaded.details).toEqual(PREPARED);
  expect(reloaded.ready).toBe(true);

  for (const damaged of [
    JSON.stringify({ ...PREPARED, depthFt: -3 }),
    '{"label":'
  ]) {
    phoneStorage({ [KEY]: damaged });
    const empty = new NextDrop();
    expect(empty.details).toEqual(NOTHING);
    expect(empty.ready).toBe(false);
  }
});

it.each(['constructor', '__proto__'])(
  'treats %s as a gear label and keeps a blank preparation separate from the generic draft',
  (code) => {
    const kept = phoneStorage();
    const next = new NextDrop();
    expect(next.isReadyFor(code)).toBe(false);
    expect(next.detailsFor(code)).toEqual(NOTHING);
    next.save(PREPARED);
    next.saveFor(code, NOTHING);
    expect(JSON.parse(kept.get('krab.gear-roster') ?? 'null')).toHaveProperty(
      'drafts',
      { [code]: NOTHING }
    );
    next.save(NOTHING);

    const restored = new NextDrop();
    expect(restored.ready).toBe(false);
    expect(restored.isReadyFor(code)).toBe(true);
    expect(restored.detailsFor(code)).toEqual(NOTHING);
    restored.placed(restored.detailsFor(code), 'first', code);
    expect(restored.isReadyFor(code)).toBe(false);
    restored.clearFor(code);
    restored.undone('first');
    expect(new NextDrop().isReadyFor(code)).toBe(false);
  }
);

it('keeps a new preparation for the same gear through a delayed save and Undo', () => {
  phoneStorage();
  const next = new NextDrop();
  next.saveFor('Red', PREPARED);
  const original = next.detailsFor('Red');
  next.saveFor('Red', PREPARED);
  next.placed(original, 'late', 'Red');
  expect(next.isReadyFor('Red')).toBe(true);

  next.save(PREPARED);
  next.placed(next.details, 'generic');
  next.placed(next.detailsFor('Red'), 'current', 'Red');
  expect(next.isReadyFor('Red')).toBe(false);
  next.saveFor('Red', NOTHING);
  next.undone('current');
  expect(next.detailsFor('Red')).toEqual(NOTHING);
  expect(next.isReadyFor('Red')).toBe(true);
  next.undone('generic');
  expect(next.details).toEqual(PREPARED);
});

it('drops with the prepared details, clears them once the drop is saved, and brings them back when that drop is undone', async () => {
  const kept = phoneStorage();
  const water = await onWater();
  water.next.save(PREPARED);

  await water.drop('pot');
  expect(water.trip?.drops).toMatchObject([PREPARED]);
  expect(water.next.ready).toBe(false);
  expect(JSON.parse(kept.get(KEY) ?? 'null')).toEqual(NOTHING);

  await water.undo(undoOffer(water));
  expect(water.trip).toBeNull();
  expect(water.next.details).toEqual(PREPARED);
  expect(new NextDrop().details).toEqual(PREPARED);
});

it('keeps a newer next drop when the drop that used the older one is undone, and an empty next drop drops gear with no details', async () => {
  phoneStorage();
  const water = await onWater();
  water.next.save(PREPARED);
  await water.drop('pot');
  const first = undoOffer(water);

  water.next.save({ ...NOTHING, bait: 'chicken' });
  await water.undo(first);
  expect(water.next.details).toEqual({ ...NOTHING, bait: 'chicken' });

  water.next.clear();
  await water.drop('net');
  expect(water.trip?.drops).toMatchObject([NOTHING]);
  expect(water.next.ready).toBe(false);
});

it('refuses Drop again for removed gear and leaves a replacement net’s preparation intact', async () => {
  phoneStorage();
  const water = await onWater();
  water.roster.add('Red', 'pot');
  await water.drop('pot', 'Red');
  const pot = water.trip?.drops[0];
  assert(pot);
  await water.collect(pot.id);
  const collected = water.trip;
  water.roster.remove('Red');
  expect(await water.dropAgain(pot.id)).toBe(false);
  water.roster.add('Red', 'net');
  water.next.saveFor('Red', PREPARED);
  expect(await water.dropAgain(pot.id)).toBe(false);
  expect(water.trip).toEqual(collected);
  expect(new NextDrop().detailsFor('Red')).toEqual({ ...PREPARED, label: '' });
});

it('uses the named preparation on Drop again and consumes it only on commit', async () => {
  phoneStorage();
  const water = await onWater();
  water.roster.addMany('Green\nred\nBlue', 'pot', null);
  water.next.saveFor('Green', PREPARED);
  water.next.saveFor('Red', { ...NOTHING, depthFt: 70 });
  await water.drop('pot', 'Red');
  const first = water.trip?.drops[0];
  assert(first);
  await water.collect(first.id);

  const next = { ...NOTHING, depthFt: 140, bait: 'herring', notes: 'west' };
  water.next.saveFor('Red', next, 'Red');
  abortNextTransaction();
  await water.dropAgain(first.id);
  const failed = water.unsaved.at(0);
  assert(failed);
  expect(failed).toMatchObject({ name: 'Red', setup: 'herring · 140\u00a0ft' });
  expect(await water.dropAgain(first.id)).toBe(false);
  expect(await water.drop('pot', 'RED')).toBe(false);
  water.dismiss(failed.key);
  expect(await water.endTrip(water.trip.id)).toBe(false);
  expect(water.unsaved).toEqual([failed]);
  expect(new NextDrop().detailsFor('Red')).toEqual(next);
  expect(water.roster.board(null).selected?.code).toBe('red');
  const retry = water.retry(failed.key);
  water.roster.select('Blue');
  await retry;
  const gear = activeGear(water.trip, null, Date.now(), 'all');
  expect(water.roster.board(gear).selected?.code).toBe('Blue');
  expect(water.trip.drops).toMatchObject([
    { depthFt: 70 },
    { ...next, gearId: first.gearId }
  ]);
  expect(new NextDrop().isReadyFor('Red')).toBe(false);
  await water.undo(undoOffer(water));
  expect(new NextDrop().detailsFor('Red')).toEqual(next);

  await water.dropAgain(first.id);
  expect(water.trip.drops.at(-1)).toMatchObject(next);
  water.next.saveFor('Red', { ...NOTHING, depthFt: 90 });
  await water.undo(undoOffer(water));
  expect(new NextDrop().detailsFor('Red').depthFt).toBe(90);
});

it('saves a failed drop on Retry with the details from its tap, and keeps a next drop prepared while it was unsaved', async () => {
  phoneStorage();
  const water = await onWater();
  water.next.save(PREPARED);
  abortNextTransaction();

  await water.drop('pot');
  const unsaved = water.unsaved.at(0);
  expect(water.next.details).toEqual(PREPARED);
  water.next.save({ ...NOTHING, label: 'next one' });
  assert(unsaved);
  await water.retry(unsaved.key);

  expect(water.trip?.drops).toMatchObject([PREPARED]);
  expect(water.next.details).toEqual({ ...NOTHING, label: 'next one' });
});

it('keeps the saved generic draft on a refused edit or clear and accepts a retry', () => {
  phoneStorage();
  const next = new NextDrop();
  next.save(PREPARED);
  const writes = refuseWrites();
  expect(next.save({ ...PREPARED, depthFt: 140 })).toBe(false);
  expect(next.clear()).toBe(false);
  expect(next.details).toEqual(PREPARED);
  expect(new NextDrop().details).toEqual(PREPARED);
  writes.mockRestore();
  expect(next.clear()).toBe(true);
  expect(new NextDrop().ready).toBe(false);
});

it('keeps Undo after refused preparation changes and still commits drops when settings fail', async () => {
  phoneStorage();
  const water = await onWater();
  water.roster.add('North', 'pot');
  water.next.saveFor('North', PREPARED);
  await water.drop('pot', 'North');
  const undo = undoOffer(water);
  const writes = refuseWrites();
  expect(water.next.saveFor('North', NOTHING)).toBe(false);
  expect(water.next.clearFor('North')).toBe(false);
  expect(water.roster.remove('North')).toBe(false);
  writes.mockRestore();
  await water.undo(undo);
  expect(new NextDrop().detailsFor('North')).toEqual({
    ...PREPARED,
    label: ''
  });

  refuseWrites();
  await water.drop('pot', 'North');
  expect(water.trip?.drops).toMatchObject([{ ...PREPARED, label: '' }]);
  expect(water.next.isReadyFor('North')).toBe(false);
  await water.undo(undoOffer(water));
  expect(water.next.detailsFor('North').bait).toBe('squid');
  await water.drop('net');
  expect(water.trip?.drops).toMatchObject([NOTHING]);
  expect(undoOffer(water).name).toBe('Net 1');
  expect(water.notice?.text).not.toMatch(/setup not saved/i);
});

it('restores the gear selection on Undo even without a draft when storage refuses it', async () => {
  phoneStorage();
  const water = await onWater();
  water.roster.addMany('Alpha\nNorth', 'pot', null);
  water.roster.select('North');
  await water.drop('pot', 'North');
  const undo = undoOffer(water);
  refuseWrites();
  await water.undo(undo);
  expect(water.roster.board(null).selected?.code).toBe('North');
  expect(water.notice?.text).toMatch(/North removed.*setup not saved/i);
  expect(new NextDrop().roster.selected).toBe('');
});

it('leaves the next drop alone when a stale Undo finds the gear already collected', async () => {
  phoneStorage();
  const water = await onWater();
  water.roster.addMany('Alpha\nNorth', 'pot', null);
  water.next.saveFor('North', PREPARED, 'North');
  await water.drop('pot', 'North');
  const undo = undoOffer(water);
  await water.collect(undo.dropId);
  await water.undo(undo);
  expect(water.notice?.text).toMatch(/Couldn't undo.*North changed/);
  expect(water.next.isReadyFor('North')).toBe(false);
  expect(water.roster.board(null).selected?.code).toBe('Alpha');
});

it('stores exactly the Drop again setup it previews for a moved drop with zero depth, a blank preparation and a zero-depth preparation', async () => {
  phoneStorage();
  const water = await onWater();
  water.roster.addMany('Red\nBlue', 'pot', null);
  water.next.saveFor('Red', { ...NOTHING, bait: ' Clam ', depthFt: 0 });
  await water.drop('pot', 'Red');
  const placed = water.trip?.drops[0];
  assert(placed);
  expect(await water.move(placed.id)).toBe(true);
  const againAfterLift = async () => {
    const drop = water.trip?.drops.at(-1);
    assert(drop);
    expect(await water.lift(drop.id)).toBe(true);
    const lifted = water.trip?.drops.at(-1);
    const gear = water.trip?.gear.find(({ id }) => id === lifted?.gearId);
    assert(lifted && gear);
    const preview = water.roster.repeatFor(gear, lifted);
    assert(preview?.setup);
    await water.dropAgain(lifted.id);
    const stored = water.trip?.drops.at(-1);
    assert(stored && stored.id !== lifted.id);
    expect({ bait: stored.bait, depthFt: stored.depthFt }).toEqual({
      bait: preview.setup.bait,
      depthFt: preview.setup.depthFt
    });
    return [preview.summary, stored.bait, stored.depthFt];
  };

  expect(water.trip.drops.at(0)?.moves).toHaveLength(1);
  expect(await againAfterLift()).toEqual(['Clam · 0 ft', 'Clam', 0]);
  water.next.saveFor('Red', NOTHING);
  expect(await againAfterLift()).toEqual(['No bait or depth', '', null]);
  water.next.saveFor('Red', { ...NOTHING, depthFt: 0 });
  expect(await againAfterLift()).toEqual(['0 ft', '', 0]);
});

it.each(['crew-a', 'guest:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'])(
  'restores a failed preparation only for its original owner %s and consumes it once',
  async (owner) => {
    const kept = phoneStorage();
    const idb = new IDBFactory();
    const first = await onWater(idb);
    await Effect.runPromise(first.sharedStore.setOwner(owner));
    first.next.save(PREPARED);
    abortNextTransaction();
    await first.drop('pot');
    expect(first.unsaved).toHaveLength(1);

    const restored = phoneStorage(Object.fromEntries(kept));
    const water = await onWater(idb);
    expect(water.unsaved).toEqual([]);
    await Effect.runPromise(water.sharedStore.setOwner('crew-b'));
    expect(water.unsaved).toEqual([]);
    await Effect.runPromise(water.sharedStore.setOwner(owner));
    const capture = water.unsaved.at(0);
    assert(capture);
    expect(capture.name).toBe(PREPARED.label);
    await Effect.runPromise(water.sharedStore.setOwner(null));
    await water.retry(capture.key);
    water.discard(capture.key);
    expect(water.trip).toBeNull();
    await Effect.runPromise(water.sharedStore.setOwner(owner));
    expect(water.unsaved).toEqual([capture]);
    await water.retry(capture.key);
    expect(water.trip?.drops).toMatchObject([PREPARED]);
    expect(water.next.ready).toBe(false);
    phoneStorage(Object.fromEntries(restored));
    const after = await onWater(idb);
    await Effect.runPromise(after.sharedStore.setOwner(owner));
    expect(after.unsaved).toEqual([]);
    expect(after.trip?.drops).toHaveLength(1);
  }
);

it('keeps a failed discard visible and ignores a recovery copy left behind after a successful retry', async () => {
  const kept = phoneStorage();
  const idb = new IDBFactory();
  const water = await onWater(idb);
  abortNextTransaction();
  await water.drop('pot');
  const capture = water.unsaved.at(0);
  assert(capture);
  refuseWrites();
  vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
    Effect.runSync(
      Effect.die(new DOMException('Unavailable', 'SecurityError'))
    );
  });
  water.discard(capture.key);
  expect(water.unsaved).toEqual([capture]);
  expect(water.notice?.text).toContain("Couldn't discard");
  await water.retry(capture.key);
  expect(water.trip?.drops).toHaveLength(1);
  phoneStorage(Object.fromEntries(kept));
  const after = await onWater(idb);
  expect(after.unsaved).toEqual([]);
  expect(after.trip?.drops).toHaveLength(1);
});

it('a stale Retry cannot recreate a drop discarded by another tab', async () => {
  const kept = phoneStorage();
  const idb = new IDBFactory();
  const first = await onWater(idb);
  abortNextTransaction();
  await first.drop('net');
  const stale = first.unsaved.at(0);
  assert(stale);
  phoneStorage(Object.fromEntries(kept));
  const other = await onWater(idb);
  const restored = other.unsaved.at(0);
  assert(restored);
  other.discard(restored.key);
  await first.retry(stale.key);
  expect(first.unsaved).toEqual([]);
  expect(first.trip).toBeNull();
});
