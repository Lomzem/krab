import { Effect, Result } from 'effect';
import { soakEndedAt } from './gear';
import {
  archiveOwnerOf,
  isArchiveOwnedBy,
  isForeignArchive,
  isGuestArchiveTripId,
  isGuestOwner,
  type GuestStorageState
} from './shared-projection';
import type { SharedLocalState } from './shared-types';
import {
  queue,
  type Change,
  type StorageFailed,
  type SyncPlan,
  type SyncState,
  type TripStorage
} from './storage';
import type { Trip } from './types';

export type OutboxEntry = {
  tripId: string;
  generation: number;
  expectedRevision: number | null;
  trip: Trip | null;
};

export type SyncSnapshot = {
  owner: string | null;
  cursor: number;
  outbox: readonly OutboxEntry[];
  missing: number;
};

export type SyncAck = {
  tripId: string;
  generation: number;
  serverRevision: number;
};

export type RemoteTrip = {
  tripId: string;
  serverRevision: number | null;
  trip: Trip | null;
};

export type MergeTrips = (local: Trip, remote: Trip) => Trip;

export type RemoteSync = {
  changes: readonly RemoteTrip[];
  cursor: number | null;
  merge: MergeTrips;
};

export type TripSync = {
  readSyncState: () => Effect.Effect<SyncSnapshot, StorageFailed>;
  enqueueAllTripsForSync: () => Effect.Effect<number, StorageFailed>;
  ackSyncBatch: (
    acks: readonly SyncAck[]
  ) => Effect.Effect<number, StorageFailed>;
  applyRemoteSync: (remote: RemoteSync) => Effect.Effect<number, StorageFailed>;
  resetSyncState: (owner: string | null) => Effect.Effect<void, StorageFailed>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length && a.every((item, at) => sameValue(item, b[at]))
    );
  }
  if (!isRecord(a) || !isRecord(b) || Array.isArray(a) || Array.isArray(b)) {
    return false;
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && sameValue(a[key], b[key]))
  );
};

const isExcludedFromSoloSync = (
  shared: SharedLocalState,
  owner: string | null,
  tripId: string,
  guestOwners: readonly string[]
): boolean =>
  isGuestArchiveTripId(tripId) ||
  isForeignArchive(shared, owner, tripId, guestOwners);

const pendingCount = (
  sync: SyncState,
  shared: SharedLocalState,
  guestOwners: readonly string[]
) =>
  Object.keys(sync.pending).filter(
    (tripId) => !isExcludedFromSoloSync(shared, sync.owner, tripId, guestOwners)
  ).length;

const snapshotOf = (
  trips: readonly Trip[],
  sync: SyncState,
  shared: SharedLocalState,
  _activeOwner: string | null,
  guest: GuestStorageState
): SyncSnapshot => {
  const byId = new Map(
    trips
      .filter(
        (trip) =>
          !isExcludedFromSoloSync(
            shared,
            sync.owner,
            trip.id,
            guest.guestOwners
          )
      )
      .map((trip) => [trip.id, trip])
  );
  const outbox: OutboxEntry[] = [];
  let missing = 0;
  const pending = Object.entries(sync.pending).sort(
    ([, a], [, b]) => a.generation - b.generation
  );
  for (const [tripId, { generation, deleted }] of pending) {
    if (isExcludedFromSoloSync(shared, sync.owner, tripId, guest.guestOwners)) {
      continue;
    }
    const trip = deleted ? null : (byId.get(tripId) ?? null);
    if (!deleted && !trip) {
      missing += 1;
      continue;
    }
    outbox.push({
      tripId,
      generation,
      expectedRevision: entry(sync.revisions, tripId) ?? null,
      trip
    });
  }
  return { owner: sync.owner, cursor: sync.cursor, outbox, missing };
};

const entry = <V>(
  record: Readonly<Record<string, V>>,
  key: string
): V | undefined => record[key];

type Pending = SyncState['pending'][string];

type Draft = {
  base: SyncState;
  generation: number;
  revisions: Map<string, number>;
  pending: Map<string, Pending>;
};

