import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  applyOps,
  createSession,
  endSession,
  getSnapshot,
  joinSession,
  leaveSession,
  listActiveSession,
  previewInvite,
  pullOps,
  removeMember,
  rotateInvite,
  updateDisplayName,
  watchHead,
  watchMembers
} from '../../../../convex/shared';
import {
  applySharedOp,
  estimateSessionBytes,
  isValidClientId,
  INVITE_ALPHABET,
  sameSharedOp,
  sanitizeDisplayName as serverSanitizeDisplayName,
  SESSION_BASE_BYTES,
  SHARED_LIMITS,
  utf8ByteLength,
  type SharedConfirmedState,
  type SharedDrop,
  type SharedGear,
  type SharedOp
} from '../../../../convex/sharedReducer';
import {
  pull as soloPull,
  pushBatch as soloPushBatch
} from '../../../../convex/trips';
import { sanitizeDisplayName as clientSanitizeDisplayName } from '#lib/features/trip/index.js';
import { createFakeConvexDb, handlerOf } from './fake-convex-db';

const T0 = Date.UTC(2026, 6, 1, 14, 0, 0);
const POS_A = { lat: 47.6101, lon: -122.4021, accuracyM: 5 };
const POS_B = { lat: 47.6202, lon: -122.4122, accuracyM: 6 };

const createHarness = () => {
  const store = createFakeConvexDb();
  const ctxFor = (userId: string | null) => ({
    auth: {
      getUserIdentity: () =>
        Promise.resolve(
          userId === null
            ? null
            : { subject: userId, email: `${userId}@example.com` }
        )
    },
    db: store.db
  });
  const call = <T>(fn: unknown, userId: string | null, args: unknown) =>
    handlerOf(fn)(ctxFor(userId), args) as Promise<T>;
  return { store, call };
};

type Harness = ReturnType<typeof createHarness>;

type SnapshotOk = {
  kind: 'ok';
  session: {
    sessionId: string;
    hostUserId: string;
    startedAt: number;
    endedAt: number | null;
    rev: number;
    memberRev: number;
    rosterRev: number;
    inviteCode: string;
    inviteExpiresAt: number;
    nextPot: number;
    nextNet: number;
    approxBytes: number;
    role: 'host' | 'member';
    membershipGen: number;
    displayName: string;
  };
  gear: SharedGear[];
  drops: SharedDrop[];
  nextCursor: string | null;
  hasMore: boolean;
};

type CreateOk = { kind: 'ok'; snapshot: SnapshotOk };
type ApplyOk = {
  kind: 'ok';
  rev: number;
  results: {
    opId: string;
    kind: string;
    rev?: number;
    dropId?: string;
    gearId?: string;
    number?: number;
    renumbered?: boolean;
    detached?: boolean;
    noop?: boolean;
    conflictedFields?: string[];
    serverDrop?: SharedDrop;
    serverGear?: SharedGear;
    reason?: string;
    failedOpId?: string;
  }[];
};

const placeDropOp = (
  overrides: Partial<Extract<SharedOp, { type: 'placeDrop' }>> = {}
): Extract<SharedOp, { type: 'placeDrop' }> => ({
  type: 'placeDrop',
  dropId: 'drop-1',
  gearId: 'gear-1',
  kind: 'pot',
  expectedNumber: 1,
  placedAt: T0 + 1000,
  position: POS_A,
  noPosition: null,
  label: '',
  bait: 'chicken',
  depthFt: 45,
  notes: '',
  ...overrides
});

const createBasicSession = async (
  h: Harness,
  host = 'host-1',
  sessionId = 'sess-1',
  extra: Record<string, unknown> = {}
): Promise<CreateOk> => {
  const res = await h.call<CreateOk>(createSession, host, {
    opId: `create-${sessionId}`,
    sessionId,
    ...extra
  });
  expect(res.kind).toBe('ok');
  return res;
};

const joinCrew = async (
  h: Harness,
  userId: string,
  code: string,
  extra: Record<string, unknown> = {}
) =>
  h.call<{
    kind: string;
    sessionId?: string;
    membershipGen?: number;
    role?: string;
    rev?: number;
    alreadyMember?: boolean;
    retryAfterMs?: number;
  }>(joinSession, userId, { code, ...extra });

let now = T0;

beforeEach(() => {
  now = T0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('rejects unauthenticated callers and outsiders across all endpoints', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-auth');
  const code = created.snapshot.session.inviteCode;

  expect(
    await h.call(createSession, null, { opId: 'c1', sessionId: 's2' })
  ).toEqual({ kind: 'unauthenticated' });
  expect(await h.call(previewInvite, null, { code })).toEqual({
    kind: 'ok',
    sessionId: 'sess-auth',
    memberCount: 1,
    dropCount: 0,
    alreadyMember: false
  });
  expect(await h.call(joinSession, null, { code })).toEqual({
    kind: 'unauthenticated'
  });
  expect(await h.call(listActiveSession, null, {})).toEqual({
    kind: 'unauthenticated'
  });
  expect(await h.call(getSnapshot, null, { sessionId: 'sess-auth' })).toEqual({
    kind: 'unauthenticated'
  });
  expect(await h.call(watchHead, null, { sessionId: 'sess-auth' })).toEqual({
    kind: 'unauthenticated'
  });
  expect(await h.call(watchMembers, null, { sessionId: 'sess-auth' })).toEqual({
    kind: 'unauthenticated'
  });
  expect(
    await h.call(pullOps, null, { sessionId: 'sess-auth', afterRev: 0 })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(applyOps, null, {
      sessionId: 'sess-auth',
      membershipGen: 1,
      ops: [{ opId: 'o1', op: placeDropOp() }]
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(endSession, null, {
      sessionId: 'sess-auth',
      opId: 'e1',
      endedAt: T0 + 5000
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(await h.call(leaveSession, null, { sessionId: 'sess-auth' })).toEqual({
    kind: 'unauthenticated'
  });
  expect(
    await h.call(removeMember, null, {
      sessionId: 'sess-auth',
      targetUserId: 'host-1'
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(await h.call(rotateInvite, null, { sessionId: 'sess-auth' })).toEqual({
    kind: 'unauthenticated'
  });
  expect(
    await h.call(updateDisplayName, null, {
      sessionId: 'sess-auth',
      displayName: 'Skipper'
    })
  ).toEqual({ kind: 'unauthenticated' });

  expect(
    await h.call(getSnapshot, 'outsider', { sessionId: 'sess-auth' })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(watchHead, 'outsider', { sessionId: 'sess-auth' })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(watchMembers, 'outsider', { sessionId: 'sess-auth' })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(pullOps, 'outsider', { sessionId: 'sess-auth', afterRev: 0 })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(applyOps, 'outsider', {
      sessionId: 'sess-auth',
      membershipGen: 1,
      ops: [{ opId: 'o1', op: placeDropOp() }]
    })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(endSession, 'outsider', {
      sessionId: 'sess-auth',
      opId: 'e1',
      endedAt: T0 + 5000
    })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(leaveSession, 'outsider', { sessionId: 'sess-auth' })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(removeMember, 'outsider', {
      sessionId: 'sess-auth',
      targetUserId: 'host-1'
    })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(rotateInvite, 'outsider', { sessionId: 'sess-auth' })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(updateDisplayName, 'outsider', {
      sessionId: 'sess-auth',
      displayName: 'Intruder'
    })
  ).toEqual({ kind: 'not-found' });
});

it('exposes zero PII in previewInvite, rejects email displayNames, and formats CSPRNG invite codes', async () => {
  const h = createHarness();
  expect(
    await h.call(createSession, 'host-1', {
      opId: 'c-bad-name',
      sessionId: 's-bad',
      displayName: 'host@example.com'
    })
  ).toEqual({ kind: 'invalid', reason: 'display-name' });

  const created = await createBasicSession(h, 'host-1', 'sess-pii', {
    initialTrip: {
      id: 'solo-1',
      startedAt: T0,
      endedAt: null,
      gear: [{ id: 'g1', code: 'Red 1', kind: 'pot', number: 1 }],
      drops: [
        {
          id: 'd1',
          gearId: 'g1',
          placedAt: T0 + 100,
          position: POS_A,
          noPosition: null,
          label: 'Secret spot',
          bait: 'squid',
          depthFt: 60,
          notes: 'Private reef coordinates',
          collectedAt: null,
          catch: null
        }
      ],
      next: { pot: 2, net: 1 }
    }
  });
  const code = created.snapshot.session.inviteCode;
  expect(code).toHaveLength(6);
  for (const ch of code) expect(INVITE_ALPHABET).toContain(ch);
  expect(created.snapshot.session.displayName).toBe('Host');

  const dashed = `${code.slice(0, 3).toLowerCase()}-${code.slice(3).toLowerCase()}`;
  const preview = await h.call<Record<string, unknown>>(
    previewInvite,
    'crew-2',
    { code: dashed }
  );
  expect(preview).toEqual({
    kind: 'ok',
    sessionId: 'sess-pii',
    memberCount: 1,
    dropCount: 1,
    alreadyMember: false
  });
  expect(Object.keys(preview).toSorted((a, b) => a.localeCompare(b))).toEqual([
    'alreadyMember',
    'dropCount',
    'kind',
    'memberCount',
    'sessionId'
  ]);
  const serialized = JSON.stringify(preview);
  expect(serialized).not.toContain('@');
  expect(serialized).not.toContain('Host');
  expect(serialized).not.toContain('Secret');
  expect(serialized).not.toContain('47.61');

  const hostPreview = await h.call<Record<string, unknown>>(
    previewInvite,
    'host-1',
    { code }
  );
  expect(hostPreview).toEqual({
    kind: 'ok',
    sessionId: 'sess-pii',
    memberCount: 1,
    dropCount: 1,
    alreadyMember: true
  });

  const joined = await joinCrew(h, 'crew-2', code);
  expect(joined).toMatchObject({
    kind: 'ok',
    sessionId: 'sess-pii',
    membershipGen: 1,
    role: 'member',
    alreadyMember: false
  });
  const members = await h.call<{
    kind: string;
    members: { userId: string; displayName: string; role: string }[];
  }>(watchMembers, 'host-1', { sessionId: 'sess-pii' });
  expect(members.kind).toBe('ok');
  expect(members.members.map((m) => m.displayName)).toEqual(['Host', 'Crew 2']);
  expect(JSON.stringify(members)).not.toContain('@');

  expect(
    await h.call(updateDisplayName, 'crew-2', {
      sessionId: 'sess-pii',
      displayName: 'crew@mail.test'
    })
  ).toEqual({ kind: 'invalid', reason: 'display-name' });
  expect(
    await h.call(updateDisplayName, 'crew-2', {
      sessionId: 'sess-pii',
      displayName: '  First Mate  '
    })
  ).toEqual({ kind: 'ok', displayName: 'First Mate' });
});

it('enforces per-user 5/5-min and per-prefix 20/5-min rate limits without DoSing unrelated crews', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-rl');
  const realCode = created.snapshot.session.inviteCode;
  const attackerPrefix = realCode.startsWith('234') ? '567' : '234';

  for (let i = 0; i < 5; i += 1) {
    const res = await h.call<{ kind: string }>(previewInvite, 'attacker-0', {
      code: `${attackerPrefix}AA${INVITE_ALPHABET.charAt(i)}`
    });
    expect(res.kind).toBe('not-found');
  }
  const userBlocked = await h.call<{ kind: string; retryAfterMs?: number }>(
    previewInvite,
    'attacker-0',
    { code: realCode }
  );
  expect(userBlocked.kind).toBe('rate-limited');
  expect(userBlocked.retryAfterMs).toBeGreaterThan(0);

  for (let u = 1; u <= 3; u += 1) {
    for (let i = 0; i < 5; i += 1) {
      const res = await h.call<{ kind: string }>(
        joinSession,
        `attacker-${String(u)}`,
        { code: `${attackerPrefix}BB${INVITE_ALPHABET.charAt(i)}` }
      );
      expect(res.kind).toBe('not-found');
    }
  }

  const prefixBlocked = await h.call<{ kind: string; retryAfterMs?: number }>(
    previewInvite,
    'fresh-user',
    { code: `${attackerPrefix}ZZZ` }
  );
  expect(prefixBlocked.kind).toBe('rate-limited');

  const unrelatedJoin = await joinCrew(h, 'innocent-crew', realCode);
  expect(unrelatedJoin.kind).toBe('ok');

  now += SHARED_LIMITS.rateLimitWindowMs + 1;
  const afterWindow = await h.call<{ kind: string }>(
    previewInvite,
    'attacker-0',
    { code: realCode }
  );
  expect(afterWindow.kind).toBe('ok');
});

it('handles invite expiry, rotation, removeMember auto-rotate + permanent block, and membershipGen fencing', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-sec');
  const code1 = created.snapshot.session.inviteCode;

  expect(await joinCrew(h, 'crew-b', code1)).toMatchObject({
    kind: 'ok',
    membershipGen: 1
  });
  expect(await joinCrew(h, 'crew-c', code1)).toMatchObject({
    kind: 'ok',
    membershipGen: 1
  });

  expect(
    await h.call(rotateInvite, 'crew-b', { sessionId: 'sess-sec' })
  ).toEqual({ kind: 'forbidden' });
  expect(
    await h.call(removeMember, 'crew-b', {
      sessionId: 'sess-sec',
      targetUserId: 'crew-c'
    })
  ).toEqual({ kind: 'forbidden' });

  const rotated = await h.call<{
    kind: string;
    inviteCode: string;
    inviteExpiresAt: number;
  }>(rotateInvite, 'host-1', { sessionId: 'sess-sec' });
  expect(rotated.kind).toBe('ok');
  expect(rotated.inviteCode).not.toBe(code1);
  expect(await h.call(previewInvite, 'crew-d', { code: code1 })).toEqual({
    kind: 'not-found'
  });

  const removed = await h.call<{ kind: string; inviteCode: string }>(
    removeMember,
    'host-1',
    { sessionId: 'sess-sec', targetUserId: 'crew-b' }
  );
  expect(removed.kind).toBe('ok');
  expect(removed.inviteCode).not.toBe(rotated.inviteCode);

  expect(await h.call(watchHead, 'crew-b', { sessionId: 'sess-sec' })).toEqual({
    kind: 'removed'
  });
  expect(
    await h.call(applyOps, 'crew-b', {
      sessionId: 'sess-sec',
      membershipGen: 1,
      ops: [{ opId: 'o-rem', op: placeDropOp() }]
    })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(previewInvite, 'crew-b', { code: removed.inviteCode })
  ).toEqual({ kind: 'removed' });
  expect(await joinCrew(h, 'crew-b', removed.inviteCode)).toEqual({
    kind: 'removed'
  });

  expect(
    await h.call(leaveSession, 'host-1', { sessionId: 'sess-sec' })
  ).toEqual({ kind: 'forbidden' });
  expect(
    await h.call(leaveSession, 'crew-c', { sessionId: 'sess-sec' })
  ).toEqual({ kind: 'ok' });
  expect(
    await h.call(leaveSession, 'crew-c', { sessionId: 'sess-sec' })
  ).toEqual({ kind: 'ok' });
  expect(await h.call(watchHead, 'crew-c', { sessionId: 'sess-sec' })).toEqual({
    kind: 'left'
  });

  const rejoined = await joinCrew(h, 'crew-c', removed.inviteCode);
  expect(rejoined).toMatchObject({ kind: 'ok', membershipGen: 2 });
  expect(
    await h.call(applyOps, 'crew-c', {
      sessionId: 'sess-sec',
      membershipGen: 1,
      ops: [{ opId: 'o-stale-gen', op: placeDropOp() }]
    })
  ).toEqual({ kind: 'stale-membership', membershipGen: 2 });

  now += SHARED_LIMITS.inviteTtlMs + 1000;
  expect(
    await h.call(previewInvite, 'crew-e', { code: removed.inviteCode })
  ).toEqual({ kind: 'expired' });
  expect(await joinCrew(h, 'crew-e', removed.inviteCode)).toEqual({
    kind: 'expired'
  });
});

it('enforces maxMembers=8 and supports atomic replaceSessionId switch while blocking host abandonment', async () => {
  const h = createHarness();
  const s1 = await createBasicSession(h, 'host-1', 'sess-1');
  const s2 = await createBasicSession(h, 'host-2', 'sess-2');
  const code1 = s1.snapshot.session.inviteCode;
  const code2 = s2.snapshot.session.inviteCode;

  for (let i = 2; i <= 8; i += 1) {
    expect(await joinCrew(h, `crew-${String(i)}`, code1)).toMatchObject({
      kind: 'ok'
    });
  }
  expect(await h.call(previewInvite, 'crew-9', { code: code1 })).toEqual({
    kind: 'full'
  });
  expect(await joinCrew(h, 'crew-9', code1)).toEqual({ kind: 'full' });

  expect(await joinCrew(h, 'crew-2', code2)).toEqual({
    kind: 'already-in-session',
    sessionId: 'sess-1',
    role: 'member'
  });
  expect(
    await joinCrew(h, 'host-1', code2, { replaceSessionId: 'sess-1' })
  ).toEqual({ kind: 'host-must-end', sessionId: 'sess-1' });

  const switched = await joinCrew(h, 'crew-2', code2, {
    replaceSessionId: 'sess-1'
  });
  expect(switched).toMatchObject({
    kind: 'ok',
    sessionId: 'sess-2',
    membershipGen: 1,
    role: 'member'
  });
  expect(await h.call(watchHead, 'crew-2', { sessionId: 'sess-1' })).toEqual({
    kind: 'left'
  });
  expect(await h.call(listActiveSession, 'crew-2', {})).toMatchObject({
    kind: 'ok',
    sessionId: 'sess-2'
  });

  expect(await joinCrew(h, 'crew-9', code1)).toMatchObject({ kind: 'ok' });
});

it('supports createSession idempotency, opId replay + reuse rejection, and partial batch dependency halt', async () => {
  const h = createHarness();
  const first = await createBasicSession(h, 'host-1', 'sess-idem');
  const replay = await createBasicSession(h, 'host-1', 'sess-idem');
  expect(replay.snapshot.session.inviteCode).toBe(
    first.snapshot.session.inviteCode
  );
  expect(
    await h.call(createSession, 'other-user', {
      opId: 'create-sess-idem',
      sessionId: 'sess-idem'
    })
  ).toEqual({ kind: 'invalid', reason: 'op-id-reuse' });

  const op1 = placeDropOp({ dropId: 'd1', gearId: 'g1' });
  const op1Reordered: SharedOp = {
    notes: '',
    depthFt: 45,
    bait: 'chicken',
    label: '',
    noPosition: null,
    position: { accuracyM: 5, lon: -122.4021, lat: 47.6101 },
    placedAt: T0 + 1000,
    expectedNumber: 1,
    kind: 'pot',
    gearId: 'g1',
    dropId: 'd1',
    type: 'placeDrop'
  };
  expect(sameSharedOp(op1, op1Reordered)).toBe(true);

  const res1 = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-idem',
    membershipGen: 1,
    ops: [
      { opId: 'op-1', op: op1 },
      {
        opId: 'op-2',
        op: {
          type: 'editDrop',
          dropId: 'd1',
          patch: { notes: 'kelp edge' },
          baseFieldRevs: { notes: 0 }
        }
      }
    ]
  });
  expect(res1.kind).toBe('ok');
  expect(res1.rev).toBe(2);
  expect(res1.results.map((r) => r.kind)).toEqual(['ok', 'ok']);

  const replayed = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-idem',
    membershipGen: 1,
    ops: [{ opId: 'op-1', op: op1Reordered }]
  });
  expect(replayed.rev).toBe(2);
  expect(replayed.results[0]).toMatchObject({ kind: 'ok', rev: 1 });

  const reused = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-idem',
    membershipGen: 1,
    ops: [
      {
        opId: 'op-1',
        op: placeDropOp({ dropId: 'd-hijack', gearId: 'g-hijack' })
      }
    ]
  });
  expect(reused.results[0]).toEqual({
    opId: 'op-1',
    kind: 'invalid',
    reason: 'op-id-reuse'
  });

  const partial = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-idem',
    membershipGen: 1,
    ops: [
      {
        opId: 'op-conflict',
        op: {
          type: 'editDrop',
          dropId: 'd1',
          patch: { notes: 'stale' },
          baseFieldRevs: { notes: 0 }
        }
      },
      {
        opId: 'op-dep-collect',
        op: { type: 'collectDrop', dropId: 'd1', at: T0 + 2000 }
      },
      {
        opId: 'op-unrelated',
        op: placeDropOp({
          dropId: 'd2',
          gearId: 'g2',
          expectedNumber: 2,
          placedAt: T0 + 2000
        })
      }
    ]
  });
  expect(partial.results[0]?.kind).toBe('conflict');
  expect(partial.results[1]).toEqual({
    opId: 'op-dep-collect',
    kind: 'dependency-failed',
    failedOpId: 'op-conflict'
  });
  expect(partial.results[2]).toMatchObject({
    opId: 'op-unrelated',
    kind: 'ok',
    dropId: 'd2'
  });
});

