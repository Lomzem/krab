<script lang="ts">
  import { FileInput, FileInputTrigger } from '@ui-sdk/svelte/file-input';
  import { directionTo, type Fix } from '#lib/features/trip/index.js';
  import UiButton from '#lib/shared/ui/UiButton.svelte';
  import { FOCUS } from '#lib/shared/control-states.js';
  import type { NearbyLink } from './nearby-link.svelte';
  import { FILE_LIMIT } from './nearby';

  let { link, fix }: { link: NearbyLink; fix: Fix | null } = $props();
  let expanded = $state(false);
  const visible = $derived(
    expanded ||
      link.phase !== 'files' ||
      link.received.length > 0 ||
      !!link.receipt ||
      !!link.error
  );
  const ready = $derived(['files', 'offer', 'answer'].includes(link.phase));
  const canShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({
      files: [new File(['krab'], 'krab.txt', { type: 'text/plain' })]
    });
  const fileKind = $derived.by(() => {
    if (link.phase === 'offer') return 'offer';
    if (link.phase === 'answer') return 'reply';
    return 'changes';
  });

  const send = async (share: boolean) => {
    link.error = '';
    const file = link.file();
    if (!file) return;
    if (share) {
      await navigator.share({ files: [file] }).catch((cause: unknown) => {
        if (!(cause instanceof DOMException && cause.name === 'AbortError'))
          link.error = 'Save file instead';
      });
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(file);
    anchor.download = file.name;
    anchor.click();
    setTimeout(() => {
      URL.revokeObjectURL(anchor.href);
    }, 60_000);
  };
</script>

{#if visible}
  <section
    class="grid gap-2 rounded-panel border border-border p-3"
    aria-label="Nearby sync"
  >
    <div class="flex items-center justify-between gap-2">
      <h3 class="font-semibold">Nearby sync</h3>
      <UiButton
        size="compact"
        onclick={() => {
          link.close();
          expanded = false;
        }}
      >
        {#if link.phase === 'files'}Clear & hide{:else if link.phase === 'sharing'}Disconnect{:else}Use
          files{/if}
      </UiButton>
    </div>
    {#if link.phase === 'files'}
      <p class="text-sm">Exchange files with trusted crew</p>
      <p class="text-sm text-muted-foreground">
        Includes pending positions and notes
      </p>
    {:else if link.phase === 'preparing'}
      <p role="status">Finding local network</p>
    {:else if link.phase === 'offer'}
      <p aria-live="polite">Send offer, then open reply</p>
    {:else if link.phase === 'answer'}
      <p aria-live="polite">Return reply to sender</p>
      <p class="text-sm">Keep both phones nearby</p>
    {:else if link.phase === 'connecting'}
      <p role="status">Connecting nearby</p>
    {:else if link.phase === 'compare'}
      <p>Compare codes on both phones</p>
      <p class="text-title font-semibold tracking-widest">{link.code}</p>
      <p class="text-sm text-muted-foreground">
        Shares pending positions and notes
      </p>
      <UiButton
        variant="primary"
        onclick={() => {
          link.confirm();
        }}>Codes match, sync</UiButton
      >
    {:else if link.phase === 'waiting'}
      <p role="status">Waiting for crew</p>
    {:else}
      <p role="status" class="font-medium text-primary-ink">
        Sharing pending changes
      </p>
    {/if}
    {#if ready}
      <div class="flex flex-wrap gap-2">
        {#if canShare}
          <UiButton
            size="compact"
            variant="primary"
            onclick={() => void send(true)}>Share {fileKind}</UiButton
          >
        {/if}
        <UiButton size="compact" onclick={() => void send(false)}
          >Save {fileKind}</UiButton
        >
        <FileInput
          value={[]}
          maxSize={FILE_LIMIT}
          onReject={() => {
            link.error = 'File too large';
          }}
          onValueChange={(files, details) => {
            details.cancel();
            if (files[0]) void link.open(files[0]);
          }}
        >
          <FileInputTrigger
            class={[
              'min-h-11 rounded-control bg-secondary px-3 text-base font-medium text-secondary-foreground',
              FOCUS
            ]}>Open crew file</FileInputTrigger
          >
        </FileInput>
      </div>
    {/if}
    {#if link.error}
      <p role="alert" class="font-medium text-destructive">{link.error}</p>
    {/if}
    {#if link.receipt}
      <p role="status" class="text-sm">{link.receipt}</p>
    {/if}
    {#if link.emptyPreview}
      <p role="status" class="text-sm">No new changes</p>
    {/if}
    {#each link.received as packet (packet.from)}
      <section
        aria-label="Nearby changes"
        class="grid min-w-0 gap-2 border-t border-border pt-2 [overflow-wrap:anywhere]"
      >
        <h4 class="font-semibold">
          {packet.name || 'Crew'} · {packet.rows.length} nearby
        </h4>
        <p class="text-sm text-muted-foreground">
          {new Date(packet.at).toLocaleString()}
        </p>
        <p class="text-sm">Preview only · awaiting cloud</p>
        {#each packet.rows as row (row.opId)}
          {@const direction = directionTo(fix, row)}
          <div>
            <p class="font-medium">{row.title}</p>
            {#if direction}
              <p class="font-semibold text-primary-ink tabular-nums">
                {#if direction.bearingDeg === null}
                  {direction.proximity}
                {:else}
                  <span aria-hidden="true"
                    >{direction.distance}
                    {direction.pointShort} · {Math.round(direction.bearingDeg) %
                      360}°</span
                  >
                  <span class="sr-only"
                    >{direction.distanceSpoken} {direction.point}</span
                  >
                {/if}
              </p>
            {/if}
            <p class="text-sm whitespace-pre-wrap">{row.detail}</p>
          </div>
        {/each}
        {#if link.phase === 'files'}
          <p class="text-sm text-muted-foreground">
            Return changes for receipt
          </p>
        {/if}
      </section>
    {/each}
    {#if link.phase === 'files' && typeof RTCPeerConnection !== 'undefined'}
      <UiButton
        size="compact"
        variant="accent-outline"
        onclick={() => void link.start()}>Pair over local Wi-Fi</UiButton
      >
    {/if}
  </section>
{:else}
  <UiButton
    size="compact"
    onclick={() => {
      expanded = true;
    }}>Nearby sync</UiButton
  >
{/if}
