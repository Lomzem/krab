import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, assert, expect, it, vi } from 'vitest';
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

  const saved = next.save({ ...PREPARED, label: '  red float ' });
  const refused = next.save({ ...PREPARED, depthFt: -1 });
  const reloaded = new NextDrop();
  phoneStorage({ [KEY]: JSON.stringify({ ...PREPARED, depthFt: -3 }) });
  const negative = new NextDrop();
  phoneStorage({ [KEY]: '{"label":' });
  const broken = new NextDrop();

  expect([saved, refused]).toEqual([true, false]);
  expect(JSON.parse(kept.get(KEY) ?? 'null')).toEqual(PREPARED);
  expect(reloaded.details).toEqual(PREPARED);
  expect(reloaded.ready).toBe(true);
  expect([negative.details, broken.details]).toEqual([NOTHING, NOTHING]);
  expect([negative.ready, broken.ready]).toEqual([false, false]);
});

it('drops with the prepared details, clears them once the drop is saved, and brings them back when that drop is undone', async () => {
  const kept = phoneStorage();
  const water = await onWater();
  water.next.save(PREPARED);

  await water.drop('pot');
  const dropped = water.trip?.drops.at(0);
  const clearedAfterDrop = water.next.ready;
  const storedAfterDrop = JSON.parse(kept.get(KEY) ?? 'null') as unknown;
  await water.undo(undoOffer(water));

  expect(dropped).toMatchObject(PREPARED);
  expect(clearedAfterDrop).toBe(false);
  expect(storedAfterDrop).toEqual(NOTHING);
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
  const afterUndo = water.next.details;
  water.next.clear();
  await water.drop('net');

  expect(afterUndo).toEqual({ ...NOTHING, bait: 'chicken' });
  expect(water.trip?.drops).toMatchObject([NOTHING]);
  expect(water.next.ready).toBe(false);
});

it('saves a failed drop on Retry with the details from its tap, and keeps a next drop prepared while it was unsaved', async () => {
  phoneStorage();
  const water = await onWater();
  water.next.save(PREPARED);
  abortNextTransaction();

  await water.drop('pot');
  const unsaved = water.notice;
  const keptWhileUnsaved = water.next.details;
  water.next.save({ ...NOTHING, label: 'next one' });
  assert(unsaved?.offer.action === 'retry');
  await water.retry(unsaved.key);

  expect(water.trip?.drops).toMatchObject([PREPARED]);
  expect(keptWhileUnsaved).toEqual(PREPARED);
  expect(water.next.details).toEqual({ ...NOTHING, label: 'next one' });
});