it('merges disjoint edits with 0 conflict, enforces exact === CAS (rejecting stale and future revs), and handles changeKind + detach + renumber', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-cas');
  const code = created.snapshot.session.inviteCode;
  await joinCrew(h, 'crew-2', code);

  await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-cas',
    membershipGen: 1,
    ops: [
      {
        opId: 'p1',
        op: placeDropOp({
          dropId: 'd1',
          gearId: 'g1',
          code: 'Red 1',
          expectedNumber: 1
        })
      }
    ]
  });

  const editA = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-cas',
    membershipGen: 1,
    ops: [
      {
        opId: 'e-notes',
        op: {
          type: 'editDrop',
          dropId: 'd1',
          patch: { notes: 'sandy bottom' },
          baseFieldRevs: { notes: 0 }
        }
      }
    ]
  });
  const editB = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-cas',
    membershipGen: 1,
    ops: [
      {
        opId: 'e-bait',
        op: {
          type: 'editDrop',
          dropId: 'd1',
          patch: { bait: 'herring', depthFt: 72 },
          baseFieldRevs: { bait: 0, depthFt: 0 }
        }
      }
    ]
  });
  expect(editA.results[0]?.kind).toBe('ok');
  expect(editB.results[0]?.kind).toBe('ok');

  const stale = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-cas',
    membershipGen: 1,
    ops: [
      {
        opId: 'e-stale',
        op: {
          type: 'editDrop',
          dropId: 'd1',
          patch: { notes: 'rocky' },
          baseFieldRevs: { notes: 0 }
        }
      }
    ]
  });
  expect(stale.results[0]).toMatchObject({
    kind: 'conflict',
    conflictedFields: ['notes']
  });
  expect(stale.results[0]?.serverDrop?.notes).toBe('sandy bottom');

  const forgedFuture = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-cas',
    membershipGen: 1,
    ops: [
      {
        opId: 'e-future',
        op: {
          type: 'editDrop',
          dropId: 'd1',
          patch: { notes: 'forged' },
          baseFieldRevs: { notes: 999 }
        }
      }
    ]
  });
  expect(forgedFuture.results[0]).toMatchObject({
    kind: 'conflict',
    conflictedFields: ['notes']
  });

  const detachAndChange = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-cas',
    membershipGen: 1,
    ops: [
      {
        opId: 'p-simul',
        op: placeDropOp({
          dropId: 'd-simul',
          gearId: 'g1',
          code: 'Red 1',
          placedAt: T0 + 1500
        })
      },
      {
        opId: 'ck-simul',
        op: {
          type: 'changeKind',
          dropId: 'd-simul',
          kind: 'net',
          expectedKindRev: 0
        }
      }
    ]
  });
  expect(detachAndChange.results[0]).toMatchObject({
    kind: 'ok',
    detached: true,
    gearId: 'g1:d-simul',
    number: 2
  });
  expect(detachAndChange.results[1]).toMatchObject({
    kind: 'ok',
    gearId: 'g1:d-simul',
    number: 1
  });

  const snap = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-cas'
  });
  const detachedDrop = snap.drops.find((d) => d.dropId === 'd-simul');
  expect(detachedDrop?.label).toBe('Red 1');
  const detachedGear = snap.gear.find((g) => g.gearId === 'g1:d-simul');
  expect(detachedGear?.kind).toBe('net');
  expect(detachedGear?.number).toBe(1);

  const genericCollision = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-cas',
    membershipGen: 1,
    ops: [
      {
        opId: 'p-gen',
        op: placeDropOp({
          dropId: 'd-gen',
          gearId: 'g-gen',
          kind: 'pot',
          expectedNumber: 1,
          placedAt: T0 + 2000
        })
      }
    ]
  });
  expect(genericCollision.results[0]).toMatchObject({
    kind: 'ok',
    number: 3,
    renumbered: true,
    detached: false
  });
});

