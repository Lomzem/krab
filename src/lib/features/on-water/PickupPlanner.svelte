<script lang="ts">
  import { tick } from 'svelte';
  import { Button } from '@ui-sdk/svelte/button';
  import type { Fix, GearRow } from '#lib/features/trip/index.js';
  import type { LatLon } from '#lib/shared/lat-lon.js';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import type { PickupDraft } from './pickup-draft.svelte';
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
    draft,
    rows,
    fix,
    launch,
    now
  }: {
    draft: PickupDraft;
    rows: readonly GearRow[];
    fix: Fix | null;
    launch: LatLon | null;
    now: number;
  } = $props();

  const prefix = $props.id();
  let settingsOpen = $state(false);
  const start = $derived(fix ?? launch);
  const route = $derived({
    start,
    end: draft.roundTrip ? start : (launch ?? start),
    now,
    knots: planningNumber(draft.speed),
    haul: planningNumber(draft.hauling),
    deadline: draft.returnBy ? Date.parse(draft.returnBy) : null
  });
  const stops = $derived(pickupStops(rows, draft.order, draft.edits));
  const selected = $derived(stops.filter((stop) => stop.number));
  const missing = $derived(selected.find((stop) => !stop.position));
  const invalid = $derived(
    selected.find((stop) => stop.invalidExtra || stop.invalidSoak)
  );
  const invalidSpeed = $derived(!validSpeed(route.knots));
  const invalidHaul = $derived(!validHaul(route.haul));
  const { plan, suggestion } = $derived(comparePickup(stops, route));
  const target = $derived(
    /^\d+$/.test(draft.destination)
      ? selected[Number(draft.destination) - 1]
      : undefined
  );
  const movable = $derived(
    target && !target.edit.fixed && target.id !== draft.editing
  );

  const change = (id: string, patch: StopEdit) => {
    draft.edits.set(id, { ...draft.edits.get(id), ...patch });
  };

  const select = (which: 'all' | 'none' | 'located') => {
    for (const stop of stops) {
      if (which === 'located' && stop.position) continue;
      change(stop.id, { skipped: which !== 'all' });
    }
  };

  const move = (id: string, button: HTMLElement) => {
    draft.order = pickupOrder(stops, { id, to: Number(draft.destination) });
    draft.destination = '';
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
      <div aria-live="polite">
        {#if plan}
          <div
            class="flex flex-wrap items-baseline justify-between gap-x-2 font-semibold {plan.late
              ? 'text-destructive'
              : 'text-primary-ink'}"
          >
            <h3 class="text-title">Return {time(plan.returnAt)}</h3>
            {#if route.deadline !== null}
              <p>{margin(route.deadline, plan.returnAt)}</p>
            {/if}
          </div>
          <div
            class="flex flex-wrap justify-between gap-x-2 text-sm text-muted-foreground"
          >
            <p>Straight-line estimates</p>
            <p>{distance(plan.distance)}</p>
          </div>
        {:else if !selected.length}
          <p>Select a pickup</p>
        {:else if missing}
          <p class="text-destructive">Missing position · {missing.name}</p>
        {:else if !start}
          <p>Waiting for a position</p>
        {:else if invalid}
          <p class="text-destructive">Check minutes · {invalid.name}</p>
        {:else}
          <p class="text-destructive">Check trip settings</p>
        {/if}
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-x-2">
      <p class="text-sm text-muted-foreground">
        {selected.length} of {stops.length} selected
      </p>
      <UiButton
        size="compact"
        aria-expanded={settingsOpen}
        onclick={() => {
          settingsOpen = !settingsOpen;
        }}
      >
        Trip settings
        <Icon name="forward" size={18} class={[settingsOpen && 'rotate-90']} />
      </UiButton>
    </div>
    {#if settingsOpen}
      <div class="grid grid-cols-2 gap-2 @max-[16rem]:grid-cols-1">
        <div class={field}>
          <label for="{prefix}-speed">Speed (knots)</label>
          <UiInput
            id="{prefix}-speed"
            inputmode="decimal"
            bind:value={draft.speed}
            aria-invalid={invalidSpeed}
          />
          {#if invalidSpeed}<p class="text-destructive">
              0.1 to 100 knots
            </p>{/if}
        </div>
        <div class={field}>
          <label for="{prefix}-haul">Pickup (min)</label>
          <UiInput
            id="{prefix}-haul"
            inputmode="decimal"
            bind:value={draft.hauling}
            aria-invalid={invalidHaul}
          />
          {#if invalidHaul}<p class="text-destructive">0 to 1440 min</p>{/if}
        </div>
        <div class="col-span-full {field}">
          <label for="{prefix}-deadline">Return by</label>
          <UiInput
            type="datetime-local"
            id="{prefix}-deadline"
            bind:value={draft.returnBy}
          />
        </div>
      </div>

      {#if launch && fix}
        <fieldset class="grid grid-cols-2 gap-2">
          <legend class="mb-1 text-sm font-semibold">Return to</legend>
          <UiButton
            size="compact"
            variant={draft.roundTrip ? 'outline' : 'primary'}
            aria-pressed={!draft.roundTrip}
            onclick={() => {
              draft.roundTrip = false;
            }}>Launch</UiButton
          >
          <UiButton
            size="compact"
            variant={draft.roundTrip ? 'primary' : 'outline'}
            aria-pressed={draft.roundTrip}
            onclick={() => {
              draft.roundTrip = true;
            }}>Current position</UiButton
          >
        </fieldset>
      {:else if start}
        <p class="text-sm">
          {fix ? 'Round trip from current position' : 'Round trip from launch'}
        </p>
      {/if}
    {/if}
    {#if plan && suggestion}
      {@const saved = Math.floor((plan.returnAt - suggestion.returnAt) / 60000)}
      <div class="grid gap-1">
        <p class="text-sm" id="{prefix}-estimate">
          {saved || '<1'} min earlier
          {#if suggestion.distance > 0}
            · {distance(suggestion.distance)}{/if}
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
            draft.order = suggestion.order;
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
        {@const open = draft.editing === stop.id}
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
                  {:else if stop.target !== null || stop.edit.soak || leg?.wait}<span
                      >Ready {time(stop.readyAt)}</span
                    >{/if}
                  {#if stop.extra > 0 && !stop.invalidExtra}<span
                      >Extra travel {stop.extra} min</span
                    >{/if}
                  {#if leg}
                    <span>
                      {#if leg.wait > 0}
                        Wait {Math.ceil(leg.wait / 60000)} min
                      {:else}
                        Pick up {time(leg.at)}
                      {/if}
                      {#if leg.nm > 0}
                        · {distance(leg.nm)}{/if}
                    </span>
                    {#if leg.late}<span class="font-semibold text-destructive"
                        >Late return</span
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
                  draft.editing = open ? null : stop.id;
                  draft.destination = '';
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
                  draft.order = stops.map((item) => item.id);
                  change(stop.id, { fixed: !stop.edit.fixed });
                }}>Fix stop {stop.number}</UiButton
              >
              {#if !stop.edit.fixed && selected.length > 1}
                <div class={field}>
                  <label for="{prefix}-move">Move to stop</label>
                  <UiInput
                    id="{prefix}-move"
                    inputmode="numeric"
                    bind:value={draft.destination}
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
                {#if draft.destination && !movable}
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
    {#if plan && plan.home > 0}
      <p class="text-sm text-muted-foreground">
        Return leg · {distance(plan.home)}
      </p>
    {/if}
  </div>
{/if}
