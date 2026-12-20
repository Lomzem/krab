<script lang="ts">
  import { elementRef } from '#lib/shared/element-ref.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { Button } from '@ui-sdk/svelte/button';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import { tick, untrack, type Snippet } from 'svelte';
  import {
    canChangeKind,
    canDropAgain,
    isInWater,
    KIND_NAMES,
    roughness,
    timeInWater,
    type Drop
  } from '#lib/features/trip/index.js';
  import SoakControls from './SoakControls.svelte';
  import CatchField from './CatchField.svelte';
  import ChangeLabel from './ChangeLabel.svelte';
  import DetailsFields from './DetailsFields.svelte';
  import {
    checkDetails,
    type CatchDraft,
    type InvalidField
  } from './details-draft';
  import type { GearSheetSession, SheetDraft } from './gear-sheet.svelte';
  import type { GearRoster } from './roster.svelte';
  import KindField from './KindField.svelte';

  const fieldId = (field: InvalidField) => {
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
  const canShowOnMap = $derived(
    drop.position && (session.from === 'list' || session.from === 'area')
  );
  const rough = $derived(roughness(drop.position));
  const stored = $derived(subject.gear.kind);
  const idPrefix = $derived(`gear-${drop.id}`);
  const inWater = $derived(isInWater(drop));
  const repeat = $derived(
    canDropAgain(subject.trip, drop)
      ? roster.repeatFor(subject.gear, checkDetails(draft.of(drop).details))
      : null
  );
  const repeatSummary = $derived(repeat?.summary ?? '');
  const retrievalStatus = $derived.by(() => {
    if (drop.liftedAt === undefined) return 'Collected';
    return subject.trip.endedAt === null ? 'Aboard' : 'Brought aboard';
  });
  const soak = $derived(timeInWater(drop, now));
  const suggestions = untrack(() => subject.suggestions);
  const busy = $derived(session.busy);
  const refused = $derived(session.refusal?.invalid ?? []);
  const catchRefused = $derived(
    refused.some((field) => field !== 'depth') || session.problem === 'catch'
  );
  const detailsCue = $derived(
    [
      draft.details.bait,
      draft.details.depth.trim() && `${draft.details.depth.trim()} ft`,
      subject.gear.code ? '' : draft.details.label
    ]
      .filter(Boolean)
      .join(' · ')
  );
  let detailsOpen = $state(false);
  const detailsShown = $derived(inWater || detailsOpen);
  let wasCollected = untrack(() => drop.collectedAt !== null);
  let collectButton = $state<HTMLButtonElement>();
  let catchHeading = $state<HTMLHeadingElement>();

  $effect(() => {
    const collected = drop.collectedAt !== null;
    if (collected === wasCollected) return;
    wasCollected = collected;
    void tick().then(() => {
      (collected ? catchHeading : collectButton)?.focus();
    });
  });

  $effect(() => {
    const first = session.refusal?.invalid.at(0);
    if (!first) return;
    if (first === 'depth') detailsOpen = true;
    void tick().then(() => {
      const input = document.getElementById(`${idPrefix}-${fieldId(first)}`);
      input?.focus({ preventScroll: true });
      const hint = first === 'depth' ? 'depth-field' : 'catch-note';
      document
        .getElementById(`${idPrefix}-${hint}`)
        ?.scrollIntoView({ block: first === 'depth' ? 'end' : 'nearest' });
      input?.scrollIntoView({ block: 'nearest' });
    });
  });

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    session.save();
    if (session.writing) event.submitter?.focus({ preventScroll: true });
  };
</script>

