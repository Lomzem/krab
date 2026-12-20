<script lang="ts">
  import { tick } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { Button } from '@ui-sdk/svelte/button';
  import type { Fix, GearRow } from '#lib/features/trip/index.js';
  import type { LatLon } from '#lib/shared/lat-lon.js';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import {
    comparePickup,
    pickupOrder,
    pickupStops,
    planningNumber,
    validSpeed,
    validHaul,
    type StopEdit
  } from './pickup-planner';

  let {
    rows,
    fix,
    launch,
    now
  }: {
    rows: readonly GearRow[];
    fix: Fix | null;
    launch: LatLon | null;
    now: number;
  } = $props();

  const prefix = $props.id();
  const edits = new SvelteMap<string, StopEdit>();
  let order = $state.raw<string[]>([]);
  let speed = $state('6');
  let hauling = $state('2');
  let returnBy = $state('');
  let roundTrip = $state(false);
  let editing = $state<string | null>(null);
  let destination = $state('');
  const start = $derived(fix ?? launch);
  const route = $derived({
    start,
    end: roundTrip ? start : (launch ?? start),
    now,
    knots: planningNumber(speed),
    haul: planningNumber(hauling),
    deadline: returnBy ? Date.parse(returnBy) : null
  });
  const stops = $derived(pickupStops(rows, order, edits));
  const selected = $derived(stops.filter((stop) => stop.number));
  const missing = $derived(selected.find((stop) => !stop.position));
  const invalid = $derived(
    selected.find((stop) => stop.invalidExtra || stop.invalidSoak)
  );
  const invalidSpeed = $derived(!validSpeed(route.knots));
  const invalidHaul = $derived(!validHaul(route.haul));
  const { plan, suggestion } = $derived(comparePickup(stops, route));
  const target = $derived(
    /^\d+$/.test(destination) ? selected[Number(destination) - 1] : undefined
  );
  const movable = $derived(
    target && !target.edit.fixed && target.id !== editing
  );

  const change = (id: string, patch: StopEdit) => {
    edits.set(id, { ...edits.get(id), ...patch });
  };

  const select = (which: 'all' | 'none' | 'located') => {
    for (const stop of stops) {
      if (which === 'located' && stop.position) continue;
      change(stop.id, { skipped: which !== 'all' });
    }
  };

  const move = (id: string, button: HTMLElement) => {
    order = pickupOrder(stops, { id, to: Number(destination) });
    destination = '';
    void tick().then(() =>
      button.closest('li')?.scrollIntoView({ block: 'nearest' })
    );
  };

  const clock = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  });
  const dated = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
  const time = (at: number) => {
    const date = new Date(at);
    if (!Number.isFinite(date.getTime())) return 'Time unavailable';
    return date.toDateString() === new Date(now).toDateString()
      ? clock.format(date)
      : dated.format(date);
  };
  const margin = (deadline: number, at: number) => {
    const spare = Math.floor((deadline - at) / 60000);
    return spare < 0
      ? `${String(-spare)} min late`
      : `${String(spare)} min spare`;
  };
  const distance = (nm: number) => `${nm.toFixed(2)} nm`;
  const field = 'grid min-w-0 gap-1 text-sm font-semibold';
</script>

