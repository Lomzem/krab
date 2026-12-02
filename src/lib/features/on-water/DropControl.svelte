<script lang="ts">
  import { Button } from '@ui-sdk/svelte/button';
  import type { Attachment } from 'svelte/attachments';
  import { Radio, RadioGroup } from '@ui-sdk/svelte/radio';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS, FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import { KIND_NAMES, KINDS, type Kind } from '#lib/features/trip/index.js';
  import GearIcon from './GearIcon.svelte';
  import SelectedCheck from './SelectedCheck.svelte';

  let {
    kind = $bindable('pot'),
    attachButton,
    attachPrepare,
    denied,
    finding = false,
    busy = false,
    prepared = false,
    ondrop,
    onprepare
  }: {
    kind?: Kind;
    attachButton: Attachment<HTMLButtonElement>;
    attachPrepare: Attachment<HTMLButtonElement>;
    denied: boolean;
    finding?: boolean;
    busy?: boolean;
    prepared?: boolean;
    ondrop: () => void;
    onprepare: () => void;
  } = $props();

  const name = $derived(KIND_NAMES[kind].toLowerCase());
</script>

<div class="@container">
  <div class="flex flex-wrap items-stretch gap-2">
    <RadioGroup
      aria-label="Gear to drop"
      name="drop-kind"
      class="flex min-h-16 grow gap-1 rounded-xl bg-muted p-1 compact:min-h-14"
      bind:value={() => kind, (next) => (kind = next as Kind)}
    >
      {#each KINDS as option (option)}
        <Radio
          value={option}
          class="flex min-h-14 min-w-11 flex-1 cursor-pointer touch-manipulation items-center justify-center gap-0.5 self-stretch rounded-lg px-1.5 text-base font-semibold whitespace-nowrap text-muted-foreground data-checked:bg-primary data-checked:text-primary-foreground data-checked:shadow-sm compact:min-h-12 {FOCUS_INSET} data-checked:focus-visible:outline-primary-foreground"
        >
          {KIND_NAMES[option]}
          <SelectedCheck shown={kind === option} size={16} />
        </Radio>
      {/each}
    </RadioGroup>
    <Button
      {@attach attachPrepare}
      aria-label={prepared ? 'Next drop ready' : 'Next drop'}
      class={[
        'relative flex min-h-16 w-12 flex-none touch-manipulation items-center justify-center rounded-xl @max-[21rem]:w-11 compact:min-h-14',
        FOCUS,
        PRESS,
        prepared
          ? 'bg-accent text-accent-foreground active:brightness-95'
          : 'bg-muted text-muted-foreground active:bg-border'
      ]}
      onclick={onprepare}
    >
      <Icon name="edit" size={22} />
      {#if prepared}
        <span
          class="absolute top-2 right-1.5 size-2.5 rounded-full bg-action ring-2 ring-accent"
        ></span>
      {/if}
    </Button>
    <Button
      {@attach attachButton}
      aria-disabled={busy || undefined}
      class="flex min-h-16 min-w-0 grow-999 basis-28 touch-manipulation flex-col items-center justify-center rounded-xl bg-action px-3 py-2 text-title leading-tight font-semibold text-action-foreground shadow-sm @max-[21rem]:px-2 compact:min-h-14 compact:py-1 {FOCUS} {PRESS} active:brightness-90 aria-disabled:opacity-60"
      onclick={ondrop}
    >
      <span class="flex items-center gap-2">
        <span class="@max-[21rem]:hidden"><GearIcon {kind} size={22} /></span>
        Drop {name}
      </span>
      {#if denied}
        <span class="text-sm font-medium @max-[21rem]:text-xs"
          >without position</span
        >
      {:else if finding}
        <span class="text-sm font-medium @max-[21rem]:text-xs"
          >Finding position</span
        >
      {/if}
    </Button>
  </div>
</div>
