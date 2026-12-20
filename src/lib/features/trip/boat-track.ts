import { Result, Schema } from 'effect';
import { archiveTripIdFor } from './shared-projection';
import type { Fix } from './types';

const point = Schema.Struct({
  at: Schema.Finite,
  lat: Schema.Finite,
  lon: Schema.Finite,
  accuracyM: Schema.Finite,
  gap: Schema.Boolean
});
const track = Schema.Struct({
  writer: Schema.String,
  points: Schema.Array(point)
});
export type BoatPoint = typeof point.Type;
export type BoatTrack = typeof track.Type;

type Scope = {
  tripId: string | null;
  startedAt: number | null;
  identity: string | null;
  shared: boolean;
};
type Change =
  | { kind: 'adopt' }
  | { kind: 'clear' }
  | { kind: 'start'; writer: string; fix: Fix }
  | { kind: 'fix'; writer: string; fix: Fix; gap: boolean };

const scopeKey = ({ tripId, startedAt, identity, shared }: Scope) => {
  if (tripId === null) return JSON.stringify([identity]);
  const owner = identity?.replace(/^account:/, '');
  return JSON.stringify([
    identity,
    shared && owner ? archiveTripIdFor(tripId, owner) : tripId,
    startedAt
  ]);
};

const reduce = (
  current: BoatTrack | null,
  action: Exclude<Change, { kind: 'adopt' }>
): BoatTrack | null => {
  if (action.kind === 'clear') return null;
  if (action.kind === 'fix' && current?.writer !== action.writer)
    return current;
  const points = current?.points ?? [];
  const previous = points.at(-1);
  const { lat, lon, accuracyM, at } = action.fix;
  const elapsed = previous ? at - previous.at : Infinity;
  const gap = action.kind === 'start' || action.gap || elapsed > 45_000;
  if (previous && elapsed <= 0 && action.kind === 'start')
    return { writer: action.writer, points };
  if (previous && (elapsed <= 0 || (!gap && elapsed < 10_000))) return current;
  return {
    writer: action.writer,
    points: [...points, { lat, lon, accuracyM, at, gap }]
  };
};

const adoptLaunch = (
  store: IDBObjectStore,
  identity: string | null,
  startedAt: number,
  target: string,
  adopted: (track: BoatTrack) => void
) => {
  const source = scopeKey({
    identity,
    tripId: null,
    startedAt: null,
    shared: false
  });
  const request = store.get(source);
  request.onsuccess = () => {
    const data: unknown = request.result;
    if (data === undefined) return;
    if (!Schema.is(track)(data)) {
      store.transaction.abort();
      return;
    }
    const launch = data.points.at(0);
    if (!launch || launch.at > startedAt) return;
    store.add(data, target);
    store.delete(source);
    adopted(data);
  };
};

const stored = (scope: Scope, action?: Change) =>
  new Promise<BoatTrack | null>((resolve, reject) => {
    const open = indexedDB.open('krab-boat', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('tracks');
    };
    open.onerror = () => {
      reject(open.error ?? new Error('Open track'));
    };
    open.onsuccess = () => {
      const db = open.result;
      const key = scopeKey(scope);
      const tx = db.transaction('tracks', action ? 'readwrite' : 'readonly');
      db.close();
      const store = tx.objectStore('tracks');
      let next: BoatTrack | null = null;
      tx.oncomplete = () => {
        resolve(next);
      };
      tx.onabort = () => {
        reject(tx.error ?? new Error('Store track'));
      };
      const request = store.get(key);
      request.onsuccess = () => {
        const raw: unknown = request.result;
        if (raw !== undefined && !Schema.is(track)(raw)) {
          tx.abort();
          return;
        }
        const current = raw ?? null;
        if (action?.kind === 'adopt') {
          next = current;
          if (
            !current &&
            !scope.shared &&
            scope.tripId &&
            scope.startedAt !== null
          ) {
            adoptLaunch(store, scope.identity, scope.startedAt, key, (data) => {
              next = data;
            });
          }
          return;
        }
        next = action ? reduce(current, action) : current;
        if (next === current) return;
        if (!next) {
          store.delete(key);
          return;
        }
        const saved = Result.try(() => store.put(next, key));
        if (Result.isFailure(saved)) tx.abort();
      };
    };
  });
export const readBoatTrack = (scope: Scope) => stored(scope);
export const updateBoatTrack = (scope: Scope, action: Change) =>
  stored(scope, action);
