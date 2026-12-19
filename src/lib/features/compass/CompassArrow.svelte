<script lang="ts">
  import { FOCUS } from '#lib/shared/control-states.js';
  import { Button } from '@ui-sdk/svelte/button';
  import type { Snippet } from 'svelte';
  import BearingArrow from './BearingArrow.svelte';
  import { arrowDeg } from './heading';
  import type { CompassState } from './types';

  let {
    bearingDeg,
    directionSpoken,
    supported,
    compass,
    ontoggle,
    beside
  }: {
    bearingDeg: number;
    directionSpoken: string;
    supported: boolean;
    compass: CompassState;
    ontoggle: () => void;
    beside: Snippet;
  } = $props();

  const descriptionId = $props.id();
  const shown = $derived(arrowDeg(bearingDeg, compass));
  const usable = $derived(compass.kind === 'usable');
  const control = $derived.by(() => {
    if (!supported) return null;
    switch (compass.kind) {
      case 'off':
        return { caption: 'Turn on compass', pressed: false };
      case 'starting':
        return { caption: 'Starting', pressed: true };
      case 'usable':
        return { caption: 'Compass on', pressed: true };
      case 'unavailable':
        return compass.reason === 'denied' ? { caption: 'Retry' } : null;
      case 'waiting':
      case 'calibrating':
        return { caption: 'Retry' };
    }
  });
  const caption = $derived(
    [!usable && 'North up', control?.caption].filter(Boolean).join(' · ')
  );
  const help = $derived.by(() => {
    if (compass.kind === 'calibrating') return 'Trace a figure eight';
    if (compass.kind !== 'unavailable') return null;
    switch (compass.reason) {
      case 'denied':
        return 'Allow motion in Settings';
      case 'no-position':
        return 'Waiting for position';
      case 'out-of-model':
        return 'Check date or update Krab';
      case 'unsupported':
        return null;
    }
  });
  const clockOf = (deg: number) => {
    const hour = Math.round(deg / 30) % 12;
    return hour === 0 ? 'straight ahead' : `at ${String(hour)} o'clock`;
  };
  const description = $derived(
    usable
      ? `${directionSpoken}, gear ${clockOf(shown)}`
      : `North up, ${directionSpoken}`
  );
  const layout =
    'flex max-w-full flex-none flex-wrap items-center justify-end gap-x-3';
</script>

{#snippet cue()}
  <span
    class={[
      'grid size-11 place-items-center rounded-full border',
      usable
        ? 'border-primary bg-primary text-primary-foreground'
        : 'border-input bg-card text-foreground'
    ]}
  >
    <BearingArrow degrees={shown} />
  </span>
  <span class="grid min-w-24 justify-items-end text-right">
    {@render beside()}
    <span class="text-xs leading-tight font-medium text-muted-foreground">
      {caption}
    </span>
  </span>
{/snippet}

{#if control}
  <Button
    class={`${layout} touch-manipulation ${FOCUS}`}
    aria-describedby={descriptionId}
    aria-pressed={control.pressed}
    onclick={ontoggle}
  >
    {@render cue()}
    <span hidden id={descriptionId}>{description}</span>
  </Button>
{:else}
  <span class={layout} role="img" aria-label={description}>
    {@render cue()}
  </span>
{/if}
<span
  role="status"
  class={help ? 'w-full text-right text-sm font-medium' : 'sr-only'}
>
  {help ?? ''}{#if !usable && supported}<span class="sr-only">
      North up</span
    >{/if}
</span>
