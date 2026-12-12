import {
  mutationGeneric,
  queryGeneric,
  type DataModelFromSchemaDefinition,
  type GenericMutationCtx,
  type GenericQueryCtx,
  type MutationBuilder,
  type QueryBuilder
} from 'convex/server';
import { v, type Infer } from 'convex/values';
import schema, { receiptResult, tripDocument } from './schema';

type DataModel = DataModelFromSchemaDefinition<typeof schema>;
type TripDocument = Infer<typeof tripDocument>;
type Receipt = Infer<typeof receiptResult>;
type Reader = GenericQueryCtx<DataModel>;
type Writer = GenericMutationCtx<DataModel>;

const query: QueryBuilder<DataModel, 'public'> = queryGeneric;
const mutation: MutationBuilder<DataModel, 'public'> = mutationGeneric;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const RECEIPT_LIFETIME_MS = 24 * 60 * 60 * 1000;
const RECEIPTS_PRUNED_PER_PUSH = 20;

const UNAUTHENTICATED = { kind: 'unauthenticated' } as const;

type Conflict = {
  status: 'conflict';
  tripId: string;
  serverRevision: number | null;
  deleted: boolean;
  serverTrip: TripDocument | null;
};

type PushResult =
  | { status: 'ok'; tripId: string; serverRevision: number }
  | Conflict;

const userIdOf = async (ctx: Reader) =>
  (await ctx.auth.getUserIdentity())?.subject ?? null;

const storedTrip = (ctx: Reader, userId: string, tripId: string) =>
  ctx.db
    .query('trips')
    .withIndex('by_user_trip', (q) =>
      q.eq('userId', userId).eq('tripId', tripId)
    )
    .unique();

const conflictOf = async (
  ctx: Reader,
  userId: string,
  tripId: string
): Promise<Conflict> => {
  const row = await storedTrip(ctx, userId, tripId);
  return {
    status: 'conflict',
    tripId,
    serverRevision: row?.serverRevision ?? null,
    deleted: row?.deleted ?? false,
    serverTrip: row?.payload ?? null
  };
};

const receiptOf = (result: PushResult): Receipt =>
  result.status === 'ok'
    ? result
    : { status: 'conflict', tripId: result.tripId };

const replayed = (ctx: Reader, userId: string, receipts: readonly Receipt[]) =>
  Promise.all(
    receipts.map(async (receipt): Promise<PushResult> =>
      receipt.status === 'ok'
        ? receipt
        : conflictOf(ctx, userId, receipt.tripId)
    )
  );

const pruneReceipts = async (ctx: Writer, userId: string, now: number) => {
  const stale = await ctx.db
    .query('syncReceipts')
    .withIndex('by_user_created', (q) =>
      q.eq('userId', userId).lt('createdAt', now - RECEIPT_LIFETIME_MS)
    )
    .take(RECEIPTS_PRUNED_PER_PUSH);
  await Promise.all(
    stale.map((receipt) => ctx.db.delete('syncReceipts', receipt._id))
  );
};

const pushItem = v.object({
  tripId: v.string(),
  expectedRevision: v.union(v.number(), v.null()),
  deleted: v.boolean(),
  payload: v.union(tripDocument, v.null())
});

type PushItem = Infer<typeof pushItem>;

const keptFrom = (
  stored: TripDocument | undefined,
  incoming: TripDocument
): TripDocument => {
  if (!stored) return incoming;
  const codes = new Map(
    stored.gear.flatMap((gear) =>
      gear.code === undefined ? [] : [[gear.id, gear.code] as const]
    )
  );
  const moved = new Map(
    stored.drops.flatMap((drop) =>
      drop.moves === undefined ? [] : [[drop.id, drop] as const]
    )
  );
  return {
    ...incoming,
    gear: incoming.gear.map((gear) => {
      const code = codes.get(gear.id);
      return code === undefined ? gear : { ...gear, code };
    }),
    drops: incoming.drops.map((drop) => {
      const placed = moved.get(drop.id);
      return placed
        ? {
            ...drop,
            placedAt: placed.placedAt,
            position: placed.position,
            noPosition: placed.noPosition,
            moves: placed.moves
          }
        : drop;
    })
  };
};

const isWellFormed = (item: PushItem) =>
  item.deleted ? item.payload === null : item.payload?.id === item.tripId;

export const pull = query({
  args: { sinceRevision: v.number(), limit: v.optional(v.number()) },
  handler: async (ctx, { sinceRevision, limit }) => {
    const userId = await userIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    const size = Math.min(
      MAX_LIMIT,
      Math.max(1, Math.floor(limit ?? DEFAULT_LIMIT))
    );
    const rows = await ctx.db
      .query('trips')
      .withIndex('by_user_revision', (q) =>
        q.eq('userId', userId).gt('serverRevision', sinceRevision)
      )
      .take(size + 1);
    const page = rows.slice(0, size);
    return {
      kind: 'ok' as const,
      changes: page.map((row) => ({
        tripId: row.tripId,
        serverRevision: row.serverRevision,
        deleted: row.deleted,
        payload: row.payload ?? null
      })),
      cursor: page.at(-1)?.serverRevision ?? sinceRevision,
      hasMore: rows.length > size
    };
  }
});

export const pushBatch = mutation({
  args: {
    batchId: v.string(),
    items: v.array(pushItem),
    protocol: v.optional(v.literal(2))
  },
  handler: async (ctx, { batchId, items, protocol }) => {
    const userId = await userIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    const receipt = await ctx.db
      .query('syncReceipts')
      .withIndex('by_user_batch', (q) =>
        q.eq('userId', userId).eq('batchId', batchId)
      )
      .unique();
    if (receipt) {
      return {
        kind: 'ok' as const,
        results: await replayed(ctx, userId, receipt.results)
      };
    }
    const meta = await ctx.db
      .query('userSyncMeta')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .unique();
    const now = Date.now();
    let latest = meta?.latestRevision ?? 0;
    const results: PushResult[] = [];
    for (const item of items) {
      const row = await storedTrip(ctx, userId, item.tripId);
      if (
        !isWellFormed(item) ||
        (row?.serverRevision ?? null) !== item.expectedRevision
      ) {
        results.push(await conflictOf(ctx, userId, item.tripId));
        continue;
      }
      latest += 1;
      const payload =
        item.payload && protocol === undefined
          ? keptFrom(row?.payload, item.payload)
          : item.payload;
      const document = {
        userId,
        tripId: item.tripId,
        serverRevision: latest,
        deleted: item.deleted,
        updatedAt: now,
        ...(payload ? { payload } : {})
      };
      if (row) await ctx.db.replace('trips', row._id, document);
      else await ctx.db.insert('trips', document);
      results.push({
        status: 'ok',
        tripId: item.tripId,
        serverRevision: latest
      });
    }
    if (meta) {
      if (latest !== meta.latestRevision) {
        await ctx.db.patch('userSyncMeta', meta._id, {
          latestRevision: latest
        });
      }
    } else if (latest > 0) {
      await ctx.db.insert('userSyncMeta', { userId, latestRevision: latest });
    }
    await ctx.db.insert('syncReceipts', {
      userId,
      batchId,
      results: results.map(receiptOf),
      createdAt: now
    });
    await pruneReceipts(ctx, userId, now);
    return { kind: 'ok' as const, results };
  }
});
