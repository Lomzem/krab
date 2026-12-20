<script lang="ts">
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import { alarmTime, type Drop } from '#lib/features/trip/index.js';
  import type { GearSheetSession } from './gear-sheet.svelte';
  import { PROBLEM } from './controls';

  let {
    session,
    drop,
    now,
    idPrefix
  }: { session: GearSheetSession; drop: Drop; now: number; idPrefix: string } =
    $props();
  let panel = $state<'alarm' | 'correction' | null>(null);
  let minutes = $state('');
  let lat = $state('');
  let lon = $state('');
  let reason = $state('');
  let invalid = $state(false);
  const saved = $derived(drop.alarm?.minutes);
  const alertAt = $derived(alarmTime(drop));
  const due = $derived(alertAt !== null && alertAt <= now);
  const locked = $derived(session.labelLocked() || session.remoteUpdated);
  const corrected = $derived(
    drop.correction && !drop.correction.restored ? drop.correction : null
  );
  const minuteCount = $derived(
    /^\d+$/.test(minutes.trim()) ? Number(minutes) : 0
  );
  const validMinutes = $derived(minuteCount >= 1 && minuteCount <= 10080);
  const coordinates = (raw: string, limit: number) => {
    const text = raw.trim().replace(',', '.');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
    const value = Number(text);
    return Math.abs(value) <= limit ? value : null;
  };
  const latitude = $derived(coordinates(lat, 90));
  const longitude = $derived(coordinates(lon, 180));

  function toggle(next: 'alarm' | 'correction') {
    invalid = false;
    if (panel === next) {
      panel = null;
      return;
    }
    panel = next;
    minutes = saved ? String(saved) : '';
    lat = drop.position ? String(drop.position.lat) : '';
    lon = drop.position ? String(drop.position.lon) : '';
    reason = '';
  }
  function setAlarm(value: number | null) {
    session.adjustSoak({ type: 'alarm', minutes: value });
  }
  function submit() {
    invalid = true;
    if (panel === 'alarm' && validMinutes) setAlarm(minuteCount);
    if (
      panel === 'correction' &&
      latitude !== null &&
      longitude !== null &&
      reason.trim()
    ) {
      session.adjustSoak({
        type: 'correction',
        lat: latitude,
        lon: longitude,
        reason
      });
    }
  }
  function enter(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    submit();
  }
  const time = (at: number) =>
    new Date(at).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
</script>

{#if due}
  <div class="grid gap-2 rounded-panel bg-secondary p-3">
    <p role="alert" class="font-semibold">Soak due · {saved} min</p>
    <UiButton
      size="compact"
      variant="primary"
      aria-disabled={locked}
      onclick={() => {
        session.adjustSoak({ type: 'acknowledge' });
      }}>Acknowledge</UiButton
    >
    <UiButton
      size="compact"
      aria-disabled={locked}
      onclick={() => {
        session.adjustSoak({ type: 'snooze' });
      }}>Snooze 10 min</UiButton
    >
  </div>
{/if}
<div class="grid grid-cols-2 gap-2">
  <UiButton
    size="compact"
    aria-expanded={panel === 'alarm'}
    aria-disabled={locked}
    onclick={() => {
      toggle('alarm');
    }}>Soak alarm</UiButton
  >
  <UiButton
    size="compact"
    aria-expanded={panel === 'correction'}
    aria-disabled={locked}
    onclick={() => {
      toggle('correction');
    }}>Correct position</UiButton
  >
</div>
{#if saved && !due}
  <p aria-live="polite" class="text-sm font-medium">
    {saved} min · {alertAt === null ? 'Acknowledged' : 'Alarm ' + time(alertAt)}
  </p>
{/if}
{#if corrected}
  <p role="status" class="text-sm font-medium [overflow-wrap:anywhere]">
    Manual position · {corrected.reason}
  </p>
{/if}
{#if session.dirty}
  <p class="text-sm text-muted-foreground">Save edits first</p>
{/if}
{#if panel === 'alarm'}
  <fieldset class="grid min-w-0 gap-3" disabled={locked}>
    <legend class="mb-2 text-sm font-semibold">Time from drop</legend>
    <div class="grid grid-cols-3 gap-2">
      {#each [30, 60, 90] as preset (preset)}
        <UiButton
          size="compact"
          class="px-1"
          onclick={() => {
            setAlarm(preset);
          }}>{preset} min</UiButton
        >
      {/each}
    </div>
    <label for="{idPrefix}-minutes">Minutes</label>
    <UiInput
      id="{idPrefix}-minutes"
      inputmode="numeric"
      autocomplete="off"
      bind:value={minutes}
      onkeydown={enter}
      aria-invalid={invalid && !validMinutes}
    />
    {#if invalid && !validMinutes}
      <p class={PROBLEM} role="alert">Enter 1 to 10080 minutes</p>
    {/if}
    <p class="text-sm text-muted-foreground">Keep Krab open for alerts</p>
    <UiButton variant="primary" onclick={submit}>Set alarm</UiButton>
    {#if session.alarmSound.status === 'on'}
      <UiButton
        onclick={() => {
          session.alarmSound.disable();
        }}>Mute alarms</UiButton
      >
    {:else}
      <UiButton onclick={() => void session.alarmSound.enable()}
        >Enable and test sound</UiButton
      >
      {#if session.alarmSound.status === 'unavailable'}<p
          role="alert"
          class={PROBLEM}
        >
          Sound unavailable
        </p>{/if}
    {/if}
    {#if saved}
      <UiButton
        onclick={() => {
          setAlarm(null);
        }}>Turn off alarm</UiButton
      >
    {/if}
  </fieldset>
{:else if panel === 'correction'}
  <fieldset class="grid min-w-0 gap-2" disabled={locked}>
    <legend class="mb-2 text-sm font-semibold">Keep the original soak</legend>
    <p class="text-sm text-muted-foreground">South and west are negative</p>
    <label for="{idPrefix}-lat">Latitude</label>
    <UiInput
      id="{idPrefix}-lat"
      autocomplete="off"
      bind:value={lat}
      onkeydown={enter}
      aria-invalid={invalid && latitude === null}
    />
    {#if invalid && latitude === null}<p role="alert" class={PROBLEM}>
        Latitude from -90 to 90
      </p>{/if}
    <label for="{idPrefix}-lon">Longitude</label>
    <UiInput
      id="{idPrefix}-lon"
      autocomplete="off"
      bind:value={lon}
      onkeydown={enter}
      aria-invalid={invalid && longitude === null}
    />
    {#if invalid && longitude === null}<p role="alert" class={PROBLEM}>
        Longitude from -180 to 180
      </p>{/if}
    <label for="{idPrefix}-reason">Reason</label>
    <UiInput
      id="{idPrefix}-reason"
      maxlength={120}
      autocomplete="off"
      bind:value={reason}
      onkeydown={enter}
      aria-invalid={invalid && !reason.trim()}
    />
    {#if invalid && !reason.trim()}<p role="alert" class={PROBLEM}>
        Enter a reason
      </p>{/if}
    <UiButton variant="primary" onclick={submit}>Save position</UiButton>
    {#if corrected}
      {@const original = corrected.original.position}
      <p class="text-sm [overflow-wrap:anywhere]">
        Original · {original
          ? [original.lat, original.lon].join(', ')
          : 'No position'}
      </p>
      <UiButton
        onclick={() => {
          session.adjustSoak({ type: 'restore' });
        }}>Restore original</UiButton
      >
    {/if}
  </fieldset>
{/if}
