import { Effect, Result } from 'effect';
import { soakEndedAt } from './gear';
import {
  queue,
  type Change,
  type StorageFailed,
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

const pendingCount = (sync: SyncState) => Object.keys(sync.pending).length;

const snapshotOf = (trips: readonly Trip[], sync: SyncState): SyncSnapshot => ({
  owner: sync.owner,
  cursor: sync.cursor,
  outbox: Object.entries(sync.pending)
    .sort(([, a], [, b]) => a.generation - b.generation)
    .map(([tripId, pending]) => ({
      tripId,
      generation: pending.generation,
      expectedRevision: entry(sync.revisions, tripId) ?? null,
      trip: pending.deleted
        ? null
        : (trips.find((trip) => trip.id === tripId) ?? null)
    }))
});

const entry = <V>(
  record: Readonly<Record<string, V>>,
  key: string
): V | undefined => record[key];

const without = <V>(record: Readonly<Record<string, V>>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));

const lastActivity = (trip: Trip) =>
  Math.max(
    trip.startedAt,
    ...trip.drops.map((drop) => Math.max(drop.placedAt, soakEndedAt(drop) ?? 0))
  );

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

type Working = { trips: Map<string, Trip>; sync: SyncState };

const setTrip = (work: Working, tripId: string, trip: Trip | null) => {
  if (trip) work.trips.set(tripId, trip);
  else work.trips.delete(tripId);
};

const settle = (work: Working, tripId: string) => {
  work.sync = { ...work.sync, pending: without(work.sync.pending, tripId) };
};

const resolveDirty = (work: Working, change: RemoteTrip, merge: MergeTrips) => {
  const { tripId, trip: remote } = change;
  const local = work.trips.get(tripId) ?? null;
  const deletedHere = entry(work.sync.pending, tripId)?.deleted ?? true;
  if (!remote) {
    setTrip(work, tripId, null);
    settle(work, tripId);
    return;
  }
  if (deletedHere || !local) return;
  const merged = merge(local, remote);
  setTrip(work, tripId, merged);
  if (sameValue(merged, remote)) settle(work, tripId);
};

const applyChange = (work: Working, change: RemoteTrip, merge: MergeTrips) => {
  const { tripId, serverRevision } = change;
  const known = entry(work.sync.revisions, tripId);
  if (serverRevision === null) {
    const local = work.trips.get(tripId) ?? null;
    work.sync = {
      ...work.sync,
      revisions: without(work.sync.revisions, tripId)
    };
    if (!(tripId in work.sync.pending) && local) {
      work.sync = queue(work.sync, [tripId], false);
    }
    return;
  }
  if (known !== undefined && known >= serverRevision) return;
  work.sync = {
    ...work.sync,
    revisions: { ...work.sync.revisions, [tripId]: serverRevision }
  };
  if (tripId in work.sync.pending) resolveDirty(work, change, merge);
  else setTrip(work, tripId, change.trip);
};

const remotePlan =
  ({ changes, cursor, merge }: RemoteSync) =>
  (trips: readonly Trip[], sync: SyncState): Result.Result<Change<number>> => {
    const work: Working = {
      trips: new Map(trips.map((trip) => [trip.id, trip])),
      sync:
        cursor === null
          ? sync
          : { ...sync, cursor: Math.max(sync.cursor, cursor) }
    };
    for (const change of changes) applyChange(work, change, merge);
    const extras = endedExtras([...work.trips.values()]);
    for (const trip of extras) work.trips.set(trip.id, trip);
    work.sync = queue(
      work.sync,
      extras.map((trip) => trip.id),
      false
    );
    const before = new Map(trips.map((trip) => [trip.id, trip]));
    const put = [...work.trips.values()].filter(
      (trip) => before.get(trip.id) !== trip
    );
    const remove = trips
      .map((trip) => trip.id)
      .filter((id) => !work.trips.has(id));
    return Result.succeed({
      put,
      remove,
      result: pendingCount(work.sync),
      sync: work.sync
    });
  };

const enqueueUnknown = (
  trips: readonly Trip[],
  sync: SyncState
): Result.Result<Change<number>> => {
  const unknown = trips
    .map((trip) => trip.id)
    .filter((id) => !(id in sync.revisions) && !(id in sync.pending));
  const next = queue(sync, unknown, false);
  return Result.succeed({
    put: [],
    remove: [],
    result: pendingCount(next),
    sync: next
  });
};

const ackPlan =
  (acks: readonly SyncAck[]) =>
  (_: readonly Trip[], sync: SyncState): Result.Result<Change<number>> => {
    let next = sync;
    for (const ack of acks) {
      const known = entry(next.revisions, ack.tripId) ?? 0;
      next = {
        ...next,
        revisions: {
          ...next.revisions,
          [ack.tripId]: Math.max(known, ack.serverRevision)
        }
      };
      if (entry(next.pending, ack.tripId)?.generation === ack.generation) {
        next = { ...next, pending: without(next.pending, ack.tripId) };
      }
    }
    return Result.succeed({
      put: [],
      remove: [],
      result: pendingCount(next),
      sync: next
    });
  };

const resetPlan =
  (owner: string | null) =>
  (_: readonly Trip[], sync: SyncState): Result.Result<Change<undefined>> =>
    Result.succeed({
      put: [],
      remove: [],
      result: undefined,
      sync: { ...sync, owner, cursor: 0, revisions: {} }
    });

export const tripSync = (storage: TripStorage): TripSync => ({
  readSyncState: () => storage.read(snapshotOf),
  enqueueAllTripsForSync: () => storage.readModifyWrite(enqueueUnknown),
  ackSyncBatch: (acks) => storage.readModifyWrite(ackPlan(acks)),
  applyRemoteSync: (remote) => storage.readModifyWrite(remotePlan(remote)),
  resetSyncState: (owner) => storage.readModifyWrite(resetPlan(owner))
});
