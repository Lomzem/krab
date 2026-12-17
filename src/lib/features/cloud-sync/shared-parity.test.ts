import { Result } from 'effect';
import { expect, it } from 'vitest';
import {
  applySharedOp as serverApplySharedOp,
  entityKeysOf as serverEntityKeysOf,
  estimateSessionBytes as serverEstimateSessionBytes,
  sameSharedOp as serverSameSharedOp,
  SESSION_BASE_BYTES,
  type SharedConfirmedState as ServerState
} from '../../../../convex/sharedReducer';
import {
  decodeTrip,
  loadSharedRuntime,
  type Catch,
  type Kind,
  type SharedConfirmedState as ClientState,
  type SharedDropRecord,
  type SharedGearRecord,
  type SharedOp as ClientOp
} from '#lib/features/trip/index.js';

const {
  applySharedOp: clientApplySharedOp,
  entityKeysOf: clientEntityKeysOf,
  estimateSessionBytes: clientEstimateSessionBytes,
  projectSharedTrip,
  sameSharedOp: clientSameSharedOp,
  stripSharedArchiveTrip
} = await loadSharedRuntime();

const T0 = Date.UTC(2026, 7, 1, 15, 0, 0);
const ACTORS = ['host-1', 'crew-2', 'crew-3'] as const;
const CODES = ['Red', 'Blue', 'A1', 'B2', '  red  ', 'C3', ''] as const;
const LABELS = ['', 'North reef', 'Channel', 'Kelp edge', '  Deep  '] as const;
const BAITS = ['', 'Chicken', 'Squid', 'Mackerel', 'Herring'] as const;
const NOTES = ['', 'Heavy tide', 'Good pull', 'Windy 🦀', 'Rocks'] as const;

type Rng = {
  next: () => number;
  int: (max: number) => number;
  pick: <T>(items: readonly T[]) => T;
  chance: (probability: number) => boolean;
};

const createRng = (seed: number): Rng => {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (max) => Math.floor(next() * max),
    pick: <T>(items: readonly T[]): T =>
      items[Math.floor(next() * items.length)],
    chance: (probability) => next() < probability
  };
};

const emptyState = (sessionId: string): ClientState => ({
  sessionId,
  hostUserId: ACTORS[0],
  startedAt: T0,
  endedAt: null,
  rev: 0,
  rosterRev: 0,
  nextPot: 1,
  nextNet: 1,
  dropCount: 0,
  totalDrops: 0,
  totalGear: 0,
  approxBytes: SESSION_BASE_BYTES,
  gear: {},
  drops: {}
});

const randomCatch = (rng: Rng): Catch | null => {
  if (rng.chance(0.25)) return null;
  const unspecified = rng.chance(0.3)
    ? { kept: rng.int(3), released: rng.int(4) }
    : undefined;
  return {
    dungeness: { kept: rng.int(5), released: rng.int(6) },
    rock: { kept: rng.int(4), released: rng.int(5) },
    ...(unspecified ? { unspecified } : {})
  };
};

const randomPosition = (rng: Rng) => ({
  lat: 47.5 + rng.next() * 0.4,
  lon: -122.6 + rng.next() * 0.4,
  accuracyM: 3 + rng.int(80)
});

const dropsList = (state: ClientState): SharedDropRecord[] =>
  Object.values(state.drops).filter(
    (item): item is SharedDropRecord => item !== undefined
  );

const gearList = (state: ClientState): SharedGearRecord[] =>
  Object.values(state.gear).filter(
    (item): item is SharedGearRecord => item !== undefined
  );

const pickDropId = (state: ClientState, rng: Rng): string => {
  const drops = dropsList(state);
  if (drops.length === 0 || rng.chance(0.1))
    return `missing-d-${String(rng.int(5))}`;
  return rng.pick(drops).dropId;
};

const pickGearId = (state: ClientState, rng: Rng): string => {
  const gear = gearList(state);
  if (gear.length === 0 || rng.chance(0.15)) return `g-${String(rng.int(12))}`;
  return rng.pick(gear).gearId;
};

const buildPlaceOp = (
  state: ClientState,
  rng: Rng,
  step: number,
  now: number
): ClientOp => {
  const existingGear = gearList(state);
  const reuse = existingGear.length > 0 && rng.chance(0.45);
  const picked = reuse ? rng.pick(existingGear) : null;
  const kind: Kind = rng.chance(0.5) ? 'pot' : 'net';
  const hasPos = rng.chance(0.75);
  const code = rng.chance(0.45) ? rng.pick(CODES) : undefined;
  return {
    type: 'placeDrop',
    dropId:
      rng.chance(0.05) && dropsList(state).length > 0
        ? rng.pick(dropsList(state)).dropId
        : `d-${String(step)}-${String(rng.int(100))}`,
    gearId: picked ? picked.gearId : `g-${String(step)}-${String(rng.int(10))}`,
    kind,
    ...(code !== undefined && code !== '' ? { code } : {}),
    ...(rng.chance(0.5) ? { expectedNumber: 1 + rng.int(6) } : {}),
    placedAt: now,
    position: hasPos ? randomPosition(rng) : null,
    noPosition: hasPos
      ? null
      : rng.pick(['denied', 'no-fix', 'skipped'] as const),
    label: rng.pick(LABELS),
    bait: rng.pick(BAITS),
    depthFt: rng.chance(0.3) ? null : rng.int(120),
    notes: rng.pick(NOTES)
  };
};

