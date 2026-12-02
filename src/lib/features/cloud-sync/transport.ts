import { Data, type Effect } from 'effect';
import type { RemoteTrip, Trip } from '#lib/features/trip/index.js';

export type FailureReason =
  | 'offline'
  | 'rate-limited'
  | 'unauthorized'
  | 'failed';

export class SyncFailed extends Data.TaggedError('SyncFailed')<{
  readonly reason: FailureReason;
  readonly retryAfterMs: number | null;
}> {}

export const syncFailed = (
  reason: FailureReason,
  retryAfterMs: number | null = null
) => new SyncFailed({ reason, retryAfterMs });

export type PullPage = {
  changes: readonly RemoteTrip[];
  cursor: number;
  hasMore: boolean;
};

export type PushItem = {
  tripId: string;
  expectedRevision: number | null;
  trip: Trip | null;
};

export type PushBatch = { batchId: string; items: readonly PushItem[] };

export type PushResult =
  | { status: 'ok'; tripId: string; serverRevision: number }
  | ({ status: 'conflict' } & RemoteTrip);

export type SyncTransport = {
  pull: (
    token: string,
    since: number,
    limit: number
  ) => Effect.Effect<PullPage, SyncFailed>;
  push: (
    token: string,
    batch: PushBatch
  ) => Effect.Effect<readonly PushResult[], SyncFailed>;
};
