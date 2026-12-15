import {
  gearCodeKey,
  type Drop,
  type DropDetails
} from '#lib/features/trip/index.js';
import { baitKey, baitLabel } from './setup-options';
import { checkDetails, type DetailsDraft } from './details-draft';
import type { BoardSlot, RosterGear } from './roster.svelte';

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

export const nextUnpreparedTarget = (
  slots: readonly BoardSlot[],
  current: RosterGear | null
): RosterGear | null => {
  if (!current || slots.length < 2) return null;
  const currentKey = gearCodeKey(current.code);
  const index = slots.findIndex(
    (slot) => gearCodeKey(slot.item.code) === currentKey
  );
  if (index === -1) {
    return slots.find((slot) => slot.state === 'available')?.item ?? null;
  }
  for (let offset = 1; offset < slots.length; offset += 1) {
    const slot = slots[(index + offset) % slots.length];
    if (slot.state === 'available') return slot.item;
  }
  return null;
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
  batch: TimedSetup | null,
  dropped: TimedSetup | null
): PrepSetup | null => {
  if (batch?.setup && (!dropped || batch.at >= dropped.at)) return batch.setup;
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
  if (depthFt !== null) parts.push(`${String(depthFt)} ft`);
  return parts.join(' · ');
};
