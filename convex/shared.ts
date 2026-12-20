import {
  soakFields,
  validAlarm,
  validCorrection
} from '../src/lib/shared/soak';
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
import schema, {
  sharedInitialRosterItem,
  sharedOpValidator,
  tripDocument
} from './schema';
import {
  applySharedOp,
  dropRecordBytes,
  entityKeysOf,
  gearCodeKey,
  gearRecordBytes,
  INVITE_ALPHABET,
  isDropActive,
  isValidCatch,
  isValidClientId,
  isValidDepth,
  isValidId,
  isValidLocated,
  isValidRetrievalState,
  normalizeInviteCode,
  sameSharedOp,
  sanitizeDisplayName,
  SESSION_BASE_BYTES,
  SHARED_LIMITS,
  ZERO_FIELD_REVS,
  type SharedConfirmedState,
  type SharedDrop,
  type SharedGear,
  type SharedMove,
  type SharedOp,
  type SharedOpResult
} from './sharedReducer';

type DataModel = DataModelFromSchemaDefinition<typeof schema>;
type Reader = GenericQueryCtx<DataModel>;
type Writer = GenericMutationCtx<DataModel>;
type TripDocument = Infer<typeof tripDocument>;
type InitialRosterItem = Infer<typeof sharedInitialRosterItem>;
type WireOp = Infer<typeof sharedOpValidator>;

type SessionRow = DataModel['sharedSessions']['document'];
type MemberRow = DataModel['sharedMembers']['document'];
type GearRow = DataModel['sharedGear']['document'];
type DropRow = DataModel['sharedDrops']['document'];
type GuestCredRow = DataModel['sharedGuestCredentials']['document'];

const query: QueryBuilder<DataModel, 'public'> = queryGeneric;
const mutation: MutationBuilder<DataModel, 'public'> = mutationGeneric;

const UNAUTHENTICATED = { kind: 'unauthenticated' } as const;
const MAX_INVITE_ATTEMPTS = 16;
const GUEST_PREFIX = 'guest:';
const GUEST_ID_RE = /^guest:[0-9a-f]{32}$/;
const GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const GUEST_TOKEN_DOMAIN = 'krab-guest-v1\0';
const GUEST_MEMBERSHIP_GEN = 1;
const ANON_GLOBAL_FAIL_MAX = 600;
const ANON_PREFIX_FAIL_MAX = 20;
const ANON_SESSION_FAIL_MAX = 20;
const ANON_SESSION_TOTAL_MAX = 60;
const ANON_CANCEL_SESSION_MAX = 20;
const ANON_GUEST_OPS_MAX = 300;
const GUEST_CREDS_PER_CODE_MAX = 32;
const MAX_ADMITTED_GUEST_CREDS_PER_SESSION = 64;
const MAX_PRE_REVOKED_PER_SESSION = 64;
const MAX_GUEST_CREDS_PER_SESSION =
  MAX_ADMITTED_GUEST_CREDS_PER_SESSION + MAX_PRE_REVOKED_PER_SESSION;

const BASE64URL_LUT = (() => {
  const lut = new Int8Array(128).fill(-1);
  for (let i = 0; i < BASE64URL_ALPHABET.length; i += 1) {
    lut[BASE64URL_ALPHABET.charCodeAt(i)] = i;
  }
  return lut;
})();

const guestAuthValidator = v.object({
  memberId: v.string(),
  sessionId: v.string(),
  membershipGen: v.number(),
  token: v.string()
});

const guestJoinValidator = v.object({
  guestId: v.string(),
  token: v.string(),
  joinOpId: v.string(),
  targetSessionId: v.optional(v.string()),
  replaceGuest: v.optional(guestAuthValidator),
  replaceConfirmedRev: v.optional(v.number())
});

type GuestAuth = Infer<typeof guestAuthValidator>;
type GuestJoinArgs = Infer<typeof guestJoinValidator>;

const clerkIdentityState = async (
  ctx: Reader
): Promise<
  | { readonly kind: 'account'; readonly userId: string }
  | { readonly kind: 'anonymous' }
  | { readonly kind: 'invalid' }
> => {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return { kind: 'anonymous' as const };
  if (identity.subject.startsWith(GUEST_PREFIX)) {
    return { kind: 'invalid' as const };
  }
  return { kind: 'account' as const, userId: identity.subject };
};

const accountUserIdOf = async (ctx: Reader): Promise<string | null> => {
  const state = await clerkIdentityState(ctx);
  return state.kind === 'account' ? state.userId : null;
};

const isValidGuestId = (value: string): boolean => GUEST_ID_RE.test(value);

const hashGuestToken = async (token: string): Promise<string | null> => {
  if (!GUEST_TOKEN_RE.test(token)) return null;
  const payload = new Uint8Array(GUEST_TOKEN_DOMAIN.length + 32);
  for (let i = 0; i < GUEST_TOKEN_DOMAIN.length; i += 1) {
    payload[i] = GUEST_TOKEN_DOMAIN.charCodeAt(i);
  }
  let out = GUEST_TOKEN_DOMAIN.length;
  for (let i = 0; i < 40; i += 4) {
    const a = BASE64URL_LUT[token.charCodeAt(i)] ?? -1;
    const b = BASE64URL_LUT[token.charCodeAt(i + 1)] ?? -1;
    const c = BASE64URL_LUT[token.charCodeAt(i + 2)] ?? -1;
    const d = BASE64URL_LUT[token.charCodeAt(i + 3)] ?? -1;
    payload[out] = (a << 2) | (b >> 4);
    payload[out + 1] = ((b & 0x0f) << 4) | (c >> 2);
    payload[out + 2] = ((c & 0x03) << 6) | d;
    out += 3;
  }
  const a = BASE64URL_LUT[token.charCodeAt(40)] ?? -1;
  const b = BASE64URL_LUT[token.charCodeAt(41)] ?? -1;
  const c = BASE64URL_LUT[token.charCodeAt(42)] ?? -1;
  payload[out] = (a << 2) | (b >> 4);
  payload[out + 1] = ((b & 0x0f) << 4) | (c >> 2);
  const digest = await crypto.subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
};

const guestCredByHash = (ctx: Reader, tokenHash: string) =>
  ctx.db
    .query('sharedGuestCredentials')
    .withIndex('by_hash', (q) => q.eq('tokenHash', tokenHash))
    .unique();

const guestCredByJoinOp = (ctx: Reader, joinOpId: string) =>
  ctx.db
    .query('sharedGuestCredentials')
    .withIndex('by_join_op', (q) => q.eq('joinOpId', joinOpId))
    .unique();

const guestCredsBySession = (ctx: Reader, sessionId: string) =>
  ctx.db
    .query('sharedGuestCredentials')
    .withIndex('by_session', (q) => q.eq('sessionId', sessionId))
    .collect();

const guestCredsByGuestSession = (
  ctx: Reader,
  guestId: string,
  sessionId: string
) =>
  ctx.db
    .query('sharedGuestCredentials')
    .withIndex('by_guest_session', (q) =>
      q.eq('guestId', guestId).eq('sessionId', sessionId)
    )
    .collect();

const hasAnyMemberRow = async (ctx: Reader, userId: string): Promise<boolean> =>
  (
    await ctx.db
      .query('sharedMembers')
      .withIndex('by_user_status', (q) => q.eq('userId', userId))
      .take(1)
  ).length > 0;

const hasAnyGuestCred = async (
  ctx: Reader,
  guestId: string
): Promise<boolean> =>
  (
    await ctx.db
      .query('sharedGuestCredentials')
      .withIndex('by_guest_session', (q) => q.eq('guestId', guestId))
      .take(1)
  ).length > 0;

const anonLimitByKey = (ctx: Reader, key: string) =>
  ctx.db
    .query('sharedAnonLimits')
    .withIndex('by_key', (q) => q.eq('key', key))
    .unique();

type RateLimitBlocked = {
  readonly kind: 'rate-limited';
  readonly retryAfterMs: number;
};

const anonGlobalKey = 'anon:global';
const anonPrefixKey = (prefix: string) => `anon:prefix:${prefix}`;
const anonSessionFailKey = (sessionId: string, inviteCode: string) =>
  `anon:session:fail:${sessionId}:${inviteCode}`;
const anonSessionTotalKey = (sessionId: string, inviteCode: string) =>
  `anon:session:total:${sessionId}:${inviteCode}`;
const anonCancelKey = (sessionId: string) => `anon:cancel:${sessionId}`;
const anonOpsKey = (guestId: string) => `anon:ops:${guestId}`;

const maxBlocked = (
  a: RateLimitBlocked | null,
  b: RateLimitBlocked | null
): RateLimitBlocked | null => {
  if (!a) return b;
  if (!b) return a;
  return a.retryAfterMs >= b.retryAfterMs ? a : b;
};

const checkAnonBucket = async (
  ctx: Reader,
  key: string,
  max: number,
  now: number,
  incoming = 1
): Promise<RateLimitBlocked | null> => {
  const row = await anonLimitByKey(ctx, key);
  if (!row || now - row.windowStart >= SHARED_LIMITS.rateLimitWindowMs) {
    if (incoming > max) {
      return {
        kind: 'rate-limited' as const,
        retryAfterMs: SHARED_LIMITS.rateLimitWindowMs
      };
    }
    return null;
  }
  if (row.count + incoming > max) {
    return {
      kind: 'rate-limited' as const,
      retryAfterMs: Math.max(
        1,
        row.windowStart + SHARED_LIMITS.rateLimitWindowMs - now
      )
    };
  }
  return null;
};

const chargeAnonBucket = async (
  ctx: Writer,
  key: string,
  now: number,
  delta = 1
): Promise<void> => {
  const row = await anonLimitByKey(ctx, key);
  if (!row) {
    await ctx.db.insert('sharedAnonLimits', {
      key,
      windowStart: now,
      count: delta
    });
    return;
  }
  if (now - row.windowStart >= SHARED_LIMITS.rateLimitWindowMs) {
    await ctx.db.patch('sharedAnonLimits', row._id, {
      windowStart: now,
      count: delta
    });
    return;
  }
  await ctx.db.patch('sharedAnonLimits', row._id, {
    count: row.count + delta
  });
};

const checkAnonPreLookupLimits = async (
  ctx: Reader,
  rawCode: string,
  now: number
): Promise<RateLimitBlocked | null> => {
  const prefix = codePrefixOf(rawCode);
  const [globalBlocked, prefixBlocked] = await Promise.all([
    checkAnonBucket(ctx, anonGlobalKey, ANON_GLOBAL_FAIL_MAX, now),
    prefix !== null
      ? checkAnonBucket(ctx, anonPrefixKey(prefix), ANON_PREFIX_FAIL_MAX, now)
      : Promise.resolve(null)
  ]);
  return maxBlocked(globalBlocked, prefixBlocked);
};

const chargeAnonLookupFailure = async (
  ctx: Writer,
  rawCode: string,
  now: number
): Promise<void> => {
  await chargeAnonBucket(ctx, anonGlobalKey, now);
  const prefix = codePrefixOf(rawCode);
  if (prefix !== null) {
    await chargeAnonBucket(ctx, anonPrefixKey(prefix), now);
  }
};

