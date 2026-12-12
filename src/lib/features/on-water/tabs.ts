import type { IconName } from '#lib/shared/Icon.svelte';

export type Tab = 'map' | 'gear' | 'trips';

export const TABS: readonly { tab: Tab; name: string; icon: IconName }[] = [
  { tab: 'map', name: 'Map', icon: 'map' },
  { tab: 'gear', name: 'Gear', icon: 'gear' },
  { tab: 'trips', name: 'Past trips', icon: 'trips' }
];

export const tabOf = (value: string | null): Tab | null =>
  TABS.find((item) => item.tab === value)?.tab ?? null;
