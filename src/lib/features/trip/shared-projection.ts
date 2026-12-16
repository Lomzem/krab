import { projectSharedTrip, replaySharedState } from './shared-reducer';
import type { SharedLocalState } from './shared-types';
import type { Trip, Trips } from './types';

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
  return archiveOwner !== null && archiveOwner !== owner;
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

export const projectVisibleTrips = (
  trips: readonly Trip[],
  shared: SharedLocalState,
  owner: string | null
): Trips => {
  const past = trips
    .filter(
      (trip) =>
        trip.endedAt !== null && !isForeignArchive(shared, owner, trip.id)
    )
    .toSorted((a, b) => b.startedAt - a.startedAt);
  if (
    isSharedActiveFor(shared, owner) &&
    shared.confirmed !== null &&
    shared.session !== null
  ) {
    const sessionId = shared.session.sessionId;
    const activeOutbox = shared.outbox.filter(
      (entry) => entry.owner === owner && entry.sessionId === sessionId
    );
    return {
      active: projectSharedTrip(
        replaySharedState(shared.confirmed, activeOutbox)
      ),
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