const checkAnonSessionLimits = async (
  ctx: Reader,
  session: SessionRow,
  now: number,
  includeFailures: boolean
): Promise<RateLimitBlocked | null> => {
  const [totalBlocked, failBlocked] = await Promise.all([
    checkAnonBucket(
      ctx,
      anonSessionTotalKey(session.sessionId, session.inviteCode),
      ANON_SESSION_TOTAL_MAX,
      now
    ),
    includeFailures
      ? checkAnonBucket(
          ctx,
          anonSessionFailKey(session.sessionId, session.inviteCode),
          ANON_SESSION_FAIL_MAX,
          now
        )
      : Promise.resolve(null)
  ]);
  return maxBlocked(totalBlocked, failBlocked);
};

type GuestCredentialResolution =
  | {
      readonly kind: 'ok';
      readonly userId: string;
      readonly member: MemberRow;
      readonly cred: GuestCredRow;
    }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' };

const resolveGuestCredential = async (
  ctx: Reader,
  guest: GuestAuth,
  expectedSessionId?: string
): Promise<GuestCredentialResolution> => {
  if (
    expectedSessionId !== undefined &&
    guest.sessionId !== expectedSessionId
  ) {
    return UNAUTHENTICATED;
  }
  if (
    !isValidGuestId(guest.memberId) ||
    !isValidId(guest.sessionId) ||
    !Number.isInteger(guest.membershipGen) ||
    guest.membershipGen < 1
  ) {
    return UNAUTHENTICATED;
  }
  const tokenHash = await hashGuestToken(guest.token);
  if (tokenHash === null) return UNAUTHENTICATED;
  const cred = await guestCredByHash(ctx, tokenHash);
  if (
    !cred ||
    cred.guestId !== guest.memberId ||
    cred.sessionId !== guest.sessionId
  ) {
    return UNAUTHENTICATED;
  }
  if (cred.revokedAt !== undefined) {
    return cred.revokedReason === 'removed'
      ? { kind: 'removed' as const }
      : { kind: 'left' as const };
  }
  if (cred.membershipGen !== guest.membershipGen) return UNAUTHENTICATED;
  const member = await memberOf(ctx, cred.sessionId, cred.guestId);
  if (!member) return UNAUTHENTICATED;
  if (member.status === 'removed') return { kind: 'removed' as const };
  if (member.status === 'left') return { kind: 'left' as const };
  if (member.membershipGen !== cred.membershipGen) return UNAUTHENTICATED;
  return { kind: 'ok' as const, userId: cred.guestId, member, cred };
};

const resolveActiveGuestOptional = async (
  ctx: Reader,
  guest: GuestAuth | undefined
): Promise<{ readonly guestId: string; readonly sessionId: string } | null> => {
  if (!guest) return null;
  const resolved = await resolveGuestCredential(ctx, guest);
  if (resolved.kind !== 'ok') return null;
  return { guestId: resolved.userId, sessionId: resolved.member.sessionId };
};

type SessionPrincipalResolution =
  | {
      readonly kind: 'ok';
      readonly userId: string;
      readonly principalKind: 'account' | 'guest';
      readonly member: MemberRow;
    }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'left' };

const resolveSessionPrincipal = async (
  ctx: Reader,
  sessionId: string,
  guest: GuestAuth | undefined
): Promise<SessionPrincipalResolution> => {
  if (guest !== undefined) {
    const resolved = await resolveGuestCredential(ctx, guest, sessionId);
    if (resolved.kind !== 'ok') return resolved;
    return {
      kind: 'ok' as const,
      userId: resolved.userId,
      principalKind: 'guest' as const,
      member: resolved.member
    };
  }
  const userId = await accountUserIdOf(ctx);
  if (userId === null) return UNAUTHENTICATED;
  const member = await memberOf(ctx, sessionId, userId);
  if (!member) return { kind: 'not-found' as const };
  if (member.status === 'removed') return { kind: 'removed' as const };
  if (member.status === 'left') return { kind: 'left' as const };
  return {
    kind: 'ok' as const,
    userId,
    principalKind: 'account' as const,
    member
  };
};

const isGuestCredCapReached = async (
  ctx: Reader,
  session: SessionRow
): Promise<boolean> => {
  const creds = await guestCredsBySession(ctx, session.sessionId);
  if (creds.length >= MAX_GUEST_CREDS_PER_SESSION) return true;
  const admitted = creds.filter((cred) => !cred.preRevoked);
  if (admitted.length >= MAX_ADMITTED_GUEST_CREDS_PER_SESSION) return true;
  const activeCodeCount = admitted.filter(
    (cred) => cred.inviteCode === session.inviteCode
  ).length;
  return activeCodeCount >= GUEST_CREDS_PER_CODE_MAX;
};

const sessionById = (ctx: Reader, sessionId: string) =>
  ctx.db
    .query('sharedSessions')
    .withIndex('by_session', (q) => q.eq('sessionId', sessionId))
    .unique();

const sessionByInvite = (ctx: Reader, inviteCode: string) =>
  ctx.db
    .query('sharedSessions')
    .withIndex('by_invite', (q) => q.eq('inviteCode', inviteCode))
    .unique();

const memberOf = (ctx: Reader, sessionId: string, userId: string) =>
  ctx.db
    .query('sharedMembers')
    .withIndex('by_session_user', (q) =>
      q.eq('sessionId', sessionId).eq('userId', userId)
    )
    .unique();

const sessionMembers = (ctx: Reader, sessionId: string) =>
  ctx.db
    .query('sharedMembers')
    .withIndex('by_session', (q) => q.eq('sessionId', sessionId))
    .collect();

const activeUserMemberships = (ctx: Reader, userId: string) =>
  ctx.db
    .query('sharedMembers')
    .withIndex('by_user_status', (q) =>
      q.eq('userId', userId).eq('status', 'active')
    )
    .collect();

const gearById = (ctx: Reader, sessionId: string, gearId: string) =>
  ctx.db
    .query('sharedGear')
    .withIndex('by_session_gear', (q) =>
      q.eq('sessionId', sessionId).eq('gearId', gearId)
    )
    .unique();

const gearByCode = (ctx: Reader, sessionId: string, codeKey: string) =>
  ctx.db
    .query('sharedGear')
    .withIndex('by_session_code', (q) =>
      q.eq('sessionId', sessionId).eq('codeKey', codeKey)
    )
    .collect();

const dropById = (ctx: Reader, sessionId: string, dropId: string) =>
  ctx.db
    .query('sharedDrops')
    .withIndex('by_session_drop', (q) =>
      q.eq('sessionId', sessionId).eq('dropId', dropId)
    )
    .unique();

const dropsByGear = (ctx: Reader, sessionId: string, gearId: string) =>
  ctx.db
    .query('sharedDrops')
    .withIndex('by_session_gear_active', (q) =>
      q.eq('sessionId', sessionId).eq('gearId', gearId)
    )
    .collect();

const opById = (ctx: Reader, sessionId: string, opId: string) =>
  ctx.db
    .query('sharedOps')
    .withIndex('by_session_op', (q) =>
      q.eq('sessionId', sessionId).eq('opId', opId)
    )
    .unique();

const stripGear = (row: GearRow): SharedGear => {
  const {
    _id: _rowId,
    _creationTime: _created,
    sessionId: _sessionId,
    ...gear
  } = row;
  return gear;
};

const stripDrop = (row: DropRow): SharedDrop => {
  const {
    _id: _rowId,
    _creationTime: _created,
    sessionId: _sessionId,
    ...drop
  } = row;
  return drop;
};

const effectiveEndedAt = (session: SessionRow, now: number): number | null => {
  if (session.endedAt !== null) return session.endedAt;
  if (now - session.updatedAt >= SHARED_LIMITS.idleExpiryMs) {
    return session.updatedAt + SHARED_LIMITS.idleExpiryMs;
  }
  return null;
};

const isRetentionExpired = (endedAt: number | null, now: number): boolean =>
  endedAt !== null && now - endedAt > SHARED_LIMITS.endedRetentionMs;

const isSessionExpired = (session: SessionRow, now: number): boolean =>
  isRetentionExpired(effectiveEndedAt(session, now), now);

const persistIdleEnd = async (
  ctx: Writer,
  session: SessionRow,
  ended: number | null
) => {
  if (ended !== null && session.endedAt === null) {
    await ctx.db.patch('sharedSessions', session._id, { endedAt: ended });
  }
};

const nextInviteChars = (remaining: number): string => {
  const alphabetLen = INVITE_ALPHABET.length;
  const limit = 256 - (256 % alphabetLen);
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  let out = '';
  for (const byte of buf) {
    if (byte >= limit) continue;
    out += INVITE_ALPHABET.charAt(byte % alphabetLen);
    if (out.length === remaining) break;
  }
  return out;
};

const generateInviteCode = (): string => {
  let code = '';
  while (code.length < SHARED_LIMITS.inviteCodeLength) {
    code += nextInviteChars(SHARED_LIMITS.inviteCodeLength - code.length);
  }
  return code;
};

const uniqueInviteCode = async (
  ctx: Reader,
  avoid?: string
): Promise<string | null> => {
  for (let attempt = 0; attempt < MAX_INVITE_ATTEMPTS; attempt += 1) {
    const candidate = generateInviteCode();
    if (candidate === avoid) continue;
    const collision = await sessionByInvite(ctx, candidate);
    if (!collision) return candidate;
  }
  return null;
};

const codePrefixOf = (raw: string): string | null => {
  const cleaned = raw.replaceAll(/[\s-]+/g, '').toUpperCase();
  if (cleaned.length < 3) return null;
  const prefix = cleaned.slice(0, 3);
  for (let i = 0; i < prefix.length; i += 1) {
    if (!INVITE_ALPHABET.includes(prefix.charAt(i))) return null;
  }
  return prefix;
};

type RateLimitState = {
  readonly blocked: {
    readonly kind: 'rate-limited';
    readonly retryAfterMs: number;
  } | null;
  readonly recordFailure: () => Promise<void>;
};

const loadRateLimits = async (
  ctx: Writer,
  userId: string,
  rawCode: string,
  now: number
): Promise<RateLimitState> => {
  const cutoff = now - SHARED_LIMITS.rateLimitWindowMs;
  const prefix = codePrefixOf(rawCode);
  const [userRow, codeRow] = await Promise.all([
    ctx.db
      .query('sharedJoinLimits')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .unique(),
    prefix
      ? ctx.db
          .query('sharedCodeLimits')
          .withIndex('by_prefix', (q) => q.eq('codePrefix', prefix))
          .unique()
      : Promise.resolve(null)
  ]);
  const userAttempts = (userRow?.attempts ?? []).filter((at) => at > cutoff);
  const codeAttempts = (codeRow?.attempts ?? []).filter((at) => at > cutoff);

  let retryAfterMs: number | null = null;
  if (userAttempts.length >= SHARED_LIMITS.userRateLimitMax) {
    const oldest = userAttempts[0] ?? now;
    retryAfterMs = Math.max(1, oldest + SHARED_LIMITS.rateLimitWindowMs - now);
  }
  if (prefix && codeAttempts.length >= SHARED_LIMITS.codePrefixRateLimitMax) {
    const oldest = codeAttempts[0] ?? now;
    const codeRetry = Math.max(
      1,
      oldest + SHARED_LIMITS.rateLimitWindowMs - now
    );
    retryAfterMs =
      retryAfterMs === null ? codeRetry : Math.max(retryAfterMs, codeRetry);
  }

  const recordFailure = async () => {
    const nextUser = [...userAttempts, now];
    if (userRow) {
      await ctx.db.patch('sharedJoinLimits', userRow._id, {
        attempts: nextUser
      });
    } else {
      await ctx.db.insert('sharedJoinLimits', { userId, attempts: nextUser });
    }
    if (!prefix) return;
    const nextCode = [...codeAttempts, now];
    if (codeRow) {
      await ctx.db.patch('sharedCodeLimits', codeRow._id, {
        attempts: nextCode
      });
    } else {
      await ctx.db.insert('sharedCodeLimits', {
        codePrefix: prefix,
        attempts: nextCode
      });
    }
  };

  return {
    blocked:
      retryAfterMs !== null ? { kind: 'rate-limited', retryAfterMs } : null,
    recordFailure
  };
};

