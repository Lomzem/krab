import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { isInWater, type GearRow } from '#lib/features/trip/index.js';
import type { StopEdit } from './pickup-planner';

export class PickupDraft {
  readonly edits = new SvelteMap<string, StopEdit>();
  order = $state.raw<string[]>([]);
  speed = $state('6');
  hauling = $state('2');
  returnBy = $state('');
  roundTrip = $state(false);
  editing = $state<string | null>(null);
  destination = $state('');

  retain(rows: readonly GearRow[]) {
    if (!this.order.length && !this.edits.size && this.editing === null) return;
    const ids = new SvelteSet(
      rows.filter(({ drop }) => isInWater(drop)).map(({ drop }) => drop.id)
    );
    for (const id of this.edits.keys()) {
      if (!ids.has(id)) this.edits.delete(id);
    }
    const order = this.order.filter((id) => ids.has(id));
    if (order.length !== this.order.length) this.order = order;
    if (this.editing !== null && !ids.has(this.editing)) {
      this.editing = null;
      this.destination = '';
    }
  }
}
