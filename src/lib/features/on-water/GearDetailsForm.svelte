<script lang="ts">
  import { elementRef } from '#lib/shared/element-ref.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiSeparator from '#lib/shared/ui/UiSeparator.svelte';
  import { tick, untrack, type Snippet } from 'svelte';
  import {
    canChangeKind,
    canDropAgain,
    KIND_NAMES,
    timeInWater,
    type Drop
  } from '#lib/features/trip/index.js';
  import CatchField from './CatchField.svelte';
  import ChangeLabel from './ChangeLabel.svelte';
  import DetailsFields from './DetailsFields.svelte';
  import type { CatchDraft, InvalidField } from './details-draft';
  import type { GearSheetSession, SheetDraft } from './gear-sheet.svelte';
  import type { GearRoster } from './roster.svelte';
  import KindField from './KindField.svelte';

  const fieldId = (field: InvalidField) => {
    if (field === 'bait') return 'bait-search';
    return field === 'depth' ? 'depth' : `${field}-count`;
  };

  let {
    session,
    roster,
    draft: opened,
    formId,
    now,
    denied = false,
    direction
  }: {
    session: GearSheetSession;
    roster: GearRoster;
    draft: SheetDraft;
    formId: string;
    now: number;
    denied?: boolean;
    direction?: Snippet<[Drop]>;
  } = $props();

  const draft = untrack(() => opened);
  const subject = $derived(draft.subject);
  const drop = $derived(subject.drop);
  const stored = $derived(subject.gear.kind);
  const idPrefix = $derived(`gear-${drop.id}`);
  const collectedAt = $derived(drop.collectedAt);
  const inWater = $derived(timeInWater(drop, now));
  const baits = untrack(() => subject.baits);
  const busy = $derived(session.busy);
  const refused = $derived(session.refusal?.invalid ?? []);
  const catchRefused = $derived(
    refused.some((field) => field !== 'bait' && field !== 'depth') ||
      session.problem === 'catch'
  );
  let wasCollected = untrack(() => drop.collectedAt !== null);
  let collectButton = $state<HTMLButtonElement>();
  let catchHeading = $state<HTMLHeadingElement>();

  $effect(() => {
    const collected = collectedAt !== null;
    if (collected === wasCollected) return;
    wasCollected = collected;
    void tick().then(() => {
      (collected ? catchHeading : collectButton)?.focus();
    });
  });

  $effect(() => {
    const first = session.refusal?.invalid.at(0);
    if (!first) return;
    void tick().then(() => {
      const input = document.getElementById(`${idPrefix}-${fieldId(first)}`);
      input?.focus({ preventScroll: true });
      if (first !== 'bait') {
        const hint = first === 'depth' ? 'depth-field' : 'catch-note';
        document
          .getElementById(`${idPrefix}-${hint}`)
          ?.scrollIntoView({ block: first === 'depth' ? 'end' : 'nearest' });
      }
      input?.scrollIntoView({ block: 'nearest' });
    });
  });

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    session.save();
  };
</script>

<form id={formId} class="grid grid-cols-1 gap-4" onsubmit={submit} novalidate>
  {#if collectedAt === null && subject.trip.endedAt !== null}
    <p class="text-base font-medium">Uncollected</p>
    {#if session.from === 'list' && drop.position}
      <UiButton
        variant="outline"
        class="w-full"
        aria-disabled={busy}
        onclick={() => {
          session.showOnMap();
        }}>Show on map</UiButton
      >
    {/if}
  {:else if collectedAt === null}
    <div class="grid gap-3">
      <div
        class="flex min-h-18 flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-3"
      >
        <p>
          <span aria-hidden="true"
            ><span class="block text-title font-bold tabular-nums"
              >{inWater.short}</span
            >
            <span class="block text-sm text-muted-foreground">in the water</span
            ></span
          >
          <span class="sr-only">In the water for {inWater.spoken}</span>
        </p>
        {@render direction?.(drop)}
      </div>
      <div class="flex flex-wrap gap-2">
        <UiButton
          variant="action"
          attach={elementRef<HTMLButtonElement>((element) => {
            collectButton = element;
          })}
          class="flex-[1.35_1_8rem]"
          aria-disabled={busy}
          onclick={() => {
            session.collect();
          }}>Collect</UiButton
        >
        <UiButton
          variant="outline"
          class="flex-[1_0_auto]"
          aria-disabled={busy}
          onclick={() => {
            session.move();
          }}>Move here</UiButton
        >
        {#if session.from === 'list' && drop.position}
          <UiButton
            variant="outline"
            class="flex-[1_0_auto]"
            aria-disabled={busy}
            onclick={() => {
              session.showOnMap();
            }}>Show on map</UiButton
          >
        {/if}
      </div>
    </div>
  {:else}
    <CatchField
      value={draft.catchOf(drop)}
      {idPrefix}
      invalid={catchRefused}
      bind:heading={catchHeading}
      onchange={(next: CatchDraft | null) => {
        draft.typeCatch(drop, next);
      }}
    />
    {#if canDropAgain(subject.trip, drop) && roster.canRepeat(subject.gear)}
      <UiButton
        variant="accent-outline"
        class="w-full [overflow-wrap:anywhere]"
        aria-disabled={busy || session.saving}
        onclick={() => {
          session.dropAgain();
        }}
      >
        Drop {subject.gear.code ?? KIND_NAMES[stored].toLowerCase()} again
        {denied ? 'without position' : 'here'}
      </UiButton>
    {/if}
    {#if session.from === 'list' && drop.position}
      <UiButton
        variant="outline"
        class="w-full"
        aria-disabled={busy}
        onclick={() => {
          session.showOnMap();
        }}>Show on map</UiButton
      >
    {/if}
  {/if}
  <UiSeparator />
  <ChangeLabel {session} roster={roster.items} />
  {#snippet kindField()}
    <KindField
      bind:kind={draft.kind}
      {stored}
      locked={!canChangeKind(subject.trip, drop.gearId)}
      {idPrefix}
    />
  {/snippet}
  <DetailsFields
    gear={subject.gear.code ? undefined : kindField}
    hideLabel={!!subject.gear.code}
    bind:draft={draft.details}
    bind:baitSearch={draft.baitSearch}
    {baits}
    {idPrefix}
    onescape={() => {
      session.dismiss();
    }}
  />
</form>
