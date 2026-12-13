<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { tick, untrack } from 'svelte';
  import { KIND_NAMES, KINDS, type Kind } from '#lib/features/trip/index.js';
  import { FOCUS, FOCUS_INSET } from '#lib/shared/control-states.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import Icon from '#lib/shared/Icon.svelte';
  import Confirm from './Confirm.svelte';
  import { KIND_CHOICE, PROBLEM } from './controls';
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
    duplicate: 'Name already used',
    failed: "Couldn't save gear"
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

  const ICON_COLOR = {
    'in-water': 'text-action',
    ready: 'text-primary-ink',
    available: 'text-muted-foreground'
  };

  let kind = $state<Kind>('pot');
  let draftCode = $state('');
  let editing = $state.raw<{ index: number; draft: string } | null>(null);
  let problem = $state<Exclude<AddRosterOutcome, 'added'> | null>(null);
  let confirming = $state.raw<RosterGear | null>(null);
  let removeFailed = $state(false);
  let confirmOpener: HTMLElement | null = null;
  let list: HTMLUListElement;

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      draftCode = '';
      editing = null;
      problem = null;
      confirming = null;
      confirmOpener = null;
    });
  });

  const errorText = $derived(problem ? ERRORS[problem] : null);
  const inWater = $derived(
    slots.some(({ item, state }) => item === confirming && state === 'in-water')
  );
  const target = $derived(editing && slots[editing.index]);

  const rowAction = (index: number) =>
    document.getElementById(`roster-action-${String(index)}`);

  const rename = async (index: number, event: MouseEvent) => {
    editing = { index, draft: draftCode };
    draftCode = slots[index].item.code;
    problem = null;
    await tick();
    const field = document.getElementById('roster-name');
    if (event.detail === 0 && field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    } else field?.scrollIntoView({ block: 'nearest' });
  };

  const finishRename = async () => {
    if (!editing) return;
    const { index, draft } = editing;
    draftCode = draft;
    editing = null;
    problem = null;
    await tick();
    rowAction(index)?.focus();
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (target) {
      if (target.state === 'in-water') return;
      const outcome = target.rename(draftCode);
      if (outcome === 'renamed') await finishRename();
      else problem = outcome;
      return;
    }
    const outcome = roster.add(draftCode, kind);
    if (outcome !== 'added') {
      problem = outcome;
      return;
    }
    draftCode = '';
    problem = null;
    await tick();
    list.scrollTop = list.scrollHeight;
  };

  const remove = (item: RosterGear) => {
    const index = slots.findIndex((slot) => slot.item === item);
    if (!roster.remove(item.code)) {
      removeFailed = true;
      return;
    }
    confirmOpener =
      rowAction(index + 1) ??
      rowAction(index - 1) ??
      document.getElementById('roster-add');
    confirming = null;
  };

  const close = () => {
    if (confirming) confirming = null;
    else if (editing) void finishRename();
    else onclose();
  };
</script>

