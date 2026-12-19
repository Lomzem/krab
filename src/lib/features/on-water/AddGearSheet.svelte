<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import { onDestroy, tick } from 'svelte';
  import Sheet from './Sheet.svelte';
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
    onadded
  }: {
    gear: ActiveGear | null;
    roster: GearRoster;
    onadded: () => void;
  } = $props();

  let open = $state(false);
  let name = $state('');
  let multiple = $state(false);
  let kind = $state<Kind>('pot');
  let savedCode: string | undefined;
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
  });

  export const hasDraft = () => Boolean(name);
  export const show = async () => {
    savedCode = undefined;
    open = true;
    await tick();
    document.getElementById(ID)?.focus();
  };

  const close = () => {
    if (!saving) open = false;
  };

  const returnFocus = () => {
    const target =
      savedCode &&
      document.querySelector<HTMLElement>(
        `[data-roster-code="${CSS.escape(savedCode)}"]`
      );
    if (!target) return document.getElementById('add-gear');
    target.closest('li')?.scrollIntoView({ block: 'nearest' });
    return target;
  };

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
    if (destroyed) return;
    saving = false;
    if (outcome === 'added') {
      savedCode = entry.names[0];
      name = '';
      multiple = false;
      problem = '';
      onadded();
      close();
      return;
    }
    if (outcome === 'failed') {
      problem = "Couldn't save gear, retry";
      return;
    }
    problem = outcome === 'empty' ? 'Enter a name' : 'Name already used';
    await tick();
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

<Sheet {open} onclose={close} {returnFocus}>
  {#snippet title()}Add gear{/snippet}
  <form id="add-gear-form" onsubmit={submit} novalidate>
    <fieldset
      disabled={saving}
      class="grid min-w-0 gap-3 [overflow-wrap:anywhere] compact:min-[32rem]:-mt-3 compact:min-[32rem]:grid-cols-[2fr_3fr] compact:min-[32rem]:items-end"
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
        <div
          class="flex min-h-11 flex-wrap items-center justify-between gap-x-2"
        >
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
    </fieldset>
  </form>
  {#snippet footer()}
    <UiButton
      type="submit"
      form="add-gear-form"
      class="w-full"
      pending={saving}
      variant="primary"
      aria-disabled={saving}
    >
      <span aria-live="polite">{saving ? 'Saving' : addLabel}</span>
    </UiButton>
  {/snippet}
</Sheet>
