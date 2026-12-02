# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Recreational and family crabbers on the water using a phone (primary target: iPhone installed to Home Screen). They drop pots and nets, find active gear, collect gear, and log catch across single-day and multi-day outings.

## Product Purpose

Krab records where crabbing gear is placed during an outing, helps the user return to active gear, and tracks time in the water and catch across trips. Success means one-handed, fast, mistake-proof logging on the water with zero friction and clear map readability.

## Positioning

Offline-first, on-water crabbing log that works with wet hands and weak or absent cell signal after one load, keeps drop and position data private from map tile providers, and avoids heavyweight marine chartplotter complexity.

## Operating Context

- Used on boats, docks, and shorelines in bright daylight glare as well as low light (dawn, dusk, dark mode).
- Wet hands and moving boats require large single-tap targets, no required drag/pinch/path gestures, and a screen wake lock while a trip is active.
- Offline and low-data operation are first-class.
- Family users rely on recognizable landmasses and coastline context on the map, not just raw nautical chart markings.

## Capabilities and Constraints

- **Core workflows:** On Water tabs (`Map`, `Gear`, `Past trips`), one-tap `Drop` (Pot or Net) with Undo, `Next drop` sheet to prepare the next drop's Label, Bait, Depth and Notes before the tap, map pins and overlap grouping, nearest-gear indicator, map filtering (collected, past trips, time labels, day filters), Gear sheet (Collect, Catch kept/released for Dungeness and Rock, Depth, Label, Bait with saved reuse, Notes, Drop again, Show on map, Undo collect, Delete drop), Compass heading cue, End trip confirmation, Past trips map and catch review.
- **Storage and sync:** Trip data lives in on-device IndexedDB. An optional account (Clerk email code, entered inside Krab with no redirect) backs up the active trip and past trips to Convex so they survive Safari data eviction. Sync is best effort over HTTPS, batched and throttled to stay within the Clerk and Convex free tiers; nobody who skips the account sends anything to either service. Offline/local-first behavior remains primary.
- **Map provider and privacy:** OpenFreeMap Street is the only base map. Its OpenMapTiles and OpenStreetMap credits show when the map opens and stay one tap away under `Map credits`. The provider never receives raw user position or position bounding boxes.
- **Stack and repo gates:** SvelteKit, Svelte 5, Tailwind 4, `@ui-sdk/svelte` (sole headless UI library), MapLibre GL. Custom ESLint gates enforce semantic CSS tokens (`src/app.css`), concise UI copy (max 5 words, no sentence punctuation, no second person, no em/en dashes), feature boundaries, and zero Svelte compiler/a11y warnings.
- **Terminology:** Current glossary defines `Gear`, `Drop`, `Next drop`, `Trip`, `Day`, `Active trip`, `Past trip`, `Active drop`, `Uncollected drop`, `Collect`, `Time in the water`, and `Catch`. Clearer labels are welcome when they improve comprehension.
- **Open for redesign:** Colors, icons, layout polish, and visual test assertions may change freely while preserving core functional, privacy, timing, tap-budget, and accessibility contracts.

## Brand Commitments

- Name: **Krab**.
- No existing visual identity, palette, or icon treatment is binding for the redesign.

## Evidence on Hand

- Working SvelteKit application in `src/` with unit tests (`vitest`), policy tests, and Playwright e2e / verify-krab suites (`e2e/`, `scripts/verify-krab/`).
- Real OpenFreeMap Street integration (with a deterministic e2e fixture provider for automated tests).
- Physical iPhone verification checklist in `.agents/skills/verify-krab/features/device-checks.md`.
- No fabricated metrics, testimonials, or commercial claims.

## Product Principles

1. **One-tap water readiness:** Dropping gear, choosing saved bait, and collecting gear stay within strict 1-2 tap budgets with forgiving wet-hand touch targets.
2. **Glanceable truth over chrome:** Active gear state, time in the water, distance/direction, and recognizable coastline read instantly without redundant labels or cluttered overlays.
3. **Local-first resilience:** Every write commits cleanly offline, never silently loses data on storage or network trouble, and recovers visibly via Undo or Retry.
4. **Quiet privacy:** Position and drop locations never leak to third-party map requests.

## Accessibility & Inclusion

- Target WCAG 2.2 AA contrast and usability in both light and dark themes.
- Full keyboard navigation, visible focus rings, 44 px minimum touch targets, reduced-motion support, and 200% text zoom / reflow support on narrow phones (320 px width).
