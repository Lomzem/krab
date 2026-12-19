<script lang="ts">
  import { tick, untrack } from 'svelte';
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
    if (text.length <= 3) return 'text-display';
    return text.length === 4 ? 'text-title' : 'text-control';
  };

  let {
    value,
    disabled,
    idPrefix,
    invalid,
    heading = $bindable(),
    onchange
  }: {
    value: CatchDraft | null;
    disabled: boolean;
    idPrefix: string;
    invalid: boolean;
    heading?: HTMLHeadingElement;
    onchange: (next: CatchDraft | null) => void;
  } = $props();

  let left = $state<CatchCount[]>([]);
  let entering: EventTarget | null = null;

  const set = (side: CatchCount, text: string) => {
    if (countOf(text) !== null) left = left.filter((other) => other !== side);
    const next = { ...(value ?? NOTHING), [side]: text };
    const empty =
      !next.unspecified && COUNTS.every(({ key }) => next[key].trim() === '');
    if (empty) left = [];
    onchange(empty ? null : next);
  };

  const noteId = (fate: Fate) =>
    wrong[0]?.fate === fate
      ? `${idPrefix}-catch-note`
      : `${idPrefix}-${fate}-note`;

  const leave = (side: CatchCount) => {
    if (value && countOf(value[side]) === null && !left.includes(side))
      left = [...left, side];
  };

  const revealError = async (side: CatchCount) => {
    await tick();
    const error = wrong.find(({ key }) => key === side);
    if (error)
      document
        .getElementById(noteId(error.fate))
        ?.scrollIntoView({ block: 'nearest' });
  };

  const step = (side: CatchCount, by: number) => {
    const text = value?.[side] ?? '';
    const from = countOf(text);
    if (from === null && text.trim() !== '') {
      leave(side);
      void revealError(side);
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

  const totals = $derived.by(() => {
    if (!value) return null;
    const result = {
      kept: BigInt(value.unspecified?.kept ?? 0),
      released: BigInt(value.unspecified?.released ?? 0)
    };
    for (const { key, fate } of COUNTS) {
      const count = countOf(value[key]);
      if (count === null) return null;
      result[fate] += BigInt(count);
    }
    return result;
  });
  const nothing = $derived(
    !value?.unspecified && totals?.kept === 0n && totals.released === 0n
  );
  const wrong = $derived(
    value === null
      ? []
      : COUNTS.filter(
          ({ key }) =>
            countOf(value[key]) === null && (invalid || left.includes(key))
        )
  );
  const guidance = (fate: Fate) => {
    const errors = wrong.filter((count) => count.fate === fate);
    if (!value || errors.length === 0) return '';
    if (errors.length > 1) return 'Whole numbers only';
    const [{ key, name }] = errors;
    return value[key].trim() === ''
      ? `Enter ${name} too`
      : `Whole number for ${name}`;
  };

  const stepper = `flex size-11 shrink-0 touch-manipulation items-center justify-center rounded-control text-foreground select-none ${FOCUS} ${PRESS} not-aria-disabled:active:bg-muted aria-disabled:text-muted-foreground/60`;
</script>

<section
  class="@container grid min-w-0 grid-cols-1 gap-3 aria-busy:opacity-60"
  aria-busy={disabled}
  aria-labelledby="{idPrefix}-catch-title"
>
  <div class="flex items-center justify-between gap-3 @max-[18rem]:flex-wrap">
    <div class="min-w-0">
      <h3
        id="{idPrefix}-catch-title"
        bind:this={heading}
        tabindex="-1"
        class="rounded-control text-title font-semibold {FOCUS}"
      >
        Catch
      </h3>
      {#if value === null}
        <p class="flex min-h-11 items-center text-sm text-muted-foreground">
          Not recorded
        </p>
      {:else}
        <Button
          {disabled}
          class="min-h-11 touch-manipulation rounded-control text-base leading-5 font-semibold text-accent-foreground underline underline-offset-4 select-none {FOCUS} {PRESS} active:bg-muted"
          onclick={() => {
            left = [];
            onchange(null);
            heading?.focus({ preventScroll: true });
          }}>Clear catch</Button
        >
      {/if}
    </div>
    <Button
      {disabled}
      aria-pressed={nothing}
      class={[
        `flex min-h-11 w-[11rem] max-w-full shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-control px-2 text-base font-semibold select-none ${FOCUS} ${PRESS}`,
        nothing
          ? 'bg-accent text-accent-foreground'
          : 'bg-secondary text-foreground active:bg-muted'
      ]}
      onclick={() => {
        left = [];
        onchange(NOTHING);
      }}
    >
      Nothing caught
      {#if nothing}<Icon name="check" size={18} />{/if}
    </Button>
  </div>
  {#if value?.unspecified}
    <p class="text-sm text-muted-foreground">
      {catchText({ ...NOTHING_CAUGHT, unspecified: value.unspecified })}
    </p>
  {/if}
  <div class="grid gap-2">
    <h4 class="text-sm font-semibold text-muted-foreground">Kept</h4>
    {@render counts('kept')}
  </div>
  <div class="flex min-h-11 items-center">
    {#if releaseRequired}
      <h4 class="text-base font-semibold text-muted-foreground">Released</h4>
    {:else}
      <Button
        {disabled}
        class="-ml-1 flex min-h-11 touch-manipulation items-center gap-1 rounded-control pr-2 pl-1 text-base font-semibold text-muted-foreground {FOCUS} {PRESS}"
        aria-expanded={showReleased}
        onclick={() => {
          expanded = !expanded;
        }}
        ><Icon
          name="forward"
          class={[
            'transition-transform duration-80 ease-out motion-reduce:transition-none',
            showReleased && 'rotate-90'
          ]}
          size={18}
        />Released</Button
      >
    {/if}
  </div>
  {#if showReleased}
    <div class="grid gap-2">
      {@render counts('released')}
    </div>
  {/if}
</section>

{#snippet counts(fate: Fate)}
  {@const message = guidance(fate)}
  {#each COUNTS.filter((count) => count.fate === fate) as { key, species, name } (key)}
    {@const refused = wrong.some((each) => each.key === key)}
    {@const text = value?.[key]}
    {@const count = countOf(text ?? '')}
    <div
      role="group"
      onfocusin={({ target }) => {
        if (
          target instanceof HTMLElement &&
          target.matches('button:focus-visible')
        )
          void revealError(key);
      }}
      aria-labelledby="{idPrefix}-{key}"
      class="flex touch-manipulation items-center justify-between gap-3 @max-[18rem]:flex-wrap @max-[18rem]:gap-1"
    >
      <label
        id="{idPrefix}-{key}"
        for="{idPrefix}-{key}-count"
        class="min-w-0 text-control font-medium select-none"
        >{SPECIES_NAMES[species]}<span class="sr-only"> {fate}</span></label
      >
      <div
        class="grid w-[11rem] shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 rounded-control bg-secondary @max-[11rem]:-mx-2 @max-[11rem]:w-[calc(100%+1rem)]"
      >
        <Button
          {disabled}
          class={stepper}
          aria-label="One fewer {name}"
          aria-disabled={count === 0 || (text ?? '').trim() === ''
            ? 'true'
            : undefined}
          onclick={() => {
            step(key, -1);
          }}
        >
          <Icon name="minus" size={22} />
        </Button>
        <Input
          {disabled}
          id="{idPrefix}-{key}-count"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          value={text ?? ''}
          aria-invalid={refused ? 'true' : undefined}
          aria-describedby={refused ? noteId(fate) : undefined}
          class="h-12 w-full min-w-0 rounded-control border-2 border-input bg-card px-1 text-center {countSize(
            text ?? ''
          )} font-semibold text-foreground tabular-nums {FOCUS} aria-invalid:border-destructive"
          onValueChange={(next) => {
            set(key, next);
          }}
          onpointerdown={({ currentTarget }) => {
            entering =
              currentTarget === document.activeElement ? null : currentTarget;
          }}
          onclick={({ currentTarget }) => {
            if (entering === currentTarget) currentTarget.select();
            entering = null;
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
          {disabled}
          class={stepper}
          aria-label="One more {name}"
          aria-disabled={count === Number.MAX_SAFE_INTEGER ? 'true' : undefined}
          onclick={() => {
            step(key, 1);
          }}
        >
          <Icon name="plus" size={22} />
        </Button>
      </div>
      <output class="sr-only">{name}: {spoken(text)}</output>
    </div>
  {/each}
  <p
    id={noteId(fate)}
    class={[
      '-mt-1 -mb-2 min-h-7 py-1 text-sm leading-5 font-medium [overflow-wrap:anywhere]',
      message
        ? 'rounded-tag bg-destructive/10 px-2 text-destructive'
        : 'text-muted-foreground'
    ]}
  >
    {#if fate === 'kept' && totals}
      {totals.kept} kept · {totals.released} released
    {:else}
      {message}
    {/if}
  </p>
{/snippet}
