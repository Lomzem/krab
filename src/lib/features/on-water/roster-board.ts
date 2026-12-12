import {
  gearCodeKey,
  type ActiveGear,
  type GearRow,
  type Kind
} from '#lib/features/trip/index.js';
import type { NextDrop } from './next-drop.svelte';

export type RosterGear = {
  readonly code: string;
  readonly kind: Kind;
};

export type BoardSlot = { readonly item: RosterGear } & (
  | { readonly state: 'in-water'; readonly row: GearRow }
  | { readonly state: 'ready'; readonly summary: string }
  | { readonly state: 'available' }
);

export const buildGearBoard = (
  items: ReadonlyMap<string, RosterGear>,
  preferred: string,
  gear: ActiveGear | null,
  next: NextDrop
) => {
  const inWater = new Map<string, GearRow>();
  const extraInWater: GearRow[] = [];
  for (const row of gear?.inWater ?? []) {
    const key = gearCodeKey(row.gear.code ?? '');
    if (items.has(key) && !inWater.has(key)) inWater.set(key, row);
    else extraInWater.push(row);
  }

  const slots = Array.from(items, ([key, item]): BoardSlot => {
    const row = inWater.get(key);
    if (row) return { state: 'in-water', item, row };
    if (next.isReadyFor(item.code)) {
      return { state: 'ready', item, summary: next.summaryFor(item.code) };
    }
    return { state: 'available', item };
  });
  const available = slots.filter((slot) => slot.state !== 'in-water');
  const preferredItem = items.get(preferred);
  const selected =
    available.find((slot) => slot.item === preferredItem) ??
    available.find((slot) => slot.state === 'ready') ??
    available.at(0);
  const configured = items.size > 0;
  return {
    configured,
    allInWater: configured && !selected,
    slots,
    extraInWater,
    available,
    selected: selected?.item ?? null,
    prepared: configured ? selected?.state === 'ready' : next.ready
  };
};

export type GearBoard = ReturnType<typeof buildGearBoard>;