const nextCrewDisplayName = (members: readonly MemberRow[]): string => {
  const taken = new Set(
    members
      .filter((member) => member.status === 'active')
      .map((member) => member.displayName.toLowerCase())
  );
  for (let slot = 2; slot <= SHARED_LIMITS.maxMembers; slot += 1) {
    const candidate = `Crew ${String(slot)}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `Crew ${String(taken.size + 1)}`;
};

const buildSnapshotPage = async (
  ctx: Reader,
  session: SessionRow,
  member: MemberRow,
  now: number,
  cursor: string | undefined,
  limit: number | undefined
) => {
  const pageSize = Math.min(
    SHARED_LIMITS.maxSnapshotLimit,
    Math.max(1, Math.floor(limit ?? SHARED_LIMITS.maxSnapshotLimit))
  );
  const rows = await ctx.db
    .query('sharedDrops')
    .withIndex('by_session_drop', (q) =>
      cursor === undefined
        ? q.eq('sessionId', session.sessionId)
        : q.eq('sessionId', session.sessionId).gt('dropId', cursor)
    )
    .take(pageSize + 1);
  const page = rows.slice(0, pageSize);
  const hasMore = rows.length > pageSize;
  const nextCursor = hasMore ? (page.at(-1)?.dropId ?? null) : null;
  const gearRows =
    cursor === undefined
      ? await ctx.db
          .query('sharedGear')
          .withIndex('by_session', (q) => q.eq('sessionId', session.sessionId))
          .collect()
      : [];
  return {
    kind: 'ok' as const,
    session: {
      sessionId: session.sessionId,
      hostUserId: session.hostUserId,
      startedAt: session.startedAt,
      endedAt: effectiveEndedAt(session, now),
      rev: session.rev,
      memberRev: session.memberRev,
      rosterRev: session.rosterRev,
      inviteCode: session.inviteCode,
      inviteExpiresAt: session.inviteExpiresAt,
      nextPot: session.nextPot,
      nextNet: session.nextNet,
      approxBytes: session.approxBytes,
      role: member.role,
      membershipGen: member.membershipGen,
      displayName: member.displayName
    },
    gear: gearRows.map(stripGear),
    drops: page.map(stripDrop),
    nextCursor,
    hasMore
  };
};

type InitialPrepared = {
  readonly startedAt: number;
  readonly nextPot: number;
  readonly nextNet: number;
  readonly gear: readonly SharedGear[];
  readonly drops: readonly SharedDrop[];
  readonly approxBytes: number;
};

const convertInitialMoves = (
  dropId: string,
  moves: TripDocument['drops'][number]['moves']
): SharedMove[] | null => {
  if (!moves || moves.length === 0) return [];
  if (moves.length > SHARED_LIMITS.maxMoves) return null;
  const out: SharedMove[] = [];
  for (let i = 0; i < moves.length; i += 1) {
    const move = moves.at(i);
    if (!move) continue;
    if (
      !Number.isFinite(move.placedAt) ||
      (move.alarm !== undefined && !validAlarm(move.alarm)) ||
      (move.correction !== undefined && !validCorrection(move.correction)) ||
      !isValidLocated(move.position, move.noPosition) ||
      (move.bait !== undefined &&
        move.bait.length > SHARED_LIMITS.maxBaitChars) ||
      (move.depthFt !== undefined && !isValidDepth(move.depthFt))
    ) {
      return null;
    }
    out.push({
      moveId: `${dropId.slice(0, 96)}:m:${String(i)}`,
      ...soakFields(move),
      placedAt: move.placedAt,
      position: move.position,
      noPosition: move.noPosition,
      ...(move.bait !== undefined ? { bait: move.bait.trim() } : {}),
      ...(move.depthFt !== undefined ? { depthFt: move.depthFt } : {})
    });
  }
  return out;
};

const prepareInitialGear = (
  initialTrip: TripDocument | undefined,
  initialRoster: readonly InitialRosterItem[] | undefined,
  userId: string
): {
  readonly gear: Map<string, SharedGear>;
  readonly codeToGearId: Map<string, string>;
  readonly nextPot: number;
  readonly nextNet: number;
} | null => {
  const gear = new Map<string, SharedGear>();
  const codeToGearId = new Map<string, string>();
  let nextPot = Math.max(1, Math.floor(initialTrip?.next.pot ?? 1));
  let nextNet = Math.max(1, Math.floor(initialTrip?.next.net ?? 1));

  for (const item of initialTrip?.gear ?? []) {
    if (!isValidClientId(item.id) || gear.has(item.id)) return null;
    if (!Number.isInteger(item.number) || item.number < 1) return null;
    const code = item.code?.trim();
    if (item.code !== undefined) {
      if (!code || item.code.length > SHARED_LIMITS.maxCodeChars) return null;
    }
    const codeKey = code ? gearCodeKey(code) : undefined;
    if (codeKey && codeToGearId.has(codeKey)) return null;
    if (item.kind === 'pot') nextPot = Math.max(nextPot, item.number + 1);
    else nextNet = Math.max(nextNet, item.number + 1);
    const record: SharedGear = {
      gearId: item.id,
      ...(code && codeKey ? { code, codeKey } : {}),
      kind: item.kind,
      number: item.number,
      inRoster: false,
      deleted: false,
      kindRev: 0,
      rev: 0,
      updatedBy: userId
    };
    gear.set(item.id, record);
    if (codeKey) codeToGearId.set(codeKey, item.id);
  }

  for (const item of initialRoster ?? []) {
    const code = item.code.trim();
    if (
      !isValidClientId(item.gearId) ||
      code.length === 0 ||
      item.code.length > SHARED_LIMITS.maxCodeChars
    ) {
      return null;
    }
    const codeKey = gearCodeKey(code);
    const existingId = codeToGearId.get(codeKey);
    if (existingId) {
      const existing = gear.get(existingId);
      if (existing) {
        gear.set(existingId, { ...existing, inRoster: true });
      }
      continue;
    }
    if (gear.has(item.gearId)) return null;
    gear.set(item.gearId, {
      gearId: item.gearId,
      code,
      codeKey,
      kind: item.kind,
      number: 0,
      inRoster: true,
      deleted: false,
      kindRev: 0,
      rev: 0,
      updatedBy: userId
    });
    codeToGearId.set(codeKey, item.gearId);
  }

  if (gear.size > SHARED_LIMITS.maxGear) return null;
  return { gear, codeToGearId, nextPot, nextNet };
};

const prepareInitialState = (
  initialTrip: TripDocument | undefined,
  initialRoster: readonly InitialRosterItem[] | undefined,
  userId: string,
  opId: string,
  now: number
): InitialPrepared | null => {
  if (initialTrip) {
    if (
      !Number.isFinite(initialTrip.startedAt) ||
      initialTrip.endedAt !== null
    ) {
      return null;
    }
    if (initialTrip.drops.length > SHARED_LIMITS.maxDrops) return null;
  }
  const gearPrep = prepareInitialGear(initialTrip, initialRoster, userId);
  if (!gearPrep) return null;

  const drops: SharedDrop[] = [];
  const seenDropIds = new Set<string>();
  const activeGears = new Set<string>();
  const activeCodes = new Set<string>();

  for (const item of initialTrip?.drops ?? []) {
    if (!isValidClientId(item.id) || seenDropIds.has(item.id)) return null;
    seenDropIds.add(item.id);
    const gear = gearPrep.gear.get(item.gearId);
    if (!gear) return null;
    if (
      (item.alarm !== undefined && !validAlarm(item.alarm)) ||
      (item.correction !== undefined && !validCorrection(item.correction)) ||
      !isValidLocated(item.position, item.noPosition) ||
      !isValidDepth(item.depthFt) ||
      item.label.length > SHARED_LIMITS.maxLabelChars ||
      item.bait.length > SHARED_LIMITS.maxBaitChars ||
      item.notes.length > SHARED_LIMITS.maxNotesChars ||
      !isValidCatch(item.catch) ||
      !isValidRetrievalState(item)
    ) {
      return null;
    }
    const moves = convertInitialMoves(item.id, item.moves);
    if (moves === null) return null;
    const active = isDropActive({
      deleted: false,
      liftedAt: item.liftedAt,
      collectedAt: item.collectedAt
    });
    if (active) {
      if (activeGears.has(gear.gearId)) return null;
      if (gear.codeKey && activeCodes.has(gear.codeKey)) return null;
      activeGears.add(gear.gearId);
      if (gear.codeKey) activeCodes.add(gear.codeKey);
    }
    drops.push({
      dropId: item.id,
      gearId: item.gearId,
      ...soakFields(item),
      placedAt: item.placedAt,
      position: item.position,
      noPosition: item.noPosition,
      label: item.label.trim(),
      bait: item.bait.trim(),
      depthFt: item.depthFt,
      notes: item.notes.trim(),
      ...(item.liftId !== undefined ? { liftId: item.liftId } : {}),
      ...(item.liftedAt !== undefined ? { liftedAt: item.liftedAt } : {}),
      collectedAt: item.collectedAt,
      catch: item.catch,
      ...(item.undoneLiftIds && item.undoneLiftIds.length > 0
        ? { undoneLiftIds: [...item.undoneLiftIds] }
        : {}),
      ...(moves.length > 0 ? { moves } : {}),
      deleted: false,
      active,
      fieldRevs: ZERO_FIELD_REVS,
      rev: 0,
      createdBy: userId,
      createdOpId: opId,
      createdRev: 0,
      updatedBy: userId
    });
  }

  const gearList = [...gearPrep.gear.values()];
  let approxBytes = SESSION_BASE_BYTES;
  for (const item of gearList) approxBytes += gearRecordBytes(item);
  for (const item of drops) approxBytes += dropRecordBytes(item);
  if (approxBytes > SHARED_LIMITS.maxSessionBytes) return null;

  return {
    startedAt: initialTrip?.startedAt ?? now,
    nextPot: gearPrep.nextPot,
    nextNet: gearPrep.nextNet,
    gear: gearList,
    drops,
    approxBytes
  };
};

type LiveSessionCounters = {
  rev: number;
  rosterRev: number;
  nextPot: number;
  nextNet: number;
  endedAt: number | null;
  dropCount: number;
  totalDrops: number;
  totalGear: number;
  approxBytes: number;
  latestOp: SessionRow['latestOp'];
};

type ScopedRows = {
  readonly gearById: Map<string, GearRow>;
  readonly dropById: Map<string, DropRow>;
  readonly state: SharedConfirmedState;
};

const collectGearAndDrops = async (
  ctx: Reader,
  sessionId: string,
  initialGearIds: readonly string[],
  initialCodeKeys: readonly string[],
  gearRows: Map<string, GearRow>,
  dropRows: Map<string, DropRow>
) => {
  const seenCodeKeys = new Set<string>();
  const pendingCodeKeys = new Set(initialCodeKeys);
  const gearIds = new Set(initialGearIds);

  for (const gearId of [...gearIds]) {
    const row = await gearById(ctx, sessionId, gearId);
    if (!row) continue;
    gearRows.set(row.gearId, row);
    if (!row.deleted && row.codeKey) pendingCodeKeys.add(row.codeKey);
  }
  for (const codeKey of pendingCodeKeys) {
    if (seenCodeKeys.has(codeKey)) continue;
    seenCodeKeys.add(codeKey);
    const matching = await gearByCode(ctx, sessionId, codeKey);
    for (const row of matching) {
      gearRows.set(row.gearId, row);
      gearIds.add(row.gearId);
    }
  }
  for (const gearId of gearIds) {
    const drops = await dropsByGear(ctx, sessionId, gearId);
    for (const drop of drops) dropRows.set(drop.dropId, drop);
  }
};

const loadScopedRows = async (
  ctx: Reader,
  session: SessionRow,
  counters: LiveSessionCounters,
  op: SharedOp
): Promise<ScopedRows> => {
  const gearRows = new Map<string, GearRow>();
  const dropRows = new Map<string, DropRow>();
  const sessionId = session.sessionId;

  if (op.type === 'placeDrop') {
    const existingDrop = await dropById(ctx, sessionId, op.dropId);
    if (existingDrop) dropRows.set(existingDrop.dropId, existingDrop);
    const code = op.code?.trim();
    await collectGearAndDrops(
      ctx,
      sessionId,
      [op.gearId],
      code ? [gearCodeKey(code)] : [],
      gearRows,
      dropRows
    );
  } else if (
    op.type === 'editDrop' ||
    op.type === 'collectDrop' ||
    op.type === 'bringAboard' ||
    op.type === 'adjustSoak' ||
    op.type === 'moveDrop' ||
    op.type === 'deleteDrop' ||
    op.type === 'undoDrop' ||
    op.type === 'undoMove'
  ) {
    const drop = await dropById(ctx, sessionId, op.dropId);
    if (drop) {
      dropRows.set(drop.dropId, drop);
      const gear = await gearById(ctx, sessionId, drop.gearId);
      if (gear) gearRows.set(gear.gearId, gear);
    }
  } else if (
    op.type === 'changeKind' ||
    op.type === 'restoreDrop' ||
    op.type === 'undoRetrieval'
  ) {
    const drop = await dropById(ctx, sessionId, op.dropId);
    if (drop) {
      dropRows.set(drop.dropId, drop);
      await collectGearAndDrops(
        ctx,
        sessionId,
        [drop.gearId],
        [],
        gearRows,
        dropRows
      );
    }
  } else if (op.type === 'reassignDrop') {
    const drop = await dropById(ctx, sessionId, op.dropId);
    const gearIds: string[] = [];
    if (drop) {
      dropRows.set(drop.dropId, drop);
      gearIds.push(drop.gearId);
    }
    if (op.swapDropId) {
      const swap = await dropById(ctx, sessionId, op.swapDropId);
      if (swap) {
        dropRows.set(swap.dropId, swap);
        gearIds.push(swap.gearId);
      }
    }
    if (op.newGearId) gearIds.push(op.newGearId);
    const targetCode = op.targetCode.trim();
    await collectGearAndDrops(
      ctx,
      sessionId,
      gearIds,
      targetCode ? [gearCodeKey(targetCode)] : [],
      gearRows,
      dropRows
    );
  } else if (op.type === 'upsertRosterGear' || op.type === 'renameRosterGear') {
    const code = op.code.trim();
    await collectGearAndDrops(
      ctx,
      sessionId,
      [op.gearId],
      code ? [gearCodeKey(code)] : [],
      gearRows,
      dropRows
    );
  } else if (op.type === 'removeRosterGear') {
    await collectGearAndDrops(
      ctx,
      sessionId,
      [op.gearId],
      [],
      gearRows,
      dropRows
    );
  }

  const gear: Record<string, SharedGear | undefined> = {};
  for (const [id, row] of gearRows) gear[id] = stripGear(row);
  const drops: Record<string, SharedDrop | undefined> = {};
  for (const [id, row] of dropRows) drops[id] = stripDrop(row);

  const state: SharedConfirmedState = {
    sessionId,
    hostUserId: session.hostUserId,
    startedAt: session.startedAt,
    endedAt: counters.endedAt,
    rev: counters.rev,
    rosterRev: counters.rosterRev,
    nextPot: counters.nextPot,
    nextNet: counters.nextNet,
    dropCount: counters.dropCount,
    totalDrops: counters.totalDrops,
    totalGear: counters.totalGear,
    approxBytes: counters.approxBytes,
    gear,
    drops
  };
  return { gearById: gearRows, dropById: dropRows, state };
};

const writeUpserts = async (
  ctx: Writer,
  sessionId: string,
  scoped: ScopedRows,
  gearUpserts: readonly SharedGear[],
  dropUpserts: readonly SharedDrop[]
) => {
  for (const gear of gearUpserts) {
    const existing = scoped.gearById.get(gear.gearId);
    const doc = { sessionId, ...gear };
    if (existing) await ctx.db.replace('sharedGear', existing._id, doc);
    else await ctx.db.insert('sharedGear', doc);
  }
  for (const drop of dropUpserts) {
    const existing = scoped.dropById.get(drop.dropId);
    const doc = { sessionId, ...drop };
    if (existing) await ctx.db.replace('sharedDrops', existing._id, doc);
    else await ctx.db.insert('sharedDrops', doc);
  }
};

const liveOtherMemberships = async (
  ctx: Writer,
  userId: string,
  now: number,
  excludeSessionId?: string
): Promise<{ member: MemberRow; session: SessionRow }[]> => {
  const memberships = await activeUserMemberships(ctx, userId);
  const live: { member: MemberRow; session: SessionRow }[] = [];
  for (const member of memberships) {
    if (member.sessionId === excludeSessionId) continue;
    const session = await sessionById(ctx, member.sessionId);
    if (!session) continue;
    const ended = effectiveEndedAt(session, now);
    if (ended !== null) {
      await persistIdleEnd(ctx, session, ended);
      continue;
    }
    live.push({ member, session });
  }
  return live;
};

export const createSession = mutation({
  args: {
    opId: v.string(),
    sessionId: v.string(),
    initialTrip: v.optional(tripDocument),
    initialRoster: v.optional(v.array(sharedInitialRosterItem)),
    displayName: v.optional(v.string())
  },
  handler: async (ctx, args) => {
    const userId = await accountUserIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    if (!isValidId(args.opId) || !isValidId(args.sessionId)) {
      return { kind: 'invalid' as const, reason: 'invalid-id' };
    }
    const now = Date.now();
    const existing = await sessionById(ctx, args.sessionId);
    if (existing) {
      if (existing.createOpId === args.opId && existing.hostUserId === userId) {
        const host = await memberOf(ctx, args.sessionId, userId);
        if (!host || isSessionExpired(existing, now)) {
          return { kind: 'not-found' as const };
        }
        const snapshot = await buildSnapshotPage(
          ctx,
          existing,
          host,
          now,
          undefined,
          undefined
        );
        return { kind: 'ok' as const, snapshot };
      }
      return {
        kind: 'invalid' as const,
        reason:
          existing.createOpId === args.opId ? 'op-id-reuse' : 'session-exists'
      };
    }

    const displayName =
      args.displayName !== undefined
        ? sanitizeDisplayName(args.displayName)
        : 'Host';
    if (displayName === null) {
      return { kind: 'invalid' as const, reason: 'display-name' };
    }

    const otherLive = await liveOtherMemberships(ctx, userId, now);
    const activeOther = otherLive.at(0);
    if (activeOther) {
      return {
        kind: 'already-in-session' as const,
        sessionId: activeOther.session.sessionId
      };
    }

    const prepared = prepareInitialState(
      args.initialTrip,
      args.initialRoster,
      userId,
      args.opId,
      now
    );
    if (!prepared) {
      return { kind: 'invalid' as const, reason: 'invalid-initial-state' };
    }

    const inviteCode = await uniqueInviteCode(ctx);
    if (inviteCode === null) {
      return { kind: 'invalid' as const, reason: 'invite-collision' };
    }

    const rosterRev = (args.initialRoster?.length ?? 0) > 0 ? 1 : 0;
    const sessionDoc = {
      sessionId: args.sessionId,
      createOpId: args.opId,
      hostUserId: userId,
      startedAt: prepared.startedAt,
      endedAt: null,
      rev: 0,
      memberRev: 1,
      rosterRev,
      inviteCode,
      inviteExpiresAt: now + SHARED_LIMITS.inviteTtlMs,
      nextPot: prepared.nextPot,
      nextNet: prepared.nextNet,
      dropCount: prepared.drops.length,
      totalDrops: prepared.drops.length,
      totalGear: prepared.gear.length,
      approxBytes: prepared.approxBytes,
      updatedAt: now
    };
    const sessionRowId = await ctx.db.insert('sharedSessions', sessionDoc);
    const hostDoc = {
      sessionId: args.sessionId,
      userId,
      displayName,
      role: 'host' as const,
      status: 'active' as const,
      membershipGen: 1,
      principalKind: 'account' as const,
      joinedAt: now
    };
    const hostRowId = await ctx.db.insert('sharedMembers', hostDoc);
    for (const gear of prepared.gear) {
      await ctx.db.insert('sharedGear', {
        sessionId: args.sessionId,
        ...gear
      });
    }
    for (const drop of prepared.drops) {
      await ctx.db.insert('sharedDrops', {
        sessionId: args.sessionId,
        ...drop
      });
    }

    const insertedSession: SessionRow = {
      ...sessionDoc,
      _id: sessionRowId,
      _creationTime: now
    };
    const insertedHost: MemberRow = {
      ...hostDoc,
      _id: hostRowId,
      _creationTime: now
    };
    const snapshot = await buildSnapshotPage(
      ctx,
      insertedSession,
      insertedHost,
      now,
      undefined,
      undefined
    );
    return { kind: 'ok' as const, snapshot };
  }
});

const previewInviteAccount = async (
  ctx: Writer,
  userId: string,
  code: string,
  now: number
) => {
  const limits = await loadRateLimits(ctx, userId, code, now);
  if (limits.blocked) return limits.blocked;

  const normalized = normalizeInviteCode(code);
  if (normalized === null) {
    await limits.recordFailure();
    return { kind: 'not-found' as const };
  }
  const session = await sessionByInvite(ctx, normalized);
  if (!session) {
    await limits.recordFailure();
    return { kind: 'not-found' as const };
  }
  const member = await memberOf(ctx, session.sessionId, userId);
  if (member?.status === 'removed') {
    return { kind: 'removed' as const };
  }
  const ended = effectiveEndedAt(session, now);
  if (ended !== null) {
    await persistIdleEnd(ctx, session, ended);
    return { kind: 'ended' as const };
  }
  const members = await sessionMembers(ctx, session.sessionId);
  const memberCount = members.filter((item) => item.status === 'active').length;
  if (member?.status === 'active') {
    return {
      kind: 'ok' as const,
      sessionId: session.sessionId,
      memberCount,
      dropCount: session.dropCount,
      alreadyMember: true
    };
  }
  if (now > session.inviteExpiresAt) {
    return { kind: 'expired' as const };
  }
  if (memberCount >= SHARED_LIMITS.maxMembers) {
    return { kind: 'full' as const };
  }
  return {
    kind: 'ok' as const,
    sessionId: session.sessionId,
    memberCount,
    dropCount: session.dropCount,
    alreadyMember: false
  };
};

const previewInviteAnon = async (
  ctx: Writer,
  code: string,
  guest: GuestAuth | undefined,
  now: number
) => {
  const preBlocked = await checkAnonPreLookupLimits(ctx, code, now);
  if (preBlocked) return preBlocked;

  const normalized = normalizeInviteCode(code);
  if (normalized === null) {
    await chargeAnonLookupFailure(ctx, code, now);
    return { kind: 'not-found' as const };
  }
  const session = await sessionByInvite(ctx, normalized);
  if (!session) {
    await chargeAnonLookupFailure(ctx, code, now);
    return { kind: 'not-found' as const };
  }
  const ended = effectiveEndedAt(session, now);
  if (ended !== null) {
    await persistIdleEnd(ctx, session, ended);
    await chargeAnonLookupFailure(ctx, code, now);
    return { kind: 'not-found' as const };
  }
  const activeGuest = await resolveActiveGuestOptional(ctx, guest);
  const alreadyMember = activeGuest?.sessionId === session.sessionId;
  if (!alreadyMember && now > session.inviteExpiresAt) {
    await chargeAnonLookupFailure(ctx, code, now);
    return { kind: 'not-found' as const };
  }
  const sessionBlocked = await checkAnonSessionLimits(ctx, session, now, false);
  if (sessionBlocked) return sessionBlocked;
  await chargeAnonBucket(
    ctx,
    anonSessionTotalKey(session.sessionId, session.inviteCode),
    now
  );

  const members = await sessionMembers(ctx, session.sessionId);
  const memberCount = members.filter((item) => item.status === 'active').length;
  if (alreadyMember) {
    return {
      kind: 'ok' as const,
      sessionId: session.sessionId,
      memberCount,
      dropCount: session.dropCount,
      alreadyMember: true
    };
  }
  if (
    memberCount >= SHARED_LIMITS.maxMembers ||
    (await isGuestCredCapReached(ctx, session))
  ) {
    return { kind: 'full' as const };
  }
  return {
    kind: 'ok' as const,
    sessionId: session.sessionId,
    memberCount,
    dropCount: session.dropCount,
    alreadyMember: false
  };
};

export const previewInvite = mutation({
  args: {
    code: v.string(),
    guest: v.optional(guestAuthValidator)
  },
  handler: async (ctx, { code, guest }) => {
    const now = Date.now();
    if (guest !== undefined) {
      return previewInviteAnon(ctx, code, guest, now);
    }
    const auth = await clerkIdentityState(ctx);
    if (auth.kind === 'invalid') return UNAUTHENTICATED;
    if (auth.kind === 'account') {
      return previewInviteAccount(ctx, auth.userId, code, now);
    }
    return previewInviteAnon(ctx, code, undefined, now);
  }
});

const replayGuestJoin = async (
  ctx: Reader,
  existing: GuestCredRow,
  guestJoin: GuestJoinArgs,
  tokenHash: string
) => {
  if (
    existing.guestId !== guestJoin.guestId ||
    existing.tokenHash !== tokenHash ||
    (guestJoin.targetSessionId !== undefined &&
      existing.sessionId !== guestJoin.targetSessionId)
  ) {
    return { kind: 'invalid' as const, reason: 'join-op-mismatch' };
  }
  if (existing.revokedAt !== undefined) {
    return existing.revokedReason === 'removed'
      ? { kind: 'removed' as const }
      : { kind: 'left' as const };
  }
  const [member, session] = await Promise.all([
    memberOf(ctx, existing.sessionId, existing.guestId),
    sessionById(ctx, existing.sessionId)
  ]);
  if (member?.status === 'removed') return { kind: 'removed' as const };
  if (member?.status === 'left') return { kind: 'left' as const };
  if (!member || !session || isSessionExpired(session, Date.now())) {
    return { kind: 'not-found' as const };
  }
  return {
    kind: 'ok' as const,
    sessionId: existing.sessionId,
    membershipGen: existing.membershipGen,
    role: member.role,
    rev: session.rev,
    alreadyMember: true
  };
};

type ValidatedReplaceGuest =
  | {
      readonly kind: 'ok';
      readonly oldCred: GuestCredRow;
      readonly oldMember: MemberRow | null;
      readonly oldSession: SessionRow | null;
    }
  | { readonly kind: 'source-ended' }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'invalid'; readonly reason: string };

const validateReplaceGuest = async (
  ctx: Reader,
  replaceGuest: GuestAuth,
  replaceSessionId: string | undefined,
  targetSessionId: string,
  replaceConfirmedRev: number | undefined,
  now: number
): Promise<ValidatedReplaceGuest> => {
  if (
    replaceSessionId !== undefined &&
    replaceSessionId !== replaceGuest.sessionId
  ) {
    return { kind: 'invalid' as const, reason: 'replace-mismatch' };
  }
  if (
    replaceConfirmedRev !== undefined &&
    (!Number.isInteger(replaceConfirmedRev) || replaceConfirmedRev < 0)
  ) {
    return { kind: 'invalid' as const, reason: 'replace-rev' };
  }
  if (
    !isValidGuestId(replaceGuest.memberId) ||
    !isValidId(replaceGuest.sessionId) ||
    !Number.isInteger(replaceGuest.membershipGen) ||
    replaceGuest.membershipGen < 1
  ) {
    return UNAUTHENTICATED;
  }
  const oldHash = await hashGuestToken(replaceGuest.token);
  if (oldHash === null) return UNAUTHENTICATED;
  const oldCred = await guestCredByHash(ctx, oldHash);
  if (
    !oldCred ||
    oldCred.guestId !== replaceGuest.memberId ||
    oldCred.sessionId !== replaceGuest.sessionId ||
    oldCred.membershipGen !== replaceGuest.membershipGen
  ) {
    return UNAUTHENTICATED;
  }
  const [oldMember, oldSession] = await Promise.all([
    memberOf(ctx, oldCred.sessionId, oldCred.guestId),
    sessionById(ctx, oldCred.sessionId)
  ]);
  if (
    replaceGuest.sessionId === targetSessionId &&
    oldMember?.status === 'active' &&
    oldCred.revokedAt === undefined
  ) {
    return { kind: 'invalid' as const, reason: 'same-session' };
  }
  const oldEnded = oldSession ? effectiveEndedAt(oldSession, now) : null;
  if (
    oldSession &&
    oldEnded !== null &&
    !isRetentionExpired(oldEnded, now) &&
    oldMember?.status === 'active' &&
    oldCred.revokedAt === undefined &&
    (replaceConfirmedRev === undefined || replaceConfirmedRev < oldSession.rev)
  ) {
    return { kind: 'source-ended' as const };
  }
  return { kind: 'ok' as const, oldCred, oldMember, oldSession };
};

const applyReplaceGuest = async (
  ctx: Writer,
  oldCred: GuestCredRow,
  oldMember: MemberRow | null,
  oldSession: SessionRow | null,
  now: number
): Promise<void> => {
  if (oldMember?.status === 'active') {
    await ctx.db.patch('sharedMembers', oldMember._id, {
      status: 'left',
      leftAt: now
    });
    if (oldCred.revokedAt === undefined) {
      await ctx.db.patch('sharedGuestCredentials', oldCred._id, {
        revokedAt: now,
        revokedReason: 'left'
      });
    }
    if (oldSession) {
      const oldEnded = effectiveEndedAt(oldSession, now);
      await ctx.db.patch('sharedSessions', oldSession._id, {
        memberRev: oldSession.memberRev + 1,
        ...(oldEnded === null ? { updatedAt: now } : { endedAt: oldEnded })
      });
    }
    return;
  }
  if (oldCred.revokedAt === undefined) {
    await ctx.db.patch('sharedGuestCredentials', oldCred._id, {
      revokedAt: now,
      revokedReason: oldMember?.status === 'removed' ? 'removed' : 'left'
    });
  }
};

const joinSessionGuest = async (
  ctx: Writer,
  args: {
    readonly code: string;
    readonly displayName?: string;
    readonly replaceSessionId?: string;
    readonly guestJoin: GuestJoinArgs;
  }
) => {
  const { guestJoin } = args;
  if (
    !isValidGuestId(guestJoin.guestId) ||
    !isValidClientId(guestJoin.joinOpId) ||
    (guestJoin.targetSessionId !== undefined &&
      !isValidId(guestJoin.targetSessionId))
  ) {
    return { kind: 'invalid' as const, reason: 'invalid-guest' };
  }
  const tokenHash = await hashGuestToken(guestJoin.token);
  if (tokenHash === null) {
    return { kind: 'invalid' as const, reason: 'invalid-guest' };
  }

  const existingByOp = await guestCredByJoinOp(ctx, guestJoin.joinOpId);
  if (existingByOp) {
    return replayGuestJoin(ctx, existingByOp, guestJoin, tokenHash);
  }

  const now = Date.now();
  const preBlocked = await checkAnonPreLookupLimits(ctx, args.code, now);
  if (preBlocked) return preBlocked;

  const normalized = normalizeInviteCode(args.code);
  if (normalized === null) {
    await chargeAnonLookupFailure(ctx, args.code, now);
    return { kind: 'not-found' as const };
  }
  const session = await sessionByInvite(ctx, normalized);
  if (!session) {
    await chargeAnonLookupFailure(ctx, args.code, now);
    return { kind: 'not-found' as const };
  }
  if (
    guestJoin.targetSessionId !== undefined &&
    session.sessionId !== guestJoin.targetSessionId
  ) {
    await chargeAnonLookupFailure(ctx, args.code, now);
    return { kind: 'not-found' as const };
  }
  const ended = effectiveEndedAt(session, now);
  if (ended !== null) {
    await persistIdleEnd(ctx, session, ended);
    await chargeAnonLookupFailure(ctx, args.code, now);
    return { kind: 'not-found' as const };
  }
  if (now > session.inviteExpiresAt) {
    await chargeAnonLookupFailure(ctx, args.code, now);
    return { kind: 'not-found' as const };
  }

  const sessionBlocked = await checkAnonSessionLimits(ctx, session, now, true);
  if (sessionBlocked) return sessionBlocked;
  await chargeAnonBucket(
    ctx,
    anonSessionTotalKey(session.sessionId, session.inviteCode),
    now
  );
  const recordSessionFailure = () =>
    chargeAnonBucket(
      ctx,
      anonSessionFailKey(session.sessionId, session.inviteCode),
      now
    );

  const customName =
    args.displayName !== undefined
      ? sanitizeDisplayName(args.displayName)
      : undefined;
  if (customName === null) {
    await recordSessionFailure();
    return { kind: 'invalid' as const, reason: 'display-name' };
  }

  const existingByHash = await guestCredByHash(ctx, tokenHash);
  if (existingByHash) {
    if (
      existingByHash.revokedAt !== undefined &&
      existingByHash.guestId === guestJoin.guestId &&
      existingByHash.sessionId === session.sessionId
    ) {
      return existingByHash.revokedReason === 'removed'
        ? { kind: 'removed' as const }
        : { kind: 'left' as const };
    }
    await recordSessionFailure();
    return { kind: 'invalid' as const, reason: 'token-reuse' };
  }
  if (
    (await hasAnyMemberRow(ctx, guestJoin.guestId)) ||
    (await hasAnyGuestCred(ctx, guestJoin.guestId))
  ) {
    await recordSessionFailure();
    return { kind: 'invalid' as const, reason: 'guest-id-reuse' };
  }

  const members = await sessionMembers(ctx, session.sessionId);
  const activeCount = members.filter((item) => item.status === 'active').length;
  if (
    activeCount >= SHARED_LIMITS.maxMembers ||
    (await isGuestCredCapReached(ctx, session))
  ) {
    await recordSessionFailure();
    return { kind: 'full' as const };
  }

  if (args.replaceSessionId !== undefined && !guestJoin.replaceGuest) {
    await recordSessionFailure();
    return { kind: 'invalid' as const, reason: 'replace-guest-required' };
  }
  let validatedReplace: Extract<ValidatedReplaceGuest, { kind: 'ok' }> | null =
    null;
  if (guestJoin.replaceGuest) {
    const checked = await validateReplaceGuest(
      ctx,
      guestJoin.replaceGuest,
      args.replaceSessionId,
      session.sessionId,
      guestJoin.replaceConfirmedRev,
      now
    );
    if (checked.kind !== 'ok') {
      if (checked.kind !== 'source-ended') await recordSessionFailure();
      return checked;
    }
    validatedReplace = checked;
  }

  if (validatedReplace) {
    await applyReplaceGuest(
      ctx,
      validatedReplace.oldCred,
      validatedReplace.oldMember,
      validatedReplace.oldSession,
      now
    );
  }

  const displayName = customName ?? nextCrewDisplayName(members);
  await ctx.db.insert('sharedMembers', {
    sessionId: session.sessionId,
    userId: guestJoin.guestId,
    displayName,
    role: 'member',
    status: 'active',
    membershipGen: GUEST_MEMBERSHIP_GEN,
    principalKind: 'guest',
    joinedAt: now
  });
  await ctx.db.insert('sharedGuestCredentials', {
    guestId: guestJoin.guestId,
    sessionId: session.sessionId,
    membershipGen: GUEST_MEMBERSHIP_GEN,
    inviteCode: session.inviteCode,
    tokenHash,
    joinOpId: guestJoin.joinOpId,
    ...(validatedReplace
      ? { replacedGuestId: validatedReplace.oldCred.guestId }
      : {}),
    issuedAt: now
  });
  await ctx.db.patch('sharedSessions', session._id, {
    memberRev: session.memberRev + 1,
    updatedAt: now
  });
  return {
    kind: 'ok' as const,
    sessionId: session.sessionId,
    membershipGen: GUEST_MEMBERSHIP_GEN,
    role: 'member' as const,
    rev: session.rev,
    alreadyMember: false
  };
};

export const joinSession = mutation({
  args: {
    code: v.string(),
    displayName: v.optional(v.string()),
    replaceSessionId: v.optional(v.string()),
    guestJoin: v.optional(guestJoinValidator)
  },
  handler: async (ctx, args) => {
    if (args.guestJoin !== undefined) {
      return joinSessionGuest(ctx, {
        code: args.code,
        displayName: args.displayName,
        replaceSessionId: args.replaceSessionId,
        guestJoin: args.guestJoin
      });
    }
    const userId = await accountUserIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    const now = Date.now();
    const limits = await loadRateLimits(ctx, userId, args.code, now);
    if (limits.blocked) return limits.blocked;

    const normalized = normalizeInviteCode(args.code);
    if (normalized === null) {
      await limits.recordFailure();
      return { kind: 'not-found' as const };
    }
    const session = await sessionByInvite(ctx, normalized);
    if (!session) {
      await limits.recordFailure();
      return { kind: 'not-found' as const };
    }
    const existingMember = await memberOf(ctx, session.sessionId, userId);
    if (existingMember?.status === 'removed') {
      return { kind: 'removed' as const };
    }
    const ended = effectiveEndedAt(session, now);
    if (ended !== null) {
      await persistIdleEnd(ctx, session, ended);
      return { kind: 'ended' as const };
    }
    if (existingMember?.status === 'active') {
      return {
        kind: 'ok' as const,
        sessionId: session.sessionId,
        membershipGen: existingMember.membershipGen,
        role: existingMember.role,
        rev: session.rev,
        alreadyMember: true
      };
    }
    if (now > session.inviteExpiresAt) {
      return { kind: 'expired' as const };
    }
    const customName =
      args.displayName !== undefined
        ? sanitizeDisplayName(args.displayName)
        : undefined;
    if (customName === null) {
      return { kind: 'invalid' as const, reason: 'display-name' };
    }
    const members = await sessionMembers(ctx, session.sessionId);
    const activeCount = members.filter(
      (item) => item.status === 'active'
    ).length;
    if (activeCount >= SHARED_LIMITS.maxMembers) {
      return { kind: 'full' as const };
    }

    const otherLive = await liveOtherMemberships(
      ctx,
      userId,
      now,
      session.sessionId
    );
    for (const other of otherLive) {
      if (
        args.replaceSessionId === undefined ||
        other.session.sessionId !== args.replaceSessionId
      ) {
        return {
          kind: 'already-in-session' as const,
          sessionId: other.session.sessionId,
          role: other.member.role
        };
      }
      if (other.member.role === 'host') {
        return {
          kind: 'host-must-end' as const,
          sessionId: other.session.sessionId
        };
      }
    }
    for (const other of otherLive) {
      await ctx.db.patch('sharedMembers', other.member._id, {
        status: 'left',
        leftAt: now
      });
      await ctx.db.patch('sharedSessions', other.session._id, {
        memberRev: other.session.memberRev + 1,
        updatedAt: now
      });
    }

    const displayName = customName ?? nextCrewDisplayName(members);
    const membershipGen = existingMember ? existingMember.membershipGen + 1 : 1;
    if (existingMember) {
      await ctx.db.patch('sharedMembers', existingMember._id, {
        displayName,
        role: 'member',
        status: 'active',
        membershipGen,
        principalKind: 'account',
        joinedAt: now,
        leftAt: undefined
      });
    } else {
      await ctx.db.insert('sharedMembers', {
        sessionId: session.sessionId,
        userId,
        displayName,
        role: 'member',
        status: 'active',
        membershipGen,
        principalKind: 'account',
        joinedAt: now
      });
    }
    await ctx.db.patch('sharedSessions', session._id, {
      memberRev: session.memberRev + 1,
      updatedAt: now
    });
    return {
      kind: 'ok' as const,
      sessionId: session.sessionId,
      membershipGen,
      role: 'member' as const,
      rev: session.rev,
      alreadyMember: false
    };
  }
});

export const listActiveSession = query({
  args: {},
  handler: async (ctx) => {
    const userId = await accountUserIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    const now = Date.now();
    const memberships = await activeUserMemberships(ctx, userId);
    for (const member of memberships) {
      const session = await sessionById(ctx, member.sessionId);
      if (!session) continue;
      if (effectiveEndedAt(session, now) !== null) continue;
      return {
        kind: 'ok' as const,
        sessionId: session.sessionId,
        role: member.role,
        membershipGen: member.membershipGen,
        rev: session.rev
      };
    }
    return { kind: 'ok' as const, sessionId: null };
  }
});

export const getSnapshot = query({
  args: {
    sessionId: v.string(),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
    expectedRev: v.optional(v.number()),
    guest: v.optional(guestAuthValidator)
  },
  handler: async (ctx, args) => {
    const principal = await resolveSessionPrincipal(
      ctx,
      args.sessionId,
      args.guest
    );
    if (principal.kind !== 'ok') return principal;
    const session = await sessionById(ctx, args.sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    if (isSessionExpired(session, now)) return { kind: 'expired' as const };
    if (args.expectedRev !== undefined && args.expectedRev !== session.rev) {
      return { kind: 'stale' as const, rev: session.rev };
    }
    return buildSnapshotPage(
      ctx,
      session,
      principal.member,
      now,
      args.cursor,
      args.limit
    );
  }
});

export const watchHead = query({
  args: {
    sessionId: v.string(),
    supportsSoak: v.optional(v.boolean()),
    guest: v.optional(guestAuthValidator)
  },
  handler: async (ctx, { sessionId, guest, supportsSoak }) => {
    const principal = await resolveSessionPrincipal(ctx, sessionId, guest);
    if (principal.kind !== 'ok') return principal;
    const session = await sessionById(ctx, sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    const endedAt = effectiveEndedAt(session, now);
    if (isRetentionExpired(endedAt, now)) return { kind: 'expired' as const };
    const members = await sessionMembers(ctx, sessionId);
    const memberCount = members.filter(
      (item) => item.status === 'active'
    ).length;
    return {
      kind: 'ok' as const,
      sessionId: session.sessionId,
      rev: session.rev,
      memberRev: session.memberRev,
      rosterRev: session.rosterRev,
      endedAt,
      memberCount,
      role: principal.member.role,
      membershipGen: principal.member.membershipGen,
      inviteCode: session.inviteCode,
      inviteExpiresAt: session.inviteExpiresAt,
      latestOp:
        !supportsSoak && session.latestOp?.op.type === 'adjustSoak'
          ? null
          : (session.latestOp ?? null)
    };
  }
});

export const watchMembers = query({
  args: {
    sessionId: v.string(),
    guest: v.optional(guestAuthValidator)
  },
  handler: async (ctx, { sessionId, guest }) => {
    const principal = await resolveSessionPrincipal(ctx, sessionId, guest);
    if (principal.kind !== 'ok') return principal;
    const session = await sessionById(ctx, sessionId);
    if (!session || isSessionExpired(session, Date.now())) {
      return { kind: 'not-found' as const };
    }
    const members = await sessionMembers(ctx, sessionId);
    const active = members
      .filter((item) => item.status === 'active')
      .toSorted((a, b) => {
        if (a.role !== b.role) return a.role === 'host' ? -1 : 1;
        return a.joinedAt - b.joinedAt;
      })
      .map((item) => ({
        userId: item.userId,
        displayName: item.displayName,
        role: item.role,
        joinedAt: item.joinedAt
      }));
    return { kind: 'ok' as const, members: active };
  }
});

const forceLegacySnapshot = (rev: number) => ({
  kind: 'ok' as const,
  rev,
  hasMore: false,
  ops: [
    {
      rev: Number.MAX_SAFE_INTEGER,
      opId: '',
      actorId: '',
      op: {
        type: 'editDrop' as const,
        dropId: '',
        patch: {},
        baseFieldRevs: {}
      }
    }
  ]
});

export const pullOps = query({
  args: {
    sessionId: v.string(),
    supportsSoak: v.optional(v.boolean()),
    afterRev: v.number(),
    limit: v.optional(v.number()),
    guest: v.optional(guestAuthValidator)
  },
  handler: async (ctx, args) => {
    const principal = await resolveSessionPrincipal(
      ctx,
      args.sessionId,
      args.guest
    );
    if (principal.kind !== 'ok') return principal;
    const session = await sessionById(ctx, args.sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    if (isSessionExpired(session, now)) return { kind: 'expired' as const };
    const pageSize = Math.min(
      SHARED_LIMITS.maxPullOpsLimit,
      Math.max(1, Math.floor(args.limit ?? SHARED_LIMITS.maxPullOpsLimit))
    );
    const floorRev = Math.max(0, Math.floor(args.afterRev));
    const rows = await ctx.db
      .query('sharedOps')
      .withIndex('by_session_rev', (q) =>
        q.eq('sessionId', args.sessionId).gt('rev', floorRev)
      )
      .take(pageSize + 1);
    let page = rows.slice(0, pageSize);
    if (!args.supportsSoak) {
      const firstUnknown = page.findIndex(
        (row) => row.op.type === 'adjustSoak'
      );
      if (firstUnknown > 0) page = page.slice(0, firstUnknown);
      if (firstUnknown === 0) {
        const afterGap = rows.find((row) => row.op.type !== 'adjustSoak');
        if (!afterGap) return forceLegacySnapshot(session.rev);
        page = [afterGap];
      }
    }
    return {
      kind: 'ok' as const,
      rev: session.rev,
      ops: page.map((row) => ({
        rev: row.rev,
        opId: row.opId,
        actorId: row.actorId,
        op: row.op
      })),
      hasMore: rows.length > page.length
    };
  }
});

const batchOpEntry = v.object({
  opId: v.string(),
  op: sharedOpValidator
});

const markFailedKeys = (
  failedEntities: Map<string, string>,
  op: SharedOp,
  rootFailedOpId: string
) => {
  for (const key of entityKeysOf(op)) {
    if (!failedEntities.has(key)) failedEntities.set(key, rootFailedOpId);
  }
};

const findDependencyFailure = (
  failedEntities: ReadonlyMap<string, string>,
  op: SharedOp
): string | null => {
  for (const key of entityKeysOf(op)) {
    const failedOpId = failedEntities.get(key);
    if (failedOpId !== undefined) return failedOpId;
  }
  return null;
};

const processSingleOp = async (
  ctx: Writer,
  session: SessionRow,
  counters: LiveSessionCounters,
  userId: string,
  membershipGen: number,
  now: number,
  entry: { readonly opId: string; readonly op: WireOp },
  failedEntities: Map<string, string>
): Promise<{ readonly result: SharedOpResult; readonly mutated: boolean }> => {
  const { opId, op } = entry;
  if (!isValidId(opId)) {
    markFailedKeys(failedEntities, op, opId);
    return {
      result: { opId, kind: 'invalid', reason: 'invalid-op-id' },
      mutated: false
    };
  }
  if (op.type === 'endSession') {
    markFailedKeys(failedEntities, op, opId);
    return {
      result: { opId, kind: 'invalid', reason: 'use-end-session' },
      mutated: false
    };
  }
  if (session.createOpId === opId) {
    markFailedKeys(failedEntities, op, opId);
    return {
      result: { opId, kind: 'invalid', reason: 'op-id-reuse' },
      mutated: false
    };
  }

  const existingOp = await opById(ctx, session.sessionId, opId);
  if (existingOp) {
    const sameCall =
      existingOp.actorId === userId &&
      existingOp.membershipGen === membershipGen &&
      sameSharedOp(existingOp.op, op);
    if (!sameCall) {
      markFailedKeys(failedEntities, op, opId);
      return {
        result: { opId, kind: 'invalid', reason: 'op-id-reuse' },
        mutated: false
      };
    }
    if (existingOp.result.kind !== 'ok') {
      markFailedKeys(failedEntities, op, opId);
    }
    return { result: existingOp.result, mutated: false };
  }

  const depFailed = findDependencyFailure(failedEntities, op);
  if (depFailed !== null) {
    const depResult: SharedOpResult = {
      opId,
      kind: 'dependency-failed',
      failedOpId: depFailed
    };
    markFailedKeys(failedEntities, op, depFailed);
    return { result: depResult, mutated: false };
  }

  const scoped = await loadScopedRows(ctx, session, counters, op);
  const nextRev = counters.rev + 1;
  const outcome = applySharedOp(scoped.state, op, {
    opId,
    actorId: userId,
    rev: nextRev
  });
  if (outcome.mutated && outcome.patch) {
    await writeUpserts(
      ctx,
      session.sessionId,
      scoped,
      outcome.patch.gearUpserts,
      outcome.patch.dropUpserts
    );
    counters.rev = outcome.patch.rev;
    counters.rosterRev = outcome.patch.rosterRev;
    counters.nextPot = outcome.patch.nextPot;
    counters.nextNet = outcome.patch.nextNet;
    counters.endedAt = outcome.patch.endedAt;
    counters.dropCount = outcome.patch.dropCount;
    counters.totalDrops = outcome.patch.totalDrops;
    counters.totalGear = outcome.patch.totalGear;
    counters.approxBytes = outcome.patch.approxBytes;
    counters.latestOp = { rev: nextRev, opId, actorId: userId, op };
    await ctx.db.insert('sharedOps', {
      sessionId: session.sessionId,
      rev: nextRev,
      opId,
      actorId: userId,
      membershipGen,
      op,
      result: outcome.result,
      createdAt: now
    });
    return { result: outcome.result, mutated: true };
  }

  if (outcome.result.kind !== 'ok') {
    markFailedKeys(failedEntities, op, opId);
  }
  return { result: outcome.result, mutated: false };
};

const countUnreceiptedOps = async (
  ctx: Reader,
  sessionId: string,
  ops: readonly { readonly opId: string }[]
): Promise<number> => {
  let count = 0;
  for (const entry of ops) {
    if (!isValidId(entry.opId)) {
      count += 1;
      continue;
    }
    const existing = await opById(ctx, sessionId, entry.opId);
    if (!existing) count += 1;
  }
  return count;
};

export const applyOps = mutation({
  args: {
    sessionId: v.string(),
    membershipGen: v.number(),
    ops: v.array(batchOpEntry),
    guest: v.optional(guestAuthValidator)
  },
  handler: async (ctx, args) => {
    const principal = await resolveSessionPrincipal(
      ctx,
      args.sessionId,
      args.guest
    );
    if (principal.kind !== 'ok') return principal;
    if (args.ops.length === 0 || args.ops.length > SHARED_LIMITS.maxBatchOps) {
      return { kind: 'invalid' as const, reason: 'batch-size' };
    }
    if (principal.member.membershipGen !== args.membershipGen) {
      return {
        kind: 'stale-membership' as const,
        membershipGen: principal.member.membershipGen
      };
    }
    const session = await sessionById(ctx, args.sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    const ended = effectiveEndedAt(session, now);
    if (ended !== null) {
      await persistIdleEnd(ctx, session, ended);
      return { kind: 'ended' as const, rev: session.rev };
    }

    if (principal.principalKind === 'guest') {
      const unreceipted = await countUnreceiptedOps(
        ctx,
        args.sessionId,
        args.ops
      );
      if (unreceipted > 0) {
        const key = anonOpsKey(principal.userId);
        const blocked = await checkAnonBucket(
          ctx,
          key,
          ANON_GUEST_OPS_MAX,
          now,
          unreceipted
        );
        if (blocked) return blocked;
        await chargeAnonBucket(ctx, key, now, unreceipted);
      }
    }

    const counters: LiveSessionCounters = {
      rev: session.rev,
      rosterRev: session.rosterRev,
      nextPot: session.nextPot,
      nextNet: session.nextNet,
      endedAt: session.endedAt,
      dropCount: session.dropCount,
      totalDrops: session.totalDrops,
      totalGear: session.totalGear,
      approxBytes: session.approxBytes,
      latestOp: session.latestOp
    };
    const failedEntities = new Map<string, string>();
    const results: SharedOpResult[] = [];
    let anyMutated = false;

    for (const entry of args.ops) {
      const processed = await processSingleOp(
        ctx,
        session,
        counters,
        principal.userId,
        args.membershipGen,
        now,
        entry,
        failedEntities
      );
      results.push(processed.result);
      anyMutated = anyMutated || processed.mutated;
    }

    if (anyMutated) {
      await ctx.db.patch('sharedSessions', session._id, {
        rev: counters.rev,
        rosterRev: counters.rosterRev,
        nextPot: counters.nextPot,
        nextNet: counters.nextNet,
        endedAt: counters.endedAt,
        dropCount: counters.dropCount,
        totalDrops: counters.totalDrops,
        totalGear: counters.totalGear,
        approxBytes: counters.approxBytes,
        ...(counters.latestOp ? { latestOp: counters.latestOp } : {}),
        updatedAt: now
      });
    }
    return { kind: 'ok' as const, rev: counters.rev, results };
  }
});

export const endSession = mutation({
  args: {
    sessionId: v.string(),
    opId: v.string(),
    endedAt: v.number()
  },
  handler: async (ctx, args) => {
    const userId = await accountUserIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    if (!isValidId(args.opId) || !Number.isFinite(args.endedAt)) {
      return { kind: 'invalid' as const, reason: 'invalid-args' };
    }
    const member = await memberOf(ctx, args.sessionId, userId);
    if (!member) return { kind: 'not-found' as const };
    if (member.status === 'removed') return { kind: 'removed' as const };
    if (member.status === 'left') return { kind: 'left' as const };
    if (member.role !== 'host') return { kind: 'forbidden' as const };
    const session = await sessionById(ctx, args.sessionId);
    if (!session) return { kind: 'not-found' as const };

    const existingOp = await opById(ctx, args.sessionId, args.opId);
    if (existingOp) {
      if (
        existingOp.actorId === userId &&
        existingOp.op.type === 'endSession'
      ) {
        return {
          kind: 'ok' as const,
          rev: existingOp.rev || session.rev,
          endedAt: session.endedAt ?? existingOp.op.endedAt
        };
      }
      return { kind: 'invalid' as const, reason: 'op-id-reuse' };
    }
    const now = Date.now();
    const idleEnded = effectiveEndedAt(session, now);
    if (idleEnded !== null) {
      await persistIdleEnd(ctx, session, idleEnded);
      return {
        kind: 'ok' as const,
        rev: session.rev,
        endedAt: idleEnded,
        noop: true
      };
    }

    const resolvedEndedAt = Math.max(session.startedAt, args.endedAt);
    const nextRev = session.rev + 1;
    const op: WireOp = { type: 'endSession', endedAt: resolvedEndedAt };
    const result: SharedOpResult = {
      opId: args.opId,
      kind: 'ok',
      rev: nextRev
    };
    const latestOp = { rev: nextRev, opId: args.opId, actorId: userId, op };
    await ctx.db.insert('sharedOps', {
      sessionId: args.sessionId,
      rev: nextRev,
      opId: args.opId,
      actorId: userId,
      membershipGen: member.membershipGen,
      op,
      result,
      createdAt: now
    });
    await ctx.db.patch('sharedSessions', session._id, {
      endedAt: resolvedEndedAt,
      rev: nextRev,
      latestOp,
      updatedAt: now
    });
    return { kind: 'ok' as const, rev: nextRev, endedAt: resolvedEndedAt };
  }
});

const markGuestMemberLeft = async (
  ctx: Writer,
  member: MemberRow | null,
  sessionId: string,
  now: number
): Promise<void> => {
  if (member?.status !== 'active') return;
  await ctx.db.patch('sharedMembers', member._id, {
    status: 'left',
    leftAt: now
  });
  const session = await sessionById(ctx, sessionId);
  if (session) {
    const ended = effectiveEndedAt(session, now);
    await ctx.db.patch('sharedSessions', session._id, {
      memberRev: session.memberRev + 1,
      ...(ended === null ? { updatedAt: now } : { endedAt: ended })
    });
  }
};

const revokeExistingGuestCred = async (
  ctx: Writer,
  cred: GuestCredRow,
  sessionId: string,
  now: number
) => {
  const member = await memberOf(ctx, sessionId, cred.guestId);
  if (member?.status === 'removed' || cred.revokedReason === 'removed') {
    if (cred.revokedAt === undefined || cred.revokedReason !== 'removed') {
      await ctx.db.patch('sharedGuestCredentials', cred._id, {
        revokedAt: cred.revokedAt ?? now,
        revokedReason: 'removed'
      });
    }
    return { kind: 'removed' as const };
  }
  if (cred.revokedAt !== undefined) {
    await markGuestMemberLeft(ctx, member, sessionId, now);
    return member ? { kind: 'ok' as const } : { kind: 'left' as const };
  }
  await ctx.db.patch('sharedGuestCredentials', cred._id, {
    revokedAt: now,
    revokedReason: 'left'
  });
  await markGuestMemberLeft(ctx, member, sessionId, now);
  return { kind: 'ok' as const };
};

const insertPreRevokedTombstone = async (
  ctx: Writer,
  sessionId: string,
  guest: GuestAuth,
  tokenHash: string,
  cancelJoinOpId: string,
  now: number
) => {
  const session = await sessionById(ctx, sessionId);
  if (!session || isSessionExpired(session, now)) {
    return { kind: 'not-found' as const };
  }
  const ended = effectiveEndedAt(session, now);
  if (ended !== null) {
    await persistIdleEnd(ctx, session, ended);
    return { kind: 'ended' as const };
  }
  if (
    (await hasAnyMemberRow(ctx, guest.memberId)) ||
    (await hasAnyGuestCred(ctx, guest.memberId))
  ) {
    return UNAUTHENTICATED;
  }
  const cancelBlocked = await checkAnonBucket(
    ctx,
    anonCancelKey(session.sessionId),
    ANON_CANCEL_SESSION_MAX,
    now
  );
  if (cancelBlocked) return cancelBlocked;
  const creds = await guestCredsBySession(ctx, session.sessionId);
  const preRevokedCount = creds.filter(
    (cred) => cred.preRevoked === true
  ).length;
  if (
    preRevokedCount >= MAX_PRE_REVOKED_PER_SESSION ||
    creds.length >= MAX_GUEST_CREDS_PER_SESSION
  ) {
    return {
      kind: 'rate-limited' as const,
      retryAfterMs: SHARED_LIMITS.rateLimitWindowMs
    };
  }
  await chargeAnonBucket(ctx, anonCancelKey(session.sessionId), now);
  await ctx.db.insert('sharedGuestCredentials', {
    guestId: guest.memberId,
    sessionId,
    membershipGen: GUEST_MEMBERSHIP_GEN,
    inviteCode: session.inviteCode,
    tokenHash,
    joinOpId: cancelJoinOpId,
    preRevoked: true,
    issuedAt: now,
    revokedAt: now,
    revokedReason: 'left'
  });
  return { kind: 'left' as const };
};

const leaveSessionGuest = async (
  ctx: Writer,
  sessionId: string,
  guest: GuestAuth,
  cancelJoinOpId: string | undefined
) => {
  if (
    guest.sessionId !== sessionId ||
    !isValidGuestId(guest.memberId) ||
    !isValidId(guest.sessionId) ||
    guest.membershipGen !== GUEST_MEMBERSHIP_GEN
  ) {
    return UNAUTHENTICATED;
  }
  if (cancelJoinOpId !== undefined && !isValidClientId(cancelJoinOpId)) {
    return UNAUTHENTICATED;
  }
  const tokenHash = await hashGuestToken(guest.token);
  if (tokenHash === null) return UNAUTHENTICATED;

  const [byHash, byOp] = await Promise.all([
    guestCredByHash(ctx, tokenHash),
    cancelJoinOpId !== undefined
      ? guestCredByJoinOp(ctx, cancelJoinOpId)
      : Promise.resolve(null)
  ]);
  if (byHash && byOp && byHash._id !== byOp._id) {
    return UNAUTHENTICATED;
  }
  const cred = byHash ?? byOp;
  const now = Date.now();
  if (cred) {
    if (
      cred.guestId !== guest.memberId ||
      cred.sessionId !== sessionId ||
      cred.tokenHash !== tokenHash ||
      cred.membershipGen !== guest.membershipGen ||
      (cancelJoinOpId !== undefined && cred.joinOpId !== cancelJoinOpId)
    ) {
      return UNAUTHENTICATED;
    }
    return revokeExistingGuestCred(ctx, cred, sessionId, now);
  }
  if (cancelJoinOpId === undefined) return UNAUTHENTICATED;
  return insertPreRevokedTombstone(
    ctx,
    sessionId,
    guest,
    tokenHash,
    cancelJoinOpId,
    now
  );
};

export const leaveSession = mutation({
  args: {
    sessionId: v.string(),
    guest: v.optional(guestAuthValidator),
    cancelJoinOpId: v.optional(v.string())
  },
  handler: async (ctx, { sessionId, guest, cancelJoinOpId }) => {
    if (guest !== undefined) {
      return leaveSessionGuest(ctx, sessionId, guest, cancelJoinOpId);
    }
    const userId = await accountUserIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    const member = await memberOf(ctx, sessionId, userId);
    if (!member) return { kind: 'not-found' as const };
    if (member.role === 'host') return { kind: 'forbidden' as const };
    if (member.status === 'removed') return { kind: 'removed' as const };
    if (member.status === 'left') return { kind: 'ok' as const };
    const session = await sessionById(ctx, sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    const ended = effectiveEndedAt(session, now);
    await ctx.db.patch('sharedMembers', member._id, {
      status: 'left',
      leftAt: now
    });
    await ctx.db.patch('sharedSessions', session._id, {
      memberRev: session.memberRev + 1,
      ...(ended === null ? { updatedAt: now } : { endedAt: ended })
    });
    return { kind: 'ok' as const };
  }
});

const revokeGuestCredentialsRemoved = async (
  ctx: Writer,
  targetUserId: string,
  sessionId: string,
  now: number
): Promise<void> => {
  const creds = await guestCredsByGuestSession(ctx, targetUserId, sessionId);
  for (const cred of creds) {
    if (cred.revokedAt === undefined || cred.revokedReason !== 'removed') {
      await ctx.db.patch('sharedGuestCredentials', cred._id, {
        revokedAt: cred.revokedAt ?? now,
        revokedReason: 'removed'
      });
    }
  }
};

export const removeMember = mutation({
  args: { sessionId: v.string(), targetUserId: v.string() },
  handler: async (ctx, { sessionId, targetUserId }) => {
    const userId = await accountUserIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    const caller = await memberOf(ctx, sessionId, userId);
    if (!caller) return { kind: 'not-found' as const };
    if (caller.status === 'removed') return { kind: 'removed' as const };
    if (caller.status === 'left') return { kind: 'left' as const };
    if (caller.role !== 'host') return { kind: 'forbidden' as const };
    if (targetUserId === userId) {
      return { kind: 'invalid' as const, reason: 'cannot-remove-host' };
    }
    const session = await sessionById(ctx, sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    if (effectiveEndedAt(session, now) !== null) {
      return { kind: 'ended' as const };
    }
    const target = await memberOf(ctx, sessionId, targetUserId);
    if (!target) return { kind: 'not-found' as const };
    if (target.status === 'removed') {
      await revokeGuestCredentialsRemoved(ctx, targetUserId, sessionId, now);
      return {
        kind: 'ok' as const,
        inviteCode: session.inviteCode,
        inviteExpiresAt: session.inviteExpiresAt
      };
    }
    const inviteCode = await uniqueInviteCode(ctx, session.inviteCode);
    if (inviteCode === null) {
      return { kind: 'invalid' as const, reason: 'invite-collision' };
    }
    const inviteExpiresAt = now + SHARED_LIMITS.inviteTtlMs;
    await ctx.db.patch('sharedMembers', target._id, {
      status: 'removed',
      leftAt: now
    });
    await revokeGuestCredentialsRemoved(ctx, targetUserId, sessionId, now);
    await ctx.db.patch('sharedSessions', session._id, {
      inviteCode,
      inviteExpiresAt,
      memberRev: session.memberRev + 1,
      updatedAt: now
    });
    return { kind: 'ok' as const, inviteCode, inviteExpiresAt };
  }
});

export const rotateInvite = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const userId = await accountUserIdOf(ctx);
    if (userId === null) return UNAUTHENTICATED;
    const caller = await memberOf(ctx, sessionId, userId);
    if (!caller) return { kind: 'not-found' as const };
    if (caller.status === 'removed') return { kind: 'removed' as const };
    if (caller.status === 'left') return { kind: 'left' as const };
    if (caller.role !== 'host') return { kind: 'forbidden' as const };
    const session = await sessionById(ctx, sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    if (effectiveEndedAt(session, now) !== null) {
      return { kind: 'ended' as const };
    }
    const inviteCode = await uniqueInviteCode(ctx, session.inviteCode);
    if (inviteCode === null) {
      return { kind: 'invalid' as const, reason: 'invite-collision' };
    }
    const inviteExpiresAt = now + SHARED_LIMITS.inviteTtlMs;
    await ctx.db.patch('sharedSessions', session._id, {
      inviteCode,
      inviteExpiresAt,
      memberRev: session.memberRev + 1,
      updatedAt: now
    });
    return { kind: 'ok' as const, inviteCode, inviteExpiresAt };
  }
});

export const updateDisplayName = mutation({
  args: {
    sessionId: v.string(),
    displayName: v.string(),
    guest: v.optional(guestAuthValidator)
  },
  handler: async (ctx, { sessionId, displayName, guest }) => {
    const principal = await resolveSessionPrincipal(ctx, sessionId, guest);
    if (principal.kind !== 'ok') return principal;
    const sanitized = sanitizeDisplayName(displayName);
    if (sanitized === null) {
      return { kind: 'invalid' as const, reason: 'display-name' };
    }
    const session = await sessionById(ctx, sessionId);
    if (!session) return { kind: 'not-found' as const };
    const now = Date.now();
    if (effectiveEndedAt(session, now) !== null) {
      return { kind: 'ended' as const };
    }
    if (principal.member.displayName === sanitized) {
      return { kind: 'ok' as const, displayName: sanitized };
    }
    await ctx.db.patch('sharedMembers', principal.member._id, {
      displayName: sanitized
    });
    await ctx.db.patch('sharedSessions', session._id, {
      memberRev: session.memberRev + 1,
      updatedAt: now
    });
    return { kind: 'ok' as const, displayName: sanitized };
  }
});
