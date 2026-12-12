<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import type { Attachment } from 'svelte/attachments';
  import { SvelteMap } from 'svelte/reactivity';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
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
  import GearIcon from './GearIcon.svelte';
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
  const counts = $derived(gear?.counts ?? null);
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

  const rowClass = `flex min-h-16 w-full touch-manipulation items-center gap-3 px-3 py-2.5 text-left ${FOCUS_INSET} ${PRESS} active:bg-muted`;
  const listClass =
    'mx-3 overflow-hidden rounded-xl border border-border bg-card';
  const tileClass = 'grid size-10 flex-none place-items-center rounded-control';
</script>

<header
  class="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 pb-3"
>
  <div class="min-w-0">
    <h1
      bind:this={heading}
      tabindex="-1"
      class="rounded-control text-title font-semibold {FOCUS}"
    >
      Gear
    </h1>
    {#if counts}
      <p class="text-sm text-muted-foreground tabular-nums">
        {counts.inWater}<span aria-hidden="true">&nbsp;·</span><span
          class="sr-only">,</span
        >
        {counts.collected}
      </p>
    {/if}
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <UiButton
      attach={attachRosterButton}
      variant="outline"
      size="compact"
      class="flex-none px-3.5"
      aria-haspopup="dialog"
      onclick={manage}>{board.configured ? 'My gear' : 'Add gear'}</UiButton
    >
    {#if gear}
      <UiButton
        attach={attachEndButton}
        variant="outline"
        size="compact"
        class="flex-none px-3.5 transition-opacity duration-0 aria-disabled:delay-500"
        aria-haspopup="dialog"
        aria-disabled={!canEnd}
        onclick={() => {
          if (canEnd) onend();
        }}>End trip</UiButton
      >
    {/if}
  </div>
</header>

{#snippet dropLabel(label: string)}
  {#if label}
    <p
      class="line-clamp-2 text-sm leading-snug [overflow-wrap:anywhere] text-foreground"
    >
      {label}
    </p>
  {/if}
{/snippet}

{#snippet gearRows(shown: readonly GearRow[])}
  <ul class="@container {listClass}">
    {#each shown as row (row.drop.id)}
      {@render gearRow(row)}
    {/each}
  </ul>
{/snippet}

{#snippet gearRow(row: GearRow)}
  <li class="border-b border-border last:border-b-0">
    <Button
      class={[
        rowClass,
        row.direction ? '@max-2xs:flex-wrap' : '@max-[22rem]:flex-wrap'
      ]}
      data-drop={row.drop.id}
      onclick={(event) => {
        if (event.currentTarget instanceof HTMLElement)
          onopen(row.drop.id, event.currentTarget);
      }}
    >
      <span class="{tileClass} border border-border bg-card text-action"
        ><GearIcon kind={row.gear.kind} size={20} /></span
      >
      <div
        class={[
          'min-w-0 flex-1',
          row.direction
            ? '@max-2xs:basis-[calc(100%-3.25rem)]'
            : '@max-[22rem]:basis-[calc(100%-3.25rem)]'
        ]}
      >
        <p
          class="text-control leading-snug font-semibold [overflow-wrap:anywhere]"
        >
          {row.name}
        </p>
        {@render dropLabel(row.drop.label)}
        <p class="text-sm text-muted-foreground tabular-nums">
          <span aria-hidden="true">{row.timeInWater.short} in the water</span>
          <span class="sr-only">In the water for {row.timeInWater.spoken}</span>
        </p>
        {#if row.rough}
          <p class="text-sm font-medium text-destructive">
            <span aria-hidden="true"
              >Rough position, within about {row.rough.short}</span
            >
            <span class="sr-only"
              >Rough position, within about {row.rough.spoken}</span
            >
          </p>
        {/if}
      </div>
      {#if row.direction}
        {#if row.direction.atGear}
          <p class="text-title font-bold whitespace-nowrap @max-2xs:ml-auto">
            At gear
          </p>
        {:else}
          <div
            class="flex flex-wrap items-center justify-end gap-2 @max-2xs:ml-auto"
          >
            <BearingArrow
              degrees={arrowDeg(row.direction.bearingDeg, compass)}
            />
            <div class="text-right" aria-hidden="true">
              <p class="text-title font-bold whitespace-nowrap tabular-nums">
                {row.direction.distance}
              </p>
              <p class="text-xs font-semibold text-muted-foreground">
                {row.direction.pointShort}
              </p>
            </div>
            <span class="sr-only"
              >{row.direction.distanceSpoken} {row.direction.point}</span
            >
          </div>
        {/if}
      {:else if !row.drop.position}
        <p class="text-sm text-muted-foreground @max-[22rem]:ml-13">
          No position
        </p>
      {/if}
    </Button>
  </li>{/snippet}

{#snippet boardRow(slot: BoardSlot)}
  {#if slot.state === 'in-water'}
    {@render gearRow(slot.row)}
  {:else}
    {@const ready = slot.state === 'ready'}
    <li class="border-b border-border last:border-b-0">
      <Button
        class={rowClass}
        data-roster-code={slot.item.code}
        onclick={(event) => {
          if (event.currentTarget instanceof HTMLElement) {
            onprepare(slot.item, event.currentTarget);
          }
        }}
      >
        <span
          class={[
            tileClass,
            'border',
            ready
              ? 'border-primary-ink bg-accent text-accent-foreground'
              : 'border-border bg-secondary text-muted-foreground'
          ]}
        >
          <GearIcon kind={slot.item.kind} size={20} />
        </span>
        <div class="min-w-0 flex-1">
          <p
            class="text-control leading-snug font-semibold [overflow-wrap:anywhere]"
          >
            {slot.item.code}
          </p>
          {#if slot.state === 'ready'}
            <p class="text-sm [overflow-wrap:anywhere] tabular-nums">
              <span class="font-medium text-primary-ink">Ready</span>
              {#if slot.summary}
                <span class="text-muted-foreground" aria-hidden="true"
                  >&nbsp;·</span
                ><span class="sr-only">,</span>
                <span class="text-muted-foreground">{slot.summary}</span>
              {/if}
            </p>
          {:else}
            <p class="text-sm text-muted-foreground">Available</p>
          {/if}
        </div>
        <Icon
          name={ready ? 'edit' : 'forward'}
          size={16}
          class={ready ? 'text-primary-ink' : 'text-muted-foreground'}
        />
      </Button>
    </li>
  {/if}
{/snippet}

{#snippet collectedRows(shown: CollectedRow[])}
  <ul class={listClass}>
    {#each shown as item (item.drop.id)}
      {@const soak = soakNumbers.get(item.drop.id)}
      <li class="border-b border-border last:border-b-0">
        <Button
          class={rowClass}
          data-drop={item.drop.id}
          onclick={(event) => {
            if (event.currentTarget instanceof HTMLElement)
              onopen(item.drop.id, event.currentTarget);
          }}
        >
          <span class="{tileClass} bg-accent text-accent-foreground"
            ><GearIcon kind={item.gear.kind} size={20} /></span
          >
          <div class="min-w-0 flex-1">
            <p
              class="text-control leading-snug font-semibold [overflow-wrap:anywhere]"
            >
              {item.name}
              {#if soak}
                <span class="text-sm font-medium text-muted-foreground"
                  >Soak {soak}</span
                >
              {/if}
            </p>
            {@render dropLabel(item.drop.label)}
            <p class="text-sm text-muted-foreground">{item.catchText}</p>
          </div>
          <Icon name="forward" size={16} class="text-muted-foreground" />
        </Button>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet inWaterRows()}
  {#each inWaterByDay as group (group.day.number)}
    {@const id = `${board.configured ? 'extra-' : ''}day-${String(group.day.number)}-title`}
    <section
      aria-labelledby={board.configured ? `other-in-water-title ${id}` : id}
    >
      {#if board.configured}
        <h3
          {id}
          class="px-4 pt-2 pb-2 text-sm font-medium text-muted-foreground"
        >
          <DayMarker day={group.day} size={18} />
        </h3>
      {:else}
        <h2
          {id}
          class="px-4 pt-3 pb-2 text-sm font-semibold text-muted-foreground"
        >
          <DayMarker day={group.day} size={18} />
        </h2>
      {/if}
      {@render gearRows(group.rows)}
    </section>
  {:else}
    {@render gearRows(board.extraInWater)}
  {/each}
{/snippet}

{#if board.configured || gear}
  <div class="pt-1 pb-6">
    {#if board.configured}
      <ul aria-label="My gear" class="@container {listClass}">
        {#each board.slots as slot (slot.item.code)}
          {@render boardRow(slot)}
        {/each}
      </ul>
      {#if board.extraInWater.length > 0}
        <section aria-labelledby="other-in-water-title">
          <h2
            id="other-in-water-title"
            class="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground"
          >
            Other in water
          </h2>
          {@render inWaterRows()}
        </section>
      {/if}
    {:else if board.extraInWater.length > 0}
      {@render inWaterRows()}
    {/if}

    {#if collected.length > 0}
      <section aria-labelledby="collected-title">
        <h2
          id="collected-title"
          class="px-4 pt-5 pb-2 text-sm font-semibold text-muted-foreground"
        >
          Collected
        </h2>
        {#if collectedByDay.length > 0}
          {#each collectedByDay as group (group.day.number)}
            <section
              aria-labelledby="collected-title collected-day-{group.day
                .number}-title"
            >
              <h3
                id="collected-day-{group.day.number}-title"
                class="px-4 pt-2 pb-2 text-sm font-medium text-muted-foreground"
              >
                <DayMarker day={group.day} size={18} />
              </h3>
              {@render collectedRows(group.rows)}
            </section>
          {/each}
        {:else}
          {@render collectedRows(collected)}
        {/if}
      </section>
    {/if}
    {#if !gear && endedTrip}
      <div class="px-4 pt-4">
        <UiButton variant="outline" onclick={onviewended}
          >View ended trip</UiButton
        >
      </div>
    {/if}
  </div>
{:else}
  <div class="flex flex-col items-start gap-3 px-4 pb-6">
    <p class="text-base">Nothing in the water</p>
    {#if endedTrip}
      <UiButton variant="outline" onclick={onviewended}
        >View ended trip</UiButton
      >
    {/if}
  </div>
{/if}