const buildEditOp = (state: ClientState, rng: Rng): ClientOp => {
  const dropId = pickDropId(state, rng);
  const drop = state.drops[dropId];
  const stale = rng.chance(0.35);
  const pickRev = (actual: number) => (stale ? actual + 1 : actual);
  const patch: Record<string, unknown> = {};
  const baseFieldRevs: Record<string, number> = {};
  if (rng.chance(0.45)) {
    patch.label = rng.pick(LABELS);
    baseFieldRevs.label = pickRev(drop?.fieldRevs.label ?? 0);
  }
  if (rng.chance(0.45)) {
    patch.bait = rng.pick(BAITS);
    baseFieldRevs.bait = pickRev(drop?.fieldRevs.bait ?? 0);
  }
  if (rng.chance(0.35)) {
    patch.depthFt = rng.chance(0.3) ? null : rng.int(150);
    baseFieldRevs.depthFt = pickRev(drop?.fieldRevs.depthFt ?? 0);
  }
  if (rng.chance(0.45)) {
    patch.notes = rng.pick(NOTES);
    baseFieldRevs.notes = pickRev(drop?.fieldRevs.notes ?? 0);
  }
  if (rng.chance(0.35)) {
    patch.catch = randomCatch(rng);
    baseFieldRevs.catch = pickRev(drop?.fieldRevs.catch ?? 0);
  }
  if (Object.keys(patch).length === 0) {
    patch.notes = rng.pick(NOTES);
    baseFieldRevs.notes = pickRev(drop?.fieldRevs.notes ?? 0);
  }
  return {
    type: 'editDrop',
    dropId,
    patch,
    baseFieldRevs
  };
};

const buildSecondaryOp = (
  kindIndex: number,
  state: ClientState,
  rng: Rng,
  step: number,
  now: number
): ClientOp => {
  const dropId = pickDropId(state, rng);
  const drop = state.drops[dropId];
  switch (kindIndex) {
    case 2: {
      const gear = drop ? state.gear[drop.gearId] : undefined;
      return {
        type: 'changeKind',
        dropId,
        kind: rng.chance(0.5) ? 'pot' : 'net',
        expectedKindRev: rng.chance(0.25)
          ? (gear?.kindRev ?? 0) + 1
          : (gear?.kindRev ?? 0)
      };
    }
    case 3: {
      const targetCode = rng.pick(['Red', 'Blue', 'A1', 'B2', 'C3'] as const);
      const otherActive = dropsList(state).find(
        (item) => !item.deleted && item.active && item.dropId !== dropId
      );
      return {
        type: 'reassignDrop',
        dropId,
        targetCode,
        swapDropId: rng.chance(0.4) && otherActive ? otherActive.dropId : null,
        ...(rng.chance(0.5) ? { newGearId: `rg-${String(step)}` } : {})
      };
    }
    case 4:
      return { type: 'collectDrop', dropId, at: now };
    case 5:
      return {
        type: 'bringAboard',
        dropId,
        liftId:
          drop?.undoneLiftIds?.[0] && rng.chance(0.2)
            ? drop.undoneLiftIds[0]
            : `lift-${String(step)}-${String(rng.int(10))}`,
        at: now
      };
    case 6:
      return {
        type: 'moveDrop',
        dropId,
        moveId:
          drop?.moves?.[0] && rng.chance(0.2)
            ? drop.moves[0].moveId
            : `mv-${String(step)}`,
        at: now,
        position: randomPosition(rng)
      };
    case 7:
      return { type: 'deleteDrop', dropId };
    case 8:
      return { type: 'restoreDrop', dropId };
    case 9:
      return {
        type: 'undoDrop',
        dropId,
        originalOpId: rng.chance(0.8)
          ? (drop?.createdOpId ?? `op-${String(step)}`)
          : 'wrong-op'
      };
    case 10:
      return {
        type: 'undoRetrieval',
        dropId,
        originalOpId: rng.chance(0.8)
          ? (drop?.lastRetrievalOpId ?? `op-${String(step)}`)
          : 'wrong-op'
      };
    case 11:
      return {
        type: 'undoMove',
        dropId,
        originalOpId: drop?.lastMoveOpId ?? `op-${String(step)}`,
        moveId: drop?.lastMoveId ?? `mv-${String(step)}`
      };
    case 12:
      return {
        type: 'upsertRosterGear',
        gearId: pickGearId(state, rng),
        code: rng.pick(['Red', 'Blue', 'A1', 'B2', 'C3', 'D4'] as const),
        kind: rng.chance(0.5) ? 'pot' : 'net'
      };
    case 13: {
      const gearId = pickGearId(state, rng);
      const gear = state.gear[gearId];
      return {
        type: 'renameRosterGear',
        gearId,
        code: rng.pick(['Red', 'Blue', 'A1', 'B2', 'E5', 'F6'] as const),
        ...(rng.chance(0.5) ? { kind: rng.chance(0.5) ? 'pot' : 'net' } : {}),
        ...(rng.chance(0.5)
          ? { expectedRev: rng.chance(0.75) ? (gear?.rev ?? 0) : 999 }
          : {})
      };
    }
    case 14:
      return { type: 'removeRosterGear', gearId: pickGearId(state, rng) };
    default:
      return { type: 'endSession', endedAt: now };
  }
};

