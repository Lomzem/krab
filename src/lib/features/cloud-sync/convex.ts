import { Effect, Result, Schema } from 'effect';
import type { ConvexHttpClient } from 'convex/browser';
import type { makeFunctionReference } from 'convex/server';
import { decodeTrip, type Trip } from '#lib/features/trip/index.js';
import {
  syncFailed,
  type PullPage,
  type PushBatch,
  type PushResult,
  type SyncFailed,
  type SyncTransport
} from './transport';

const Unauthenticated = Schema.Struct({
  kind: Schema.Literal('unauthenticated')
});

const WireChange = Schema.Struct({
  tripId: Schema.String,
  serverRevision: Schema.Finite,
  deleted: Schema.Boolean,
  payload: Schema.Unknown
});

const WirePull = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    changes: Schema.Array(WireChange),
    cursor: Schema.Finite,
    hasMore: Schema.Boolean
  }),
  Unauthenticated
]);

const WireResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal('ok'),
    tripId: Schema.String,
    serverRevision: Schema.Finite
  }),
  Schema.Struct({
    status: Schema.Literal('conflict'),
    tripId: Schema.String,
    serverRevision: Schema.NullOr(Schema.Finite),
    deleted: Schema.Boolean,
    serverTrip: Schema.Unknown
  })
]);

const WirePush = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('ok'),
    results: Schema.Array(WireResult)
  }),
  Unauthenticated
]);

const decodePull = Schema.decodeUnknownResult(WirePull);
const decodePush = Schema.decodeUnknownResult(WirePush);

type WirePushArgs = {
  batchId: string;
  protocol: 2;
  items: {
    tripId: string;
    expectedRevision: number | null;
    deleted: boolean;
    payload: Trip | null;
  }[];
};

type Seen = { status: number; retryAfter: string | null } | null;

const retryAfterMs = (header: string | null) => {
  if (header === null) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
};

const failureOf = (seen: Seen): SyncFailed => {
  if (seen === null) return syncFailed('offline');
  if (seen.status === 429) {
    return syncFailed('rate-limited', retryAfterMs(seen.retryAfter));
  }
  if (seen.status === 401 || seen.status === 403) {
    return syncFailed('unauthorized');
  }
  return syncFailed('failed');
};

const tripOrNull = (deleted: boolean, payload: unknown) => {
  if (deleted) return Result.succeed(null);
  return Result.map(decodeTrip(payload), (trip): Trip | null => trip);
};

const call = <A>(
  url: string,
  token: string,
  run: (
    client: ConvexHttpClient,
    reference: typeof makeFunctionReference
  ) => Promise<A>
) => {
  let seen: Seen = null;
  const watched: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    seen = {
      status: response.status,
      retryAfter: response.headers.get('retry-after')
    };
    return response;
  };
  return Effect.tryPromise({
    try: async () => {
      const [browser, server] = await Promise.all([
        import('convex/browser'),
        import('convex/server')
      ]);
      const client = new browser.ConvexHttpClient(url, {
        logger: false,
        fetch: watched
      });
      client.setAuth(token);
      return run(client, server.makeFunctionReference);
    },
    catch: () => failureOf(seen)
  });
};

const parsed = <A, B>(
  decoded: Result.Result<A, unknown>,
  ok: (value: A) => Result.Result<B, unknown>
) =>
  Effect.fromResult(
    Result.mapError(Result.flatMap(decoded, ok), () => syncFailed('failed'))
  );

const pageOf = (
  wire: typeof WirePull.Type
): Result.Result<PullPage, unknown> => {
  if (wire.kind === 'unauthenticated') return Result.fail(wire);
  return Result.map(
    Result.all(
      wire.changes.map((change) =>
        Result.map(tripOrNull(change.deleted, change.payload), (trip) => ({
          tripId: change.tripId,
          serverRevision: change.serverRevision,
          trip
        }))
      )
    ),
    (changes) => ({ changes, cursor: wire.cursor, hasMore: wire.hasMore })
  );
};

const resultOf = (
  wire: typeof WireResult.Type
): Result.Result<PushResult, unknown> =>
  wire.status === 'ok'
    ? Result.succeed(wire)
    : Result.map(tripOrNull(wire.deleted, wire.serverTrip), (trip) => ({
        status: 'conflict' as const,
        tripId: wire.tripId,
        serverRevision: wire.serverRevision,
        trip
      }));

const resultsOf = (
  wire: typeof WirePush.Type
): Result.Result<readonly PushResult[], unknown> =>
  wire.kind === 'unauthenticated'
    ? Result.fail(wire)
    : Result.all(wire.results.map(resultOf));

const unauthenticated = (raw: unknown) =>
  Schema.is(Unauthenticated)(raw)
    ? Effect.fail(syncFailed('unauthorized'))
    : Effect.void;

const argsOf = (batch: PushBatch): WirePushArgs => ({
  batchId: batch.batchId,
  protocol: 2,
  items: batch.items.map((item) => ({
    tripId: item.tripId,
    expectedRevision: item.expectedRevision,
    deleted: item.trip === null,
    payload: item.trip
  }))
});

export const convexTransport = (url: string): SyncTransport => ({
  pull: (token, since, limit) =>
    Effect.flatMap(
      call(url, token, (client, reference) =>
        client.query(reference<'query'>('trips:pull'), {
          sinceRevision: since,
          limit
        })
      ),
      (raw: unknown) =>
        Effect.andThen(unauthenticated(raw), parsed(decodePull(raw), pageOf))
    ),
  push: (token, batch) =>
    Effect.flatMap(
      call(url, token, (client, reference) =>
        client.mutation(reference<'mutation'>('trips:pushBatch'), argsOf(batch))
      ),
      (raw: unknown) =>
        Effect.andThen(unauthenticated(raw), parsed(decodePush(raw), resultsOf))
    )
});
