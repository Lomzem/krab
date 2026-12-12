<script lang="ts">
  import { FOCUS } from '#lib/shared/control-states.js';
  import { Button } from '@ui-sdk/svelte/button';
  import type { Snippet } from 'svelte';
  import BearingArrow from './BearingArrow.svelte';
  import { arrowDeg } from './heading';
  import type { CompassState } from './types';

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
    directionSpoken,
    compass,
    ontoggle,
    beside
  }: {
    bearingDeg: number;
    directionSpoken: string;
    compass: CompassState;
    ontoggle: () => void;
    beside: Snippet;
  } = $props();

  const descriptionId = $props.id();
  const shown = $derived(arrowDeg(bearingDeg, compass));

  const clockOf = (deg: number) => {
    const hour = Math.round(deg / 30) % 12;
    return hour === 0 ? 'straight ahead' : `at ${String(hour)} o'clock`;
  };

  const description = $derived.by(() => {
    if (compass.kind === 'off') return `Compass off, ${directionSpoken}`;
    if (compass.kind === 'usable') {
      return `${directionSpoken}, gear ${clockOf(shown)}`;
    }
    return directionSpoken;
  });
</script>

<Button
  class={`grid flex-none touch-manipulation grid-cols-[auto_auto] items-center gap-x-3 ${FOCUS}`}
  aria-describedby={descriptionId}
  onclick={ontoggle}
>
  <span
    class={[
      'row-span-2 grid size-11 place-items-center rounded-full border',
      compass.kind === 'usable'
        ? 'border-primary bg-primary text-primary-foreground'
        : 'border-input bg-card text-foreground'
    ]}
  >
    <BearingArrow degrees={shown} />
  </span>
  {@render beside()}
  <span
    class="col-start-2 max-w-32 justify-self-end text-right text-xs leading-tight font-medium text-muted-foreground"
    >{CAPTIONS[compass.kind]}</span
  >
  <span hidden id={descriptionId}>{description}</span>
</Button>
