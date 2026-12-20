import { Effect } from 'effect';
import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { tripBook, type Drop, type Trip } from '#lib/features/trip/index.js';
import type { CatchDraft } from './details-draft';
import { GearSheetSession, type SheetOrigin } from './gear-sheet.svelte';
import { OnWater, type SaveProblem } from './on-water.svelte';

const T0 = Date.UTC(2026, 5, 1, 13, 0, 0);

afterEach(() => {
  vi.unstubAllGlobals();
});

const dropOf = (id: string, gearId: string, collectedAt: number | null) =>
  ({
    id,
    gearId,
    placedAt: T0,
    position: null,
    noPosition: 'skipped',
    label: '',
    bait: '',
    depthFt: null,
    notes: '',
    collectedAt,
    catch: null
  }) as Drop;

const TRIP: Trip = {
  id: 'trip',
  startedAt: T0,
  endedAt: null,
  gear: [
    { id: 'g1', kind: 'pot', number: 1 },
    { id: 'g2', kind: 'pot', number: 2 }
  ],
  drops: [dropOf('d1', 'g1', T0 + 60_000), dropOf('d2', 'g2', null)],
  next: { pot: 3, net: 1 }
};

const deferred = <A>() => {
  let resolve: (value: A) => void = () => {};
  const promise = new Promise<A>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

const settled = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const origin = (dropId: string): SheetOrigin => ({
  dropId,
  from: 'list',
  returnFocus: () => null
});

type SheetCommands = ConstructorParameters<typeof GearSheetSession>[0];

const sessionWith = (overrides: Partial<SheetCommands> = {}) => {
  const commands: SheetCommands = {
    trips: () => [TRIP],
    prepared: () => [],
    adjustSoak: vi.fn(() => Promise.resolve(null)),
    save: vi.fn(() => Promise.resolve(null)),
    reassign: vi.fn(() => Promise.resolve(null)),
    collect: vi.fn(() => Promise.resolve()),
    lift: vi.fn(() => Promise.resolve(true)),
    undoLift: vi.fn(() => Promise.resolve(true)),
    move: vi.fn(() => Promise.resolve(true)),
    remove: vi.fn(() => Promise.resolve(true)),
    undoCollect: vi.fn(() => Promise.resolve()),
    saving: () => false,
    placementBlocked: () => false,
    observeStored: vi.fn(),
    dropAgain: vi.fn(),
    saveLost: vi.fn(),
    showOnMap: vi.fn(),
    ...overrides
  };
  return { session: new GearSheetSession(commands), commands };
};

const positionsAt = (here: { lat: number }) => ({
  latest: () => ({ lat: here.lat, lon: -140, accuracyM: 5, at: Date.now() }),
  denied: () => false,
  subscribe: () => () => undefined
});

const onWaterSheet = async ({
  collected,
  code
}: {
  collected: boolean;
  code?: string;
}) => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const here = { lat: 0 };
  const water = new OnWater(positionsAt(here));
  await vi.waitFor(() => {
    expect(water.load).toBe('ready');
  });
  await water.drop('pot', code);
  const dropId = water.trip?.drops[0]?.id;
  assert(dropId);
  if (collected) await water.collect(dropId);
  const session = new GearSheetSession({
    trips: () => (water.trip ? [water.trip, ...water.past] : water.past),
    prepared: () => [],
    adjustSoak: (tripId, op) => water.adjustSoak(tripId, op),
    save: (id, edit, kind) => water.save(id, edit, kind),
    reassign: (id, code, swapId) => water.reassign(id, code, swapId),
    collect: (id) => water.collect(id),
    lift: (id) => water.lift(id),
    undoLift: (id, name) => water.undoLift(id, name),
    move: (id) => water.move(id),
    remove: (id) => water.remove(id),
    undoCollect: (id, name) => water.undoCollect(id, name),
    saving: (id) => water.saving(id),
    placementBlocked: (code, id) => water.placementBlocked(code, id),
    observeStored: (observer) => {
      water.observeStored(observer);
    },
    dropAgain: vi.fn(),
    saveLost: vi.fn(),
    showOnMap: vi.fn()
  });
  const stored = () => water.trip?.drops.find((drop) => drop.id === dropId);
  return { water, session, dropId, stored, here };
};