it('implements reassignDrop, collectDrop/bringAboard matrix, moveDrop dedupe, delete/restore, and op-aware undo', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-ops');
  await joinCrew(h, 'crew-2', created.snapshot.session.inviteCode);

  await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'p1',
        op: placeDropOp({
          dropId: 'd1',
          gearId: 'g1',
          code: 'Blue 1',
          position: POS_A,
          placedAt: T0 + 1000
        })
      },
      {
        opId: 'p2',
        op: placeDropOp({
          dropId: 'd2',
          gearId: 'g2',
          code: 'Blue 2',
          position: POS_B,
          placedAt: T0 + 1100
        })
      }
    ]
  });

  const swap = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'swap-1',
        op: {
          type: 'reassignDrop',
          dropId: 'd1',
          targetCode: 'Blue 2',
          swapDropId: 'd2'
        }
      }
    ]
  });
  expect(swap.results[0]).toMatchObject({ kind: 'ok', gearId: 'g2' });

  const afterSwap = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-ops'
  });
  const d1Swap = afterSwap.drops.find((d) => d.dropId === 'd1');
  const d2Swap = afterSwap.drops.find((d) => d.dropId === 'd2');
  expect(d1Swap?.gearId).toBe('g2');
  expect(d1Swap?.position).toEqual(POS_A);
  expect(d2Swap?.gearId).toBe('g1');
  expect(d2Swap?.position).toEqual(POS_B);

  const moved = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'mv-1',
        op: {
          type: 'moveDrop',
          dropId: 'd1',
          moveId: 'move-1',
          at: T0 + 2000,
          position: POS_B
        }
      },
      {
        opId: 'mv-dup',
        op: {
          type: 'moveDrop',
          dropId: 'd1',
          moveId: 'move-1',
          at: T0 + 2500,
          position: POS_A
        }
      }
    ]
  });
  expect(moved.results[0]).toMatchObject({ kind: 'ok' });
  expect(moved.results[1]).toMatchObject({ kind: 'ok', noop: true });

  const wrongActorUndoMove = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'um-wrong',
        op: {
          type: 'undoMove',
          dropId: 'd1',
          originalOpId: 'mv-1',
          moveId: 'move-1'
        }
      }
    ]
  });
  expect(wrongActorUndoMove.results[0]).toEqual({
    opId: 'um-wrong',
    kind: 'changed'
  });

  const rightUndoMove = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'um-ok',
        op: {
          type: 'undoMove',
          dropId: 'd1',
          originalOpId: 'mv-1',
          moveId: 'move-1'
        }
      }
    ]
  });
  expect(rightUndoMove.results[0]?.kind).toBe('ok');

  const retrieval = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'lift-1',
        op: {
          type: 'bringAboard',
          dropId: 'd1',
          liftId: 'l-1',
          at: T0 + 3000
        }
      },
      {
        opId: 'lift-dup',
        op: {
          type: 'bringAboard',
          dropId: 'd1',
          liftId: 'l-2',
          at: T0 + 3100
        }
      },
      {
        opId: 'col-1',
        op: { type: 'collectDrop', dropId: 'd1', at: T0 + 3200 }
      },
      {
        opId: 'lift-after-col',
        op: {
          type: 'bringAboard',
          dropId: 'd1',
          liftId: 'l-3',
          at: T0 + 3300
        }
      },
      {
        opId: 'col-dup',
        op: { type: 'collectDrop', dropId: 'd1', at: T0 + 3400 }
      }
    ]
  });
  expect(retrieval.results[0]).toMatchObject({ kind: 'ok' });
  expect(retrieval.results[1]).toMatchObject({ kind: 'ok', noop: true });
  expect(retrieval.results[2]).toMatchObject({ kind: 'ok' });
  expect(retrieval.results[3]).toMatchObject({ kind: 'ok', noop: true });
  expect(retrieval.results[4]).toMatchObject({ kind: 'ok', noop: true });

  const snapAfterCol = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-ops'
  });
  const d1Col = snapAfterCol.drops.find((d) => d.dropId === 'd1');
  expect(d1Col?.collectedAt).toBe(T0 + 3200);
  expect(d1Col?.liftId).toBeUndefined();
  expect(d1Col?.liftedAt).toBeUndefined();
  expect(d1Col?.active).toBe(false);

  const undoWrongOp = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'ur-wrong',
        op: { type: 'undoRetrieval', dropId: 'd1', originalOpId: 'lift-1' }
      }
    ]
  });
  expect(undoWrongOp.results[0]).toEqual({
    opId: 'ur-wrong',
    kind: 'changed'
  });

  await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'redrop-g2',
        op: placeDropOp({
          dropId: 'd3',
          gearId: 'g2',
          placedAt: T0 + 4000
        })
      }
    ]
  });
  const undoBlockedByRedrop = await h.call<ApplyOk>(applyOps, 'crew-2', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'ur-blocked',
        op: { type: 'undoRetrieval', dropId: 'd1', originalOpId: 'col-1' }
      }
    ]
  });
  expect(undoBlockedByRedrop.results[0]).toEqual({
    opId: 'ur-blocked',
    kind: 'changed'
  });

  const delAndRestore = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      { opId: 'del-d2', op: { type: 'deleteDrop', dropId: 'd2' } },
      {
        opId: 'place-on-g1',
        op: placeDropOp({
          dropId: 'd4',
          gearId: 'g1',
          placedAt: T0 + 4500
        })
      },
      { opId: 'restore-d2', op: { type: 'restoreDrop', dropId: 'd2' } },
      {
        opId: 'undo-d4',
        op: { type: 'undoDrop', dropId: 'd4', originalOpId: 'place-on-g1' }
      }
    ]
  });
  expect(delAndRestore.results.map((r) => r.kind)).toEqual([
    'ok',
    'ok',
    'conflict',
    'ok'
  ]);

  const restoreAfterUndo = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [{ opId: 'restore-d2-ok', op: { type: 'restoreDrop', dropId: 'd2' } }]
  });
  expect(restoreAfterUndo.results[0]?.kind).toBe('ok');

  const editThenUndo = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-ops',
    membershipGen: 1,
    ops: [
      {
        opId: 'p-fresh',
        op: placeDropOp({
          dropId: 'd-fresh',
          gearId: 'g-fresh',
          placedAt: T0 + 5000
        })
      },
      {
        opId: 'e-fresh',
        op: {
          type: 'editDrop',
          dropId: 'd-fresh',
          patch: { label: 'Edited' },
          baseFieldRevs: { label: 0 }
        }
      },
      {
        opId: 'u-fresh',
        op: { type: 'undoDrop', dropId: 'd-fresh', originalOpId: 'p-fresh' }
      }
    ]
  });
  expect(editThenUndo.results[2]).toEqual({
    opId: 'u-fresh',
    kind: 'changed'
  });
});

it('handles roster ops, 512 KiB aggregate byte cap, paged snapshot stale-rev restart, 7-day retention, and O(1) watchHead across N=1..300 drops', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-scale', {
    initialRoster: [
      { gearId: 'r1', code: 'Alpha', kind: 'pot' },
      { gearId: 'r2', code: 'Beta', kind: 'net' }
    ]
  });
  expect(created.snapshot.gear).toHaveLength(2);

  const rosterRes = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-scale',
    membershipGen: 1,
    ops: [
      {
        opId: 'r-dup',
        op: {
          type: 'upsertRosterGear',
          gearId: 'r3',
          code: '  alpha ',
          kind: 'pot'
        }
      },
      {
        opId: 'r-ren',
        op: {
          type: 'renameRosterGear',
          gearId: 'r1',
          code: 'Alpha 1',
          expectedRev: 0
        }
      },
      {
        opId: 'r-rem',
        op: { type: 'removeRosterGear', gearId: 'r2' }
      }
    ]
  });
  expect(rosterRes.results[0]).toMatchObject({
    kind: 'conflict',
    conflictedFields: ['code']
  });
  expect(rosterRes.results[1]?.kind).toBe('ok');
  expect(rosterRes.results[2]?.kind).toBe('ok');

  const watchHeadSizes: Record<number, number> = {};
  const gearPoolSize = 50;
  let opCounter = 0;

  for (let target = 1; target <= 300; target += 1) {
    const slot = ((target - 1) % gearPoolSize) + 1;
    const dropId = `drop-${String(target).padStart(3, '0')}`;
    const gearId = `pool-g-${String(slot).padStart(2, '0')}`;
    opCounter += 1;
    const batch: { opId: string; op: SharedOp }[] = [
      {
        opId: `op-p-${String(opCounter)}`,
        op: placeDropOp({
          dropId,
          gearId,
          kind: slot % 2 === 0 ? 'net' : 'pot',
          placedAt: T0 + target * 1000,
          notes: `drop ${String(target)}`
        })
      }
    ];
    if (target <= 250) {
      opCounter += 1;
      batch.push({
        opId: `op-c-${String(opCounter)}`,
        op: {
          type: 'collectDrop',
          dropId,
          at: T0 + target * 1000 + 500
        }
      });
    }
    const applied = await h.call<ApplyOk>(applyOps, 'host-1', {
      sessionId: 'sess-scale',
      membershipGen: 1,
      ops: batch
    });
    expect(applied.results.every((r) => r.kind === 'ok')).toBe(true);

    if ([1, 10, 50, 100, 300].includes(target)) {
      const head = await h.call<Record<string, unknown>>(watchHead, 'host-1', {
        sessionId: 'sess-scale'
      });
      expect(head.kind).toBe('ok');
      watchHeadSizes[target] = utf8ByteLength(JSON.stringify(head));
    }
  }

  expect(watchHeadSizes[300]).toBeLessThan(600);
  expect(Math.abs(watchHeadSizes[300] - watchHeadSizes[1])).toBeLessThan(200);

  const overCap = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-scale',
    membershipGen: 1,
    ops: [
      {
        opId: 'op-301',
        op: placeDropOp({
          dropId: 'drop-301',
          gearId: 'pool-g-01',
          placedAt: T0 + 400_000
        })
      }
    ]
  });
  expect(overCap.results[0]).toEqual({
    opId: 'op-301',
    kind: 'invalid',
    reason: 'drop-limit'
  });

  const page1 = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-scale',
    limit: 100
  });
  expect(page1.drops).toHaveLength(100);
  expect(page1.hasMore).toBe(true);
  expect(page1.nextCursor).not.toBeNull();

  const page2 = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-scale',
    cursor: page1.nextCursor ?? undefined,
    limit: 100,
    expectedRev: page1.session.rev
  });
  expect(page2.drops).toHaveLength(100);
  expect(page2.gear).toEqual([]);
  expect(page2.hasMore).toBe(true);

  const page3 = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-scale',
    cursor: page2.nextCursor ?? undefined,
    limit: 100,
    expectedRev: page1.session.rev
  });
  expect(page3.drops).toHaveLength(100);
  expect(page3.hasMore).toBe(false);

  const allIds = new Set([
    ...page1.drops.map((d) => d.dropId),
    ...page2.drops.map((d) => d.dropId),
    ...page3.drops.map((d) => d.dropId)
  ]);
  expect(allIds.size).toBe(300);

  const stalePage = await h.call<{ kind: string; rev: number }>(
    getSnapshot,
    'host-1',
    {
      sessionId: 'sess-scale',
      cursor: page1.nextCursor ?? undefined,
      limit: 100,
      expectedRev: page1.session.rev - 1
    }
  );
  expect(stalePage).toEqual({ kind: 'stale', rev: page1.session.rev });

  const ended = await h.call<{ kind: string; rev: number; endedAt: number }>(
    endSession,
    'host-1',
    {
      sessionId: 'sess-scale',
      opId: 'end-1',
      endedAt: T0 + 500_000
    }
  );
  expect(ended.kind).toBe('ok');
  const endedReplay = await h.call<{ kind: string; rev: number }>(
    endSession,
    'host-1',
    {
      sessionId: 'sess-scale',
      opId: 'end-1',
      endedAt: T0 + 500_000
    }
  );
  expect(endedReplay).toMatchObject({ kind: 'ok', rev: ended.rev });

  now = T0 + 500_000 + SHARED_LIMITS.endedRetentionMs - 1000;
  const withinRetention = await h.call<{ kind: string }>(
    getSnapshot,
    'host-1',
    { sessionId: 'sess-scale', limit: 10 }
  );
  expect(withinRetention.kind).toBe('ok');

  now = T0 + 500_000 + SHARED_LIMITS.endedRetentionMs + 1000;
  expect(
    await h.call(getSnapshot, 'host-1', { sessionId: 'sess-scale' })
  ).toEqual({ kind: 'expired' });
  expect(
    await h.call(pullOps, 'host-1', {
      sessionId: 'sess-scale',
      afterRev: 0
    })
  ).toEqual({ kind: 'expired' });
});

it('enforces 512 KiB UTF-8 aggregate session byte cap with multibyte notes', async () => {
  const h = createHarness();
  await createBasicSession(h, 'host-1', 'sess-bytes');
  const emojiNote = '🦀'.repeat(600);
  expect(emojiNote.length).toBe(1200);
  const overNote = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-bytes',
    membershipGen: 1,
    ops: [
      {
        opId: 'op-note-cap',
        op: placeDropOp({
          dropId: 'd-cap',
          gearId: 'g-cap',
          notes: emojiNote
        })
      }
    ]
  });
  expect(overNote.results[0]).toEqual({
    opId: 'op-note-cap',
    kind: 'invalid',
    reason: 'notes-too-long'
  });

  const bigUtf8Note = '🦀'.repeat(300);
  expect(bigUtf8Note.length).toBe(600);
  expect(utf8ByteLength(bigUtf8Note)).toBe(1200);
  let hitSizeLimit = false;
  for (let i = 1; i <= 300; i += 1) {
    const slot = ((i - 1) % 50) + 1;
    const dropId = `b-${String(i).padStart(3, '0')}`;
    const gearId = `bg-${String(slot).padStart(2, '0')}`;
    const batch: { opId: string; op: SharedOp }[] = [
      {
        opId: `bp-${String(i)}`,
        op: placeDropOp({
          dropId,
          gearId,
          placedAt: T0 + i * 1000,
          notes: bigUtf8Note,
          label: '🦀'.repeat(40),
          bait: '🦀'.repeat(40)
        })
      },
      {
        opId: `bc-${String(i)}`,
        op: { type: 'collectDrop', dropId, at: T0 + i * 1000 + 500 }
      }
    ];
    const res = await h.call<ApplyOk>(applyOps, 'host-1', {
      sessionId: 'sess-bytes',
      membershipGen: 1,
      ops: batch
    });
    if (res.results[0]?.kind === 'invalid') {
      expect(res.results[0].reason).toBe('size-limit');
      hitSizeLimit = true;
      break;
    }
  }
  expect(hitSizeLimit).toBe(true);
  const snap = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-bytes',
    limit: 100
  });
  expect(snap.session.approxBytes).toBeLessThanOrEqual(
    SHARED_LIMITS.maxSessionBytes
  );
});