const draftOf = (sync: SyncState): Draft => ({
  base: sync,
  generation: sync.generation,
  revisions: new Map(Object.entries(sync.revisions)),
  pending: new Map(Object.entries(sync.pending))
});

const enqueue = (draft: Draft, tripIds: readonly string[]) => {
  for (const tripId of tripIds) {
    if (isGuestArchiveTripId(tripId)) continue;
    draft.generation += 1;
    draft.pending.set(tripId, { generation: draft.generation, deleted: false });
  }
};

const syncOf = (draft: Draft): SyncState => ({
  ...draft.base,
  generation: draft.generation,
  revisions: Object.fromEntries(draft.revisions),
  pending: Object.fromEntries(draft.pending)
});

const lastActivity = (trip: Trip) => {
  let last = trip.startedAt;
  for (const drop of trip.drops)
    last = Math.max(last, drop.placedAt, soakEndedAt(drop) ?? 0);
  return last;
};

const laterStart = (a: Trip, b: Trip) =>
  a.startedAt === b.startedAt ? a.id > b.id : a.startedAt > b.startedAt;

const endedExtras = (trips: readonly Trip[]): Trip[] => {
  const active = trips.filter((trip) => trip.endedAt === null);
  const kept = active.reduce<Trip | null>(
    (best, trip) => (best && laterStart(best, trip) ? best : trip),
    null
  );
  return active
    .filter((trip) => trip !== kept)
    .map((trip) => ({ ...trip, endedAt: lastActivity(trip) }));
};

type Working = { trips: Map<string, Trip>; sync: Draft };

const setTrip = (work: Working, tripId: string, trip: Trip | null) => {
  if (trip) work.trips.set(tripId, trip);
  else work.trips.delete(tripId);
};

const resolveDirty = (work: Working, change: RemoteTrip, merge: MergeTrips) => {
  const { tripId, trip: remote } = change;
  const local = work.trips.get(tripId) ?? null;
  const deletedHere = work.sync.pending.get(tripId)?.deleted ?? true;
  if (!remote) {
    setTrip(work, tripId, null);
    work.sync.pending.delete(tripId);
    return;
  }
  if (deletedHere || !local) return;
  const merged = merge(local, remote);
  setTrip(work, tripId, merged);
  if (sameValue(merged, remote)) work.sync.pending.delete(tripId);
};

const applyChange = (work: Working, change: RemoteTrip, merge: MergeTrips) => {
  const { tripId, serverRevision } = change;
  const { revisions, pending } = work.sync;
  const known = revisions.get(tripId);
  if (serverRevision === null) {
    revisions.delete(tripId);
    if (!pending.has(tripId) && work.trips.has(tripId))
      enqueue(work.sync, [tripId]);
    return;
  }
  if (known !== undefined && known >= serverRevision) return;
  revisions.set(tripId, serverRevision);
  if (pending.has(tripId)) resolveDirty(work, change, merge);
  else setTrip(work, tripId, change.trip);
};

const withDownloadedArchives = (
  shared: SharedLocalState,
  owner: string | null,
  put: readonly Trip[],
  remove: readonly string[]
): SharedLocalState => {
  if (owner === null || isGuestOwner(owner)) return shared;
  const removed = new Set(remove);
  const existing = shared.ownedArchives[owner] ?? [];
  const kept = existing.filter((tripId) => !removed.has(tripId));
  const downloaded = put
    .map((trip) => trip.id)
    .filter(
      (tripId) =>
        !isGuestArchiveTripId(tripId) &&
        isArchiveOwnedBy(tripId, owner) &&
        !kept.includes(tripId) &&
        archiveOwnerOf(shared, tripId) === null
    );
  if (kept.length === existing.length && downloaded.length === 0) return shared;
  const nextList = [...kept, ...downloaded];
  const nextOwned =
    nextList.length === 0
      ? Object.fromEntries(
          Object.entries(shared.ownedArchives).filter(([key]) => key !== owner)
        )
      : { ...shared.ownedArchives, [owner]: nextList };
  return { ...shared, ownedArchives: nextOwned };
};