const collectedOnWater = () => onWaterSheet({ collected: true });

it('uses the corrected gear name for a move and its Undo', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const positions = positionsAt({ lat: 0 });
  const book = tripBook({ positions, stored: () => {} });
  const { drop } = await Effect.runPromise(
    book.placeDrop({ kind: 'pot', code: 'Red' }).result
  );
  const water = new OnWater(positions);
  await water.move(drop.id);
  expect(water.notice?.text).toBe('Red moved');
  expect(await water.reassign(drop.id, 'Blue', null)).toBeNull();
  expect(water.notice?.text).toBe('Blue moved');
  const offer = water.notice?.offer;
  assert(offer?.action === 'undo-move');
  expect(offer.name).toBe('Blue');
  await water.undo(offer);
  expect(water.notice?.text).toBe('Blue moved back');
});

const namedTrip: Trip = {
  ...TRIP,
  gear: [
    { id: 'g1', kind: 'pot', number: 1, code: 'Johnny' },
    { id: 'g2', kind: 'pot', number: 2, code: 'Red' },
    { id: 'g3', kind: 'pot', number: 3, code: 'Blue' }
  ],
  drops: [...TRIP.drops, { ...dropOf('d3', 'g3', null), placedAt: T0 + 60_000 }]
};

it('offers collected labels only for later drops and identifies the exact in-water drop for a swap', () => {
  const { session } = sessionWith({ trips: () => [namedTrip] });
  const roster = [
    { code: 'RED', kind: 'pot' },
    { code: 'Pot 10', kind: 'pot' },
    { code: 'Johnny', kind: 'pot' },
    { code: 'Pot 2', kind: 'pot' },
    { code: 'blue', kind: 'pot' },
    { code: 'New', kind: 'pot' }
  ] as const;
  session.show(origin('d2'));
  expect(session.labelChoices(roster)).toEqual([
    { code: 'blue', swapId: 'd3' },
    { code: 'New', swapId: null },
    { code: 'Pot 2', swapId: null },
    { code: 'Pot 10', swapId: null }
  ]);
  session.show(origin('d3'));
  expect(session.labelChoices(roster)).toContainEqual({
    code: 'Johnny',
    swapId: null
  });
  session.show(origin('d1'));
  expect(session.labelChoices(roster)).toEqual([]);
});

it('keeps edits and blocks overlapping label changes, then lets a failed change be retried', async () => {
  const change = deferred<SaveProblem | null>();
  const reassign = vi.fn(() => change.promise);
  const { session } = sessionWith({ trips: () => [namedTrip], reassign });
  const red = origin('d2');
  session.show(red);
  assert(session.draft);
  session.draft.details.notes = 'ledge';
  const swap = { code: 'Blue', swapId: 'd3' };
  session.reassign(swap);
  expect(reassign).not.toHaveBeenCalled();
  expect(session.draft.details.notes).toBe('ledge');
  session.draft.details.notes = '';
  session.reassign(swap);
  session.reassign(swap);
  expect(reassign.mock.calls).toEqual([['d2', 'Blue', 'd3', 'trip']]);
  expect(session.title).toEqual({ name: 'Blue', saving: true });
  expect(session.subject?.name).toBe('Red');
  change.resolve('label');
  await settled();
  expect(session.problem).toBe('label');
  expect(session.title).toEqual({ name: 'Red', saving: false });
  reassign.mockResolvedValueOnce(null);
  session.reassign({ code: 'Johnny', swapId: null });
  expect(session.title).toEqual({ name: 'Johnny', saving: true });
  expect(session.problem).toBeNull();
  session.dismiss();
  session.show(red);
  expect(session.title).toEqual({ name: 'Red', saving: false });
  await settled();
  expect(reassign).toHaveBeenLastCalledWith('d2', 'Johnny', null, 'trip');
  expect(session.problem).toBeNull();
});

