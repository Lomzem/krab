<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import { SvelteMap } from 'svelte/reactivity';
  import { FOCUS } from '#lib/shared/control-states.js';
  import Icon from '#lib/shared/Icon.svelte';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import {
    arrowDeg,
    BearingArrow,
    type CompassState
  } from '#lib/features/compass/index.js';
  import {
    dayGroups,
    gearCodeKey,
    type ActiveGear,
    type CollectedRow,
    type GearRow
  } from '#lib/features/trip/index.js';
  import DayMarker from './DayMarker.svelte';
  import ListTotal from './ListTotal.svelte';
  import GearListRow from './GearListRow.svelte';
  import type { BoardSlot, GearBoard, RosterGear } from './roster.svelte';

  let {
    gear,
    board,
    compass,
    onopen,
    onprepare,
    onmanage,
    canEnd,
    onend,
    endedTrip,
    onviewended,
    attachEndButton,
    attachRosterButton,
    heading = $bindable()
  }: {
    gear: ActiveGear | null;
    board: GearBoard;
    compass: CompassState;
    onopen: (dropId: string, opener: HTMLElement) => void;
    onprepare: (item: RosterGear, opener: HTMLElement) => void;
    onmanage: (opener: HTMLElement) => void;
    canEnd: boolean;
    onend: () => void;
    endedTrip: boolean;
    onviewended: () => void;
    attachEndButton: Attachment<HTMLButtonElement>;
    attachRosterButton: Attachment<HTMLButtonElement>;
    heading?: HTMLHeadingElement;
  } = $props();

  const collected = $derived(gear?.collected ?? []);
  const ready = $derived(
    board.available.filter((slot) => slot.state === 'ready').length
  );
  const inWaterByDay = $derived(dayGroups(board.extraInWater));
  const collectedByDay = $derived(dayGroups(collected));
  const soakNumbers = $derived.by(() => {
    const numbers = new SvelteMap<string, number>();
    const groups = Map.groupBy(collected, (row) => gearCodeKey(row.name));
    for (const rows of groups.values()) {
      if (rows.length < 2) continue;
      rows.sort((a, b) => a.collectedAt - b.collectedAt);
      for (const [index, row] of rows.entries()) {
        numbers.set(row.drop.id, index + 1);
      }
    }
    return numbers;
  });

  const manage = (event: MouseEvent) => {
    if (event.currentTarget instanceof HTMLElement)
      onmanage(event.currentTarget);
  };

  const listClass =
    'divide-y divide-border overflow-hidden rounded-2xl bg-card shadow-sm';
  const groupClass = 'mb-2 text-control font-semibold tracking-tight';
</script>