it('maintains exact pullOps-to-snapshot parity via pure applySharedOp and keeps solo trips endpoints 100% compatible', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-parity');
  await joinCrew(h, 'crew-2', created.snapshot.session.inviteCode);

  const scripted: { user: string; opId: string; op: SharedOp }[] = [
    {
      user: 'host-1',
      opId: 'o1',
      op: placeDropOp({
        dropId: 'd1',
        gearId: 'g1',
        code: 'North 1',
        placedAt: T0 + 100
      })
    },
    {
      user: 'crew-2',
      opId: 'o2',
      op: {
        type: 'editDrop',
        dropId: 'd1',
        patch: { bait: 'mackerel', depthFt: 55 },
        baseFieldRevs: { bait: 0, depthFt: 0 }
      }
    },
    {
      user: 'host-1',
      opId: 'o3',
      op: {
        type: 'moveDrop',
        dropId: 'd1',
        moveId: 'm1',
        at: T0 + 200,
        position: POS_B
      }
    },
    {
      user: 'crew-2',
      opId: 'o4',
      op: {
        type: 'bringAboard',
        dropId: 'd1',
        liftId: 'l1',
        at: T0 + 300
      }
    },
    {
      user: 'host-1',
      opId: 'o5',
      op: { type: 'collectDrop', dropId: 'd1', at: T0 + 400 }
    },
    {
      user: 'crew-2',
      opId: 'o6',
      op: {
        type: 'editDrop',
        dropId: 'd1',
        patch: {
          catch: {
            dungeness: { kept: 3, released: 2 },
            rock: { kept: 1, released: 0 }
          }
        },
        baseFieldRevs: { catch: 0 }
      }
    }
  ];
  for (const step of scripted) {
    const res = await h.call<ApplyOk>(applyOps, step.user, {
      sessionId: 'sess-parity',
      membershipGen: 1,
      ops: [{ opId: step.opId, op: step.op }]
    });
    expect(res.results[0]?.kind).toBe('ok');
  }

  const pulled = await h.call<{
    kind: 'ok';
    rev: number;
    ops: { rev: number; opId: string; actorId: string; op: SharedOp }[];
    hasMore: boolean;
  }>(pullOps, 'host-1', {
    sessionId: 'sess-parity',
    afterRev: 0,
    limit: 100
  });
  expect(pulled.ops).toHaveLength(scripted.length);
  expect(pulled.hasMore).toBe(false);

  let replayed: SharedConfirmedState = {
    sessionId: 'sess-parity',
    hostUserId: 'host-1',
    startedAt: created.snapshot.session.startedAt,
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
  };
  for (const entry of pulled.ops) {
    const out = applySharedOp(replayed, entry.op, {
      opId: entry.opId,
      actorId: entry.actorId,
      rev: entry.rev
    });
    expect(out.mutated).toBe(true);
    replayed = out.nextState;
  }

  const serverSnap = await h.call<SnapshotOk>(getSnapshot, 'host-1', {
    sessionId: 'sess-parity'
  });
  expect(replayed.rev).toBe(serverSnap.session.rev);
  expect(replayed.approxBytes).toBe(serverSnap.session.approxBytes);
  expect(estimateSessionBytes(replayed)).toBe(serverSnap.session.approxBytes);
  expect(Object.values(replayed.drops)).toEqual(serverSnap.drops);
  expect(Object.values(replayed.gear)).toEqual(serverSnap.gear);

  const soloTrip = {
    id: 'solo-compat-1',
    startedAt: T0,
    endedAt: null,
    gear: [{ id: 'sg-1', kind: 'pot' as const, number: 1 }],
    drops: [
      {
        id: 'sd-1',
        gearId: 'sg-1',
        placedAt: T0 + 100,
        position: POS_A,
        noPosition: null,
        label: '',
        bait: '',
        depthFt: null,
        notes: '',
        collectedAt: null,
        catch: null
      }
    ],
    next: { pot: 2, net: 1 }
  };
  const pushed = await h.call<{ kind: string; results: unknown[] }>(
    soloPushBatch,
    'solo-user',
    {
      batchId: 'b-1',
      protocol: 3,
      items: [
        {
          tripId: soloTrip.id,
          expectedRevision: null,
          deleted: false,
          payload: soloTrip
        }
      ]
    }
  );
  expect(pushed).toEqual({
    kind: 'ok',
    results: [{ status: 'ok', tripId: soloTrip.id, serverRevision: 1 }]
  });
  const soloPulled = await h.call<{ kind: string; changes: unknown[] }>(
    soloPull,
    'solo-user',
    { sinceRevision: 0 }
  );
  expect(soloPulled).toMatchObject({
    kind: 'ok',
    changes: [
      {
        tripId: soloTrip.id,
        serverRevision: 1,
        deleted: false,
        payload: soloTrip
      }
    ]
  });
});

it('auto-ends idle sessions after 72 hours cleanly', async () => {
  const h = createHarness();
  await createBasicSession(h, 'host-1', 'sess-idle');
  expect(await h.call(listActiveSession, 'host-1', {})).toMatchObject({
    kind: 'ok',
    sessionId: 'sess-idle'
  });

  now += SHARED_LIMITS.idleExpiryMs + 1000;
  expect(await h.call(listActiveSession, 'host-1', {})).toEqual({
    kind: 'ok',
    sessionId: null
  });
  const head = await h.call<{ kind: string; endedAt: number | null }>(
    watchHead,
    'host-1',
    { sessionId: 'sess-idle' }
  );
  expect(head.kind).toBe('ok');
  expect(head.endedAt).toBe(T0 + SHARED_LIMITS.idleExpiryMs);
});

it('enforces liftId reuse block after undoRetrieval, 32-move cap, kind-locked, empty-session liveness, and batch/endSession guards', async () => {
  const h = createHarness();
  await createBasicSession(h, 'host-1', 'sess-edge');

  expect(
    await h.call(applyOps, 'host-1', {
      sessionId: 'sess-edge',
      membershipGen: 1,
      ops: []
    })
  ).toEqual({ kind: 'invalid', reason: 'batch-size' });

  const tooMany = Array.from({ length: 26 }, (_, i) => ({
    opId: `tm-${String(i)}`,
    op: placeDropOp({ dropId: `td-${String(i)}`, gearId: `tg-${String(i)}` })
  }));
  expect(
    await h.call(applyOps, 'host-1', {
      sessionId: 'sess-edge',
      membershipGen: 1,
      ops: tooMany
    })
  ).toEqual({ kind: 'invalid', reason: 'batch-size' });

  const sneakEnd = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-edge',
    membershipGen: 1,
    ops: [
      {
        opId: 'sneak-end',
        op: { type: 'endSession', endedAt: T0 + 1000 }
      }
    ]
  });
  expect(sneakEnd.results[0]).toEqual({
    opId: 'sneak-end',
    kind: 'invalid',
    reason: 'use-end-session'
  });

  const liftUndo = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-edge',
    membershipGen: 1,
    ops: [
      { opId: 'p1', op: placeDropOp({ dropId: 'd1', gearId: 'g1' }) },
      {
        opId: 'l1',
        op: {
          type: 'bringAboard',
          dropId: 'd1',
          liftId: 'lift-reuse',
          at: T0 + 2000
        }
      },
      {
        opId: 'ul1',
        op: { type: 'undoRetrieval', dropId: 'd1', originalOpId: 'l1' }
      },
      {
        opId: 'l2-reused',
        op: {
          type: 'bringAboard',
          dropId: 'd1',
          liftId: 'lift-reuse',
          at: T0 + 2500
        }
      }
    ]
  });
  expect(liftUndo.results.map((r) => r.kind)).toEqual([
    'ok',
    'ok',
    'ok',
    'invalid'
  ]);
  expect(liftUndo.results[3]?.reason).toBe('reused-lift-id');

  for (let m = 1; m <= SHARED_LIMITS.maxMoves; m += 1) {
    const moved = await h.call<ApplyOk>(applyOps, 'host-1', {
      sessionId: 'sess-edge',
      membershipGen: 1,
      ops: [
        {
          opId: `mv-${String(m)}`,
          op: {
            type: 'moveDrop',
            dropId: 'd1',
            moveId: `mid-${String(m)}`,
            at: T0 + 3000 + m * 100,
            position: { lat: 47.61 + m * 0.0001, lon: -122.4, accuracyM: 5 }
          }
        }
      ]
    });
    expect(moved.results[0]?.kind).toBe('ok');
  }
  const overMoves = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-edge',
    membershipGen: 1,
    ops: [
      {
        opId: 'mv-33',
        op: {
          type: 'moveDrop',
          dropId: 'd1',
          moveId: 'mid-33',
          at: T0 + 9000,
          position: POS_B
        }
      }
    ]
  });
  expect(overMoves.results[0]).toEqual({
    opId: 'mv-33',
    kind: 'invalid',
    reason: 'move-limit'
  });

  await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-edge',
    membershipGen: 1,
    ops: [
      {
        opId: 'c1',
        op: { type: 'collectDrop', dropId: 'd1', at: T0 + 10_000 }
      },
      {
        opId: 'p2',
        op: placeDropOp({
          dropId: 'd2',
          gearId: 'g1',
          placedAt: T0 + 11_000
        })
      }
    ]
  });
  const kindLocked = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-edge',
    membershipGen: 1,
    ops: [
      {
        opId: 'ck-locked',
        op: {
          type: 'changeKind',
          dropId: 'd2',
          kind: 'net',
          expectedKindRev: 0
        }
      }
    ]
  });
  expect(kindLocked.results[0]).toEqual({
    opId: 'ck-locked',
    kind: 'invalid',
    reason: 'kind-locked'
  });

  await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-edge',
    membershipGen: 1,
    ops: [
      { opId: 'del-1', op: { type: 'deleteDrop', dropId: 'd1' } },
      { opId: 'del-2', op: { type: 'deleteDrop', dropId: 'd2' } }
    ]
  });
  const emptyHead = await h.call<{ kind: string; endedAt: number | null }>(
    watchHead,
    'host-1',
    { sessionId: 'sess-edge' }
  );
  expect(emptyHead.kind).toBe('ok');
  expect(emptyHead.endedAt).toBeNull();

  const collectArgsBytes = utf8ByteLength(
    JSON.stringify({
      sessionId: 'sess-edge',
      membershipGen: 1,
      ops: [
        {
          opId: 'op-collect-1',
          op: { type: 'collectDrop', dropId: 'd1', at: T0 + 10_000 }
        }
      ]
    })
  );
  const editArgsBytes = utf8ByteLength(
    JSON.stringify({
      sessionId: 'sess-edge',
      membershipGen: 1,
      ops: [
        {
          opId: 'op-edit-1',
          op: {
            type: 'editDrop',
            dropId: 'd1',
            patch: { notes: 'sandy ledge' },
            baseFieldRevs: { notes: 0 }
          }
        }
      ]
    })
  );
  const placeArgsBytes = utf8ByteLength(
    JSON.stringify({
      sessionId: 'sess-edge',
      membershipGen: 1,
      ops: [{ opId: 'op-place-1', op: placeDropOp() }]
    })
  );
  expect(collectArgsBytes).toBeLessThanOrEqual(300);
  expect(editArgsBytes).toBeLessThanOrEqual(300);
  expect(placeArgsBytes).toBeLessThanOrEqual(550);
});

it('applies one 72 h idle and 7-day retention rule across createSession replay, watchHead, leaveSession, getSnapshot, and pullOps', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-life');
  const code = created.snapshot.session.inviteCode;
  expect((await joinCrew(h, 'crew-1', code)).kind).toBe('ok');
  const sessionRow = () =>
    h.store
      .rowsOf('sharedSessions')
      .find((row) => row.sessionId === 'sess-life');
  const updatedBefore = sessionRow()?.updatedAt;

  now = T0 + SHARED_LIMITS.idleExpiryMs + 60_000;
  expect(
    await h.call(leaveSession, 'crew-1', { sessionId: 'sess-life' })
  ).toEqual({ kind: 'ok' });
  expect(sessionRow()?.endedAt).toBe(T0 + SHARED_LIMITS.idleExpiryMs);
  expect(sessionRow()?.updatedAt).toBe(updatedBefore);

  const idleEnd = T0 + SHARED_LIMITS.idleExpiryMs;
  now = idleEnd + SHARED_LIMITS.endedRetentionMs - 1_000;
  const lateHead = await h.call<{ kind: string; endedAt?: number | null }>(
    watchHead,
    'host-1',
    { sessionId: 'sess-life' }
  );
  expect(lateHead).toMatchObject({ kind: 'ok', endedAt: idleEnd });
  const replayInWindow = await h.call<{ kind: string }>(
    createSession,
    'host-1',
    { opId: 'create-sess-life', sessionId: 'sess-life' }
  );
  expect(replayInWindow.kind).toBe('ok');

  now = idleEnd + SHARED_LIMITS.endedRetentionMs + 1_000;
  expect(await h.call(watchHead, 'host-1', { sessionId: 'sess-life' })).toEqual(
    { kind: 'expired' }
  );
  expect(
    await h.call(createSession, 'host-1', {
      opId: 'create-sess-life',
      sessionId: 'sess-life'
    })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(getSnapshot, 'host-1', { sessionId: 'sess-life' })
  ).toEqual({ kind: 'expired' });
  expect(
    await h.call(pullOps, 'host-1', { sessionId: 'sess-life', afterRev: 0 })
  ).toEqual({ kind: 'expired' });
});

