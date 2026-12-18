import { Result } from 'effect';
import type {
  SharedConfirmedState,
  SharedEditableField,
  SharedFieldRevs,
  SharedLocalState,
  SharedOutboxOp
} from './shared-types';
import type { Trip, Trips } from './types';

export const INVITE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const GUEST_PREFIX = 'guest:';
const GUEST_OWNER_RE = /^guest:[0-9a-f]{32}$/;
const GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const GUEST_ARCHIVE_FINAL_PREFIX = 'archive-guest-f1-';
const GUEST_ARCHIVE_PROVISIONAL_PREFIX = 'archive-guest-p1-';
const GUEST_ARCHIVE_SUFFIX = '-local';
const GUEST_ARCHIVE_RE = /^archive-guest-(?:f1|p1)-(.+)-([0-9a-f]{32})-local$/;

export type GuestAuthArg = {
  readonly memberId: string;
  readonly sessionId: string;
  readonly membershipGen: number;
  readonly token: string;
};

export type GuestJoinArg = {
  readonly guestId: string;
  readonly token: string;
  readonly joinOpId: string;
  readonly targetSessionId?: string;
  readonly replaceGuest?: GuestAuthArg;
  readonly replaceConfirmedRev?: number;
};

export type GuestCredential = {
  readonly guestId: string;
  readonly sessionId: string;
  readonly membershipGen: 1;
  readonly token: string;
  readonly joinOpId: string;
};

export type PreparedGuestJoin = {
  readonly guestId: string;
  readonly token: string;
  readonly joinOpId: string;
  readonly targetSessionId: string;
  readonly replaceGuest?: GuestAuthArg;
  readonly endSoloTripId?: string | null;
};

export type PendingGuestRevocation = {
  readonly guestId: string;
  readonly sessionId: string;
  readonly membershipGen: 1;
  readonly token: string;
  readonly joinOpId?: string;
  readonly admitted: boolean;
};

export type GuestStorageState = {
  readonly credential: GuestCredential | null;
  readonly preparedJoin: PreparedGuestJoin | null;
  readonly pendingRevocations: readonly PendingGuestRevocation[];
  readonly guestOwners: readonly string[];
};

export type GuestSummary = {
  readonly activeGuestId: string | null;
  readonly activeSessionId: string | null;
  readonly hasPreparedJoin: boolean;
  readonly pendingRevocationCount: number;
  readonly hasGuestWork: boolean;
  readonly hasGuestRecovery: boolean;
  readonly guestOwners: readonly string[];
};

export const EMPTY_GUEST_STATE: GuestStorageState = {
  credential: null,
  preparedJoin: null,
  pendingRevocations: [],
  guestOwners: []
};

export const isGuestOwner = (
  owner: string | null | undefined
): owner is `guest:${string}` =>
  typeof owner === 'string' && GUEST_OWNER_RE.test(owner);

export const isGuestToken = (value: unknown): value is string =>
  typeof value === 'string' && GUEST_TOKEN_RE.test(value);

export const encodeBase64Url32 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < 30; i += 3) {
    const a = bytes.at(i) ?? 0;
    const b = bytes.at(i + 1) ?? 0;
    const c = bytes.at(i + 2) ?? 0;
    out +=
      BASE64URL_ALPHABET.charAt(a >> 2) +
      BASE64URL_ALPHABET.charAt(((a & 0x03) << 4) | (b >> 4)) +
      BASE64URL_ALPHABET.charAt(((b & 0x0f) << 2) | (c >> 6)) +
      BASE64URL_ALPHABET.charAt(c & 0x3f);
  }
  const a = bytes.at(30) ?? 0;
  const b = bytes.at(31) ?? 0;
  out +=
    BASE64URL_ALPHABET.charAt(a >> 2) +
    BASE64URL_ALPHABET.charAt(((a & 0x03) << 4) | (b >> 4)) +
    BASE64URL_ALPHABET.charAt((b & 0x0f) << 2);
  return out;
};

export const createGuestId = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${GUEST_PREFIX}${Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')}`;
};

export const createGuestToken = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return encodeBase64Url32(bytes);
};

const isRec = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isNonEmptyStr = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

