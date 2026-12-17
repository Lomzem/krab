import type {
  SharedConfirmedState,
  SharedEditableField,
  SharedFieldRevs,
  SharedLocalState,
  SharedOutboxOp
} from './shared-types';
import type { Trip, Trips } from './types';

export const INVITE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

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

const hasControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

export const sanitizeDisplayName = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > SHARED_LIMITS.maxDisplayNameChars ||
    trimmed.includes('@') ||
    hasControlChar(trimmed)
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

export const archiveTripIdFor = (sessionId: string, owner: string): string =>
  `archive-${sessionId}-${ownerHash(owner)}`;

const ARCHIVE_PREFIX = 'archive-';
const PROVISIONAL_ARCHIVE_PREFIX = 'archive-p';

export const sharedProvisionalArchiveTripId = (
  sessionId: string,
  owner: string,
  membershipGen: number
): string =>
  `${PROVISIONAL_ARCHIVE_PREFIX}${String(membershipGen)}-${sessionId}-${ownerHash(owner)}`;

export const isProvisionalArchiveFor = (
  tripId: string,
  sessionId: string,
  owner: string
): boolean => {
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

export const isArchiveOwnedBy = (tripId: string, owner: string): boolean =>
  isArchiveTripId(tripId) && tripId.endsWith(`-${ownerHash(owner)}`);

export const archiveOwnerOf = (
  shared: SharedLocalState,
  tripId: string
): string | null => {
  for (const [owner, ids] of Object.entries(shared.ownedArchives)) {
    if (ids.includes(tripId)) return owner;
  }
  return null;
};

export const isForeignArchive = (
  shared: SharedLocalState,
  owner: string | null,
  tripId: string
): boolean => {
  const archiveOwner = archiveOwnerOf(shared, tripId);
  if (archiveOwner !== null) return archiveOwner !== owner;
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
  projectActive?: SharedActiveProjector
): Trips => {
  const past = trips
    .filter(
      (trip) =>
        trip.endedAt !== null && !isForeignArchive(shared, owner, trip.id)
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
        trip.endedAt === null && !isForeignArchive(shared, owner, trip.id)
    ) ?? null;
  return { active, past };
};