const pickActor = (state: ClientState, op: ClientOp, rng: Rng): string => {
  if (
    (op.type === 'undoDrop' ||
      op.type === 'undoRetrieval' ||
      op.type === 'undoMove') &&
    rng.chance(0.7)
  ) {
    const drop = state.drops[op.dropId];
    if (op.type === 'undoDrop' && drop) return drop.createdBy;
    if (op.type === 'undoRetrieval' && drop?.lastRetrievalBy) {
      return drop.lastRetrievalBy;
    }
    if (op.type === 'undoMove' && drop?.lastMoveBy) return drop.lastMoveBy;
  }
  return rng.pick(ACTORS);
};

const nextRandomOp = (
  state: ClientState,
  rng: Rng,
  step: number,
  now: number,
  isLastStep: boolean
): ClientOp => {
  if (step < 3) return buildPlaceOp(state, rng, step, now);
  if (isLastStep && rng.chance(0.4)) {
    return { type: 'endSession', endedAt: now };
  }
  const choice = rng.int(16);
  if (choice === 0) return buildPlaceOp(state, rng, step, now);
  if (choice === 1) return buildEditOp(state, rng);
  if (choice === 15 && !rng.chance(0.15))
    return buildPlaceOp(state, rng, step, now);
  return buildSecondaryOp(choice, state, rng, step, now);
};

it('matches convex/sharedReducer.ts identically across 500 randomized op sequences', () => {
  const seenOpTypes = new Set<string>();
  const seenResultKinds = new Set<string>();
  let totalOps = 0;

  for (let seed = 1; seed <= 500; seed += 1) {
    const rng = createRng(seed * 2654435761);
    const sessionId = `session-${String(seed)}`;
    let clientState = emptyState(sessionId);
    let serverState: ServerState = emptyState(sessionId) as ServerState;
    const steps = 16 + rng.int(10);

    for (let step = 0; step < steps; step += 1) {
      const now = T0 + step * 30_000 + rng.int(15_000);
      const op = nextRandomOp(clientState, rng, step, now, step === steps - 1);
      const meta = {
        opId: `op-${String(seed)}-${String(step)}`,
        actorId: pickActor(clientState, op, rng),
        rev: clientState.rev + 1
      };
      seenOpTypes.add(op.type);
      totalOps += 1;

      expect(clientEntityKeysOf(op)).toEqual(serverEntityKeysOf(op));
      expect(clientSameSharedOp(op, op)).toBe(serverSameSharedOp(op, op));

      const clientOutcome = clientApplySharedOp(clientState, op, meta);
      const serverOutcome = serverApplySharedOp(serverState, op, meta);

      expect(clientOutcome).toEqual(serverOutcome);
      seenResultKinds.add(clientOutcome.result.kind);

      clientState = clientOutcome.nextState;
      serverState = serverOutcome.nextState;

      expect(clientEstimateSessionBytes(clientState)).toBe(
        serverEstimateSessionBytes(serverState)
      );
    }

    const projected = projectSharedTrip(clientState);
    expect(Result.isSuccess(decodeTrip(projected))).toBe(true);
    const archived = stripSharedArchiveTrip(
      clientState,
      `archive-${sessionId}`,
      T0 + 10_000_000
    );
    expect(Result.isSuccess(decodeTrip(archived))).toBe(true);
    expect(archived.endedAt).not.toBeNull();
    for (const drop of archived.drops) {
      for (const move of drop.moves ?? []) {
        expect('moveId' in move).toBe(false);
      }
    }
  }

  expect(totalOps).toBeGreaterThanOrEqual(8_000);
  expect(seenOpTypes.size).toBe(16);
  expect(seenResultKinds.has('ok')).toBe(true);
  expect(seenResultKinds.has('conflict')).toBe(true);
  expect(seenResultKinds.has('changed')).toBe(true);
  expect(seenResultKinds.has('invalid')).toBe(true);
  expect(seenResultKinds.has('ended')).toBe(true);
}, 20_000);