const remotePlan =
  ({ changes, cursor, merge }: RemoteSync) =>
  (
    trips: readonly Trip[],
    sync: SyncState,
    shared: SharedLocalState,
    _activeOwner: string | null,
    guest: GuestStorageState
  ): Result.Result<Change<number>> => {
    const ownedTrips = trips.filter(
      (trip) =>
        !isExcludedFromSoloSync(shared, sync.owner, trip.id, guest.guestOwners)
    );
    const work: Working = {
      trips: new Map(ownedTrips.map((trip) => [trip.id, trip])),
      sync: draftOf(
        cursor === null
          ? sync
          : { ...sync, cursor: Math.max(sync.cursor, cursor) }
      )
    };
    for (const change of changes) {
      if (
        isExcludedFromSoloSync(
          shared,
          sync.owner,
          change.tripId,
          guest.guestOwners
        )
      ) {
        continue;
      }
      applyChange(work, change, merge);
    }
    const extras = endedExtras([...work.trips.values()]);
    for (const trip of extras) work.trips.set(trip.id, trip);
    enqueue(
      work.sync,
      extras.map((trip) => trip.id)
    );
    const before = new Map(ownedTrips.map((trip) => [trip.id, trip]));
    const put = [...work.trips.values()].filter(
      (trip) => before.get(trip.id) !== trip
    );
    const remove = ownedTrips
      .map((trip) => trip.id)
      .filter((id) => !work.trips.has(id));
    const nextSync = syncOf(work.sync);
    const nextShared = withDownloadedArchives(shared, sync.owner, put, remove);
    return Result.succeed({
      put,
      remove,
      result: pendingCount(nextSync, shared, guest.guestOwners),
      sync: nextSync,
      ...(nextShared !== shared ? { shared: nextShared } : {})
    });
  };

const enqueueUnknown = (
  trips: readonly Trip[],
  sync: SyncState,
  shared: SharedLocalState,
  _activeOwner: string | null,
  guest: GuestStorageState
): Result.Result<Change<number>> => {
  const unknown = trips
    .filter(
      (trip) =>
        !isExcludedFromSoloSync(shared, sync.owner, trip.id, guest.guestOwners)
    )
    .map((trip) => trip.id)
    .filter((id) => !(id in sync.revisions) && !(id in sync.pending));
  const next = queue(sync, unknown, false);
  return Result.succeed({
    put: [],
    remove: [],
    result: pendingCount(next, shared, guest.guestOwners),
    sync: next
  });
};

const ackPlan =
  (acks: readonly SyncAck[]): SyncPlan<number> =>
  (sync) => {
    const draft = draftOf(sync);
    for (const tripId of [...draft.pending.keys()]) {
      if (isGuestArchiveTripId(tripId)) draft.pending.delete(tripId);
    }
    for (const tripId of [...draft.revisions.keys()]) {
      if (isGuestArchiveTripId(tripId)) draft.revisions.delete(tripId);
    }
    for (const ack of acks) {
      if (isGuestArchiveTripId(ack.tripId)) continue;
      const known = draft.revisions.get(ack.tripId) ?? 0;
      draft.revisions.set(ack.tripId, Math.max(known, ack.serverRevision));
      if (draft.pending.get(ack.tripId)?.generation === ack.generation)
        draft.pending.delete(ack.tripId);
    }
    return { sync: syncOf(draft), result: draft.pending.size };
  };

const resetPlan =
  (owner: string | null): SyncPlan<undefined> =>
  (sync) => ({
    sync: {
      ...sync,
      owner,
      cursor: 0,
      revisions: {},
      pending: Object.fromEntries(
        Object.entries(sync.pending).filter(
          ([tripId]) => !isGuestArchiveTripId(tripId)
        )
      )
    },
    result: undefined
  });

export const tripSync = (storage: TripStorage): TripSync => ({
  readSyncState: () => storage.read(snapshotOf),
  enqueueAllTripsForSync: () => storage.readModifyWrite(enqueueUnknown),
  ackSyncBatch: (acks) => storage.updateSync(ackPlan(acks)),
  applyRemoteSync: (remote) => storage.readModifyWrite(remotePlan(remote)),
  resetSyncState: (owner) => storage.updateSync(resetPlan(owner))
});