{#if !stops.length}
  <p>Nothing in the water</p>
{:else}
  <div
    class="@container grid min-w-0 gap-3 [overflow-wrap:anywhere] tabular-nums [&_:focus]:scroll-mt-36!"
  >
    <div
      class="sticky -top-4 z-10 -mt-4 border-b border-border bg-card pt-4 pb-2 compact:static"
    >
      <div
        class="flex flex-wrap items-baseline justify-between gap-x-2 font-semibold"
      >
        <h3>{selected.length} of {stops.length} selected</h3>
        {#if plan}<p>{distance(plan.distance)}</p>{/if}
      </div>
      <div aria-live="polite">
        {#if plan}
          <p
            class="text-control font-semibold {plan.late
              ? 'text-destructive'
              : 'text-primary-ink'}"
          >
            Return {time(plan.returnAt)}
          </p>
          {#if route.deadline !== null}
            <p class={plan.late ? 'font-semibold text-destructive' : ''}>
              {margin(route.deadline, plan.returnAt)}
            </p>
          {/if}
        {:else if !selected.length}
          <p>Select a pickup</p>
        {:else if missing}
          <p class="text-destructive">Missing position · {missing.name}</p>
        {:else if !start}
          <p>Waiting for a position</p>
        {:else if invalid}
          <p class="text-destructive">Check minutes · {invalid.name}</p>
        {:else}
          <p class="text-destructive">Check travel settings</p>
        {/if}
      </div>
      <p class="text-sm text-muted-foreground">
        Straight-line estimates · Not for navigation
      </p>
    </div>

    <div class="grid grid-cols-2 gap-2 @max-[16rem]:grid-cols-1">
      <div class={field}>
        <label for="{prefix}-speed">Speed (knots)</label>
        <UiInput
          id="{prefix}-speed"
          inputmode="decimal"
          bind:value={speed}
          aria-invalid={invalidSpeed}
        />
        {#if invalidSpeed}<p class="text-destructive">0.1 to 100 knots</p>{/if}
      </div>
      <div class={field}>
        <label for="{prefix}-haul">Pickup (min)</label>
        <UiInput
          id="{prefix}-haul"
          inputmode="decimal"
          bind:value={hauling}
          aria-invalid={invalidHaul}
        />
        {#if invalidHaul}<p class="text-destructive">0 to 1440 min</p>{/if}
      </div>
      <div class="col-span-full {field}">
        <label for="{prefix}-deadline">Return by (optional)</label>
        <UiInput
          type="datetime-local"
          id="{prefix}-deadline"
          bind:value={returnBy}
        />
      </div>
    </div>

    {#if launch && fix}
      <fieldset class="grid grid-cols-2 gap-2">
        <legend class="mb-1 text-sm font-semibold">Return to</legend>
        <UiButton
          size="compact"
          variant={roundTrip ? 'outline' : 'primary'}
          aria-pressed={!roundTrip}
          onclick={() => {
            roundTrip = false;
          }}>Launch</UiButton
        >
        <UiButton
          size="compact"
          variant={roundTrip ? 'primary' : 'outline'}
          aria-pressed={roundTrip}
          onclick={() => {
            roundTrip = true;
          }}>Current position</UiButton
        >
      </fieldset>
    {:else if start}
      <p class="text-sm">
        {fix ? 'Round trip from current position' : 'Round trip from launch'}
      </p>
    {/if}
    {#if plan && suggestion}
      {@const saved = Math.floor((plan.returnAt - suggestion.returnAt) / 60000)}
      <div class="grid gap-1">
        <p class="text-sm" id="{prefix}-estimate">
          {saved || '<1'} min earlier · {distance(suggestion.distance)}
          {#if route.deadline !== null}
            · <span
              class={suggestion.late ? 'font-semibold text-destructive' : ''}
            >
              {margin(route.deadline, suggestion.returnAt)}
            </span>
          {/if}
        </p>
        <UiButton
          aria-describedby="{prefix}-estimate"
          onclick={() => {
            order = suggestion.order;
          }}
          >{suggestion.readyFirst ? 'Ready first' : 'Use suggested order'} · Return
          {time(suggestion.returnAt)}</UiButton
        >
      </div>
    {/if}

    {#if missing || stops.length > 5}
      <div class="flex flex-wrap gap-2">
        {#if missing}
          <UiButton
            size="compact"
            onclick={() => {
              select('located');
            }}>Skip missing positions</UiButton
          >
        {/if}
        {#if stops.length > 5}
          <UiButton
            size="compact"
            onclick={() => {
              select('all');
            }}>Select all</UiButton
          >
          <UiButton
            size="compact"
            onclick={() => {
              select('none');
            }}>Clear selection</UiButton
          >
        {/if}
      </div>
    {/if}
    <ol class="divide-y divide-border border-y border-border">
      {#each stops as stop (stop.id)}
        {@const leg = plan?.legs.get(stop.id)}
        {@const open = editing === stop.id}
        <li class="scroll-mt-36 py-2">
          <div class="flex items-center gap-1">
            <Button
              class="flex min-h-12 min-w-0 flex-1 touch-manipulation items-center gap-2 rounded-control py-1 text-left {FOCUS_INSET} {PRESS}"
              aria-pressed={!!stop.number}
              onclick={() => {
                change(stop.id, { skipped: !!stop.number });
              }}
            >
              <Icon
                name={stop.number ? 'box-checked' : 'box'}
                class={stop.number
                  ? 'text-primary-ink'
                  : 'text-muted-foreground'}
              />
              <span class="grid min-w-0 gap-0.5 text-sm text-muted-foreground">
                <span class="text-base font-semibold text-foreground"
                  >{stop.number
                    ? `${String(stop.number)} · `
                    : ''}{stop.name}</span
                >
                {#if stop.label}<span>{stop.label}</span>{/if}
                {#if !stop.position}<span class="text-destructive"
                    >No position</span
                  >
                {:else if stop.rough}<span
                    >Rough position ±{stop.rough.short}</span
                  >{/if}
                {#if stop.number}
                  {#if stop.edit.fixed}<span>Fixed stop</span>{/if}
                  {#if stop.invalidExtra || stop.invalidSoak}<span
                      class="text-destructive">Check minutes</span
                    >
                  {:else if stop.target !== null || stop.edit.soak}<span
                      >Ready {time(stop.readyAt)}</span
                    >{/if}
                  {#if stop.extra > 0 && !stop.invalidExtra}<span
                      >Extra travel {stop.extra} min</span
                    >{/if}
                  {#if leg}
                    <span>{distance(leg.nm)} · Pick up {time(leg.at)}</span>
                    {#if leg.wait > 0}<span
                        >Wait {Math.ceil(leg.wait / 60000)} min</span
                      >{/if}
                    {#if leg.late}<span class="font-semibold text-destructive"
                        >Too late to return</span
                      >{/if}
                  {/if}
                {:else}<span>Skipped</span>{/if}
              </span>
            </Button>
            {#if stop.number}
              <UiButton
                size="compact"
                aria-expanded={open}
                aria-label="{open ? 'Done' : 'Edit'} {stop.name}"
                onclick={() => {
                  editing = open ? null : stop.id;
                  destination = '';
                }}>{open ? 'Done' : 'Edit'}</UiButton
              >
            {/if}
          </div>
          {#if open && stop.number}
            <div
              class="mt-2 grid grid-cols-2 items-end gap-2 @max-[16rem]:grid-cols-1"
            >
              <UiButton
                class="col-span-full"
                size="compact"
                aria-pressed={!!stop.edit.fixed}
                variant={stop.edit.fixed ? 'primary' : 'outline'}
                onclick={() => {
                  order = stops.map((item) => item.id);
                  change(stop.id, { fixed: !stop.edit.fixed });
                }}>Fix stop {stop.number}</UiButton
              >
              {#if !stop.edit.fixed && selected.length > 1}
                <div class={field}>
                  <label for="{prefix}-move">Move to stop</label>
                  <UiInput
                    id="{prefix}-move"
                    inputmode="numeric"
                    bind:value={destination}
                    placeholder={String(stop.number)}
                  />
                </div>
                <UiButton
                  disabled={!movable}
                  onclick={(event: MouseEvent) => {
                    if (event.currentTarget instanceof HTMLElement)
                      move(stop.id, event.currentTarget);
                  }}>Move</UiButton
                >
                {#if destination && !movable}
                  <p class="col-span-full text-sm text-destructive">
                    {target?.edit.fixed ? 'Fixed stop' : 'Choose another stop'}
                  </p>
                {/if}
              {/if}
              <div class={field}>
                <label for="{prefix}-soak">Minimum soak (min)</label>
                <UiInput
                  aria-invalid={stop.invalidSoak}
                  id="{prefix}-soak"
                  inputmode="decimal"
                  placeholder="0"
                  bind:value={
                    () => stop.edit.soak ?? '',
                    (soak: string) => {
                      change(stop.id, { soak });
                    }
                  }
                />
              </div>
              <div class={field}>
                <label for="{prefix}-extra">Extra travel (min)</label>
                <UiInput
                  aria-invalid={stop.invalidExtra}
                  id="{prefix}-extra"
                  inputmode="decimal"
                  placeholder="0"
                  bind:value={
                    () => stop.edit.extra ?? '',
                    (extra: string) => {
                      change(stop.id, { extra });
                    }
                  }
                />
              </div>
              {#if stop.invalidSoak}<p
                  class="col-span-full text-sm text-destructive"
                >
                  Soak 0 to 10080 min
                </p>{/if}
              {#if stop.invalidExtra}<p
                  class="col-span-full text-sm text-destructive"
                >
                  Travel 0 to 1440 min
                </p>{/if}
              {#if stop.target !== null}<p class="col-span-full text-sm">
                  Alarm target {time(stop.target)}
                </p>{/if}
            </div>
          {/if}
        </li>
      {/each}
    </ol>
    {#if plan}<p>Return leg · {distance(plan.home)}</p>{/if}
  </div>
{/if}