const isGuestAuthArg = (value: unknown): value is GuestAuthArg =>
  isRec(value) &&
  typeof value.memberId === 'string' &&
  isGuestOwner(value.memberId) &&
  isNonEmptyStr(value.sessionId) &&
  value.membershipGen === 1 &&
  isGuestToken(value.token);

const isGuestCredential = (value: unknown): value is GuestCredential =>
  isRec(value) &&
  typeof value.guestId === 'string' &&
  isGuestOwner(value.guestId) &&
  isNonEmptyStr(value.sessionId) &&
  value.membershipGen === 1 &&
  isGuestToken(value.token) &&
  isNonEmptyStr(value.joinOpId);

const isPreparedGuestJoin = (value: unknown): value is PreparedGuestJoin =>
  isRec(value) &&
  typeof value.guestId === 'string' &&
  isGuestOwner(value.guestId) &&
  isGuestToken(value.token) &&
  isNonEmptyStr(value.joinOpId) &&
  isNonEmptyStr(value.targetSessionId) &&
  (value.replaceGuest === undefined || isGuestAuthArg(value.replaceGuest)) &&
  (value.endSoloTripId === undefined ||
    value.endSoloTripId === null ||
    isNonEmptyStr(value.endSoloTripId));

const isPendingGuestRevocation = (
  value: unknown
): value is PendingGuestRevocation =>
  isRec(value) &&
  typeof value.guestId === 'string' &&
  isGuestOwner(value.guestId) &&
  isNonEmptyStr(value.sessionId) &&
  value.membershipGen === 1 &&
  isGuestToken(value.token) &&
  (value.joinOpId === undefined || isNonEmptyStr(value.joinOpId)) &&
  typeof value.admitted === 'boolean';

const isGuestStorageState = (value: unknown): value is GuestStorageState =>
  isRec(value) &&
  (value.credential === null || isGuestCredential(value.credential)) &&
  (value.preparedJoin === null || isPreparedGuestJoin(value.preparedJoin)) &&
  Array.isArray(value.pendingRevocations) &&
  value.pendingRevocations.every(isPendingGuestRevocation) &&
  Array.isArray(value.guestOwners) &&
  value.guestOwners.every(
    (entry): entry is string => typeof entry === 'string' && isGuestOwner(entry)
  );

export const decodeGuestStorageState = (
  raw: unknown
): Result.Result<GuestStorageState, string> =>
  isGuestStorageState(raw)
    ? Result.succeed(raw)
    : Result.fail('invalid-guest-state');

export const summarizeGuestStorage = (
  guest: GuestStorageState,
  rawShared: unknown
): GuestSummary => {
  let sharedGuestId: string | null = null;
  let sharedGuestSessionId: string | null = null;
  let hasGuestRecovery = false;
  if (isRec(rawShared)) {
    if (
      typeof rawShared.owner === 'string' &&
      isGuestOwner(rawShared.owner) &&
      isRec(rawShared.session) &&
      isNonEmptyStr(rawShared.session.sessionId) &&
      rawShared.session.endedAt === null
    ) {
      sharedGuestId = rawShared.owner;
      sharedGuestSessionId = rawShared.session.sessionId;
    }
    if (Array.isArray(rawShared.recovery)) {
      hasGuestRecovery = rawShared.recovery.some(
        (item) =>
          isRec(item) &&
          typeof item.owner === 'string' &&
          isGuestOwner(item.owner)
      );
    }
  }
  const activeGuestId = guest.credential?.guestId ?? sharedGuestId;
  const activeSessionId = guest.credential?.sessionId ?? sharedGuestSessionId;
  return {
    activeGuestId,
    activeSessionId,
    hasPreparedJoin: guest.preparedJoin !== null,
    pendingRevocationCount: guest.pendingRevocations.length,
    hasGuestWork:
      activeGuestId !== null ||
      guest.preparedJoin !== null ||
      guest.pendingRevocations.length > 0,
    hasGuestRecovery,
    guestOwners: guest.guestOwners
  };
};

