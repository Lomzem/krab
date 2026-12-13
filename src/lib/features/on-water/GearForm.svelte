<script lang="ts">
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { FOCUS } from '#lib/shared/control-states.js';
  import {
    KIND_NAMES,
    KINDS,
    type ActiveGear,
    type Kind
  } from '#lib/features/trip/index.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import UiTextarea from '#lib/shared/ui/UiTextarea.svelte';
  import Icon from '#lib/shared/Icon.svelte';
  import { KIND_CHOICE, PROBLEM } from './controls';
  import GearIcon from './GearIcon.svelte';
  import { gearEntry, type GearRoster, type BoardSlot } from './roster.svelte';

  let {
    gear,
    roster,
    slot,
    name = $bindable(''),
    kind = $bindable('pot'),
    ondone,
    onremove
  }: {
    gear: ActiveGear | null;
    roster: GearRoster;
    slot?: Exclude<BoardSlot, { state: 'in-water' }>;
    name?: string;
    kind?: Kind;
    ondone: (code?: string) => void;
    onremove?: (opener: HTMLElement) => void;
  } = $props();

  const id = $derived(slot ? 'gear-name' : 'gear-names');
  const entry = $derived(slot ? null : gearEntry(name, roster.items, gear));
  const count = $derived(entry?.names.length ?? 0);
  const duplicate = $derived(entry?.duplicates[0]);
  let problem = $state('');
  const message = $derived(
    duplicate ? `Duplicate name, change “${duplicate}”` : problem
  );

  const addLabel = $derived(
    count > 1 ? `Add ${String(count)} ${kind}s` : `Add ${kind}`
  );
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.isComposing) ondone();
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const outcome = slot
      ? slot.rename(name, kind)
      : roster.addMany(name, kind, gear);
    if (outcome === 'renamed' || outcome === 'added') {
      ondone(slot ? name.trim() : entry?.names[0]);
      return;
    }
    if (outcome === 'failed') {
      problem = "Couldn't save gear, retry";
      return;
    }
    problem = outcome === 'empty' ? 'Enter a name' : 'Name already used';
    const field = document.getElementById(id);
    if (field instanceof HTMLTextAreaElement && duplicate) {
      const lines = name.split('\n');
      const line = lines.findLastIndex((value) => value.trim() === duplicate);
      const index =
        lines.slice(0, line).join('\n').length +
        (line ? 1 : 0) +
        lines[line].indexOf(duplicate);
      field.setSelectionRange(index, index + duplicate.length);
    }
    field?.focus();
  };
</script>

<form
  class="grid min-w-0 gap-3 p-3 [overflow-wrap:anywhere]"
  onkeydowncapture={escape}
  onsubmit={submit}
  novalidate
>
  {#if slot}
    <p class="text-control font-bold">{slot.item.code}</p>
  {/if}
  <RadioGroup
    class="grid grid-cols-2 gap-1 rounded-control bg-muted p-0.5"
    aria-label="Gear type"
    name="{id}-type"
    bind:value={() => kind, (next) => (kind = next as Kind)}
  >
    {#each KINDS as option (option)}
      <Radio
        value={option}
        class="{KIND_CHOICE} min-h-11 flex-wrap gap-x-1.5 rounded-md px-1 text-control {FOCUS}"
      >
        <GearIcon kind={option} size={18} />
        {KIND_NAMES[option]}
      </Radio>
    {/each}
  </RadioGroup>

  <div class="grid min-w-0 gap-1.5">
    <label class="text-sm font-semibold" for={id}
      >{slot ? 'Gear name' : 'Gear names'}</label
    >
    {#if slot}
      <UiInput
        {id}
        bind:value={name}
        autocomplete="off"
        autocorrect="off"
        spellcheck={false}
        enterkeyhint="done"
        oninput={() => {
          problem = '';
        }}
        aria-describedby={message ? `${id}-error` : undefined}
      />
    {:else}
      <p class="text-sm text-muted-foreground" id="gear-names-hint">
        One name per line
      </p>
      <UiTextarea
        {id}
        placeholder="Type or paste names"
        rows={4}
        class="h-28 resize-none"
        bind:value={name}
        autocomplete="off"
        autocorrect="off"
        spellcheck={false}
        oninput={() => {
          problem = '';
        }}
        aria-describedby={message
          ? 'gear-names-hint gear-names-error'
          : 'gear-names-hint'}
        aria-invalid={duplicate ? 'true' : undefined}
      />
    {/if}
    {#if message}
      <p id="{id}-error" role="alert" class={PROBLEM}>{message}</p>
    {/if}
  </div>
  <div class="flex flex-wrap gap-2">
    {#if slot}
      <UiButton
        type="button"
        class="flex-[1_1_7rem]"
        onclick={() => {
          ondone();
        }}>Cancel</UiButton
      >
    {/if}
    <UiButton type="submit" class="flex-[1_1_7rem]" variant="primary">
      <span aria-live="polite">{slot ? 'Save' : addLabel}</span>
    </UiButton>
  </div>
  {#if slot && onremove}
    <p class="text-sm text-muted-foreground">Past drops stay unchanged</p>
    <UiButton
      type="button"
      size="compact"
      variant="destructive-ghost"
      aria-label="Remove {slot.item.code}"
      aria-haspopup="dialog"
      onclick={(event: MouseEvent) => {
        if (event.currentTarget instanceof HTMLElement)
          onremove(event.currentTarget);
      }}
      ><Icon
        name="trash"
        class="@max-[13rem]:hidden"
        size={18}
      />Remove</UiButton
    >
  {/if}
</form>
