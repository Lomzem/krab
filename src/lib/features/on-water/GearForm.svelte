<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { tick } from 'svelte';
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
    multiple = $bindable(false),
    kind = $bindable('pot'),
    ondone,
    onremove
  }: {
    gear: ActiveGear | null;
    roster: GearRoster;
    slot?: Exclude<BoardSlot, { state: 'in-water' }>;
    name?: string;
    multiple?: boolean;
    kind?: Kind;
    ondone: (code?: string) => void;
    onremove?: (opener: HTMLElement) => void;
  } = $props();

  const exampleNames = 'Red\nBlue\nGreen';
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

  const switchMode = async (caret = name.length) => {
    if (multiple) name = entry?.names[0] ?? '';
    multiple = !multiple;
    problem = '';
    await tick();
    const field = document.getElementById(id);
    field?.focus();
    if (
      field instanceof HTMLInputElement ||
      field instanceof HTMLTextAreaElement
    )
      field.setSelectionRange(caret, caret);
  };

  const pasteNames = (event: ClipboardEvent) => {
    const field = event.currentTarget;
    const text = event.clipboardData
      ?.getData('text/plain')
      .replace(/\r\n?/g, '\n');
    if (!(field instanceof HTMLInputElement) || !text?.includes('\n')) return;
    event.preventDefault();
    const before = name.slice(0, field.selectionStart ?? name.length);
    name = before + text + name.slice(field.selectionEnd ?? name.length);
    void switchMode(before.length + text.length);
  };

  const commitEntry = () => {
    if (roster.shared) {
      return slot
        ? roster.renameShared(slot.item, name, kind, gear)
        : roster.addManyShared(name, kind, gear);
    }
    return slot ? slot.rename(name, kind) : roster.addMany(name, kind, gear);
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const outcome = await commitEntry();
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
    if (field instanceof HTMLInputElement && duplicate) field.select();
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
    <p class="text-control font-semibold">{slot.item.code}</p>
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
        class="{KIND_CHOICE} min-h-11 flex-wrap gap-x-1.5 rounded-tag px-1 text-control {FOCUS}"
      >
        <GearIcon kind={option} size={18} />
        {KIND_NAMES[option]}
      </Radio>
    {/each}
  </RadioGroup>

  <div class="grid min-w-0 gap-1.5">
    <div
      class="flex flex-wrap items-center justify-between gap-x-2"
      class:min-h-11={!slot}
    >
      <label class="text-sm font-semibold" for={id}
        >{multiple ? 'Gear names' : 'Gear name'}</label
      >
      {#if !slot && count <= 1}
        <Button
          type="button"
          class="min-h-11 rounded-control px-2 text-sm font-semibold text-primary-ink {FOCUS}"
          onclick={() => void switchMode()}
          >{multiple ? 'Add one' : 'Add several'}</Button
        >
      {/if}
    </div>
    {#if !multiple}
      <UiInput
        {id}
        bind:value={name}
        autocomplete="off"
        autocorrect="off"
        spellcheck={false}
        enterkeyhint="done"
        onpaste={slot ? undefined : pasteNames}
        oninput={() => {
          problem = '';
        }}
        aria-describedby={message ? `${id}-error` : undefined}
        aria-invalid={duplicate ? 'true' : undefined}
      />
    {:else}
      <UiTextarea
        {id}
        placeholder={exampleNames}
        rows={4}
        class="h-28 resize-none"
        bind:value={name}
        autocomplete="off"
        autocorrect="off"
        spellcheck={false}
        oninput={() => {
          problem = '';
        }}
        aria-describedby={message ? `${id}-error` : undefined}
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