export const SHARED_LIMITS = {
  maxLabelChars: 80,
  maxBaitChars: 80,
  maxNotesChars: 600,
  maxCodeChars: 40,
  maxDisplayNameChars: 24,
  maxMoves: 32,
  maxUndoneLiftIds: 32,
  maxBatchOps: 25,
  maxDrops: 300,
  maxGear: 150,
  maxMembers: 8,
  maxSessionBytes: 512 * 1024,
  maxIdChars: 128,
  maxSnapshotLimit: 100,
  maxPullOpsLimit: 100,
  inviteCodeLength: 6,
  inviteTtlMs: 24 * 60 * 60 * 1000,
  idleExpiryMs: 72 * 60 * 60 * 1000,
  endedRetentionMs: 7 * 24 * 60 * 60 * 1000,
  userRateLimitMax: 5,
  codePrefixRateLimitMax: 20,
  rateLimitWindowMs: 5 * 60 * 1000
} as const;

export const SESSION_BASE_BYTES = 256;

export const EDITABLE_FIELDS: readonly SharedEditableField[] = [
  'label',
  'bait',
  'depthFt',
  'notes',
  'catch'
];

export const ZERO_FIELD_REVS: SharedFieldRevs = {
  label: 0,
  bait: 0,
  depthFt: 0,
  notes: 0,
  catch: 0,
  retrieval: 0,
  placement: 0
};

export const EMPTY_SHARED_STATE: SharedLocalState = {
  owner: null,
  session: null,
  confirmed: null,
  outbox: [],
  pendingTransition: null,
  conflicts: [],
  recovery: [],
  archivedByOwner: {},
  ownedArchives: {}
};

export const normalizeInviteCode = (raw: string): string | null => {
  const cleaned = raw.replaceAll(/[\s-]+/g, '').toUpperCase();
  if (cleaned.length !== SHARED_LIMITS.inviteCodeLength) return null;
  for (let i = 0; i < cleaned.length; i += 1) {
    if (!INVITE_ALPHABET.includes(cleaned.charAt(i))) return null;
  }
  return cleaned;
};

const DISALLOWED_DISPLAY_NAME_RE = /[\p{Cc}\p{Cf}]/u;

export const sanitizeDisplayName = (raw: string): string | null => {
  if (DISALLOWED_DISPLAY_NAME_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > SHARED_LIMITS.maxDisplayNameChars ||
    trimmed.includes('@')
  ) {
    return null;
  }
  return trimmed;
};