it('keeps the serialized gear and drops payload within 512 KiB whenever the reducer accepts an op', () => {
  let state: SharedConfirmedState = {
    sessionId: 'sess-exact',
    hostUserId: 'host-1',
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
  };
  const serializedBytes = (current: SharedConfirmedState) =>
    utf8ByteLength(
      JSON.stringify({
        gear: Object.values(current.gear),
        drops: Object.values(current.drops)
      })
    );
  let rejected: string | null = null;
  for (let i = 1; i <= SHARED_LIMITS.maxDrops && rejected === null; i += 1) {
    const dropId = `x-${String(i).padStart(3, '0')}`;
    const ops: SharedOp[] = [
      placeDropOp({
        dropId,
        gearId: `xg-${String(((i - 1) % 120) + 1)}`,
        expectedNumber: undefined,
        placedAt: T0 + i * 1000,
        notes: '🦀'.repeat(300),
        label: '🦀'.repeat(40),
        bait: '🦀'.repeat(40)
      }),
      { type: 'collectDrop', dropId, at: T0 + i * 1000 + 500 }
    ];
    for (const op of ops) {
      const out = applySharedOp(state, op, {
        opId: `${op.type}-${dropId}`,
        actorId: 'host-1',
        rev: state.rev + 1
      });
      if (out.result.kind === 'invalid') {
        rejected = out.result.reason;
        break;
      }
      state = out.nextState;
      expect(state.approxBytes).toBeLessThanOrEqual(
        SHARED_LIMITS.maxSessionBytes
      );
    }
    if (i % 32 === 0)
      expect(serializedBytes(state)).toBeLessThanOrEqual(state.approxBytes);
  }
  expect(rejected).toBe('size-limit');
  expect(serializedBytes(state)).toBeLessThanOrEqual(state.approxBytes);
  expect(estimateSessionBytes(state)).toBe(state.approxBytes);
  expect(serializedBytes(state)).toBeLessThanOrEqual(
    SHARED_LIMITS.maxSessionBytes
  );
});

it('rejects client ids containing ":" so synthetic detached gear ids never collide', async () => {
  expect(isValidClientId('gear-1')).toBe(true);
  expect(isValidClientId('gear-1:drop-2')).toBe(false);
  const h = createHarness();
  await createBasicSession(h, 'host-1', 'sess-colon');
  const first = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-colon',
    membershipGen: 1,
    ops: [
      { opId: 'p1', op: placeDropOp({ dropId: 'd1', gearId: 'g1' }) },
      {
        opId: 'p2',
        op: placeDropOp({
          dropId: 'd2',
          gearId: 'g1',
          expectedNumber: undefined,
          placedAt: T0 + 2000
        })
      }
    ]
  });
  expect(first.results[1]).toMatchObject({
    kind: 'ok',
    detached: true,
    gearId: 'g1:d2'
  });

  const forged = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-colon',
    membershipGen: 1,
    ops: [
      {
        opId: 'f1',
        op: placeDropOp({
          dropId: 'd3',
          gearId: 'g1:d9',
          expectedNumber: undefined
        })
      },
      { opId: 'f2', op: placeDropOp({ dropId: 'g:d4', gearId: 'g4' }) },
      {
        opId: 'f3',
        op: {
          type: 'upsertRosterGear',
          gearId: 'g5:d5',
          code: 'Red',
          kind: 'pot'
        }
      }
    ]
  });
  expect(forged.results.map((res) => res.kind)).toEqual([
    'invalid',
    'invalid',
    'invalid'
  ]);
  expect(forged.results.map((res) => res.reason)).toEqual([
    'invalid-id',
    'invalid-id',
    'invalid-id'
  ]);

  const reused = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-colon',
    membershipGen: 1,
    ops: [
      {
        opId: 'p3',
        op: { type: 'collectDrop', dropId: 'd2', at: T0 + 3000 }
      },
      {
        opId: 'p4',
        op: placeDropOp({
          dropId: 'd5',
          gearId: 'g1:d2',
          expectedNumber: undefined,
          placedAt: T0 + 4000
        })
      }
    ]
  });
  expect(reused.results.map((res) => res.kind)).toEqual(['ok', 'ok']);
  const gearIds = h.store
    .rowsOf('sharedGear')
    .filter((row) => row.sessionId === 'sess-colon')
    .map((row) => row.gearId);
  expect(new Set(gearIds).size).toBe(gearIds.length);

  const badInitial = await h.call<{ kind: string; reason?: string }>(
    createSession,
    'host-2',
    {
      opId: 'create-bad',
      sessionId: 'sess-bad',
      initialRoster: [{ gearId: 'x:y', code: 'Blue', kind: 'pot' }]
    }
  );
  expect(badInitial).toEqual({
    kind: 'invalid',
    reason: 'invalid-initial-state'
  });
});

it('counts only unknown codes toward join limits and stores no rows for rejected ops', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-fair');
  const code = created.snapshot.session.inviteCode;
  for (let i = 2; i <= SHARED_LIMITS.maxMembers; i += 1) {
    expect((await joinCrew(h, `crew-${String(i)}`, code)).kind).toBe('ok');
  }
  for (let i = 0; i < SHARED_LIMITS.userRateLimitMax + 2; i += 1) {
    expect((await joinCrew(h, 'late-crew', code)).kind).toBe('full');
    const preview = await h.call<{ kind: string }>(previewInvite, 'late-crew', {
      code
    });
    expect(preview.kind).toBe('full');
  }
  expect(h.store.rowsOf('sharedJoinLimits')).toEqual([]);

  now += SHARED_LIMITS.inviteTtlMs + 1;
  for (let i = 0; i < SHARED_LIMITS.userRateLimitMax + 2; i += 1) {
    expect((await joinCrew(h, 'expired-crew', code)).kind).toBe('expired');
  }
  expect(h.store.rowsOf('sharedJoinLimits')).toEqual([]);

  for (let i = 0; i < SHARED_LIMITS.userRateLimitMax; i += 1) {
    expect((await joinCrew(h, 'guesser', `ZZZZZ${String(i + 2)}`)).kind).toBe(
      'not-found'
    );
  }
  expect((await joinCrew(h, 'guesser', code)).kind).toBe('rate-limited');

  const opsBefore = h.store.rowsOf('sharedOps').length;
  const rejected = await h.call<ApplyOk>(applyOps, 'host-1', {
    sessionId: 'sess-fair',
    membershipGen: 1,
    ops: Array.from({ length: SHARED_LIMITS.maxBatchOps }, (_, i) => ({
      opId: `bad-${String(i)}`,
      op: {
        type: 'editDrop' as const,
        dropId: 'missing',
        patch: { notes: 'x' },
        baseFieldRevs: { notes: 0 }
      }
    }))
  });
  expect(rejected.results.every((res) => res.kind !== 'ok')).toBe(true);
  expect(h.store.rowsOf('sharedOps')).toHaveLength(opsBefore);
});

const makeGuestIdentity = (seed: number) => {
  const hex = seed.toString(16).padStart(32, '0');
  const raw = Buffer.alloc(32);
  raw.writeUInt32BE(seed, 0);
  raw.writeUInt32BE(seed ^ 0x5a5a5a5a, 4);
  for (let i = 8; i < 32; i += 1) {
    raw[i] = (seed + i * 17) & 0xff;
  }
  const token = raw.toString('base64url');
  const expectedHash = createHash('sha256')
    .update(Buffer.concat([Buffer.from('krab-guest-v1\0'), raw]))
    .digest('hex');
  return {
    guestId: `guest:${hex}`,
    token,
    joinOpId: `join-op-${String(seed)}`,
    expectedHash
  };
};

const guestCredOf = (
  identity: ReturnType<typeof makeGuestIdentity>,
  sessionId: string,
  membershipGen = 1
) => ({
  memberId: identity.guestId,
  sessionId,
  membershipGen,
  token: identity.token
});

it('admits guests with zero-input Crew N names, stores only domain-tagged SHA-256 digests, enforces canonical inputs before lookup, and rejects C1/bidi/format display names on client and server', async () => {
  const disallowedNames = [
    '\u0007Bell',
    'Tab\tName',
    'Del\u007fName',
    'C1\u0080Name',
    '\u0085NextLine',
    'C1End\u009f',
    'Bidi\u061cAlm',
    'Lrm\u200eName',
    'Rlm\u200fName',
    'Lre\u202aName',
    'Rlo\u202eName',
    'Lri\u2066Name',
    'Pdi\u2069Name',
    'Zwsp\u200bName',
    'Zwj\u200dName',
    '\ufeffBomName'
  ];
  for (const bad of disallowedNames) {
    expect(serverSanitizeDisplayName(bad)).toBeNull();
    expect(clientSanitizeDisplayName(bad)).toBeNull();
  }
  for (const good of ['Crew 2', '  Deckhand  ', 'Åse 🦀']) {
    expect(serverSanitizeDisplayName(good)).toBe(good.trim());
    expect(clientSanitizeDisplayName(good)).toBe(good.trim());
  }

  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-guest-1');
  const code = created.snapshot.session.inviteCode;
  const g1 = makeGuestIdentity(1);

  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: 'guest:UPPERCASE00000000000000000000000',
        token: g1.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-guest-1'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'invalid-guest' });
  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: g1.guestId,
        token: `${'A'.repeat(42)}B`,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-guest-1'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'invalid-guest' });
  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: g1.guestId,
        token: g1.token,
        joinOpId: 'bad:op-id',
        targetSessionId: 'sess-guest-1'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'invalid-guest' });
  expect(h.store.rowsOf('sharedAnonLimits')).toEqual([]);
  expect(h.store.rowsOf('sharedGuestCredentials')).toEqual([]);

  const joined = await h.call<{
    kind: string;
    sessionId?: string;
    membershipGen?: number;
    role?: string;
    alreadyMember?: boolean;
  }>(joinSession, null, {
    code,
    guestJoin: {
      guestId: g1.guestId,
      token: g1.token,
      joinOpId: g1.joinOpId,
      targetSessionId: 'sess-guest-1'
    }
  });
  expect(joined).toEqual({
    kind: 'ok',
    sessionId: 'sess-guest-1',
    membershipGen: 1,
    role: 'member',
    rev: 0,
    alreadyMember: false
  });

  const credRows = h.store.rowsOf('sharedGuestCredentials');
  expect(credRows).toHaveLength(1);
  expect(credRows[0]?.tokenHash).toBe(g1.expectedHash);
  expect(JSON.stringify(credRows[0])).not.toContain(g1.token);

  const memberRow = h.store
    .rowsOf('sharedMembers')
    .find((row) => row.userId === g1.guestId);
  expect(memberRow?.displayName).toBe('Crew 2');
  expect(memberRow?.principalKind).toBe('guest');

  const guest = guestCredOf(g1, 'sess-guest-1');
  const membersRes = await h.call<{
    kind: string;
    members: Record<string, unknown>[];
  }>(watchMembers, null, { sessionId: 'sess-guest-1', guest });
  expect(membersRes.kind).toBe('ok');
  expect(membersRes.members.map((m) => m.displayName)).toEqual([
    'Host',
    'Crew 2'
  ]);
  for (const member of membersRes.members) {
    expect(Object.keys(member).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'displayName',
      'joinedAt',
      'role',
      'userId'
    ]);
  }

  expect(
    await h.call(updateDisplayName, null, {
      sessionId: 'sess-guest-1',
      displayName: 'Mate\u202e2',
      guest
    })
  ).toEqual({ kind: 'invalid', reason: 'display-name' });
  expect(
    await h.call(updateDisplayName, null, {
      sessionId: 'sess-guest-1',
      displayName: '  Deckhand  ',
      guest
    })
  ).toEqual({ kind: 'ok', displayName: 'Deckhand' });

  const applied = await h.call<ApplyOk>(applyOps, null, {
    sessionId: 'sess-guest-1',
    membershipGen: 1,
    guest,
    ops: [
      { opId: 'g-drop-1', op: placeDropOp({ dropId: 'gd-1', gearId: 'gg-1' }) },
      {
        opId: 'g-sneak-end',
        op: { type: 'endSession', endedAt: T0 + 2000 }
      }
    ]
  });
  expect(applied.kind).toBe('ok');
  expect(applied.results[0]?.kind).toBe('ok');
  expect(applied.results[1]).toEqual({
    opId: 'g-sneak-end',
    kind: 'invalid',
    reason: 'use-end-session'
  });

  const snap = await h.call<SnapshotOk>(getSnapshot, null, {
    sessionId: 'sess-guest-1',
    guest
  });
  expect(snap.kind).toBe('ok');
  expect(snap.session.displayName).toBe('Deckhand');
  expect(snap.drops).toHaveLength(1);
  const head = await h.call<{ kind: string; rev: number }>(watchHead, null, {
    sessionId: 'sess-guest-1',
    guest
  });
  expect(head).toMatchObject({ kind: 'ok', rev: 1 });
  const pulled = await h.call<{ kind: string; ops: unknown[] }>(pullOps, null, {
    sessionId: 'sess-guest-1',
    afterRev: 0,
    guest
  });
  expect(pulled.kind).toBe('ok');
  expect(pulled.ops).toHaveLength(1);
});

