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

const stamp = { id: v.string(), at: v.number() };
const minutes = v.union(v.number(), v.null());
const soakFields = {
  placementId: v.optional(v.string()),
  alarm: v.optional(
    v.object({
      ...stamp,
      minutes,
      acknowledged: v.optional(v.literal(true)),
      snoozedUntil: v.optional(v.number())
    })
  ),
  correction: v.optional(
    v.object({
      ...stamp,
      reason: v.string(),
      restored: v.optional(v.literal(true)),
      original: v.union(
        v.object({ position, noPosition: v.null() }),
        v.object({
          position: v.null(),
          noPosition: v.union(
            v.literal('denied'),
            v.literal('no-fix'),
            v.literal('skipped')
          )
        })
      )
    })
  )
};
const placement = v.object({
  ...soakFields,
  placedAt: v.number(),
  position: v.union(position, v.null()),
  noPosition,
  bait: v.optional(v.string()),
  depthFt: v.optional(v.union(v.number(), v.null()))
});

const drop = v.object({
  ...soakFields,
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

const gearKind = v.union(v.literal('pot'), v.literal('net'));

const dropCatch = v.union(
  v.object({
    dungeness: speciesCatch,
    rock: speciesCatch,
    unspecified: v.optional(speciesCatch)
  }),
  v.null()
);

const sharedMove = v.object({
  ...soakFields,
  moveId: v.string(),
  placedAt: v.number(),
  position: v.union(position, v.null()),
  noPosition,
  bait: v.optional(v.string()),
  depthFt: v.optional(v.union(v.number(), v.null()))
});

const sharedFieldRevs = v.object({
  label: v.number(),
  bait: v.number(),
  depthFt: v.number(),
  notes: v.number(),
  catch: v.number(),
  retrieval: v.number(),
  placement: v.number()
});

const sharedGearFields = {
  gearId: v.string(),
  code: v.optional(v.string()),
  codeKey: v.optional(v.string()),
  kind: gearKind,
  number: v.number(),
  inRoster: v.boolean(),
  deleted: v.boolean(),
  kindRev: v.number(),
  rev: v.number(),
  updatedBy: v.string()
};

const sharedDropFields = {
  ...soakFields,
  dropId: v.string(),
  gearId: v.string(),
  placedAt: v.number(),
  position: v.union(position, v.null()),
  noPosition,
  label: v.string(),
  bait: v.string(),
  depthFt: v.union(v.number(), v.null()),
  notes: v.string(),
  liftId: v.optional(v.string()),
  liftedAt: v.optional(v.number()),
  collectedAt: v.union(v.number(), v.null()),
  catch: dropCatch,
  undoneLiftIds: v.optional(v.array(v.string())),
  moves: v.optional(v.array(sharedMove)),
  deleted: v.boolean(),
  active: v.boolean(),
  fieldRevs: sharedFieldRevs,
  rev: v.number(),
  createdBy: v.string(),
  createdOpId: v.string(),
  createdRev: v.number(),
  lastRetrievalOpId: v.optional(v.string()),
  lastRetrievalBy: v.optional(v.string()),
  lastRetrievalRev: v.optional(v.number()),
  lastMoveId: v.optional(v.string()),
  lastMoveOpId: v.optional(v.string()),
  lastMoveBy: v.optional(v.string()),
  lastMoveRev: v.optional(v.number()),
  updatedBy: v.string()
};

export const sharedGearDoc = v.object(sharedGearFields);
export const sharedDropDoc = v.object(sharedDropFields);

export const sharedOpValidator = v.union(
  v.object({
    type: v.literal('adjustSoak'),
    dropId: v.string(),
    placedAt: v.number(),
    moveCount: v.number(),
    placementId: v.optional(v.string()),
    expectedId: v.union(v.string(), v.null()),
    at: v.number(),
    change: v.union(
      v.object({ type: v.literal('alarm'), minutes }),
      v.object({ type: v.literal('acknowledge') }),
      v.object({ type: v.literal('snooze') }),
      v.object({
        type: v.literal('correction'),
        lat: v.number(),
        lon: v.number(),
        reason: v.string()
      }),
      v.object({ type: v.literal('restore') })
    )
  }),
  v.object({
    type: v.literal('placeDrop'),
    dropId: v.string(),
    gearId: v.string(),
    kind: gearKind,
    code: v.optional(v.string()),
    expectedNumber: v.optional(v.number()),
    placedAt: v.number(),
    position: v.union(position, v.null()),
    noPosition,
    label: v.string(),
    bait: v.string(),
    depthFt: v.union(v.number(), v.null()),
    notes: v.string()
  }),
  v.object({
    type: v.literal('editDrop'),
    dropId: v.string(),
    patch: v.object({
      label: v.optional(v.string()),
      bait: v.optional(v.string()),
      depthFt: v.optional(v.union(v.number(), v.null())),
      notes: v.optional(v.string()),
      catch: v.optional(dropCatch)
    }),
    baseFieldRevs: v.object({
      label: v.optional(v.number()),
      bait: v.optional(v.number()),
      depthFt: v.optional(v.number()),
      notes: v.optional(v.number()),
      catch: v.optional(v.number())
    })
  }),
  v.object({
    type: v.literal('changeKind'),
    dropId: v.string(),
    kind: gearKind,
    expectedKindRev: v.number()
  }),
  v.object({
    type: v.literal('reassignDrop'),
    dropId: v.string(),
    targetCode: v.string(),
    swapDropId: v.union(v.string(), v.null()),
    newGearId: v.optional(v.string())
  }),
  v.object({
    type: v.literal('collectDrop'),
    dropId: v.string(),
    at: v.number()
  }),
  v.object({
    type: v.literal('bringAboard'),
    dropId: v.string(),
    liftId: v.string(),
    at: v.number()
  }),
  v.object({
    type: v.literal('moveDrop'),
    dropId: v.string(),
    moveId: v.string(),
    at: v.number(),
    position
  }),
  v.object({
    type: v.literal('deleteDrop'),
    dropId: v.string()
  }),
  v.object({
    type: v.literal('restoreDrop'),
    dropId: v.string()
  }),
  v.object({
    type: v.literal('undoDrop'),
    dropId: v.string(),
    originalOpId: v.string()
  }),
  v.object({
    type: v.literal('undoRetrieval'),
    dropId: v.string(),
    originalOpId: v.string()
  }),
  v.object({
    type: v.literal('undoMove'),
    dropId: v.string(),
    originalOpId: v.string(),
    moveId: v.string()
  }),
  v.object({
    type: v.literal('upsertRosterGear'),
    gearId: v.string(),
    code: v.string(),
    kind: gearKind
  }),
  v.object({
    type: v.literal('renameRosterGear'),
    gearId: v.string(),
    code: v.string(),
    kind: v.optional(gearKind),
    expectedRev: v.optional(v.number())
  }),
  v.object({
    type: v.literal('removeRosterGear'),
    gearId: v.string()
  }),
  v.object({
    type: v.literal('endSession'),
    endedAt: v.number()
  })
);

export const sharedOpResultValidator = v.union(
  v.object({
    opId: v.string(),
    kind: v.literal('ok'),
    rev: v.number(),
    dropId: v.optional(v.string()),
    gearId: v.optional(v.string()),
    number: v.optional(v.number()),
    renumbered: v.optional(v.boolean()),
    detached: v.optional(v.boolean()),
    noop: v.optional(v.boolean())
  }),
  v.object({
    opId: v.string(),
    kind: v.literal('conflict'),
    conflictedFields: v.array(v.string()),
    serverDrop: v.optional(sharedDropDoc),
    serverGear: v.optional(sharedGearDoc)
  }),
  v.object({
    opId: v.string(),
    kind: v.literal('deleted'),
    serverDrop: v.optional(sharedDropDoc),
    serverGear: v.optional(sharedGearDoc)
  }),
  v.object({
    opId: v.string(),
    kind: v.literal('changed')
  }),
  v.object({
    opId: v.string(),
    kind: v.literal('not-found')
  }),
  v.object({
    opId: v.string(),
    kind: v.literal('ended')
  }),
  v.object({
    opId: v.string(),
    kind: v.literal('invalid'),
    reason: v.string()
  }),
  v.object({
    opId: v.string(),
    kind: v.literal('dependency-failed'),
    failedOpId: v.string()
  })
);

export const sharedLatestOpValidator = v.object({
  rev: v.number(),
  opId: v.string(),
  actorId: v.string(),
  op: sharedOpValidator
});

export const sharedInitialRosterItem = v.object({
  gearId: v.string(),
  code: v.string(),
  kind: gearKind
});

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
    .index('by_user_created', ['userId', 'createdAt']),
  sharedSessions: defineTable({
    sessionId: v.string(),
    createOpId: v.string(),
    hostUserId: v.string(),
    startedAt: v.number(),
    endedAt: v.union(v.number(), v.null()),
    rev: v.number(),
    memberRev: v.number(),
    rosterRev: v.number(),
    inviteCode: v.string(),
    inviteExpiresAt: v.number(),
    nextPot: v.number(),
    nextNet: v.number(),
    dropCount: v.number(),
    totalDrops: v.number(),
    totalGear: v.number(),
    approxBytes: v.number(),
    latestOp: v.optional(sharedLatestOpValidator),
    updatedAt: v.number()
  })
    .index('by_session', ['sessionId'])
    .index('by_invite', ['inviteCode']),
  sharedMembers: defineTable({
    sessionId: v.string(),
    userId: v.string(),
    displayName: v.string(),
    role: v.union(v.literal('host'), v.literal('member')),
    status: v.union(
      v.literal('active'),
      v.literal('left'),
      v.literal('removed')
    ),
    membershipGen: v.number(),
    principalKind: v.optional(
      v.union(v.literal('account'), v.literal('guest'))
    ),
    joinedAt: v.number(),
    leftAt: v.optional(v.number())
  })
    .index('by_session', ['sessionId'])
    .index('by_session_user', ['sessionId', 'userId'])
    .index('by_user_status', ['userId', 'status']),
  sharedGear: defineTable({
    sessionId: v.string(),
    ...sharedGearFields
  })
    .index('by_session', ['sessionId'])
    .index('by_session_gear', ['sessionId', 'gearId'])
    .index('by_session_code', ['sessionId', 'codeKey']),
  sharedDrops: defineTable({
    sessionId: v.string(),
    ...sharedDropFields
  })
    .index('by_session', ['sessionId'])
    .index('by_session_drop', ['sessionId', 'dropId'])
    .index('by_session_gear_active', ['sessionId', 'gearId', 'active']),
  sharedOps: defineTable({
    sessionId: v.string(),
    rev: v.number(),
    opId: v.string(),
    actorId: v.string(),
    membershipGen: v.number(),
    op: sharedOpValidator,
    result: sharedOpResultValidator,
    createdAt: v.number()
  })
    .index('by_session_rev', ['sessionId', 'rev'])
    .index('by_session_op', ['sessionId', 'opId']),
  sharedJoinLimits: defineTable({
    userId: v.string(),
    attempts: v.array(v.number())
  }).index('by_user', ['userId']),
  sharedCodeLimits: defineTable({
    codePrefix: v.string(),
    attempts: v.array(v.number())
  }).index('by_prefix', ['codePrefix']),
  sharedGuestCredentials: defineTable({
    guestId: v.string(),
    sessionId: v.string(),
    membershipGen: v.number(),
    inviteCode: v.string(),
    tokenHash: v.string(),
    joinOpId: v.string(),
    replacedGuestId: v.optional(v.string()),
    preRevoked: v.optional(v.boolean()),
    issuedAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.union(v.literal('left'), v.literal('removed')))
  })
    .index('by_hash', ['tokenHash'])
    .index('by_join_op', ['joinOpId'])
    .index('by_session', ['sessionId'])
    .index('by_guest_session', ['guestId', 'sessionId']),
  sharedAnonLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number()
  }).index('by_key', ['key'])
});
