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
      <h3 class="font-semibold">
        {#if link.phase === 'files'}Trusted crew only{:else if link.phase === 'offer'}Send
          offer{:else if link.phase === 'answer'}Return reply{:else if link.phase === 'compare'}Compare
          codes{:else}Nearby sync{/if}
      </h3>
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
    {#if link.phase === 'preparing'}
      <p role="status">Finding network</p>
    {:else if link.phase === 'connecting'}
      <p role="status">Connecting</p>
    {:else if link.phase === 'compare'}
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
    {:else if link.phase === 'sharing'}
      <p role="status" class="font-medium text-primary-ink">Sharing changes</p>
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
        <UiButton size="compact" class="px-2" onclick={() => void send(false)}
          >Save {fileKind}</UiButton
        >
        {#if link.phase !== 'answer'}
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
                'min-h-11 rounded-control bg-secondary px-2 text-base font-medium text-secondary-foreground',
                FOCUS
              ]}
              >{link.phase === 'offer'
                ? 'Open reply'
                : 'Open crew file'}</FileInputTrigger
            >
          </FileInput>
        {/if}
      </div>
    {/if}
    {#if link.phase === 'files'}
      {#if typeof RTCPeerConnection !== 'undefined'}
        <UiButton
          size="compact"
          variant="accent-outline"
          onclick={() => void link.start()}>Pair via Wi-Fi</UiButton
        >
      {/if}
      <p class="text-sm text-muted-foreground">
        Shares pending positions and notes
      </p>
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
          {packet.name || 'Crew'} · {packet.rows.length} pending
        </h4>
        <p class="text-sm text-muted-foreground">
          Preview · <time datetime={new Date(packet.at).toISOString()}
            >{new Date(packet.at).toLocaleString()}</time
          >
        </p>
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
            {#if row.position}
              <p class="text-sm tabular-nums">
                {row.position.lat}, {row.position.lon}
              </p>
            {/if}
            {#if row.detail}
              {#if row.position}
                <details>
                  <summary
                    class="min-h-11 cursor-pointer py-2 text-base font-medium"
                    >Details</summary
                  >
                  <p class="text-sm whitespace-pre-wrap">{row.detail}</p>
                </details>
              {:else}
                <p class="text-sm whitespace-pre-wrap">{row.detail}</p>
              {/if}
            {/if}
          </div>
        {/each}
      </section>
    {/each}
  </section>
{:else}
  <UiButton
    size="compact"
    onclick={() => {
      expanded = true;
    }}>Nearby sync</UiButton
  >
{/if}
