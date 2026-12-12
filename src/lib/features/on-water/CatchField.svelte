<script lang="ts">
  import { untrack } from 'svelte';
  import { Button } from '@ui-sdk/svelte/button';
  import { Input } from '@ui-sdk/svelte/input';
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS, PRESS } from '#lib/shared/control-states.js';
  import {
    NOTHING_CAUGHT,
    catchText,
    SPECIES,
    SPECIES_NAMES,
    type Fate
  } from '#lib/features/trip/index.js';
  import {
    CATCH_COUNTS,
    countOf,
    countsDraft,
    type CatchCount,
    type CatchDraft
  } from './details-draft';
  import SelectedCheck from './SelectedCheck.svelte';

  const COUNTS = CATCH_COUNTS.map((count) => ({
    ...count,
    name: `${SPECIES_NAMES[count.species]} ${count.fate}`
  }));
  const NOTHING = countsDraft(NOTHING_CAUGHT);
  const ARROW_STEPS: Partial<Record<string, number>> = {
    ArrowUp: 1,
    ArrowDown: -1
  };
  const modified = (event: KeyboardEvent) =>
    event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
  const countSize = (text: string) => {
    if (text.length <= 4) return 'text-title';
    return text.length === 5 ? 'text-control' : 'text-base';
  };

  let {
    value,
    idPrefix,
    invalid,
    heading = $bindable(),
    onchange
  }: {
    value: CatchDraft | null;
    idPrefix: string;
    invalid: boolean;
    heading?: HTMLHeadingElement;
    onchange: (next: CatchDraft | null) => void;
  } = $props();

  let left = $state<CatchCount[]>([]);

  const set = (side: CatchCount, text: string) => {
    if (countOf(text) !== null) left = left.filter((other) => other !== side);
    const next = { ...(value ?? NOTHING), [side]: text };
    const empty =
      !next.unspecified && COUNTS.every(({ key }) => next[key].trim() === '');
    if (empty) left = [];
    onchange(empty ? null : next);
  };

  const leave = (side: CatchCount) => {
    if (value && countOf(value[side]) === null && !left.includes(side))
      left = [...left, side];
  };

  const step = (side: CatchCount, by: number) => {
    const text = value?.[side] ?? '';
    const from = countOf(text);
    if (from === null && text.trim() !== '') {
      leave(side);
      return;
    }
    const next = (from ?? 0) + by;
    if (next >= 0 && next <= Number.MAX_SAFE_INTEGER) set(side, String(next));
  };

  const spoken = (text: string | undefined) => {
    if (text === undefined) return 'not recorded';
    const count = countOf(text);
    if (count !== null) return String(count);
    return text.trim() === '' ? 'empty' : 'not a whole number';
  };

  const releaseRequired = $derived(
    value !== null &&
      (value.unspecified !== undefined ||
        SPECIES.some((species) => countOf(value[`${species}-released`]) !== 0))
  );
  let expanded = $state(untrack(() => releaseRequired));
  const showReleased = $derived(expanded || releaseRequired);

  const noteId = $derived(`${idPrefix}-catch-note`);
  const nothing = $derived(
    value !== null &&
      !value.unspecified &&
      COUNTS.every(({ key }) => countOf(value[key]) === 0)
  );
  const wrong = $derived(
    value === null
      ? []
      : COUNTS.filter(
          ({ key }) =>
            countOf(value[key]) === null && (invalid || left.includes(key))
        )
  );
  const refused = $derived(wrong.length > 0);
  const guidance = $derived.by(() => {
    if (value === null || wrong.length === 0) return '';
    if (wrong.length > 1) return 'Whole numbers only';
    const [{ key, name }] = wrong;
    const blank = value[key].trim() === '';
    return blank &&
      COUNTS.every(
        (each) => each.key === key || countOf(value[each.key]) !== null
      )
      ? `Enter ${name} too`
      : `Whole number for ${name}`;
  });

  const stepper = `flex size-11 shrink-0 touch-manipulation items-center select-none justify-center rounded-control border border-input bg-card text-foreground ${FOCUS} ${PRESS} active:bg-muted aria-disabled:border-border aria-disabled:text-muted-foreground`;
</script>

<section
  class="overflow-hidden rounded-xl border border-border bg-background"
  aria-labelledby="{idPrefix}-catch-title"
