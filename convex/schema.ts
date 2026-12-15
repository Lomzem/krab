import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const speciesCatch = v.object({ kept: v.number(), released: v.number() });

const position = v.object({
  lat: v.number(),
  lon: v.number(),
  accuracyM: v.number()
});

const noPosition = v.union(
  v.literal('denied'),
  v.literal('no-fix'),
  v.literal('skipped'),
  v.null()
);

const placement = v.object({
  placedAt: v.number(),
  position: v.union(position, v.null()),
  noPosition,
  bait: v.optional(v.string()),
  depthFt: v.optional(v.union(v.number(), v.null()))
});

const drop = v.object({
  id: v.string(),
  gearId: v.string(),
  placedAt: v.number(),
  position: v.union(position, v.null()),
  noPosition,
  label: v.string(),
  bait: v.string(),
  depthFt: v.union(v.number(), v.null()),
  notes: v.string(),
  liftId: v.optional(v.string()),
  undoneLiftIds: v.optional(v.array(v.string())),
  liftedAt: v.optional(v.number()),
  collectedAt: v.union(v.number(), v.null()),
  catch: v.union(
    v.object({
      dungeness: speciesCatch,
      rock: speciesCatch,
      unspecified: v.optional(speciesCatch)
    }),
    v.null()
  ),
  moves: v.optional(v.array(placement))
});

const gear = v.object({
  id: v.string(),
  code: v.optional(v.string()),
  kind: v.union(v.literal('pot'), v.literal('net')),
  number: v.number()
});

export const tripDocument = v.object({
  id: v.string(),
  startedAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
  gear: v.array(gear),
  drops: v.array(drop),
  next: v.object({ pot: v.number(), net: v.number() })
});

export const receiptResult = v.union(
  v.object({
    status: v.literal('ok'),
    tripId: v.string(),
    serverRevision: v.number()
  }),
  v.object({ status: v.literal('conflict'), tripId: v.string() })
);

export default defineSchema({
  trips: defineTable({
    userId: v.string(),
    tripId: v.string(),
    serverRevision: v.number(),
    deleted: v.boolean(),
    payload: v.optional(tripDocument),
    updatedAt: v.number()
  })
    .index('by_user_trip', ['userId', 'tripId'])
    .index('by_user_revision', ['userId', 'serverRevision']),
  userSyncMeta: defineTable({
    userId: v.string(),
    latestRevision: v.number()
  }).index('by_user', ['userId']),
  syncReceipts: defineTable({
    userId: v.string(),
    batchId: v.string(),
    results: v.array(receiptResult),
    createdAt: v.number()
  })
    .index('by_user_batch', ['userId', 'batchId'])
    .index('by_user_created', ['userId', 'createdAt'])
});