{#snippet manageButton(empty = false)}
  <UiButton
    attach={attachRosterButton}
    variant={empty ? 'primary' : 'outline'}
    size={empty ? 'default' : 'compact'}
    aria-haspopup="dialog"
    onclick={manage}
  >
    <Icon name={board.configured ? 'edit' : 'plus'} size={18} />
    {board.configured ? 'My gear' : 'Add gear'}
  </UiButton>
{/snippet}

{#snippet gearRow(row: GearRow)}
  <GearListRow
    name={row.name}
    kind={row.gear.kind}
    drop={row.drop}
    state="in-water"
    onopen={(opener) => {
      onopen(row.drop.id, opener);
    }}
  >
    <span aria-hidden="true"
      >{row.timeInWater.short}
      <span class="inline-block">in the water</span></span
    >
    <span class="sr-only">In the water for {row.timeInWater.spoken}</span>
    {#if row.rough}
      <span class="block font-medium text-destructive">
        <span aria-hidden="true"
          >Rough position, within about {row.rough.short}</span
        >
        <span class="sr-only"
          >Rough position, within about {row.rough.spoken}</span
        >
      </span>
    {/if}
    {#snippet trailing()}
      {#if row.direction}
        {#if row.direction.atGear}
          <span class="text-control font-semibold text-foreground">At gear</span
          >
        {:else}
          <span
            class="flex flex-wrap items-center justify-end gap-1 text-foreground"
          >
            <BearingArrow
              degrees={arrowDeg(row.direction.bearingDeg, compass)}
            />
            <span aria-hidden="true" class="text-right">
              <strong
                class="block text-title font-bold tracking-tight tabular-nums"
                >{row.direction.distance}</strong
              >
              <span class="font-semibold text-muted-foreground"
                >{row.direction.pointShort}</span
              >
            </span>
            <span class="sr-only"
              >{row.direction.distanceSpoken} {row.direction.point}</span
            >
          </span>
        {/if}
      {:else if !row.drop.position}
        No position
      {/if}
    {/snippet}
  </GearListRow>
{/snippet}

{#snippet boardRow(slot: BoardSlot)}
  {#if slot.state === 'in-water'}
    {@render gearRow(slot.row)}
  {:else}
    <GearListRow
      kind={slot.item.kind}
      name={slot.item.code}
      state={slot.state}
      onopen={(opener) => {
        onprepare(slot.item, opener);
      }}
    >
      {#if slot.state === 'ready'}
        <span class="font-semibold text-primary-ink">Ready</span>
        {#if slot.summary}
          <span aria-hidden="true">&nbsp;·&nbsp;</span><span class="sr-only"
            >,
          </span>{slot.summary}
        {/if}
      {:else}
        Available
      {/if}
      {#snippet trailing()}
        {#if slot.state === 'ready'}
          <span class="text-primary-ink">Edit</span>
        {:else}
          Prepare
        {/if}
      {/snippet}
    </GearListRow>
  {/if}
{/snippet}

{#snippet collectedRows(shown: CollectedRow[])}
  <ul class={listClass}>
    {#each shown as row (row.drop.id)}
      <GearListRow
        name={row.name}
        kind={row.gear.kind}
        drop={row.drop}
        state="collected"
        soak={soakNumbers.get(row.drop.id)}
        onopen={(opener) => {
          onopen(row.drop.id, opener);
        }}
      >
        {row.catchText}
      </GearListRow>
    {/each}
  </ul>
{/snippet}

{#snippet gearRows(shown: readonly GearRow[])}
  <ul class={listClass}>
    {#each shown as row (row.drop.id)}
      {@render gearRow(row)}
    {/each}
  </ul>
{/snippet}

<div class="mx-auto w-full max-w-2xl px-4 pt-4 pb-8 sm:px-5 sm:pt-6">
  <header class="flex flex-wrap items-center justify-between gap-2">
    <h1
      bind:this={heading}
      tabindex="-1"
      class="rounded-control text-display font-bold tracking-tight {FOCUS}"
    >
      Gear
    </h1>
    {#if board.configured || gear}
      {@render manageButton()}
    {/if}
  </header>

  {#if board.configured || gear}
    <div
      class="mt-4 mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 sm:gap-x-10"
    >
      {#if gear}
        <ListTotal
          count={gear.inWater.length}
          label="in the water"
          spoken={gear.counts.inWater}
        />
        <ListTotal
          count={gear.collectedCount}
          label="collected"
          spoken={gear.counts.collected}
        />
        <UiButton
          attach={attachEndButton}
          variant="destructive-ghost"
          size="compact"
          class="ml-auto transition-opacity duration-0 aria-disabled:delay-500"
          aria-haspopup="dialog"
          aria-disabled={!canEnd}
          onclick={() => {
            if (canEnd) onend();
          }}>End trip</UiButton
        >
      {:else}
        <ListTotal count={ready} label="ready" />
        <ListTotal count={board.available.length - ready} label="available" />
      {/if}
    </div>

    {#if board.configured}
      <ul aria-label="My gear" class={listClass}>
        {#each board.slots as slot (slot.item.code)}
          {@render boardRow(slot)}
        {/each}
      </ul>
    {/if}
    {#if board.extraInWater.length > 0}
      <div
        role={board.configured ? 'region' : undefined}
        aria-labelledby={board.configured ? 'other-in-water-title' : undefined}
      >
        {#if board.configured}
          <h2 id="other-in-water-title" class="mt-6 {groupClass}">
            Other in water
          </h2>
        {/if}
        {#each inWaterByDay as group (group.day.number)}
          {@const id = `${board.configured ? 'extra-' : ''}day-${String(group.day.number)}-title`}
          <section
            aria-labelledby={board.configured
              ? `other-in-water-title ${id}`
              : id}
            class="mt-4"
          >
            {#if board.configured}
              <h3 {id} class="mb-2 text-sm font-semibold text-muted-foreground">
                <DayMarker day={group.day} size={16} />
              </h3>
            {:else}
              <h2 {id} class={groupClass}>
                <DayMarker day={group.day} size={18} />
              </h2>
            {/if}
            {@render gearRows(group.rows)}
          </section>
        {:else}
          {@render gearRows(board.extraInWater)}
        {/each}
      </div>
    {/if}

    {#if collected.length > 0}
      <section aria-labelledby="collected-title" class="mt-6">
        <h2 id="collected-title" class={groupClass}>Collected</h2>
        {#each collectedByDay as group (group.day.number)}
          <section
            aria-labelledby="collected-title collected-day-{group.day
              .number}-title"
            class="mt-4"
          >
            <h3
              id="collected-day-{group.day.number}-title"
              class="mb-2 text-sm font-semibold text-muted-foreground"
            >
              <DayMarker day={group.day} size={16} />
            </h3>
            {@render collectedRows(group.rows)}
          </section>
        {:else}
          {@render collectedRows(collected)}
        {/each}
      </section>
    {/if}
  {:else}
    <div
      class="flex flex-col items-center gap-4 pt-16 text-center compact:pt-4"
    >
      <Icon name="pot" size={56} class="text-muted-foreground" />
      <p class="text-title font-semibold tracking-tight">
        Nothing in the water
      </p>
      {@render manageButton(true)}
    </div>
  {/if}
  {#if !gear && endedTrip}
    <div class="mt-4 flex justify-center">
      <UiButton variant="outline" onclick={onviewended}
        >View ended trip <Icon name="forward" size={18} /></UiButton
      >
    </div>
  {/if}
</div>