it('keeps host endpoints Clerk-only, rejects guest:-prefixed Clerk subjects, and never falls back to Clerk JWT when guest arg is supplied', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-boundary');
  const code = created.snapshot.session.inviteCode;
  const g1 = makeGuestIdentity(10);
  const g2 = makeGuestIdentity(11);

  await h.call(joinSession, null, {
    code,
    guestJoin: {
      guestId: g1.guestId,
      token: g1.token,
      joinOpId: g1.joinOpId,
      targetSessionId: 'sess-boundary'
    }
  });

  const forgedSubject = g1.guestId;
  expect(
    await h.call(createSession, forgedSubject, {
      opId: 'c-forged',
      sessionId: 's-forged'
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(await h.call(listActiveSession, forgedSubject, {})).toEqual({
    kind: 'unauthenticated'
  });
  expect(
    await h.call(endSession, forgedSubject, {
      sessionId: 'sess-boundary',
      opId: 'e-forged',
      endedAt: T0 + 1000
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(removeMember, forgedSubject, {
      sessionId: 'sess-boundary',
      targetUserId: 'host-1'
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(rotateInvite, forgedSubject, { sessionId: 'sess-boundary' })
  ).toEqual({ kind: 'unauthenticated' });
  expect(await h.call(previewInvite, forgedSubject, { code })).toEqual({
    kind: 'unauthenticated'
  });
  expect(await h.call(joinSession, forgedSubject, { code })).toEqual({
    kind: 'unauthenticated'
  });
  expect(
    await h.call(getSnapshot, forgedSubject, { sessionId: 'sess-boundary' })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(watchHead, forgedSubject, { sessionId: 'sess-boundary' })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(watchMembers, forgedSubject, { sessionId: 'sess-boundary' })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(pullOps, forgedSubject, {
      sessionId: 'sess-boundary',
      afterRev: 0
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(applyOps, forgedSubject, {
      sessionId: 'sess-boundary',
      membershipGen: 1,
      ops: [{ opId: 'o1', op: placeDropOp() }]
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(leaveSession, forgedSubject, { sessionId: 'sess-boundary' })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(updateDisplayName, forgedSubject, {
      sessionId: 'sess-boundary',
      displayName: 'Spoof'
    })
  ).toEqual({ kind: 'unauthenticated' });

  const bogusGuest = guestCredOf(g2, 'sess-boundary');
  expect(
    await h.call(getSnapshot, 'host-1', {
      sessionId: 'sess-boundary',
      guest: bogusGuest
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(watchHead, 'host-1', {
      sessionId: 'sess-boundary',
      guest: bogusGuest
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(watchMembers, 'host-1', {
      sessionId: 'sess-boundary',
      guest: bogusGuest
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(pullOps, 'host-1', {
      sessionId: 'sess-boundary',
      afterRev: 0,
      guest: bogusGuest
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(applyOps, 'host-1', {
      sessionId: 'sess-boundary',
      membershipGen: 1,
      ops: [{ opId: 'o2', op: placeDropOp() }],
      guest: bogusGuest
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(updateDisplayName, 'host-1', {
      sessionId: 'sess-boundary',
      displayName: 'Hijack',
      guest: bogusGuest
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(leaveSession, 'host-1', {
      sessionId: 'sess-boundary',
      guest: bogusGuest
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(joinSession, 'host-1', {
      code,
      guestJoin: {
        guestId: 'bad-id',
        token: g2.token,
        joinOpId: g2.joinOpId
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'invalid-guest' });
  expect(
    await h.call(watchHead, null, {
      sessionId: 'sess-boundary',
      guest: guestCredOf(g1, 'sess-other')
    })
  ).toEqual({ kind: 'unauthenticated' });
  expect(
    await h.call(watchHead, null, {
      sessionId: 'sess-boundary',
      guest: guestCredOf(g1, 'sess-boundary', 2)
    })
  ).toEqual({ kind: 'unauthenticated' });
});

it('enforces by_join_op replay-first idempotency, targetSessionId binding, and fresh guestId/tokenHash uniqueness without reactivating revoked credentials', async () => {
  const h = createHarness();
  const s1 = await createBasicSession(h, 'host-1', 'sess-replay-1');
  await createBasicSession(h, 'host-2', 'sess-replay-2');
  const code1 = s1.snapshot.session.inviteCode;
  const g1 = makeGuestIdentity(20);
  const g2 = makeGuestIdentity(21);

  expect(
    await h.call(joinSession, null, {
      code: code1,
      guestJoin: {
        guestId: g1.guestId,
        token: g1.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-replay-2'
      }
    })
  ).toEqual({ kind: 'not-found' });
  expect(h.store.rowsOf('sharedGuestCredentials')).toEqual([]);

  const first = await h.call(joinSession, null, {
    code: code1,
    guestJoin: {
      guestId: g1.guestId,
      token: g1.token,
      joinOpId: g1.joinOpId,
      targetSessionId: 'sess-replay-1'
    }
  });
  expect(first).toEqual({
    kind: 'ok',
    sessionId: 'sess-replay-1',
    membershipGen: 1,
    role: 'member',
    rev: 0,
    alreadyMember: false
  });

  const rotated = await h.call<{ kind: string; inviteCode: string }>(
    rotateInvite,
    'host-1',
    { sessionId: 'sess-replay-1' }
  );
  for (let i = 3; i <= 8; i += 1) {
    expect(
      (await joinCrew(h, `crew-${String(i)}`, rotated.inviteCode)).kind
    ).toBe('ok');
  }

  expect(
    await h.call(joinSession, null, {
      code: code1,
      guestJoin: {
        guestId: g1.guestId,
        token: g1.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toEqual({
    kind: 'ok',
    sessionId: 'sess-replay-1',
    membershipGen: 1,
    role: 'member',
    rev: 0,
    alreadyMember: true
  });

  expect(
    await h.call(joinSession, null, {
      code: code1,
      guestJoin: {
        guestId: g1.guestId,
        token: g1.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-replay-2'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'join-op-mismatch' });
  expect(
    await h.call(joinSession, null, {
      code: code1,
      guestJoin: {
        guestId: g2.guestId,
        token: g1.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'join-op-mismatch' });
  expect(
    await h.call(joinSession, null, {
      code: code1,
      guestJoin: {
        guestId: g1.guestId,
        token: g2.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'join-op-mismatch' });

  await h.call(leaveSession, 'crew-8', { sessionId: 'sess-replay-1' });
  expect(
    await h.call(joinSession, null, {
      code: rotated.inviteCode,
      guestJoin: {
        guestId: g1.guestId,
        token: g2.token,
        joinOpId: 'op-reuse-guest-id',
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'guest-id-reuse' });
  expect(
    await h.call(joinSession, null, {
      code: rotated.inviteCode,
      guestJoin: {
        guestId: g2.guestId,
        token: g1.token,
        joinOpId: 'op-reuse-token',
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'token-reuse' });

  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-replay-1',
      guest: guestCredOf(g1, 'sess-replay-1')
    })
  ).toEqual({ kind: 'ok' });
  expect(
    await h.call(joinSession, null, {
      code: rotated.inviteCode,
      guestJoin: {
        guestId: g1.guestId,
        token: g1.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toEqual({ kind: 'left' });

  const g3 = makeGuestIdentity(22);
  expect(
    await h.call(joinSession, null, {
      code: rotated.inviteCode,
      guestJoin: {
        guestId: g3.guestId,
        token: g3.token,
        joinOpId: g3.joinOpId,
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toMatchObject({ kind: 'ok', alreadyMember: false });
  await h.call(removeMember, 'host-1', {
    sessionId: 'sess-replay-1',
    targetUserId: g3.guestId
  });
  expect(
    await h.call(joinSession, null, {
      code: rotated.inviteCode,
      guestJoin: {
        guestId: g3.guestId,
        token: g3.token,
        joinOpId: g3.joinOpId,
        targetSessionId: 'sess-replay-1'
      }
    })
  ).toEqual({ kind: 'removed' });
});

it('handles both commit orders for delayed joinSession vs pre-revocation leaveSession(cancelJoinOpId)', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-race');
  const code = created.snapshot.session.inviteCode;

  const gCommitFirst = makeGuestIdentity(30);
  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: gCommitFirst.guestId,
        token: gCommitFirst.token,
        joinOpId: gCommitFirst.joinOpId,
        targetSessionId: 'sess-race'
      }
    })
  ).toMatchObject({ kind: 'ok', alreadyMember: false });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gCommitFirst, 'sess-race'),
      cancelJoinOpId: gCommitFirst.joinOpId
    })
  ).toEqual({ kind: 'ok' });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gCommitFirst, 'sess-race'),
      cancelJoinOpId: gCommitFirst.joinOpId
    })
  ).toEqual({ kind: 'ok' });
  expect(
    await h.call(watchHead, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gCommitFirst, 'sess-race')
    })
  ).toEqual({ kind: 'left' });

  const gCancelFirst = makeGuestIdentity(31);
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gCancelFirst, 'sess-race'),
      cancelJoinOpId: gCancelFirst.joinOpId
    })
  ).toEqual({ kind: 'left' });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gCancelFirst, 'sess-race'),
      cancelJoinOpId: gCancelFirst.joinOpId
    })
  ).toEqual({ kind: 'left' });
  expect(
    h.store
      .rowsOf('sharedMembers')
      .filter((row) => row.userId === gCancelFirst.guestId)
  ).toEqual([]);

  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: gCancelFirst.guestId,
        token: gCancelFirst.token,
        joinOpId: gCancelFirst.joinOpId,
        targetSessionId: 'sess-race'
      }
    })
  ).toEqual({ kind: 'left' });
  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: gCancelFirst.guestId,
        token: gCancelFirst.token,
        joinOpId: 'different-op-same-token',
        targetSessionId: 'sess-race'
      }
    })
  ).toEqual({ kind: 'left' });
  expect(
    h.store
      .rowsOf('sharedMembers')
      .filter((row) => row.userId === gCancelFirst.guestId)
  ).toEqual([]);
  expect(
    await h.call(watchHead, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gCancelFirst, 'sess-race')
    })
  ).toEqual({ kind: 'left' });

  const gMissing = makeGuestIdentity(32);
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-does-not-exist',
      guest: guestCredOf(gMissing, 'sess-does-not-exist'),
      cancelJoinOpId: gMissing.joinOpId
    })
  ).toEqual({ kind: 'not-found' });

  await h.call(endSession, 'host-1', {
    sessionId: 'sess-race',
    opId: 'end-race',
    endedAt: T0 + 5000
  });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gMissing, 'sess-race'),
      cancelJoinOpId: gMissing.joinOpId
    })
  ).toEqual({ kind: 'ended' });
  now = T0 + 5000 + SHARED_LIMITS.endedRetentionMs + 1000;
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-race',
      guest: guestCredOf(gMissing, 'sess-race'),
      cancelJoinOpId: gMissing.joinOpId
    })
  ).toEqual({ kind: 'not-found' });
});

it('performs atomic replaceGuest crew switch while keeping source intact on failure and preserving concurrent host removal', async () => {
  const h = createHarness();
  const sA = await createBasicSession(h, 'host-a', 'sess-a');
  const sB = await createBasicSession(h, 'host-b', 'sess-b');
  const sC = await createBasicSession(h, 'host-c', 'sess-c');
  const codeA = sA.snapshot.session.inviteCode;
  const codeB = sB.snapshot.session.inviteCode;
  const codeC = sC.snapshot.session.inviteCode;

  const g1 = makeGuestIdentity(40);
  const g2 = makeGuestIdentity(41);
  const g3 = makeGuestIdentity(42);
  await h.call(joinSession, null, {
    code: codeA,
    guestJoin: {
      guestId: g1.guestId,
      token: g1.token,
      joinOpId: g1.joinOpId,
      targetSessionId: 'sess-a'
    }
  });
  const g1Auth = guestCredOf(g1, 'sess-a');

  expect(
    await h.call(joinSession, null, {
      code: 'ZZZZZ2',
      replaceSessionId: 'sess-a',
      guestJoin: {
        guestId: g2.guestId,
        token: g2.token,
        joinOpId: g2.joinOpId,
        targetSessionId: 'sess-b',
        replaceGuest: g1Auth
      }
    })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(joinSession, null, {
      code: codeA,
      replaceSessionId: 'sess-a',
      guestJoin: {
        guestId: g2.guestId,
        token: g2.token,
        joinOpId: g2.joinOpId,
        targetSessionId: 'sess-a',
        replaceGuest: g1Auth
      }
    })
  ).toEqual({ kind: 'invalid', reason: 'same-session' });
  expect(
    await h.call(watchHead, null, { sessionId: 'sess-a', guest: g1Auth })
  ).toMatchObject({ kind: 'ok', sessionId: 'sess-a' });

  expect(
    await h.call(joinSession, null, {
      code: codeB,
      replaceSessionId: 'sess-a',
      guestJoin: {
        guestId: g2.guestId,
        token: g2.token,
        joinOpId: g2.joinOpId,
        targetSessionId: 'sess-b',
        replaceGuest: g1Auth
      }
    })
  ).toEqual({
    kind: 'ok',
    sessionId: 'sess-b',
    membershipGen: 1,
    role: 'member',
    rev: 0,
    alreadyMember: false
  });
  expect(
    await h.call(watchHead, null, { sessionId: 'sess-a', guest: g1Auth })
  ).toEqual({ kind: 'left' });
  const g2CredRow = h.store
    .rowsOf('sharedGuestCredentials')
    .find((row) => row.guestId === g2.guestId);
  expect(g2CredRow?.replacedGuestId).toBe(g1.guestId);

  await h.call(removeMember, 'host-b', {
    sessionId: 'sess-b',
    targetUserId: g2.guestId
  });
  const g2Auth = guestCredOf(g2, 'sess-b');
  expect(
    await h.call(joinSession, null, {
      code: codeC,
      replaceSessionId: 'sess-b',
      guestJoin: {
        guestId: g3.guestId,
        token: g3.token,
        joinOpId: g3.joinOpId,
        targetSessionId: 'sess-c',
        replaceGuest: g2Auth
      }
    })
  ).toMatchObject({ kind: 'ok', sessionId: 'sess-c', alreadyMember: false });

  const g2MemberAfter = h.store
    .rowsOf('sharedMembers')
    .find((row) => row.userId === g2.guestId);
  const g2CredAfter = h.store
    .rowsOf('sharedGuestCredentials')
    .find((row) => row.guestId === g2.guestId);
  expect(g2MemberAfter?.status).toBe('removed');
  expect(g2CredAfter?.revokedReason).toBe('removed');
  expect(
    await h.call(watchHead, null, { sessionId: 'sess-b', guest: g2Auth })
  ).toEqual({ kind: 'removed' });
});

it('handles anonymous and cross-session previewInvite, removeMember tombstone semantics, watchMembers not-found expiry, and endSession catch-up plus post-retention leaveSession', async () => {
  const h = createHarness();
  const s1 = await createBasicSession(h, 'host-1', 'sess-life-1');
  const s2 = await createBasicSession(h, 'host-2', 'sess-life-2');
  const code1 = s1.snapshot.session.inviteCode;
  const code2 = s2.snapshot.session.inviteCode;

  expect(await h.call(previewInvite, null, { code: 'bad' })).toEqual({
    kind: 'not-found'
  });
  expect(await h.call(previewInvite, null, { code: code1 })).toEqual({
    kind: 'ok',
    sessionId: 'sess-life-1',
    memberCount: 1,
    dropCount: 0,
    alreadyMember: false
  });

  const g1 = makeGuestIdentity(50);
  const g2 = makeGuestIdentity(51);
  await h.call(joinSession, null, {
    code: code1,
    guestJoin: {
      guestId: g1.guestId,
      token: g1.token,
      joinOpId: g1.joinOpId,
      targetSessionId: 'sess-life-1'
    }
  });
  await h.call(joinSession, null, {
    code: code1,
    guestJoin: {
      guestId: g2.guestId,
      token: g2.token,
      joinOpId: g2.joinOpId,
      targetSessionId: 'sess-life-1'
    }
  });
  const g1Auth = guestCredOf(g1, 'sess-life-1');
  const g2Auth = guestCredOf(g2, 'sess-life-1');

  expect(
    await h.call(previewInvite, null, { code: code1, guest: g1Auth })
  ).toEqual({
    kind: 'ok',
    sessionId: 'sess-life-1',
    memberCount: 3,
    dropCount: 0,
    alreadyMember: true
  });
  expect(
    await h.call(previewInvite, null, { code: code2, guest: g1Auth })
  ).toEqual({
    kind: 'ok',
    sessionId: 'sess-life-2',
    memberCount: 1,
    dropCount: 0,
    alreadyMember: false
  });

  const removed = await h.call<{ kind: string; inviteCode: string }>(
    removeMember,
    'host-1',
    { sessionId: 'sess-life-1', targetUserId: g1.guestId }
  );
  expect(removed.kind).toBe('ok');
  expect(removed.inviteCode).not.toBe(code1);
  const g1Row = h.store
    .rowsOf('sharedMembers')
    .find((row) => row.userId === g1.guestId);
  expect(g1Row?.principalKind).toBe('guest');
  expect(g1Row?.status).toBe('removed');

  expect(
    await h.call(getSnapshot, null, {
      sessionId: 'sess-life-1',
      guest: g1Auth
    })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(watchHead, null, { sessionId: 'sess-life-1', guest: g1Auth })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(watchMembers, null, {
      sessionId: 'sess-life-1',
      guest: g1Auth
    })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(pullOps, null, {
      sessionId: 'sess-life-1',
      afterRev: 0,
      guest: g1Auth
    })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(applyOps, null, {
      sessionId: 'sess-life-1',
      membershipGen: 1,
      ops: [{ opId: 'rem-op', op: placeDropOp() }],
      guest: g1Auth
    })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(updateDisplayName, null, {
      sessionId: 'sess-life-1',
      displayName: 'Still Removed',
      guest: g1Auth
    })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-life-1',
      guest: g1Auth
    })
  ).toEqual({ kind: 'removed' });
  expect(
    await h.call(previewInvite, null, {
      code: removed.inviteCode,
      guest: g1Auth
    })
  ).toEqual({
    kind: 'ok',
    sessionId: 'sess-life-1',
    memberCount: 2,
    dropCount: 0,
    alreadyMember: false
  });

  await h.call(endSession, 'host-1', {
    sessionId: 'sess-life-1',
    opId: 'end-life-1',
    endedAt: T0 + 10_000
  });
  expect(
    await h.call(previewInvite, null, { code: removed.inviteCode })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(applyOps, null, {
      sessionId: 'sess-life-1',
      membershipGen: 1,
      ops: [{ opId: 'after-end', op: placeDropOp() }],
      guest: g2Auth
    })
  ).toEqual({ kind: 'ended', rev: 1 });
  expect(
    await h.call(updateDisplayName, null, {
      sessionId: 'sess-life-1',
      displayName: 'Too Late',
      guest: g2Auth
    })
  ).toEqual({ kind: 'ended' });
  expect(
    await h.call(getSnapshot, null, {
      sessionId: 'sess-life-1',
      guest: g2Auth
    })
  ).toMatchObject({ kind: 'ok' });
  expect(
    await h.call(watchHead, null, { sessionId: 'sess-life-1', guest: g2Auth })
  ).toMatchObject({ kind: 'ok', endedAt: T0 + 10_000 });
  expect(
    await h.call(watchMembers, null, {
      sessionId: 'sess-life-1',
      guest: g2Auth
    })
  ).toMatchObject({ kind: 'ok' });
  expect(
    await h.call(pullOps, null, {
      sessionId: 'sess-life-1',
      afterRev: 0,
      guest: g2Auth
    })
  ).toMatchObject({ kind: 'ok' });

  now = T0 + SHARED_LIMITS.inviteTtlMs + 1000;
  expect(await h.call(previewInvite, null, { code: code2 })).toEqual({
    kind: 'not-found'
  });

  now = T0 + 10_000 + SHARED_LIMITS.endedRetentionMs + 1000;
  expect(
    await h.call(getSnapshot, null, {
      sessionId: 'sess-life-1',
      guest: g2Auth
    })
  ).toEqual({ kind: 'expired' });
  expect(
    await h.call(watchHead, null, { sessionId: 'sess-life-1', guest: g2Auth })
  ).toEqual({ kind: 'expired' });
  expect(
    await h.call(pullOps, null, {
      sessionId: 'sess-life-1',
      afterRev: 0,
      guest: g2Auth
    })
  ).toEqual({ kind: 'expired' });
  expect(
    await h.call(watchMembers, null, {
      sessionId: 'sess-life-1',
      guest: g2Auth
    })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(watchMembers, 'host-1', { sessionId: 'sess-life-1' })
  ).toEqual({ kind: 'not-found' });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-life-1',
      guest: g2Auth
    })
  ).toEqual({ kind: 'ok' });
});