it('retains typed bait on invalid depth, stores nothing, and stores it directly after correction', async () => {
  const { session, dropId, stored } = await onWaterSheet({ collected: false });
  session.show(origin(dropId));
  const draft = session.draft;
  assert(draft);
  draft.details.bait = '  squid   strips ';
  draft.details.depth = 'deep';

  session.save();
  session.dropAgain();

  expect(session.refusal?.invalid).toEqual(['depth']);
  expect(session.busy).toBe(false);
  expect(session.open).toBe(true);
  await settled();
  expect(stored()).toMatchObject({ bait: '', depthFt: null });
  draft.details.depth = '7';
  session.save();
  await vi.waitFor(() => {
    expect(session.open).toBe(false);
  });
  expect(stored()).toMatchObject({ bait: 'squid strips', depthFt: 7 });
});

it('keeps the stored bait spelling on an equivalent edit and a subsequent change to another field', async () => {
  const { water, session, dropId, stored } = await onWaterSheet({
    collected: false
  });
  const drop = stored();
  assert(drop);
  const details = { ...drop, bait: 'fish  HEADS' };
  expect(await water.save(dropId, { details, catch: null }, null)).toBeNull();
  session.show(origin(dropId));
  const draft = session.draft;
  assert(draft);
  expect(session.dirty).toBe(false);
  draft.details.bait = 'Squid';
  expect(session.dirty).toBe(true);
  draft.details.bait = 'Fish heads';
  expect(session.dirty).toBe(false);
  draft.details.notes = 'Red float';
  session.save();
  await vi.waitFor(() => {
    expect(session.open).toBe(false);
  });
  expect(stored()).toMatchObject({ bait: 'fish  HEADS', notes: 'Red float' });
});

const ZEROS: CatchDraft = {
  'dungeness-kept': '0',
  'dungeness-released': '0',
  'rock-kept': '0',
  'rock-released': '0'
};

