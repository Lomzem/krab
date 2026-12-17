<script lang="ts" module>
  export type IconName =
    | 'account'
    | 'alert'
    | 'arrow-up'
    | 'back'
    | 'box'
    | 'box-checked'
    | 'centre'
    | 'check'
    | 'close'
    | 'compass'
    | 'compass-off'
    | 'copy'
    | 'crew'
    | 'crew-offline'
    | 'edit'
    | 'filter'
    | 'forward'
    | 'gear'
    | 'grid'
    | 'info'
    | 'location'
    | 'location-off'
    | 'map'
    | 'minus'
    | 'net'
    | 'plus'
    | 'pot'
    | 'prepare'
    | 'refresh'
    | 'share'
    | 'show-all'
    | 'trash'
    | 'trips';
</script>

<script lang="ts">
  import type { ClassValue } from 'svelte/elements';

  let {
    name,
    size = 24,
    class: extra
  }: { name: IconName; size?: number; class?: ClassValue } = $props();
</script>

<svg
  class={['block flex-none', extra]}
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#if name === 'account'}
    <circle cx="12" cy="8" r="3.75" />
    <path d="M4.75 20c.9-3.6 3.75-5.5 7.25-5.5s6.35 1.9 7.25 5.5" />
  {:else if name === 'alert'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 8v4.5M12 16v.01" />
  {:else if name === 'arrow-up'}
    <path d="M12 20V4M5.5 10.5 12 4l6.5 6.5" />
  {:else if name === 'back'}
    <path d="m15 5-7 7 7 7" />
  {:else if name === 'box' || name === 'box-checked'}
    <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
    {#if name === 'box-checked'}<path d="m7.5 12.5 3 3 6-6.5" />{/if}
  {:else if name === 'centre'}
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
  {:else if name === 'check'}
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  {:else if name === 'close'}
    <path d="M6 6l12 12M18 6 6 18" />
  {:else if name === 'compass'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="m15 9-1.75 4.25L9 15l1.75-4.25z" />
  {:else if name === 'compass-off'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="M4.5 4.5l15 15" />
  {:else if name === 'copy'}
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
  {:else if name === 'crew'}
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19.5c.7-3 2.8-4.5 5.5-4.5s4.8 1.5 5.5 4.5" />
    <circle cx="16.5" cy="9.5" r="2.25" />
    <path d="M16.5 15c2 0 3.5 1.1 4 3.5" />
  {:else if name === 'crew-offline'}
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19.5c.7-3 2.8-4.5 5.5-4.5s4.8 1.5 5.5 4.5" />
    <path d="M4 4l16 16" />
  {:else if name === 'edit'}
    <path
      d="M4.5 19.5v-3.75L15.75 4.5a1.8 1.8 0 0 1 2.55 0l1.2 1.2a1.8 1.8 0 0 1 0 2.55L8.25 19.5z"
    />
    <path d="m13.5 6.75 3.75 3.75" />
  {:else if name === 'filter'}
    <path d="M4 6h16M7 12h10M10 18h4" />
  {:else if name === 'forward'}
    <path d="m9 5 7 7-7 7" />
  {:else if name === 'gear'}
    <path d="M9 6.5h11M9 12h11M9 17.5h11" />
    <circle cx="4.75" cy="6.5" r="1" fill="currentColor" />
    <circle cx="4.75" cy="12" r="1" fill="currentColor" />
    <circle cx="4.75" cy="17.5" r="1" fill="currentColor" />
  {:else if name === 'grid'}
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
  {:else if name === 'info'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 7.75v.01" />
  {:else if name === 'location'}
    <path d="M12 20.5s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0c0 5.4 6.5 11 6.5 11z" />
    <circle cx="12" cy="9.5" r="2.25" />
  {:else if name === 'location-off'}
    <path
      d="M12 20.5s5-4.3 6.1-9M17.4 6.2A6.5 6.5 0 0 0 6.8 5.5M5.6 9.5c0 5.4 6.4 11 6.4 11"
    />
    <path d="M4 4l16 16" />
  {:else if name === 'map'}
    <path d="M3.5 6.5 9 4l6 2.5 5.5-2.5v13.5L15 20l-6-2.5-5.5 2.5z" />
    <path d="M9 4v13.5M15 6.5V20" />
  {:else if name === 'minus'}
    <path d="M5 12h14" />
  {:else if name === 'net'}
    <path d="M12 3 4.2 10.4M12 3l7.8 7.4" />
    <ellipse cx="12" cy="10.4" rx="7.8" ry="2.3" />
    <path d="M4.2 10.4Q5.8 18.4 12 21q6.2-2.6 7.8-10.6" />
    <path d="M7.6 12.5 12 21l4.4-8.5M6.1 15.5h11.8" />
  {:else if name === 'plus'}
    <path d="M5 12h14M12 5v14" />
  {:else if name === 'pot'}
    <path d="M12 9V5.2" />
    <circle cx="12" cy="3.6" r="1.6" />
    <rect x="3.5" y="9" width="17" height="11.5" rx="2" />
    <path d="M3.5 14.7h17M9 9v11.5M15 9v11.5" />
  {:else if name === 'prepare'}
    <path d="M4 6.5h9M17 6.5h3M4 12h4M12 12h8M4 17.5h11M19 17.5h1" />
    <circle cx="15" cy="6.5" r="2" />
    <circle cx="10" cy="12" r="2" />
    <circle cx="17" cy="17.5" r="2" />
  {:else if name === 'refresh'}
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9" />
    <path d="M19.5 4.5V9H15" />
  {:else if name === 'share'}
    <path d="M12 3.5v11M8 7.5l4-4 4 4" />
    <path d="M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  {:else if name === 'trash'}
    <path
      d="M3.5 6h17M9 6V3h6v3M5.5 6l1 13a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-13"
    />
    <path d="M10 10v7M14 10v7" />
  {:else if name === 'trips'}
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" />
    <path d="M4.5 4.5V9H9" />
    <path d="M12 8v4.25l2.75 1.75" />
  {:else}
    <path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" />
    <circle cx="9" cy="10" r="1.75" fill="currentColor" />
    <circle cx="15" cy="9" r="1.75" fill="currentColor" />
    <circle cx="12" cy="15" r="1.75" fill="currentColor" />
  {/if}
</svg>
