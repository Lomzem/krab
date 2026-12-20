<script lang="ts">
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import UiInput from '#lib/shared/ui/UiInput.svelte';
  import { alarmTime, type Drop } from '#lib/features/trip/index.js';
  import type { GearSheetSession } from './gear-sheet.svelte';
  import AlarmSoundControl from './AlarmSoundControl.svelte';
  import { PROBLEM } from './controls';

  let {
    session,
    drop,
    now,
    idPrefix
  }: { session: GearSheetSession; drop: Drop; now: number; idPrefix: string } =
    $props();
  let panel = $state<'alarm' | 'correction' | null>(null);
  let custom = $state(false);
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
    custom = false;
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
  const time = (at: number) => {
    const date = new Date(at);
    const today = date.toDateString() === new Date(now).toDateString();
    return date.toLocaleString(undefined, {
      ...(!today && { month: 'short', day: 'numeric' }),
      hour: 'numeric',
      minute: '2-digit'
    });
  };
</script>

{#if due}
  <div class="grid grid-cols-2 gap-x-2 gap-y-1">
    <div class="col-span-2 flex items-center justify-between gap-2">
      <p role="alert" class="font-semibold">Due · {saved} min</p>
      {#if panel !== 'alarm'}
        <AlarmSoundControl sound={session.alarmSound} compact />
      {/if}
    </div>
    <UiButton
      size="compact"
      variant="primary"
      class="px-1!"
      aria-disabled={locked}
      onclick={() => {
        session.adjustSoak({ type: 'acknowledge' });
      }}>Acknowledge</UiButton
    >
    <UiButton
      size="compact"
      variant="accent-outline"
      class="px-1!"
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
    class="px-1!"
    aria-expanded={panel === 'alarm'}
    aria-disabled={locked}
    onclick={() => {
      toggle('alarm');
    }}>Soak alarm</UiButton
  >
  <UiButton
    size="compact"
    class="px-1!"
    aria-expanded={panel === 'correction'}
    aria-disabled={locked}
    onclick={() => {
      toggle('correction');
    }}>Correct position</UiButton
  >
</div>
{#if saved && !due}
  <div class="flex items-center justify-between gap-2">
    <p aria-live="polite" class="text-sm font-medium tabular-nums">
      {saved} min · {alertAt === null
        ? 'Acknowledged'
        : 'Alarm ' + time(alertAt)}
    </p>
    {#if alertAt !== null && panel !== 'alarm'}
      <AlarmSoundControl sound={session.alarmSound} compact />
    {/if}
  </div>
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
  <fieldset class="grid min-w-0 gap-2" disabled={locked}>
    <legend class="mb-1 text-sm font-semibold">From drop</legend>
    <div class="grid grid-cols-4 gap-1">
      {#each [30, 60, 90] as preset (preset)}
        <UiButton
          size="compact"
          class="px-1!"
          onclick={() => {
            setAlarm(preset);
          }}>{preset} min</UiButton
        >
      {/each}
      <UiButton
        size="compact"
        class="px-1!"
        aria-expanded={custom}
        onclick={() => {
          custom = !custom;
          invalid = false;
        }}>Custom</UiButton
      >
    </div>
    {#if custom}
      <div class="grid grid-cols-[1fr_auto] gap-2">
        <UiInput
          id="{idPrefix}-minutes"
          aria-label="Minutes"
          placeholder="Minutes"
          inputmode="numeric"
          autocomplete="off"
          bind:value={minutes}
          onkeydown={enter}
          aria-invalid={invalid && !validMinutes}
        />
        <UiButton size="compact" variant="primary" onclick={submit}
          >Set alarm</UiButton
        >
      </div>
      {#if invalid && !validMinutes}
        <p class={PROBLEM} role="alert">1 to 10080 minutes</p>
      {/if}
    {/if}
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm text-muted-foreground">Keep Krab open</p>
      <AlarmSoundControl sound={session.alarmSound} />
    </div>
    {#if saved}
      <UiButton
        size="compact"
        onclick={() => {
          setAlarm(null);
        }}>Turn off alarm</UiButton
      >
    {/if}
  </fieldset>
{:else if panel === 'correction'}
  <fieldset
    class="grid min-w-0 gap-2"
    aria-label="Correct position"
    disabled={locked}
  >
    <div
      class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 text-sm font-medium"
    >
      <label for="{idPrefix}-lat">Latitude</label>
      <UiInput
        id="{idPrefix}-lat"
        autocomplete="off"
        bind:value={lat}
        onkeydown={enter}
        aria-invalid={invalid && latitude === null}
      />
      {#if invalid && latitude === null}<p
          role="alert"
          class={[PROBLEM, 'col-span-2']}
        >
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
      {#if invalid && longitude === null}<p
          role="alert"
          class={[PROBLEM, 'col-span-2']}
        >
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
      {#if invalid && !reason.trim()}<p
          role="alert"
          class={[PROBLEM, 'col-span-2']}
        >
          Enter a reason
        </p>{/if}
    </div>
    <UiButton size="compact" variant="primary" onclick={submit}
      >Save position</UiButton
    >
    {#if corrected}
      {@const original = corrected.original.position}
      <p class="text-sm [overflow-wrap:anywhere]">
        Original · {original
          ? [original.lat, original.lon].join(', ')
          : 'No position'}
      </p>
      <UiButton
        size="compact"
        onclick={() => {
          session.adjustSoak({ type: 'restore' });
        }}>Restore original</UiButton
      >
    {/if}
  </fieldset>
{/if}
