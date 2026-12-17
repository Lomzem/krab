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
  import { KIND_CHOICE, PROBLEM } from './controls';
  import GearIcon from './GearIcon.svelte';
  import { gearEntry, type GearRoster } from './roster.svelte';

  const ID = 'gear-names';
  const EXAMPLE_NAMES = 'Red\nBlue\nGreen';

  let {
    gear,
    roster,
    name = $bindable(''),
    multiple = $bindable(false),
    kind = $bindable('pot'),
    ondone
  }: {
    gear: ActiveGear | null;
    roster: GearRoster;
    name?: string;
    multiple?: boolean;
    kind?: Kind;
    ondone: (code?: string) => void;
  } = $props();

  const entry = $derived(gearEntry(name, roster.items, gear));
  const count = $derived(entry.names.length);
  const duplicate = $derived(entry.duplicates[0]);
  let problem = $state('');
  let saving = $state(false);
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
    if (multiple) name = entry.names[0] ?? '';
    multiple = !multiple;
    problem = '';
    await tick();
    const field = document.getElementById(ID);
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

  const commitEntry = () =>
    roster.shared
      ? roster.addManyShared(name, kind, gear)
      : roster.addMany(name, kind, gear);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    saving = true;
    const outcome = await commitEntry();
    saving = false;
    if (outcome === 'added') {
      ondone(entry.names[0]);
      return;
    }
    if (outcome === 'failed') {
      problem = "Couldn't save gear, retry";
      return;
    }
    problem = outcome === 'empty' ? 'Enter a name' : 'Name already used';
    const field = document.getElementById(ID);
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
  <RadioGroup
    class="grid grid-cols-2 gap-1 rounded-control bg-muted p-0.5"
    aria-label="Gear type"
    name="{ID}-type"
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
    <div class="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
      <label class="text-sm font-semibold" for={ID}
        >{multiple ? 'Gear names' : 'Gear name'}</label
      >
      {#if count <= 1}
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
        id={ID}
        bind:value={name}
        autocomplete="off"
        autocorrect="off"
        spellcheck={false}
        enterkeyhint="done"
        onpaste={pasteNames}
        oninput={() => {
          problem = '';
        }}
        aria-describedby={message ? `${ID}-error` : undefined}
        aria-invalid={duplicate ? 'true' : undefined}
      />
    {:else}
      <UiTextarea
        id={ID}
        placeholder={EXAMPLE_NAMES}
        rows={4}
        class="h-28 resize-none"
        bind:value={name}
        autocomplete="off"
        autocorrect="off"
        spellcheck={false}
        oninput={() => {
          problem = '';
        }}
        aria-describedby={message ? `${ID}-error` : undefined}
        aria-invalid={duplicate ? 'true' : undefined}
      />
    {/if}
    {#if message}
      <p id="{ID}-error" role="alert" class={PROBLEM}>{message}</p>
    {/if}
  </div>
  <div class="flex flex-wrap gap-2">
    <UiButton
      type="submit"
      class="flex-[1_1_7rem]"
      variant="primary"
      aria-disabled={saving}
    >
      <span aria-live="polite">{addLabel}</span>
    </UiButton>
  </div>
</form>