const ownerHash = (owner: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < owner.length; i += 1) {
    hash ^= owner.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

export const guestArchiveOwnerOf = (tripId: string): string | null => {
  const match = GUEST_ARCHIVE_RE.exec(tripId);
  return match?.[2] ? `${GUEST_PREFIX}${match[2]}` : null;
};

export const isGuestArchiveTripId = (tripId: string): boolean =>
  guestArchiveOwnerOf(tripId) !== null;

export const archiveTripIdFor = (sessionId: string, owner: string): string =>
  isGuestOwner(owner)
    ? `${GUEST_ARCHIVE_FINAL_PREFIX}${sessionId}-${owner.slice(GUEST_PREFIX.length)}${GUEST_ARCHIVE_SUFFIX}`
    : `${ARCHIVE_PREFIX}${sessionId}-${ownerHash(owner)}`;

const ARCHIVE_PREFIX = 'archive-';
const PROVISIONAL_ARCHIVE_PREFIX = 'archive-p';

export const sharedProvisionalArchiveTripId = (
  sessionId: string,
  owner: string,
  membershipGen: number
): string =>
  isGuestOwner(owner)
    ? `${GUEST_ARCHIVE_PROVISIONAL_PREFIX}${sessionId}-${owner.slice(GUEST_PREFIX.length)}${GUEST_ARCHIVE_SUFFIX}`
    : `${PROVISIONAL_ARCHIVE_PREFIX}${String(membershipGen)}-${sessionId}-${ownerHash(owner)}`;

export const isProvisionalArchiveFor = (
  tripId: string,
  sessionId: string,
  owner: string
): boolean => {
  if (isGuestOwner(owner)) {
    return (
      tripId ===
      `${GUEST_ARCHIVE_PROVISIONAL_PREFIX}${sessionId}-${owner.slice(GUEST_PREFIX.length)}${GUEST_ARCHIVE_SUFFIX}`
    );
  }
  const suffix = `-${sessionId}-${ownerHash(owner)}`;
  if (
    !tripId.startsWith(PROVISIONAL_ARCHIVE_PREFIX) ||
    !tripId.endsWith(suffix)
  ) {
    return false;
  }
  const gen = tripId.slice(
    PROVISIONAL_ARCHIVE_PREFIX.length,
    tripId.length - suffix.length
  );
  return /^\d+$/.test(gen);
};

export const isArchiveTripId = (tripId: string): boolean =>
  tripId.startsWith(ARCHIVE_PREFIX);

export const isArchiveOwnedBy = (tripId: string, owner: string): boolean => {
  if (isGuestOwner(owner)) return guestArchiveOwnerOf(tripId) === owner;
  if (isGuestArchiveTripId(tripId)) return false;
  return isArchiveTripId(tripId) && tripId.endsWith(`-${ownerHash(owner)}`);
};

export const archiveOwnerOf = (
  shared: SharedLocalState,
  tripId: string
): string | null => {
  for (const [owner, ids] of Object.entries(shared.ownedArchives)) {
    if (ids.includes(tripId)) return owner;
  }
  return null;
};

const isVisibleGuestArchive = (
  owner: string | null,
  guestOwner: string,
  guestOwners: readonly string[]
): boolean => {
  if (owner !== null && !isGuestOwner(owner)) return false;
  return owner === guestOwner || guestOwners.includes(guestOwner);
};

export const isForeignArchive = (
  shared: SharedLocalState,
  owner: string | null,
  tripId: string,
  guestOwners: readonly string[] = []
): boolean => {
  const guestOwner = guestArchiveOwnerOf(tripId);
  if (guestOwner !== null) {
    return !isVisibleGuestArchive(owner, guestOwner, guestOwners);
  }
  const archiveOwner = archiveOwnerOf(shared, tripId);
  if (archiveOwner !== null) {
    if (isGuestOwner(archiveOwner)) {
      return !isVisibleGuestArchive(owner, archiveOwner, guestOwners);
    }
    return archiveOwner !== owner;
  }
  if (!isArchiveTripId(tripId)) return false;
  return owner === null || !isArchiveOwnedBy(tripId, owner);
};

export const isSharedActiveFor = (
  shared: SharedLocalState,
  owner: string | null
): boolean =>
  owner !== null &&
  shared.owner === owner &&
  shared.session !== null &&
  shared.session.endedAt === null &&
  shared.confirmed !== null;

export const soloWriteBlocker = (
  shared: SharedLocalState,
  owner: string | null
): string | null => {
  if (isSharedActiveFor(shared, owner) && shared.session) {
    return shared.session.sessionId;
  }
  const intent = shared.pendingTransition;
  if (
    owner !== null &&
    intent?.kind === 'promote' &&
    intent.owner === owner &&
    intent.sending === true
  ) {
    return intent.sessionId;
  }
  return null;
};

export const activeSharedTarget = (
  shared: SharedLocalState,
  owner: string | null
): {
  readonly owner: string;
  readonly sessionId: string;
  readonly membershipGen: number;
} | null => {
  if (!isSharedActiveFor(shared, owner) || !shared.session || owner === null) {
    return null;
  }
  return {
    owner,
    sessionId: shared.session.sessionId,
    membershipGen: shared.session.membershipGen
  };
};

export type SharedActiveProjector = (
  confirmed: SharedConfirmedState,
  outbox: readonly SharedOutboxOp[]
) => Trip;

export const projectVisibleTrips = (
  trips: readonly Trip[],
  shared: SharedLocalState,
  owner: string | null,
  projectActive?: SharedActiveProjector,
  guestOwners: readonly string[] = []
): Trips => {
  const past = trips
    .filter(
      (trip) =>
        trip.endedAt !== null &&
        !isForeignArchive(shared, owner, trip.id, guestOwners)
    )
    .toSorted((a, b) => b.startedAt - a.startedAt);
  if (
    projectActive !== undefined &&
    isSharedActiveFor(shared, owner) &&
    shared.confirmed !== null &&
    shared.session !== null
  ) {
    const sessionId = shared.session.sessionId;
    const activeOutbox = shared.outbox.filter(
      (entry) => entry.owner === owner && entry.sessionId === sessionId
    );
    return {
      active: projectActive(shared.confirmed, activeOutbox),
      past
    };
  }
  const active =
    trips.find(
      (trip) =>
        trip.endedAt === null &&
        !isForeignArchive(shared, owner, trip.id, guestOwners)
    ) ?? null;
  return { active, past };
};
