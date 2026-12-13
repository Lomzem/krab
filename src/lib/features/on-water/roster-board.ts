import {
  gearCodeKey,
  type ActiveGear,
  type GearRow,
  type Kind
} from '#lib/features/trip/index.js';
import type { NextDrop } from './next-drop.svelte';
import { setupSummary } from './next-drop-prep';

export type RosterGear = {
  readonly code: string;
  readonly kind: Kind;
};

type Rename = (
  rawCode: string,
  kind?: Kind
) => 'empty' | 'duplicate' | 'renamed' | 'failed';

export type BoardSlot = { readonly item: RosterGear } & (
  | { readonly state: 'in-water'; readonly row: GearRow }
  | {
      readonly state: 'ready';
      readonly summary: string;
      readonly rename: Rename;
    }
  | { readonly state: 'available'; readonly rename: Rename }
);

export const gearEntry = (
  text: string,
  items: readonly RosterGear[],
  gear: ActiveGear | null
) => {
  const used = new Set(items.map(({ code }) => gearCodeKey(code)));
  for (const row of gear?.inWater ?? []) used.add(gearCodeKey(row.name));
  const names: string[] = [];
  const duplicates = new Map<string, string>();
  for (const line of text.split(/[\r\n]+/)) {
    const code = line.trim();
    if (!code) continue;
    names.push(code);
    const key = gearCodeKey(code);
    if (used.has(key) && !duplicates.has(key)) duplicates.set(key, code);
    used.add(key);
  }
  return { names, duplicates: [...duplicates.values()] };
};

export const buildGearBoard = (
  items: ReadonlyMap<string, RosterGear>,
  preferred: string,
  gear: ActiveGear | null,
  next: NextDrop,
  renameItem: (item: RosterGear, code: string, kind: Kind) => ReturnType<Rename>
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
    const rename: Rename = (code, kind = item.kind) =>
      renameItem(item, code, kind);
    if (next.isReadyFor(item.code)) {
      return {
        state: 'ready',
        item,
        rename,
        summary: next.summaryFor(item.code)
      };
    }
    return { state: 'available', item, rename };
  });
  const available = slots.filter((slot) => slot.state !== 'in-water');
  const preferredItem = items.get(preferred);
  const selected =
    available.find((slot) => slot.item === preferredItem) ??
    available.find((slot) => slot.state === 'ready') ??
    available.at(0);
  const configured = items.size > 0;
  const ready = selected?.state === 'ready' ? selected : null;
  return {
    configured,
    allInWater: configured && !selected,
    slots,
    extraInWater,
    available,
    selected: selected?.item ?? null,
    prepared: configured ? ready !== null : next.ready,
    summary: configured ? (ready?.summary ?? '') : setupSummary(next.details)
  };
};

export type GearBoard = ReturnType<typeof buildGearBoard>;

export const batchSelection = (
  board: GearBoard,
  targets: readonly RosterGear[]
) => {
  const available = new Set(
    board.slots
      .filter((slot) => slot.state === 'available')
      .map((slot) => slot.item)
  );
  for (const item of targets) {
    if (!available.delete(item)) return null;
  }
  const first = targets.at(0);
  if (!first) return null;
  return board.prepared ? board.selected : first;
};