{#snippet warning()}
  {#if inWater}<p>Still in the water</p>{/if}
  {#if removeFailed}
    <p role="alert" class={PROBLEM}>Couldn't remove gear</p>
  {/if}
{/snippet}

<Sheet
  {open}
  onclose={close}
  onbackdrop={() => {
    if (!confirming) close();
  }}
  {returnFocus}
  {notice}
>
  {#snippet title()}My gear{/snippet}

  <div
    class="mx-auto flex h-[clamp(22rem,58dvh,34rem)] max-w-xl flex-col gap-2"
  >
    <form
      class="grid flex-none gap-3 rounded-xl bg-muted p-3"
      onsubmit={submit}
      novalidate
    >
      {#if target}
        <div class="flex items-center justify-between gap-2">
          <p
            class="min-w-0 text-control font-semibold [overflow-wrap:anywhere]"
          >
            Rename {target.item.code}
          </p>
          <UiButton
            type="button"
            size="compact"
            onclick={() => void finishRename()}>Cancel</UiButton
          >
        </div>
      {:else}
        <RadioGroup
          class="grid grid-cols-2 gap-1"
          aria-label="Gear type"
          name="roster-kind"
          bind:value={() => kind, (next) => (kind = next as Kind)}
        >
          {#each KINDS as option (option)}
            <Radio
              value={option}
              class="{KIND_CHOICE} min-h-11 gap-2 rounded-control px-2 text-base {FOCUS}"
            >
              <GearIcon kind={option} size={20} />
              {KIND_NAMES[option]}
            </Radio>
          {/each}
        </RadioGroup>
      {/if}

      <div class="grid gap-2">
        <label class="text-sm font-semibold" for="roster-name"
          >{editing ? 'New name' : 'Gear name'}</label
        >
        <div class="flex flex-wrap gap-2">
          <UiInput
            id="roster-name"
            class="flex-1 basis-28 text-control"
            bind:value={draftCode}
            oninput={() => {
              problem = null;
            }}
            autocomplete="off"
            autocorrect="off"
            spellcheck={false}
            enterkeyhint={editing ? 'done' : 'next'}
            aria-invalid={problem && problem !== 'failed' ? 'true' : undefined}
            aria-describedby={errorText ? 'roster-name-error' : undefined}
          />
          <UiButton
            id="roster-add"
            type="submit"
            variant="primary"
            class="flex-none px-5"
            onmousedown={(event: MouseEvent) => {
              if (document.activeElement?.id === 'roster-name')
                event.preventDefault();
            }}>{editing ? 'Save' : 'Add'}</UiButton
          >
        </div>
        {#if errorText}
          <p id="roster-name-error" role="alert" class={PROBLEM}>{errorText}</p>
        {/if}
      </div>
    </form>

    <ul
      bind:this={list}
      inert={editing !== null}
      aria-label="My gear"
      class="min-h-32 flex-1 overflow-y-auto"
    >
      {#each slots as { item, state }, index (item.code)}
        {@const active = state === 'in-water'}
        {@const actionId = 'roster-action-' + String(index)}
        <li
          class="flex flex-wrap items-center gap-2 border-b border-border py-3 last:border-b-0"
        >
          <div class="flex min-w-0 flex-1 basis-32 items-center gap-2">
            <span class={ICON_COLOR[state]}>
              <GearIcon kind={item.kind} size={22} />
            </span>
            <div class="min-w-0 [overflow-wrap:anywhere]">
              <p class="text-control font-bold tracking-tight">{item.code}</p>
              <p class="text-sm text-muted-foreground">
                {KIND_NAMES[item.kind]} ·
                {#if state === 'ready'}
                  <span class="font-semibold text-primary-ink">Ready</span>
                {:else}
                  {active ? 'In water' : 'Available'}
                {/if}
              </p>
            </div>
          </div>
          <div
            class="ml-auto flex items-center gap-1"
            class:invisible={editing !== null}
          >
            {#if !active}
              <Button
                id={actionId}
                class="min-h-11 touch-manipulation rounded-control px-2 text-base font-semibold hover:bg-muted active:bg-secondary {FOCUS_INSET}"
                aria-label="Rename {item.code}"
                onclick={(event) => void rename(index, event)}>Rename</Button
              >
            {/if}
            <Button
              id={active ? actionId : undefined}
              class="grid size-11 touch-manipulation place-items-center rounded-control text-muted-foreground hover:bg-muted active:bg-secondary {FOCUS_INSET}"
              aria-label="Remove {item.code}"
              aria-haspopup="dialog"
              onclick={(event) => {
                if (event.currentTarget instanceof HTMLElement) {
                  confirmOpener = event.currentTarget;
                  removeFailed = false;
                  confirming = item;
                }
              }}
            >
              <Icon name="trash" size={20} />
            </Button>
          </div>
        </li>
      {/each}
    </ul>
  </div>

  <Confirm
    open={confirming !== null}
    children={inWater || removeFailed ? warning : undefined}
    title="Remove {confirming?.code ?? ''}?"
    keep="Keep gear"
    go="Remove"
    onkeep={() => {
      confirming = null;
    }}
    ongo={() => {
      if (confirming) remove(confirming);
    }}
    returnFocus={open ? () => confirmOpener : 'none'}
  />
</Sheet>
