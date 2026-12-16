import { Effect, Exit, Result } from 'effect';
import type {
  OutboxEntry,
  StorageFailed,
  SyncAck,
  SyncSnapshot,
  TripSync
} from '#lib/features/trip/index.js';
import { mergeTrips } from './merge';
import {
  syncFailed,
  type FailureReason,
  type PushBatch,
  type PushResult,
  type SyncFailed,
  type SyncTransport
} from './transport';

export const WRITE_DEBOUNCE_MS = 5_000;
export const RESUME_THROTTLE_MS = 60_000;
export const PULL_LIMIT = 100;
export const PUSH_LIMIT = 25;
const PUSH_ROUNDS = 3;
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 5 * 60_000;

export type SyncTimers = {
  now: () => number;
  set: (wake: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error';

export type EngineState = { phase: SyncPhase; pending: number };

export type EngineDeps = {
  trips: TripSync;
  transport: SyncTransport;
  token: (userId: string) => Effect.Effect<string | null, SyncFailed>;
  timers: SyncTimers;
  random: () => number;
  batchId: () => string;
  changed: (state: EngineState) => void;
};

type Failure = SyncFailed | StorageFailed;

const reasonOf = (failure: Failure): FailureReason =>
  failure._tag === 'SyncFailed' ? failure.reason : 'failed';

const PUSH_BYTES = 4_000_000;

const encoder = new TextEncoder();

const bytesOf = (entry: OutboxEntry) =>
  encoder.encode(JSON.stringify(entry.trip)).length;

const firstFitting = (outbox: readonly OutboxEntry[]) => {
  const fitting: OutboxEntry[] = [];
  let bytes = 0;
  for (const entry of outbox) {
    if (fitting.length === PUSH_LIMIT) break;
    bytes += bytesOf(entry);
    if (fitting.length > 0 && bytes > PUSH_BYTES) break;
    fitting.push(entry);
  }
  return fitting;
};

type Sent = { batch: PushBatch; generations: ReadonlyMap<string, number> };

const sentOf = (
  outbox: readonly OutboxEntry[],
  batchId: () => string
): Sent | null => {
  const entries = firstFitting(outbox);
  if (entries.length === 0) return null;
  return {
    batch: {
      batchId: batchId(),
      items: entries.map((entry) => ({
        tripId: entry.tripId,
        expectedRevision: entry.expectedRevision,
        trip: entry.trip
      }))
    },
    generations: new Map(
      entries.map((entry) => [entry.tripId, entry.generation])
    )
  };
};

const acksOf = (sent: Sent, results: readonly PushResult[]): SyncAck[] =>
  results.flatMap((result) => {
    const generation = sent.generations.get(result.tripId);
    return result.status === 'ok' && generation !== undefined
      ? [
          {
            tripId: result.tripId,
            generation,
            serverRevision: result.serverRevision
          }
        ]
      : [];
  });

const phaseAfter = (more: boolean, missing: number): SyncPhase => {
  if (missing > 0) return 'error';
  return more ? 'syncing' : 'idle';
};

const unsent = (state: SyncSnapshot) => state.outbox.length + state.missing;

export class SyncEngine {
  readonly #deps: EngineDeps;
  #userId: string | null = null;
  #session = new AbortController();
  #state: EngineState = { phase: 'idle', pending: 0 };
  #wanted: { pull: boolean } | null = null;
  #running: Promise<void> | null = null;
  readonly #outstanding: { sent: Sent | null } = { sent: null };
  #debounce: unknown = null;
  #retry: unknown = null;
  #failures = 0;
  #notBefore = 0;
  #rateLimited = false;
  #lastResume = Number.NEGATIVE_INFINITY;

  constructor(deps: EngineDeps) {
    this.#deps = deps;
  }

  get state() {
    return this.#state;
  }

  start(userId: string) {
    this.stop();
    this.#userId = userId;
    this.#lastResume = this.#deps.timers.now();
    return this.#request(true);
  }

  stop() {
    this.#session.abort();
    this.#session = new AbortController();
    this.#running = null;
    this.#userId = null;
    this.#wanted = null;
    this.#outstanding.sent = null;
    this.#failures = 0;
    this.#notBefore = 0;
    this.#rateLimited = false;
    this.#cancel('debounce');
    this.#cancel('retry');
  }

  wrote(pending: number) {
    this.#set({ pending });
    if (this.#userId === null) return;
    this.#cancel('debounce');
    this.#debounce = this.#deps.timers.set(() => {
      this.#debounce = null;
      void this.#request(false);
    }, WRITE_DEBOUNCE_MS);
  }

  tripEnded() {
    if (this.#userId === null) return Promise.resolve();
    this.#cancel('debounce');
    return this.#request(false);
  }

  resumed() {
    const now = this.#deps.timers.now();
    if (this.#userId === null || now - this.#lastResume < RESUME_THROTTLE_MS) {
      return Promise.resolve();
    }
    this.#lastResume = now;
    if (!this.#rateLimited) this.#clearBackoff();
    return this.#request(true);
  }

  syncNow() {
    if (this.#userId === null) return Promise.resolve();
    this.#cancel('debounce');
    if (!this.#rateLimited) this.#clearBackoff();
    return this.#request(true);
  }

  #cancel(timer: 'debounce' | 'retry') {
    const handle = timer === 'debounce' ? this.#debounce : this.#retry;
    if (handle !== null) this.#deps.timers.clear(handle);
    if (timer === 'debounce') this.#debounce = null;
    else this.#retry = null;
  }

  #clearBackoff() {
    this.#notBefore = 0;
    this.#cancel('retry');
  }

  #set(next: Partial<EngineState>) {
    this.#state = { ...this.#state, ...next };
    this.#deps.changed(this.#state);
  }

  #request(pull: boolean): Promise<void> {
    this.#wanted = { pull: pull || (this.#wanted?.pull ?? false) };
    if (this.#running) return this.#running;
    const running = this.#drain().finally(() => {
      if (this.#running === running) this.#running = null;
    });
    this.#running = running;
    return running;
  }

  async #drain() {
    const session = this.#session;
    while (this.#wanted && session === this.#session) {
      const wait = this.#notBefore - this.#deps.timers.now();
      if (wait > 0) {
        this.#scheduleRetry(wait);
        return;
      }
      const { pull } = this.#wanted;
      this.#wanted = null;
      await this.#round(session, pull);
    }
  }

  async #round(session: AbortController, pull: boolean) {
    const userId = this.#userId;
    if (userId === null) return;
    this.#set({ phase: 'syncing' });
    const exit = await Effect.runPromiseExit(
      Effect.result(this.#work(userId, pull)),
      { signal: session.signal }
    );
    if (session.signal.aborted) return;
    if (Exit.isFailure(exit)) {
      this.#fail(syncFailed('failed'), pull);
      return;
    }
    const outcome = exit.value;
    if (Result.isSuccess(outcome)) {
      this.#failures = 0;
      this.#rateLimited = false;
      const { pending, more, missing } = outcome.success;
      if (more) this.#wanted ??= { pull: false };
      this.#set({ phase: phaseAfter(more, missing), pending });
      return;
    }
    this.#fail(outcome.failure, pull);
  }

  #fail(failure: Failure, pull: boolean) {
    const reason = reasonOf(failure);
    const retryAfter =
      failure._tag === 'SyncFailed' ? failure.retryAfterMs : null;
    const ceiling = Math.min(
      BACKOFF_MAX_MS,
      BACKOFF_BASE_MS * 2 ** this.#failures
    );
    const delay = Math.max(
      retryAfter ?? 0,
      ceiling / 2 + (this.#deps.random() * ceiling) / 2
    );
    this.#failures += 1;
    this.#rateLimited = reason === 'rate-limited';
    this.#notBefore = this.#deps.timers.now() + delay;
    this.#wanted = { pull: pull || (this.#wanted?.pull ?? false) };
    this.#set({ phase: reason === 'offline' ? 'offline' : 'error' });
  }

  #scheduleRetry(delay: number) {
    this.#cancel('retry');
    this.#retry = this.#deps.timers.set(() => {
      this.#retry = null;
      const pull = this.#wanted?.pull ?? false;
      void this.#request(pull);
    }, delay);
  }

  #work(userId: string, pull: boolean) {
    const deps = this.#deps;
    const { trips, transport } = deps;
    const outstanding = this.#outstanding;
    return Effect.gen(function* () {
      const token = yield* deps.token(userId);
      if (token === null) return yield* Effect.fail(syncFailed('unauthorized'));
      const before = yield* trips.readSyncState();
      if (before.owner !== userId) yield* trips.resetSyncState(userId);
      if (pull || before.owner !== userId) {
        let cursor = before.owner === userId ? before.cursor : 0;
        for (let more = true; more;) {
          const page = yield* transport.pull(token, cursor, PULL_LIMIT);
          if (page.changes.length > 0 || page.cursor !== cursor)
            yield* trips.applyRemoteSync({
              changes: page.changes,
              cursor: page.cursor,
              merge: mergeTrips
            });
          cursor = page.cursor;
          more = page.hasMore;
        }
        yield* trips.enqueueAllTripsForSync();
      }
      let state = yield* trips.readSyncState();
      const initial = state.outbox.length;
      for (let round = 0; round < PUSH_ROUNDS; round += 1) {
        const sent = outstanding.sent ?? sentOf(state.outbox, deps.batchId);
        if (!sent)
          return {
            pending: unsent(state),
            more: false,
            missing: state.missing
          };
        outstanding.sent = sent;
        const results = yield* transport.push(token, sent.batch);
        outstanding.sent = null;
        yield* trips.ackSyncBatch(acksOf(sent, results));
        const conflicts = results.flatMap((result) =>
          result.status === 'conflict' ? [result] : []
        );
        if (conflicts.length > 0) {
          yield* trips.applyRemoteSync({
            changes: conflicts,
            cursor: null,
            merge: mergeTrips
          });
        }
        const sentAll = state.outbox.length <= sent.batch.items.length;
        state = yield* trips.readSyncState();
        if (conflicts.length === 0 && sentAll) {
          return {
            pending: unsent(state),
            more: false,
            missing: state.missing
          };
        }
      }
      const queued = state.outbox.length;
      return {
        pending: unsent(state),
        more: queued > 0 && queued < initial,
        missing: state.missing
      };
    });
  }
}
