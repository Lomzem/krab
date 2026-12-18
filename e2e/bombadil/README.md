# Bombadil UI Property Suite

Randomized multi-step browser property exploration alongside deterministic E2E tests, keeping the real Service Worker and IndexedDB active on the built app.

- Runner and scenarios: [scripts/test-bombadil.ts](../../scripts/test-bombadil.ts) (`bun run test:properties`)
- Temporal specs: [solo.bombadil.ts](solo.bombadil.ts), [shared.bombadil.ts](shared.bombadil.ts), [guest.bombadil.ts](guest.bombadil.ts) (named `*.bombadil.ts` so Playwright does not discover them while TypeScript, Oxlint, and Oxfmt still check them)
- Replay a saved trace on a prepared target: `bun run test:properties -- --scenario <scenario> --reproduce <trace>`
- Mutation runs: pass `--build`. Without it the runner reuses the existing `build/`, so a mutated `src/` is never tested.

Randomized exploration complements E2E, unit, and TLA+ checks and does not replace physical iPhone checks.
