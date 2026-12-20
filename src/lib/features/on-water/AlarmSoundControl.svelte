<script lang="ts">
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import type { AlarmSound } from './alarm-sound.svelte';

  let { sound, compact = false }: { sound: AlarmSound; compact?: boolean } =
    $props();
  const labels = {
    on: 'Sound on · Mute',
    off: 'Sound off · Enable',
    paused: 'Sound paused · Resume',
    unavailable: 'Sound unavailable · Retry'
  };
</script>

<UiButton
  size="compact"
  class="[overflow-wrap:anywhere]"
  onclick={() => {
    if (sound.status === 'on') sound.disable();
    else void sound.enable();
  }}
>
  {#if compact}
    {labels[sound.status]}
  {:else if sound.status === 'on'}
    Mute alarms
  {:else if sound.status === 'paused'}
    Sound paused · Resume
  {:else}
    Enable and test sound
  {/if}
</UiButton>
{#if !compact && sound.status === 'unavailable'}
  <p role="alert" class="text-destructive">Sound unavailable</p>
{/if}
