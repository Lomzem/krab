<script lang="ts">
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { tick, untrack } from 'svelte';
  import { KIND_NAMES, KINDS, type Kind } from '#lib/features/trip/index.js';
  import { FOCUS } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import UiSeparator from '#lib/shared/ui/UiSeparator.svelte';
  import Confirm from './Confirm.svelte';
  import { PROBLEM } from './controls';
  import GearIcon from './GearIcon.svelte';
  import type { Notice } from './on-water.svelte';
  import type {
    AddRosterOutcome,
    BoardSlot,
    GearRoster,
    RosterGear
  } from './roster.svelte';
  import Sheet from './Sheet.svelte';

  const ERRORS: Record<Exclude<AddRosterOutcome, 'added'>, string> = {
    empty: 'Enter a name',
    duplicate: 'Name already used'
  };

  let {
    open,
    roster,
    slots,
    onclose,
    returnFocus,
    notice
  }: {
    open: boolean;
    roster: GearRoster;
    slots: readonly BoardSlot[];
    onclose: () => void;
    returnFocus: () => HTMLElement | null | undefined;
    notice: Notice | null;
  } = $props();

  let kind = $state<Kind>('pot');
  let draftCode = $state('');
  let problem = $state<Exclude<AddRosterOutcome, 'added'> | null>(null);
  let confirming = $state.raw<RosterGear | null>(null);
  let confirmOpener: HTMLElement | null = null;

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      draftCode = '';
      problem = null;
      confirming = null;
      confirmOpener = null;
    });
  });

  const errorText = $derived(problem ? ERRORS[problem] : null);
  const inWater = $derived(
    slots.some(({ item, state }) => item === confirming && state === 'in-water')
  );

  const focusName = () => {
    const input = document.getElementById('roster-name');
    if (input instanceof HTMLElement) input.focus({ preventScroll: true });
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const outcome = roster.add(draftCode, kind);
    if (outcome === 'added') draftCode = '';
    problem = outcome === 'added' ? null : outcome;
    await tick();
    focusName();
  };

  const remove = async (item: RosterGear) => {
    confirming = null;
    confirmOpener = null;
    roster.remove(item.code);
    await tick();
    focusName();
  };

  const confirmReturnFocus = () =>
    confirmOpener?.isConnected
      ? confirmOpener
      : (document.getElementById('roster-name') ?? undefined);
</script>

{#snippet warning()}<p>Still in the water</p>{/snippet}

<Sheet
  {open}
  onclose={() => {
    if (confirming) {
      confirming = null;
      return;
    }
    onclose();
  }}
  onbackdrop={() => {
    if (!confirming) onclose();
  }}
  {returnFocus}
  {notice}
>
  {#snippet title()}My gear{/snippet}

  <div class="flex min-h-[55dvh] flex-col gap-4">
    <form class="grid gap-3" onsubmit={submit} novalidate>
      <div class="grid gap-2">
        <span
          id="roster-kind-label"
          class="text-sm font-medium text-muted-foreground">Gear type</span
        >
        <RadioGroup
          class="grid min-h-12 grid-cols-2 gap-1 rounded-control border border-border bg-muted p-0.5"
          aria-labelledby="roster-kind-label"
          name="roster-kind"
          bind:value={() => kind, (next) => (kind = next as Kind)}
        >
          {#each KINDS as option (option)}
            <Radio
              value={option}
              class="flex min-h-11 cursor-pointer touch-manipulation items-center justify-center gap-1.5 rounded-md px-2 text-base font-medium text-muted-foreground data-checked:bg-primary data-checked:text-primary-foreground data-checked:shadow-xs {FOCUS}"
            >
              <GearIcon kind={option} size={18} />
              {KIND_NAMES[option]}
            </Radio>
          {/each}
        </RadioGroup>
      </div>

      <div class="grid gap-2">
        <label
          class="text-sm font-medium text-muted-foreground"
          for="roster-name">Gear name</label
        >
        <div class="flex items-stretch gap-2">
          <UiInput
            id="roster-name"
            class="min-w-0 flex-1"
            bind:value={draftCode}
            oninput={() => {
              if (problem) problem = null;
            }}
            autocomplete="off"
            enterkeyhint="done"
            aria-invalid={errorText ? 'true' : undefined}
            aria-describedby={errorText ? 'roster-name-error' : undefined}
          />
          <UiButton type="submit" variant="action" class="flex-none px-5"
            >Add</UiButton
          >
        </div>
        {#if errorText}
          <p id="roster-name-error" role="alert" class={PROBLEM}>
            {errorText}
          </p>
        {/if}
      </div>
    </form>

    {#if slots.length > 0}
      <UiSeparator />
      <ul
        aria-label="My gear"
        class="overflow-hidden rounded-xl border border-border bg-card"
      >
        {#each slots as { item, state } (item.code)}
          {@const active = state === 'in-water'}
          <li
            class="flex min-h-14 items-center gap-3 border-b border-border px-3 py-2 last:border-b-0"
          >
            <span
              class={[
                'grid size-9 flex-none place-items-center rounded-control border border-border',
                active
                  ? 'bg-card text-action'
                  : 'bg-secondary text-muted-foreground'
              ]}
            >
              <GearIcon kind={item.kind} size={18} />
            </span>
            <div class="min-w-0 flex-1">
              <p
                class="text-control leading-snug font-semibold [overflow-wrap:anywhere]"
              >
                {item.code}
              </p>
              <p class="text-sm text-muted-foreground">
                {active ? 'In the water' : KIND_NAMES[item.kind]}
              </p>
            </div>
            <UiButton
              variant="destructive-ghost"
              size="compact"
              class="flex-none"
              aria-label="Remove {item.code}"
              onclick={(event: MouseEvent) => {
                if (event.currentTarget instanceof HTMLElement) {
                  confirmOpener = event.currentTarget;
                  confirming = item;
                }
              }}>Remove</UiButton
            >
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  <Confirm
    open={confirming !== null}
    children={inWater ? warning : undefined}
    title="Remove {confirming?.code ?? ''}?"
    keep="Keep gear"
    go="Remove"
    onkeep={() => {
      confirming = null;
    }}
    ongo={() => {
      if (confirming) void remove(confirming);
    }}
    returnFocus={open ? confirmReturnFocus : 'none'}
  />
</Sheet>
