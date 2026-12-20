<script lang="ts">
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import type { AlarmSound } from './alarm-sound.svelte';

  let { sound, compact = false }: { sound: AlarmSound; compact?: boolean } =
    $props();
  const labels = {
    on: 'Mute alarms',
    off: 'Enable sound',
    paused: 'Resume sound',
    unavailable: 'Retry sound'
  };
  const status = {
    on: 'Sound on',
    off: 'Sound off',
    paused: 'Sound paused',
    unavailable: 'Sound unavailable'
  };
</script>

<UiButton
  size="compact"
  class="px-2! [overflow-wrap:anywhere]"
  aria-label={compact
    ? status[sound.status] + ' · ' + labels[sound.status]
    : labels[sound.status]}
  onclick={() => {
    if (sound.status === 'on') sound.disable();
    else void sound.enable();
  }}
>
  {compact ? status[sound.status] : labels[sound.status]}
</UiButton>
