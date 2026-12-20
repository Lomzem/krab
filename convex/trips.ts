import { validAlarm, validCorrection } from '../src/lib/shared/soak';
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

const protocolVersion = v.optional(v.union(v.literal(2), v.literal(3)));

const withStoredCodes = (stored: TripDocument, incoming: TripDocument) => {
  const codes = new Map(stored.gear.map(({ id, code }) => [id, code]));
  return incoming.gear.map((gear) => {
    const code = codes.get(gear.id);
    return code === undefined ? gear : { ...gear, code };
  });
};

const preserveSoak = (
  stored: TripDocument,
  incoming: TripDocument
): TripDocument => {
  const prior = new Map(stored.drops.map((drop) => [drop.id, drop]));
  return {
    ...incoming,
    drops: incoming.drops.map((drop) => {
      const old = prior.get(drop.id);
      if (!old) return drop;
      const placements = [...(old.moves ?? []), old];
      const keep = <
        P extends {
          placedAt: number;
          placementId?: string;
          alarm?: unknown;
          correction?: unknown;
        }
      >(
        item: P,
        index: number
      ): P => {
        const source = item.placementId
          ? placements.find((p) => p.placementId === item.placementId)
          : placements.at(index);
        if (!source || source.placedAt !== item.placedAt) return item;
        return {
          ...item,
          ...(!item.placementId &&
            source.placementId && { placementId: source.placementId }),
          ...(!item.alarm && source.alarm && { alarm: source.alarm }),
          ...(!item.correction &&
            source.correction && {
              correction: source.correction,
              position: source.position,
              noPosition: source.noPosition
            })
        };
      };
      return {
        ...keep(drop, drop.moves?.length ?? 0),
        ...(drop.moves && { moves: drop.moves.map(keep) })
      };
    })
  };
};

const compatiblePayload = (
  stored: TripDocument | undefined,
  incoming: TripDocument | null,
  protocol: Infer<typeof protocolVersion>
): TripDocument | null => {
  if (!stored || !incoming) return incoming;
  if (protocol === 3) return preserveSoak(stored, incoming);
  const legacy = protocol === undefined;
  const drops = new Map(stored.drops.map((drop) => [drop.id, drop]));
  return preserveSoak(stored, {
    ...incoming,
    gear: legacy ? withStoredCodes(stored, incoming) : incoming.gear,
    drops: incoming.drops.map((item) => {
      const prior = drops.get(item.id);
      const drop = prior?.undoneLiftIds
        ? { ...item, undoneLiftIds: prior.undoneLiftIds }
        : item;
      const placed =
        legacy && prior?.moves !== undefined
          ? {
              ...drop,
              placedAt: prior.placedAt,
              position: prior.position,
              noPosition: prior.noPosition,
              moves: prior.moves
            }
          : drop;
      const liftedAt = prior?.liftedAt ?? placed.liftedAt;
      if (liftedAt !== undefined && placed.catch === null) {
        return {
          ...placed,
          collectedAt: null,
          liftId: prior?.liftId ?? placed.liftId ?? 'legacy',
          liftedAt: Math.max(liftedAt, placed.placedAt)
        };
      }
      if (placed.collectedAt !== null && placed.collectedAt < placed.placedAt) {
        return { ...placed, collectedAt: placed.placedAt };
      }
      return placed;
    })
  });
};

const validRetrieval = (drop: TripDocument['drops'][number]) => {
  if (
    ![drop, ...(drop.moves ?? [])].every(
      (placement) =>
        (!placement.alarm || validAlarm(placement.alarm)) &&
        (!placement.correction || validCorrection(placement.correction))
    )
  )
    return false;
  if (!Number.isFinite(drop.placedAt) || drop.undoneLiftIds?.includes(''))
    return false;
  if (drop.liftedAt === undefined) {
    if (drop.liftId !== undefined) return false;
    return drop.collectedAt === null
      ? drop.catch === null
      : Number.isFinite(drop.collectedAt);
  }
  return (
    !!drop.liftId &&
    !drop.undoneLiftIds?.includes(drop.liftId) &&
    Number.isFinite(drop.liftedAt) &&
    drop.liftedAt >= drop.placedAt &&
    drop.collectedAt === null &&
    drop.catch === null
  );
};

const isWellFormed = (item: PushItem) =>
  item.deleted
    ? item.payload === null
    : item.payload?.id === item.tripId &&
      item.payload.drops.every(validRetrieval);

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
    protocol: protocolVersion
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
      const payload = compatiblePayload(row?.payload, item.payload, protocol);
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