it('enforces anon:prefix, anon:global, anon:session (reset on rotateInvite), anon:ops un-receipted budget, and 32-per-code / 64-admitted guest credential caps without blocking account callers', async () => {
  const h = createHarness();
  const created = await createBasicSession(h, 'host-1', 'sess-anon-rl');
  let activeCode = created.snapshot.session.inviteCode;
  const blockedPrefix = activeCode.startsWith('234') ? '567' : '234';

  for (let i = 0; i < 20; i += 1) {
    const ch = INVITE_ALPHABET.charAt(i % INVITE_ALPHABET.length);
    expect(
      await h.call(previewInvite, null, { code: `${blockedPrefix}AA${ch}` })
    ).toEqual({ kind: 'not-found' });
  }
  expect(
    await h.call(previewInvite, null, { code: `${blockedPrefix}ZZZ` })
  ).toMatchObject({ kind: 'rate-limited' });
  expect(await h.call(previewInvite, null, { code: activeCode })).toMatchObject(
    { kind: 'ok' }
  );

  for (let i = 0; i < 20; i += 1) {
    const g = makeGuestIdentity(100 + i);
    expect(
      await h.call(joinSession, null, {
        code: activeCode,
        displayName: 'bad@mail',
        guestJoin: {
          guestId: g.guestId,
          token: g.token,
          joinOpId: g.joinOpId,
          targetSessionId: 'sess-anon-rl'
        }
      })
    ).toEqual({ kind: 'invalid', reason: 'display-name' });
  }
  const gBlockedSessionFail = makeGuestIdentity(199);
  expect(
    await h.call(joinSession, null, {
      code: activeCode,
      guestJoin: {
        guestId: gBlockedSessionFail.guestId,
        token: gBlockedSessionFail.token,
        joinOpId: gBlockedSessionFail.joinOpId,
        targetSessionId: 'sess-anon-rl'
      }
    })
  ).toMatchObject({ kind: 'rate-limited' });

  const rot1 = await h.call<{ kind: string; inviteCode: string }>(
    rotateInvite,
    'host-1',
    { sessionId: 'sess-anon-rl' }
  );
  activeCode = rot1.inviteCode;

  for (let i = 0; i < 60; i += 1) {
    expect(
      await h.call(previewInvite, null, { code: activeCode })
    ).toMatchObject({ kind: 'ok' });
  }
  expect(await h.call(previewInvite, null, { code: activeCode })).toMatchObject(
    { kind: 'rate-limited' }
  );

  const rot2 = await h.call<{ kind: string; inviteCode: string }>(
    rotateInvite,
    'host-1',
    { sessionId: 'sess-anon-rl' }
  );
  activeCode = rot2.inviteCode;

  const gOps = makeGuestIdentity(200);
  expect(
    await h.call(joinSession, null, {
      code: activeCode,
      guestJoin: {
        guestId: gOps.guestId,
        token: gOps.token,
        joinOpId: gOps.joinOpId,
        targetSessionId: 'sess-anon-rl'
      }
    })
  ).toMatchObject({ kind: 'ok' });
  const gOpsAuth = guestCredOf(gOps, 'sess-anon-rl');

  const firstDrop = placeDropOp({ dropId: 'rl-d0', gearId: 'rl-g0' });
  expect(
    await h.call(applyOps, null, {
      sessionId: 'sess-anon-rl',
      membershipGen: 1,
      guest: gOpsAuth,
      ops: [{ opId: 'rl-op-init', op: firstDrop }]
    })
  ).toMatchObject({ kind: 'ok' });

  let opSeq = 1;
  for (let batchIdx = 0; batchIdx < 12; batchIdx += 1) {
    const size = batchIdx === 11 ? 24 : 25;
    const ops = Array.from({ length: size }, () => {
      opSeq += 1;
      return {
        opId: `rl-edit-${String(opSeq)}`,
        op: {
          type: 'editDrop' as const,
          dropId: 'missing-drop',
          patch: { notes: 'x' },
          baseFieldRevs: { notes: 0 }
        }
      };
    });
    expect(
      await h.call(applyOps, null, {
        sessionId: 'sess-anon-rl',
        membershipGen: 1,
        guest: gOpsAuth,
        ops
      })
    ).toMatchObject({ kind: 'ok' });
  }

  expect(
    await h.call(applyOps, null, {
      sessionId: 'sess-anon-rl',
      membershipGen: 1,
      guest: gOpsAuth,
      ops: [{ opId: 'rl-op-init', op: firstDrop }]
    })
  ).toMatchObject({ kind: 'ok' });
  const opsBlocked = await h.call<{ kind: string; retryAfterMs?: number }>(
    applyOps,
    null,
    {
      sessionId: 'sess-anon-rl',
      membershipGen: 1,
      guest: gOpsAuth,
      ops: [
        {
          opId: 'rl-op-301',
          op: {
            type: 'editDrop',
            dropId: 'missing-drop',
            patch: { notes: 'blocked' },
            baseFieldRevs: { notes: 0 }
          }
        }
      ]
    }
  );
  expect(opsBlocked.kind).toBe('rate-limited');
  expect(opsBlocked.retryAfterMs).toBeGreaterThan(0);

  now += SHARED_LIMITS.rateLimitWindowMs + 1;
  expect(
    await h.call(applyOps, null, {
      sessionId: 'sess-anon-rl',
      membershipGen: 1,
      guest: gOpsAuth,
      ops: [
        {
          opId: 'rl-op-301',
          op: {
            type: 'editDrop',
            dropId: 'missing-drop',
            patch: { notes: 'allowed-after-window' },
            baseFieldRevs: { notes: 0 }
          }
        }
      ]
    })
  ).toMatchObject({ kind: 'ok' });
  await h.call(leaveSession, null, {
    sessionId: 'sess-anon-rl',
    guest: gOpsAuth
  });

  const capSession = await createBasicSession(h, 'host-cap', 'sess-cap');
  let capCode = capSession.snapshot.session.inviteCode;
  let guestSeed = 500;
  for (let round = 0; round < 2; round += 1) {
    for (let i = 0; i < 32; i += 1) {
      guestSeed += 1;
      const g = makeGuestIdentity(guestSeed);
      const res = await h.call<{ kind: string }>(joinSession, null, {
        code: capCode,
        guestJoin: {
          guestId: g.guestId,
          token: g.token,
          joinOpId: g.joinOpId,
          targetSessionId: 'sess-cap'
        }
      });
      expect(res.kind).toBe('ok');
      expect(
        await h.call(leaveSession, null, {
          sessionId: 'sess-cap',
          guest: guestCredOf(g, 'sess-cap')
        })
      ).toEqual({ kind: 'ok' });
    }
    const overCode = makeGuestIdentity(900 + round);
    expect(await h.call(previewInvite, null, { code: capCode })).toEqual({
      kind: 'full'
    });
    expect(
      await h.call(joinSession, null, {
        code: capCode,
        guestJoin: {
          guestId: overCode.guestId,
          token: overCode.token,
          joinOpId: overCode.joinOpId,
          targetSessionId: 'sess-cap'
        }
      })
    ).toEqual({ kind: 'full' });
    const rot = await h.call<{ kind: string; inviteCode: string }>(
      rotateInvite,
      'host-cap',
      { sessionId: 'sess-cap' }
    );
    capCode = rot.inviteCode;
    now += SHARED_LIMITS.rateLimitWindowMs + 1;
  }

  const overTotal = makeGuestIdentity(999);
  expect(await h.call(previewInvite, null, { code: capCode })).toEqual({
    kind: 'full'
  });
  expect(
    await h.call(joinSession, null, {
      code: capCode,
      guestJoin: {
        guestId: overTotal.guestId,
        token: overTotal.token,
        joinOpId: overTotal.joinOpId,
        targetSessionId: 'sess-cap'
      }
    })
  ).toEqual({ kind: 'full' });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-cap',
      guest: guestCredOf(overTotal, 'sess-cap'),
      cancelJoinOpId: overTotal.joinOpId
    })
  ).toEqual({ kind: 'left' });
  expect(
    h.store
      .rowsOf('sharedGuestCredentials')
      .filter((row) => row.sessionId === 'sess-cap')
  ).toHaveLength(65);
  expect((await joinCrew(h, 'account-crew', capCode)).kind).toBe('ok');

  for (let i = 0; i < 600; i += 1) {
    expect(await h.call(previewInvite, null, { code: '!' })).toEqual({
      kind: 'not-found'
    });
  }
  expect(await h.call(previewInvite, null, { code: capCode })).toMatchObject({
    kind: 'rate-limited'
  });
  expect(
    await h.call(previewInvite, 'account-crew-2', { code: capCode })
  ).toMatchObject({ kind: 'ok' });
});

