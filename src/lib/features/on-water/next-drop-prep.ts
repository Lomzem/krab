import type { Drop, DropDetails } from '#lib/features/trip/index.js';
import { baitKey, baitLabel } from './setup-options';
import { checkDetails, type DetailsDraft } from './details-draft';

export type PrepSetup = {
  readonly bait: string;
  readonly depthFt: number | null;
};

export type TimedSetup = {
  readonly setup: PrepSetup | null;
  readonly at: number;
};

type DropSource = {
  readonly drops: readonly Pick<Drop, 'id' | 'placedAt' | 'bait' | 'depthFt'>[];
};

export const setupOf = (
  details: Pick<DropDetails, 'bait' | 'depthFt'>
): PrepSetup | null => {
  const bait = baitLabel(details.bait);
  if (bait === '' && details.depthFt === null) return null;
  return { bait, depthFt: details.depthFt };
};

export const latestDropSetup = (
  trips: readonly DropSource[]
): TimedSetup | null => {
  let latest: Pick<Drop, 'id' | 'placedAt' | 'bait' | 'depthFt'> | null = null;
  for (const trip of trips) {
    for (const drop of trip.drops) {
      if (
        !latest ||
        drop.placedAt > latest.placedAt ||
        (drop.placedAt === latest.placedAt && drop.id < latest.id)
      ) {
        latest = drop;
      }
    }
  }
  return latest ? { setup: setupOf(latest), at: latest.placedAt } : null;
};

export const priorSetup = (
  prepared: TimedSetup | null,
  dropped: TimedSetup | null
): PrepSetup | null => {
  if (prepared?.setup && (!dropped || prepared.at >= dropped.at))
    return prepared.setup;
  return dropped?.setup ?? null;
};

export const canReuseSetup = (
  draft: DetailsDraft,
  setup: PrepSetup | null
): boolean => {
  if (!setup) return false;
  const depth = checkDetails({ ...draft, label: '', bait: '', notes: '' });
  const needsBait =
    setup.bait !== '' && baitKey(draft.bait) !== baitKey(setup.bait);
  const needsDepth =
    setup.depthFt !== null &&
    (depth === null || depth.depthFt !== setup.depthFt);
  return needsBait || needsDepth;
};

export const applySetup = (
  draft: DetailsDraft,
  setup: PrepSetup
): DetailsDraft => ({
  ...draft,
  bait: setup.bait || draft.bait,
  depth: setup.depthFt === null ? draft.depth : String(setup.depthFt)
});

export const setupSummary = ({ bait, depthFt }: PrepSetup): string => {
  const parts: string[] = [];
  if (bait) parts.push(bait);
  if (depthFt !== null) parts.push(`${String(depthFt)}\u00a0ft`);
  return parts.join(' · ');
};