it('refuses a Save on each count that is not a whole number, in Dungeness then Rock order, and stores nothing', async () => {
  const { session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  const subject = session.subject;
  assert(subject);
  session.draft?.typeCatch(subject.drop, {
    ...ZEROS,
    'dungeness-released': '',
    'rock-kept': '1.5'
  });

  session.save();

  expect(session.refusal?.invalid).toEqual(['dungeness-released', 'rock-kept']);
  expect(session.busy).toBe(false);
  await settled();
  expect(stored()?.catch).toBeNull();
});

it('ignores a late Save of a closed sheet in the newer sheet and reports it lost', async () => {
  const late = deferred<SaveProblem | null>();
  const { session, commands } = sessionWith({
    save: vi.fn(() => late.promise)
  });
  session.show(origin('d1'));
  if (session.draft) session.draft.details.notes = 'tangled';
  session.save();

  expect(session.dismiss()).toBe('left');
  expect(session.open).toBe(false);
  session.show(origin('d2'));
  late.resolve('storage');
  await settled();

  expect(session.subject?.drop.id).toBe('d2');
  expect(session.busy).toBe(false);
  expect(session.problem).toBe(null);
  expect(commands.saveLost).toHaveBeenCalledWith('Pot 1');
  session.show(origin('d1'));
  expect(session.draft?.details.notes).toBe('tangled');
  expect(session.dismiss()).toBe('asked');
  session.discard();
  session.show(origin('d1'));
  expect(session.draft?.details.notes).toBe('');
});

it('does not replace a newer edit when a closed Save fails or recover it on the next visit', async () => {
  const late = deferred<SaveProblem | null>();
  const { session } = sessionWith({ save: () => late.promise });
  session.show(origin('d1'));
  assert(session.draft);
  session.draft.details.notes = 'tangled';
  session.save();
  session.dismiss();
  session.show(origin('d1'));
  session.draft.details.notes = 'mended';
  late.resolve('storage');
  await settled();
  expect(session.draft.details.notes).toBe('mended');
  session.dismiss();
  session.discard();
  session.show(origin('d1'));
  expect(session.dirty).toBe(false);
});

it('drops a failed correction if the stored drop changed before reopening', async () => {
  const { water, session, dropId } = await collectedOnWater();
  vi.spyOn(water, 'save').mockResolvedValueOnce('storage');
  session.show(origin(dropId));
  assert(session.draft);
  session.draft.details.notes = 'tangled';
  session.save();
  session.dismiss();
  await settled();
  await water.undoCollect(dropId, 'Pot 1');
  session.show(origin(dropId));
  expect(session.draft.details.notes).toBe('');
  expect(session.dirty).toBe(false);
});

it('closes an unchanged sheet on Save at once and writes nothing, even after an edit is undone by hand', async () => {
  const { water, session, dropId } = await collectedOnWater();
  const trip = water.trip;
  session.show(origin(dropId));
  session.save();
  expect(session.open).toBe(false);

  session.show(origin(dropId));
  assert(session.draft);
  session.draft.details.notes = 'tangled';
  session.draft.details.notes = '';
  session.save();
  expect(session.open).toBe(false);
  expect(session.pendingControl).toBeNull();
  await settled();
  expect(water.trip).toBe(trip);
});

it('keeps the original drop across failed saves even if the open sheet refreshes before a retry', async () => {
  const { water, session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  const drop = stored();
  assert(drop && session.draft);
  session.draft.details.notes = 'tangled';
  const save = vi.spyOn(water, 'save').mockRejectedValueOnce(new Error());
  session.save();
  await settled();
  expect(session.problem).toBe('storage');

  const details = { ...drop, notes: 'mended' };
  expect(await water.save(dropId, { details, catch: null }, null)).toBeNull();
  await water.reload();
  save.mockResolvedValueOnce('storage');
  session.dropAgain();
  await settled();
  expect(session.problem).toBe('storage');
  expect(session.draft.details.notes).toBe('tangled');
  session.save();
  await vi.waitFor(() => {
    expect(session.busy).toBe(false);
  });
  expect(session.problem).toBe('changed');
  expect(session.draft.details.notes).toBe('mended');
  expect(session.dirty).toBe(false);
  await water.reload();
  expect(stored()?.notes).toBe('mended');
});

it('refuses a draft begun before another tab saved the same drop, so that saved edit stays', async () => {
  const { water, session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  const drop = stored();
  assert(drop && session.draft);
  session.draft.details.label = 'red';

  const details = { ...drop, label: 'blue' };
  expect(await water.save(dropId, { details, catch: null }, null)).toBeNull();
  await water.reload();
  expect(session.dirty).toBe(true);
  session.save();
  await vi.waitFor(() => {
    expect(session.busy).toBe(false);
  });

  expect(session.problem).toBe('changed');
  expect(session.open).toBe(true);
  expect(session.draft.details.label).toBe('blue');
  await water.reload();
  expect(stored()?.label).toBe('blue');
});

it('saves a draft begun after another tab’s save reached the open sheet', async () => {
  const { water, session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  const drop = stored();
  assert(drop && session.draft);
  const details = { ...drop, label: 'blue' };
  expect(await water.save(dropId, { details, catch: null }, null)).toBeNull();
  await water.reload();

  session.draft.details.notes = 'tangled';
  session.save();
  await vi.waitFor(() => {
    expect(session.busy).toBe(false);
  });

  expect(session.problem).toBeNull();
  expect(session.open).toBe(false);
  await water.reload();
  expect(stored()).toMatchObject({ label: 'blue', notes: 'tangled' });
});

it('saves an edit begun after an undone edit and another tab’s save', async () => {
  const { water, session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  const drop = stored();
  assert(drop && session.draft);
  session.draft.details.notes = 'tangled';
  session.draft.details.notes = '';
  const details = { ...drop, label: 'blue' };
  expect(await water.save(dropId, { details, catch: null }, null)).toBeNull();
  await water.reload();

  session.draft.details.depth = '40';
  session.save();
  await vi.waitFor(() => {
    expect(session.busy).toBe(false);
  });

  expect(session.problem).toBeNull();
  expect(session.open).toBe(false);
  await water.reload();
  expect(stored()).toMatchObject({ label: 'blue', depthFt: 40 });
});

it('confirms the catch on a successful retry but not a later details-only save', async () => {
  const { water, session, dropId, stored } = await onWaterSheet({
    collected: false
  });
  session.show(origin(dropId));
  assert(session.draft);
  session.draft.details.notes = 'ledge';
  vi.spyOn(water, 'save').mockResolvedValueOnce('storage');
  session.save();
  await settled();
  expect(session.problem).toBe('storage');
  session.collect();
  await vi.waitFor(() => {
    expect(session.busy).toBe(false);
  });
  const drop = stored();
  assert(drop && drop.collectedAt !== null);
  session.draft.typeCatch(drop, { ...ZEROS, 'dungeness-kept': '2' });
  session.save();
  await vi.waitFor(() => {
    expect(session.busy).toBe(false);
  });
  expect(session.problem).toBeNull();
  await water.reload();
  expect(stored()).toMatchObject({
    notes: 'ledge',
    catch: { dungeness: { kept: 2 } }
  });
  expect(water.notice?.text).toBe('Catch saved');

  water.clearNotice();
  session.show(origin(dropId));
  assert(session.draft);
  session.draft.details.notes = 'reef';
  session.save();
  await vi.waitFor(() => {
    expect(session.open).toBe(false);
  });
  expect(stored()?.notes).toBe('reef');
  expect(water.notice).toBeNull();
});

it.each([undefined, 'Red'])(
  'keeps the draft open for a reserved repeat of %s but allows Save and unrelated gear',
  async (code) => {
    const { water, session, dropId, stored } = await onWaterSheet({
      collected: true,
      code
    });
    const transaction = vi
      .spyOn(IDBDatabase.prototype, 'transaction')
      .mockImplementationOnce(() =>
        Effect.runSync(
          Effect.die(new DOMException('Full', 'QuotaExceededError'))
        )
      );
    if (code) await water.drop('pot', 'RED');
    else await water.dropAgain(dropId);
    transaction.mockRestore();
    const failed = water.unsaved.at(0);
    assert(failed);
    session.show(origin(dropId));
    assert(session.draft);
    session.draft.details.notes = 'repaired';
    session.dropAgain();
    expect(session.busy).toBe(false);
    expect(session.repeatBlocked).toBe(true);
    expect(session.dirty).toBe(true);
    expect(session.open).toBe(true);
    session.save();
    await vi.waitFor(() => {
      expect(session.open).toBe(false);
    });
    expect(stored()?.notes).toBe('repaired');
    expect(water.unsaved).toEqual([failed]);

    await water.drop('net');
    const net = water.trip?.drops.at(-1);
    assert(net);
    await water.collect(net.id);
    session.show(origin(net.id));
    expect(session.repeatBlocked).toBe(false);
    session.show(origin(dropId));
    expect(session.repeatBlocked).toBe(true);
    water.discard(failed.id);
    expect(session.repeatBlocked).toBe(false);
  }
);

it('refuses a second placement before saving or closing the draft', () => {
  const { session } = sessionWith({ placementBlocked: () => true });
  session.show(origin('d1'));
  assert(session.draft);
  session.draft.details.notes = 'tangled';
  expect(session.repeatBlocked).toBe(true);
  session.dropAgain();
  expect(session.busy).toBe(false);
  expect(session.pendingControl).toBeNull();
  expect(session.dirty).toBe(true);
  expect(session.open).toBe(true);
});

it('saves the edits before Drop again starts placing, and places nothing when the save is refused', async () => {
  const saving = deferred<SaveProblem | null>();
  const { session, commands } = sessionWith({
    save: vi.fn(() => saving.promise)
  });
  session.show(origin('d1'));
  if (session.draft) session.draft.details.bait = 'Squid';
  session.dropAgain();

  expect(session.pendingControl).toBe('again');
  expect(commands.dropAgain).not.toHaveBeenCalled();
  saving.resolve(null);
  await settled();
  expect(commands.dropAgain).toHaveBeenCalledWith('d1');
  expect(session.open).toBe(false);

  const refusing = sessionWith({
    save: vi.fn(() => Promise.resolve('kind' as const))
  });
  refusing.session.show(origin('d1'));
  refusing.session.dropAgain();
  await settled();
  expect(refusing.commands.dropAgain).not.toHaveBeenCalled();
  expect(refusing.session.problem).toBe('kind');
});

it('waits for a pending Collect before asking to discard and close the sheet', async () => {
  const collecting = deferred<undefined>();
  const { session } = sessionWith({ collect: () => collecting.promise });
  session.show(origin('d2'));
  assert(session.draft);
  session.draft.details.notes = 'tangled';

  session.collect();
  expect(session.dismiss()).toBe('waiting');
  collecting.resolve(undefined);
  await settled();
  expect(session.asking).toBe('draft');
  session.discard();
  expect(session.open).toBe(false);
});

it('refuses Save and Drop again in a reopened sheet while that drop has a pending Save, so the pending label is kept', async () => {
  const { session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  assert(session.draft);
  session.draft.details.label = 'Ledge';
  session.save();
  expect(session.dismiss()).toBe('left');
  session.show(origin(dropId));

  assert(session.draft);
  expect(session.saving).toBe(true);
  session.draft.details.notes = 'early';
  session.save();
  session.dropAgain();
  expect(session.busy).toBe(false);
  expect(session.open).toBe(true);
  await vi.waitFor(() => {
    expect(session.saving).toBe(false);
  });
  expect(stored()).toMatchObject({ label: 'Ledge', notes: '' });

  expect(session.draft.details.label).toBe('Ledge');
  session.draft.details.notes = 'tangled';
  session.save();
  await vi.waitFor(() => {
    expect(session.open).toBe(false);
  });

  expect(stored()).toMatchObject({ label: 'Ledge', notes: 'tangled' });
});

it('refuses Undo collect in a reopened sheet while a catch Save of that drop is pending, then asks before clearing the saved catch', async () => {
  const { water, session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  const subject = session.subject;
  assert(subject);
  session.draft?.typeCatch(subject.drop, {
    ...ZEROS,
    'dungeness-kept': '3',
    'rock-kept': '1',
    'rock-released': '2'
  });
  session.save();
  expect(session.dismiss()).toBe('left');
  session.show(origin(dropId));

  expect(session.saving).toBe(true);
  expect(water.undoBlocked).toBe(true);
  session.undoCollect();
  expect(session.asking).toBe(null);
  await vi.waitFor(() => {
    expect(session.saving).toBe(false);
  });
  await water.reload();
  expect(stored()?.collectedAt).not.toBe(null);
  expect(stored()?.catch).toEqual({
    dungeness: { kept: 3, released: 0 },
    rock: { kept: 1, released: 2 }
  });

  session.undoCollect();
  expect(session.asking).toBe('catch');
  session.discard();
  await vi.waitFor(() => {
    expect(stored()).toMatchObject({ collectedAt: null, catch: null });
  });
});

it('ends the sheet when a stored trip loses its drop, so restoring the drop reopens no draft or prompt', async () => {
  const { water, session, dropId, stored } = await collectedOnWater();
  session.show(origin(dropId));
  assert(session.draft);
  session.draft.details.notes = 'tangled';
  expect(session.dismiss()).toBe('asked');

  await water.remove(dropId);
  expect(stored()).toBe(undefined);
  expect(session.open).toBe(false);
  const offer = water.notice?.offer;
  assert(offer?.action === 'restore');
  await water.undo(offer);

  expect(stored()).toBeDefined();
  expect(session.open).toBe(false);
  expect(session.draft).toBe(null);
  expect(session.asking).toBe(null);
  expect(session.dirty).toBe(false);
});

it('asks before Move here discards an unsaved draft, moves nothing while editing goes on, and Undo moves the drop back once the sheet closes', async () => {
  const { water, session, dropId, stored, here } = await onWaterSheet({
    collected: false
  });
  session.show(origin(dropId));
  assert(session.draft);
  session.draft.details.label = 'red float';
  here.lat = 0.001;

  session.move();
  const asked = session.asking;
  session.keepEditing();
  await settled();
  const kept = { label: session.draft.details.label, drop: stored() };
  session.move();
  session.discard();
  await vi.waitFor(() => {
    expect(session.open).toBe(false);
  });
  const moved = stored();
  const offer = water.notice?.offer;
  assert(offer?.action === 'undo-move');
  await water.undo(offer);

  expect(asked).toBe('draft');
  expect(kept.label).toBe('red float');
  expect(kept.drop).toMatchObject({ position: { lat: 0 } });
  expect(kept.drop).not.toHaveProperty('moves');
  expect(moved).toMatchObject({ label: '', position: { lat: 0.001 } });
  expect(moved?.moves).toMatchObject([{ position: { lat: 0 } }]);
  expect(stored()).toEqual(kept.drop);
  expect(water.notice?.text).toBe('Pot 1 moved back');
});

it('scopes guest archive sheets by tripId when an active shared trip shares the same dropId and forceClose clears dirty frozen sheets', () => {
  const archiveId =
    'archive-guest-p1-sess_1-0123456789abcdef0123456789abcdef-local';
  const liveTrip: Trip = {
    ...TRIP,
    id: 'sess_1',
    endedAt: null
  };
  const archiveTrip: Trip = {
    ...TRIP,
    id: archiveId,
    endedAt: T0 + 120_000
  };
  const { session, commands } = sessionWith({
    trips: () => [liveTrip, archiveTrip],
    isSharedDrop: (dropId, tripId) =>
      dropId === 'd2' && (tripId === undefined || tripId === 'sess_1'),
    sharedRevOf: (dropId, tripId) =>
      dropId === 'd2' && (tripId === undefined || tripId === 'sess_1')
        ? {
            rev: 1,
            fieldRevs: {
              label: 1,
              bait: 1,
              depthFt: 1,
              notes: 1,
              catch: 0,
              retrieval: 0,
              placement: 1
            },
            kindRev: 1
          }
        : null
  });

  session.show({
    dropId: 'd2',
    tripId: archiveId,
    from: 'list',
    returnFocus: () => null
  });
  expect(session.subject?.trip.id).toBe(archiveId);
  expect(session.readOnly).toBe(true);
  expect(session.fieldsLocked).toBe(true);
  session.collect();
  session.deleteDrop();
  session.save();
  expect(commands.collect).not.toHaveBeenCalled();
  expect(commands.remove).not.toHaveBeenCalled();
  expect(commands.save).not.toHaveBeenCalled();

  session.show({
    dropId: 'd2',
    tripId: 'sess_1',
    from: 'list',
    returnFocus: () => null
  });
  expect(session.subject?.trip.id).toBe('sess_1');
  expect(session.readOnly).toBe(false);
  assert(session.draft);
  session.draft.details.bait = 'Private crew draft';
  expect(session.dirty).toBe(true);

  session.forceClose();
  expect(session.open).toBe(false);
  expect(session.subject).toBeNull();
  expect(session.draft).toBeNull();
  expect(session.asking).toBeNull();
});

it('asks before Refresh can erase an unsaved catch after the crew undoes collection', () => {
  let trip = TRIP;
  const { session } = sessionWith({
    trips: () => [trip],
    isSharedDrop: () => true,
    sharedRevOf: () => ({
      rev: trip === TRIP ? 1 : 2,
      fieldRevs: {
        label: 1,
        bait: 1,
        depthFt: 1,
        notes: 1,
        catch: 1,
        retrieval: 1,
        placement: 1
      },
      kindRev: 1
    })
  });
  session.show(origin('d1'));
  const original = session.subject?.drop;
  assert(original && session.draft);
  const catchDraft = { ...ZEROS, 'rock-kept': '2' };
  session.draft.typeCatch(original, catchDraft);
  trip = { ...TRIP, drops: [dropOf('d1', 'g1', null)] };

  session.refreshFromRemote();
  expect(session.asking).toBe('draft');
  session.keepEditing();
  expect(session.subject.drop.collectedAt).toBe(original.collectedAt);
  expect(session.draft.catchOf(original)).toEqual(catchDraft);
  expect(session.dirty).toBe(true);

  session.refreshFromRemote();
  session.discard();
  expect(session.subject.drop.collectedAt).toBeNull();
  expect(session.dirty).toBe(false);
});