<form id={formId} class="grid grid-cols-1 gap-6" onsubmit={submit} novalidate>
  {#if rough}
    <p class="flex items-center gap-2 text-base font-semibold">
      <Icon name="alert" size={20} class="flex-none text-warning" />
      <span aria-hidden="true">Rough position, within about {rough.short}</span>
      <span class="sr-only">Rough position, within about {rough.spoken}</span>
    </p>
  {/if}
  {#if inWater && subject.trip.endedAt !== null}
    <div class="grid gap-3">
      <p class="text-title font-semibold">Uncollected</p>
      {#if canShowOnMap}
        <UiButton
          size="compact"
          class="justify-self-start"
          aria-disabled={busy}
          onclick={() => {
            session.showOnMap();
          }}>Show on map</UiButton
        >
      {/if}
    </div>
  {:else if inWater}
    <div class="grid gap-3">
      <div
        class="flex min-h-20 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-panel bg-secondary px-4 py-3"
      >
        <p>
          <span aria-hidden="true"
            ><span class="block text-display font-semibold tabular-nums"
              >{soak.short}</span
            >
            <span class="block text-sm text-muted-foreground">in the water</span
            ></span
          >
          <span class="sr-only">In the water for {soak.spoken}</span>
        </p>
        {@render direction?.(drop)}
      </div>
      <UiButton
        variant="action"
        attach={elementRef<HTMLButtonElement>((element) => {
          collectButton = element;
        })}
        class="min-h-14 w-full text-title"
        aria-disabled={busy || session.remoteDeleted}
        pending={session.pendingControl === 'collect'}
        onclick={() => {
          session.collect();
        }}>Collect</UiButton
      >
      <div
        class="grid grid-cols-2 gap-x-2 gap-y-1 text-center [overflow-wrap:anywhere]"
      >
        <UiButton
          size="compact"
          aria-describedby="{idPrefix}-lift"
          aria-disabled={busy || session.saving || session.remoteDeleted}
          pending={session.pendingControl === 'lift'}
          onclick={() => {
            session.lift();
          }}>Bring aboard</UiButton
        >
        <UiButton
          size="compact"
          aria-describedby="{idPrefix}-move"
          aria-disabled={busy || session.saving || session.remoteDeleted}
          pending={session.pendingControl === 'move'}
          onclick={() => {
            session.move();
          }}>Move here</UiButton
        >
        <p
          id="{idPrefix}-lift"
          class="text-sm font-medium text-muted-foreground"
        >
          Stops the soak
        </p>
        <p
          id="{idPrefix}-move"
          class="text-sm font-medium text-muted-foreground"
        >
          {drop.alarm?.minutes
            ? 'Restarts soak, clears alarm'
            : 'Restarts the soak'}
        </p>
      </div>
      {#key [drop.id, drop.placementId, drop.alarm?.id, drop.correction?.id].join(':')}<SoakControls
          {session}
          {drop}
          {now}
          {idPrefix}
        />{/key}
      {#if canShowOnMap}
        <UiButton
          size="compact"
          aria-disabled={busy}
          onclick={() => {
            session.showOnMap();
          }}>Show on map</UiButton
        >
      {/if}
    </div>
  {:else}
    <div class="grid gap-5">
      <p class="flex flex-wrap items-center gap-2.5">
        <span
          class="grid size-7 flex-none place-items-center rounded-full bg-accent text-accent-foreground"
          ><Icon name="check" size={18} /></span
        >
        <span class="text-control font-semibold">{retrievalStatus}</span>
        <span class="ml-auto text-base text-muted-foreground tabular-nums"
          >Soaked <span aria-hidden="true">{soak.short}</span><span
            class="sr-only">{soak.spoken}</span
          ></span
        >
      </p>
      {#if drop.collectedAt !== null}
        <CatchField
          disabled={session.fieldsLocked}
          value={draft.catchOf(drop)}
          {idPrefix}
          invalid={catchRefused}
          bind:heading={catchHeading}
          onchange={(next: CatchDraft | null) => {
            draft.typeCatch(drop, next);
          }}
        />
      {/if}
      {#if repeat}
        {@const name = subject.gear.code ?? KIND_NAMES[stored].toLowerCase()}
        <UiButton
          variant="accent-outline"
          class="w-full flex-col gap-0.5 [overflow-wrap:anywhere]"
          aria-describedby={repeatSummary ? `${idPrefix}-repeat` : undefined}
          aria-disabled={session.repeatBlocked}
          pending={session.pendingControl === 'again'}
          onclick={() => {
            session.dropAgain();
          }}
        >
          {#if session.dirty}
            Save & drop {name} {denied ? 'without position' : 'again here'}
          {:else}
            Drop {name} again {denied ? 'without position' : 'here'}
          {/if}
          {#if repeatSummary}
            <span
              id="{idPrefix}-repeat"
              aria-hidden="true"
              class="max-w-full text-sm font-medium tabular-nums"
              >{repeatSummary}</span
            >
          {/if}
        </UiButton>
      {/if}
      {#if canShowOnMap && (drop.collectedAt !== null || subject.trip.endedAt !== null)}
        <UiButton
          size="compact"
          class="w-full"
          aria-disabled={busy}
          onclick={() => {
            session.showOnMap();
          }}>Show on map</UiButton
        >
      {/if}
    </div>
  {/if}
  <div class="grid gap-4">
    {#if inWater}
      <h3 class="text-base font-semibold text-muted-foreground">Details</h3>
    {:else}
      <Button
        class="-mx-2 flex min-h-12 min-w-0 touch-manipulation items-center gap-3 rounded-control px-2 text-left {FOCUS} {PRESS} active:bg-muted"
        aria-expanded={detailsShown}
        aria-controls="{idPrefix}-details"
        onclick={() => {
          detailsOpen = !detailsOpen;
        }}
      >
        <span class="text-base font-semibold text-muted-foreground"
          >{repeat?.details ? 'Last soak' : 'Details'}</span
        >
        <span class="min-w-0 flex-1 truncate text-base text-muted-foreground"
          >{detailsShown ? '' : detailsCue}</span
        >
        <Icon
          name="forward"
          size={18}
          class={[
            'text-muted-foreground transition-transform duration-80 ease-out motion-reduce:transition-none',
            detailsShown && 'rotate-90'
          ]}
        />
      </Button>
    {/if}
    {#if detailsShown}
      <fieldset
        id="{idPrefix}-details"
        disabled={session.fieldsLocked}
        class="grid min-w-0 gap-4"
      >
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
          {suggestions}
          {idPrefix}
          onescape={() => {
            session.dismiss();
          }}
        />
      </fieldset>
    {/if}
  </div>
</form>
