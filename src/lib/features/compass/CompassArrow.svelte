<script lang="ts">
  import { FOCUS } from '#lib/shared/control-states.js';
  import { Button } from '@ui-sdk/svelte/button';
  import type { Snippet } from 'svelte';
  import BearingArrow from './BearingArrow.svelte';
  import { arrowDeg } from './heading';
  import type { CompassState } from './types';

  const STATES: Record<Exclude<CompassState['kind'], 'usable'>, string> = {
    off: 'Compass off',
    waiting: 'Compass paused',
    starting: 'Compass starting',
    calibrating: 'Compass needs calibrating',
    unavailable: 'Compass unavailable'
  };

  const CAPTIONS: Record<CompassState['kind'], string> = {
    usable: 'Compass on',
    off: 'Turn on compass',
    waiting: 'Paused',
    starting: 'Starting',
    calibrating: 'Compass needs calibrating',
    unavailable: 'No compass'
  };

  let {
    bearingDeg,
    point,
    compass,
    ontoggle,
    beside
  }: {
    bearingDeg: number;
    point: string;
    compass: CompassState;
    ontoggle: () => void;
    beside?: Snippet;
  } = $props();

  const shown = $derived(arrowDeg(bearingDeg, compass));

  const clockOf = (deg: number) => {
    const hour = Math.round(deg / 30) % 12;
    return hour === 0 ? 'straight ahead' : `at ${String(hour)} o'clock`;
  };

  const label = $derived(
    compass.kind === 'usable'
      ? `Compass on, gear ${clockOf(shown)}`
      : `${STATES[compass.kind]}, gear to the ${point}`
  );
</script>

<div
  class={beside
    ? 'grid flex-none grid-cols-[auto_auto] items-center gap-x-3'
    : 'flex flex-none flex-col items-center'}
>
  <Button
    class={[
      `grid size-11 touch-manipulation place-items-center rounded-full border ${FOCUS}`,
      beside && 'row-span-2',
      compass.kind === 'usable'
        ? 'border-primary bg-primary text-primary-foreground'
        : 'border-input bg-card text-foreground'
    ]}
    aria-label={label}
    onclick={ontoggle}
  >
    <BearingArrow degrees={shown} />
  </Button>
  {@render beside?.()}
  <span
    class={[
      'text-xs leading-tight font-medium text-muted-foreground',
      beside
        ? 'col-start-2 max-w-32 justify-self-end text-right'
        : 'max-w-24 text-center'
    ]}
    aria-hidden="true">{CAPTIONS[compass.kind]}</span
  >
</div>