it('refuses replaceGuest switch when ended source has unsynced ops and preserves source read access', async () => {
  const h = createHarness();
  const sA = await createBasicSession(h, 'host-src', 'sess-src-end');
  const sB = await createBasicSession(h, 'host-dst', 'sess-dst-end');
  const codeA = sA.snapshot.session.inviteCode;
  const codeB = sB.snapshot.session.inviteCode;

  const g1 = makeGuestIdentity(1101);
  const g2 = makeGuestIdentity(1102);
  expect(
    await h.call(joinSession, null, {
      code: codeA,
      guestJoin: {
        guestId: g1.guestId,
        token: g1.token,
        joinOpId: g1.joinOpId,
        targetSessionId: 'sess-src-end'
      }
    })
  ).toMatchObject({ kind: 'ok', sessionId: 'sess-src-end', rev: 0 });
  const g1Auth = guestCredOf(g1, 'sess-src-end');

  await h.call(applyOps, 'host-src', {
    sessionId: 'sess-src-end',
    membershipGen: 1,
    ops: [
      {
        opId: 'op-src-drop-1',
        op: {
          type: 'placeDrop',
          dropId: 'd-src-1',
          gearId: 'g-src-1',
          kind: 'pot',
          placedAt: T0 + 1000,
          position: { lat: -47.1234, lon: -128.6543, accuracyM: 6 },
          noPosition: null,
          label: 'Pot 1',
          bait: 'Chicken',
          depthFt: 45,
          notes: ''
        }
      }
    ]
  });

  await h.call(endSession, 'host-src', {
    sessionId: 'sess-src-end',
    opId: 'op-src-end',
    endedAt: T0 + 5000
  });

  const refused = await h.call(joinSession, null, {
    code: codeB,
    replaceSessionId: 'sess-src-end',
    guestJoin: {
      guestId: g2.guestId,
      token: g2.token,
      joinOpId: g2.joinOpId,
      targetSessionId: 'sess-dst-end',
      replaceGuest: g1Auth,
      replaceConfirmedRev: 1
    }
  });
  expect(refused).toEqual({ kind: 'source-ended' });

  expect(
    await h.call(watchHead, null, { sessionId: 'sess-src-end', guest: g1Auth })
  ).toMatchObject({ kind: 'ok', sessionId: 'sess-src-end', rev: 2 });
  const pulled = await h.call<{ kind: string; ops: { rev: number }[] }>(
    pullOps,
    null,
    {
      sessionId: 'sess-src-end',
      afterRev: 0,
      guest: g1Auth
    }
  );
  expect(pulled.kind).toBe('ok');
  expect(pulled.ops.map((item) => item.rev)).toEqual([1, 2]);
  expect(
    h.store
      .rowsOf('sharedMembers')
      .filter(
        (row) => row.sessionId === 'sess-dst-end' && row.userId === g2.guestId
      )
  ).toHaveLength(0);
});

it('isolates pre-revoked cancellation tombstones from guest admission caps and bumps memberRev on late member revocation', async () => {
  let now = T0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const h = createHarness();
  const created = await createBasicSession(h, 'host-tomb', 'sess-tomb');
  const code = created.snapshot.session.inviteCode;

  for (let i = 0; i < 20; i += 1) {
    const cancelGuest = makeGuestIdentity(1200 + i);
    expect(
      await h.call(leaveSession, null, {
        sessionId: 'sess-tomb',
        guest: guestCredOf(cancelGuest, 'sess-tomb'),
        cancelJoinOpId: cancelGuest.joinOpId
      })
    ).toEqual({ kind: 'left' });
  }
  const overWindow = makeGuestIdentity(1250);
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-tomb',
      guest: guestCredOf(overWindow, 'sess-tomb'),
      cancelJoinOpId: overWindow.joinOpId
    })
  ).toMatchObject({ kind: 'rate-limited' });

  now += SHARED_LIMITS.rateLimitWindowMs + 1;
  for (let i = 20; i < 32; i += 1) {
    const cancelGuest = makeGuestIdentity(1200 + i);
    expect(
      await h.call(leaveSession, null, {
        sessionId: 'sess-tomb',
        guest: guestCredOf(cancelGuest, 'sess-tomb'),
        cancelJoinOpId: cancelGuest.joinOpId
      })
    ).toEqual({ kind: 'left' });
  }

  expect(await h.call(previewInvite, null, { code })).toMatchObject({
    kind: 'ok',
    sessionId: 'sess-tomb'
  });
  const realGuest = makeGuestIdentity(1300);
  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: realGuest.guestId,
        token: realGuest.token,
        joinOpId: realGuest.joinOpId,
        targetSessionId: 'sess-tomb'
      }
    })
  ).toMatchObject({ kind: 'ok', sessionId: 'sess-tomb', alreadyMember: false });

  const credRow = h.store
    .rowsOf('sharedGuestCredentials')
    .find((row) => row.guestId === realGuest.guestId);
  expect(credRow).toBeDefined();
  if (credRow) {
    await h.store.db.patch('sharedGuestCredentials', credRow._id, {
      revokedAt: now,
      revokedReason: 'left'
    });
  }
  const beforeRev = Number(
    h.store
      .rowsOf('sharedSessions')
      .find((row) => row.sessionId === 'sess-tomb')?.memberRev ?? 0
  );
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-tomb',
      guest: guestCredOf(realGuest, 'sess-tomb')
    })
  ).toEqual({ kind: 'ok' });
  const afterRev = Number(
    h.store
      .rowsOf('sharedSessions')
      .find((row) => row.sessionId === 'sess-tomb')?.memberRev ?? 0
  );
  expect(afterRev).toBe(beforeRev + 1);
});

it('never settles a cancellation without persisting a tombstone and enforces a strict 128-row credential ceiling per session', async () => {
  let now = T0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const h = createHarness();
  const created = await createBasicSession(h, 'host-cap-r3', 'sess-cap-r3');
  let code = created.snapshot.session.inviteCode;

  let lastCancelled = makeGuestIdentity(2000);
  for (let i = 0; i < 64; i += 1) {
    if (i > 0 && i % 20 === 0) {
      now += SHARED_LIMITS.rateLimitWindowMs + 1;
    }
    const cancelGuest = makeGuestIdentity(2000 + i);
    lastCancelled = cancelGuest;
    expect(
      await h.call(leaveSession, null, {
        sessionId: 'sess-cap-r3',
        guest: guestCredOf(cancelGuest, 'sess-cap-r3'),
        cancelJoinOpId: cancelGuest.joinOpId
      })
    ).toEqual({ kind: 'left' });
  }

  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: lastCancelled.guestId,
        token: lastCancelled.token,
        joinOpId: lastCancelled.joinOpId,
        targetSessionId: 'sess-cap-r3'
      }
    })
  ).toEqual({ kind: 'left' });

  const guest65 = makeGuestIdentity(2100);
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-cap-r3',
      guest: guestCredOf(guest65, 'sess-cap-r3'),
      cancelJoinOpId: guest65.joinOpId
    })
  ).toEqual({
    kind: 'rate-limited',
    retryAfterMs: SHARED_LIMITS.rateLimitWindowMs
  });

  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: guest65.guestId,
        token: guest65.token,
        joinOpId: guest65.joinOpId,
        targetSessionId: 'sess-cap-r3'
      }
    })
  ).toMatchObject({
    kind: 'ok',
    sessionId: 'sess-cap-r3',
    alreadyMember: false
  });

  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-cap-r3',
      guest: guestCredOf(guest65, 'sess-cap-r3'),
      cancelJoinOpId: guest65.joinOpId
    })
  ).toEqual({ kind: 'ok' });
  expect(
    h.store
      .rowsOf('sharedMembers')
      .find(
        (row) =>
          row.sessionId === 'sess-cap-r3' && row.userId === guest65.guestId
      )?.status
  ).toBe('left');
  expect(
    h.store
      .rowsOf('sharedGuestCredentials')
      .find((row) => row.guestId === guest65.guestId)?.revokedAt
  ).toBeDefined();

  let admitSeed = 2200;
  for (let i = 1; i < 32; i += 1) {
    admitSeed += 1;
    const g = makeGuestIdentity(admitSeed);
    expect(
      await h.call(joinSession, null, {
        code,
        guestJoin: {
          guestId: g.guestId,
          token: g.token,
          joinOpId: g.joinOpId,
          targetSessionId: 'sess-cap-r3'
        }
      })
    ).toMatchObject({ kind: 'ok' });
    expect(
      await h.call(leaveSession, null, {
        sessionId: 'sess-cap-r3',
        guest: guestCredOf(g, 'sess-cap-r3')
      })
    ).toEqual({ kind: 'ok' });
  }
  const overCode = makeGuestIdentity(2400);
  expect(await h.call(previewInvite, null, { code })).toEqual({ kind: 'full' });
  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: overCode.guestId,
        token: overCode.token,
        joinOpId: overCode.joinOpId,
        targetSessionId: 'sess-cap-r3'
      }
    })
  ).toEqual({ kind: 'full' });

  const rotated = await h.call<{ kind: string; inviteCode: string }>(
    rotateInvite,
    'host-cap-r3',
    { sessionId: 'sess-cap-r3' }
  );
  code = rotated.inviteCode;
  now += SHARED_LIMITS.rateLimitWindowMs + 1;

  for (let i = 0; i < 32; i += 1) {
    admitSeed += 1;
    const g = makeGuestIdentity(admitSeed);
    expect(
      await h.call(joinSession, null, {
        code,
        guestJoin: {
          guestId: g.guestId,
          token: g.token,
          joinOpId: g.joinOpId,
          targetSessionId: 'sess-cap-r3'
        }
      })
    ).toMatchObject({ kind: 'ok' });
    expect(
      await h.call(leaveSession, null, {
        sessionId: 'sess-cap-r3',
        guest: guestCredOf(g, 'sess-cap-r3')
      })
    ).toEqual({ kind: 'ok' });
  }

  const rotatedAgain = await h.call<{ kind: string; inviteCode: string }>(
    rotateInvite,
    'host-cap-r3',
    { sessionId: 'sess-cap-r3' }
  );
  code = rotatedAgain.inviteCode;
  now += SHARED_LIMITS.rateLimitWindowMs + 1;

  const overCeiling = makeGuestIdentity(2500);
  expect(await h.call(previewInvite, null, { code })).toEqual({ kind: 'full' });
  expect(
    await h.call(joinSession, null, {
      code,
      guestJoin: {
        guestId: overCeiling.guestId,
        token: overCeiling.token,
        joinOpId: overCeiling.joinOpId,
        targetSessionId: 'sess-cap-r3'
      }
    })
  ).toEqual({ kind: 'full' });
  expect(
    await h.call(leaveSession, null, {
      sessionId: 'sess-cap-r3',
      guest: guestCredOf(overCeiling, 'sess-cap-r3'),
      cancelJoinOpId: overCeiling.joinOpId
    })
  ).toEqual({
    kind: 'rate-limited',
    retryAfterMs: SHARED_LIMITS.rateLimitWindowMs
  });
  expect(
    h.store
      .rowsOf('sharedGuestCredentials')
      .filter((row) => row.sessionId === 'sess-cap-r3')
  ).toHaveLength(128);
});