>
  <div
    class="flex items-center justify-between gap-3 border-b border-border bg-secondary px-4 py-2.5"
  >
    <h3
      id="{idPrefix}-catch-title"
      bind:this={heading}
      tabindex="-1"
      class="rounded-control text-control font-semibold {FOCUS}"
    >
      Catch
    </h3>
    <Button
      aria-pressed={nothing}
      class={[
        `flex min-h-11 touch-manipulation items-center gap-1 rounded-control border pr-2.5 pl-3 text-sm font-medium select-none ${FOCUS}`,
        nothing
          ? 'border-primary-ink bg-accent text-accent-foreground'
          : 'border-input bg-card text-foreground active:bg-muted'
      ]}
      onclick={() => {
        left = [];
        onchange(NOTHING);
      }}>Nothing caught<SelectedCheck shown={nothing} /></Button
    >
  </div>
  {#if value?.unspecified}
    <p class="border-b border-border px-4 py-2.5 text-sm text-muted-foreground">
      {catchText({ ...NOTHING_CAUGHT, unspecified: value.unspecified })}
    </p>
  {/if}
  <div class="grid gap-2 px-2.5 py-2.5">
    <h4 class="text-sm font-semibold text-muted-foreground">Kept</h4>
    {@render counts('kept')}
    <div
      class="flex min-h-11 items-center justify-between gap-2 border-t border-border"
    >
      {#if releaseRequired}
        <h4 class="text-sm font-semibold text-muted-foreground">Released</h4>
      {:else}
        <Button
          class="flex min-h-11 touch-manipulation items-center gap-1.5 rounded-control text-base font-medium text-primary-ink {FOCUS} {PRESS}"
          aria-expanded={showReleased}
          onclick={() => {
            expanded = !expanded;
          }}
          ><Icon
            name="forward"
            class={showReleased ? 'rotate-90' : ''}
            size={18}
          />Released</Button
        >
      {/if}
      {#if value}
        <Button
          class="min-h-11 touch-manipulation rounded-control px-1 text-sm font-medium text-primary-ink underline underline-offset-4 select-none {FOCUS}"
          onclick={() => {
            left = [];
            onchange(null);
          }}>Clear catch</Button
        >
      {/if}
    </div>
    {#if showReleased}
      {@render counts('released')}
    {/if}
    <p
      id={noteId}
      class={[
        'text-sm leading-5',
        showReleased && 'min-h-7',
        refused &&
          'rounded-md bg-destructive/10 px-2 py-1 font-medium text-destructive'
      ]}
    >
      {guidance}
    </p>
  </div>
</section>

{#snippet counts(fate: Fate)}
  {#each COUNTS.filter((count) => count.fate === fate) as { key, species, name } (key)}
    {@const text = value?.[key]}
    {@const count = countOf(text ?? '')}
    <div
      role="group"
      aria-labelledby="{idPrefix}-{key}"
      class="grid touch-manipulation grid-cols-[minmax(0,1fr)_auto_4.25rem_auto] items-center gap-2"
    >
      <label
        id="{idPrefix}-{key}"
        for="{idPrefix}-{key}-count"
        class="text-base font-medium select-none"
        >{SPECIES_NAMES[species]}<span class="sr-only"> {fate}</span></label
      >
      <Button
        class={stepper}
        aria-label="One fewer {name}"
        aria-disabled={count === 0 || (text ?? '').trim() === ''
          ? 'true'
          : undefined}
        onclick={() => {
          step(key, -1);
        }}
      >
        <Icon name="minus" size={20} />
      </Button>
      <Input
        id="{idPrefix}-{key}-count"
        type="text"
        inputmode="numeric"
        autocomplete="off"
        value={text ?? ''}
        aria-invalid={wrong.some((each) => each.key === key)
          ? 'true'
          : undefined}
        aria-describedby={noteId}
        class="h-11 w-full min-w-0 rounded-control border border-input bg-card px-1 text-center {countSize(
          text ?? ''
        )} font-semibold text-foreground tabular-nums {FOCUS} aria-invalid:border-2 aria-invalid:border-destructive"
        onValueChange={(next) => {
          set(key, next);
        }}
        onkeydown={(event) => {
          const by = ARROW_STEPS[event.key];
          if (by === undefined || modified(event)) return;
          event.preventDefault();
          step(key, by);
        }}
        onblur={() => {
          leave(key);
        }}
      />
      <Button
        class={stepper}
        aria-label="One more {name}"
        aria-disabled={count === Number.MAX_SAFE_INTEGER ? 'true' : undefined}
        onclick={() => {
          step(key, 1);
        }}
      >
        <Icon name="plus" size={20} />
      </Button>
      <output class="sr-only">{name}: {spoken(text)}</output>
    </div>
  {/each}
{/snippet}
