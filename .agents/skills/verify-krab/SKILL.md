---
name: verify-krab
description: Verify Krab journeys on the built app in Linux WebKit and retain evidence for UI review.
---

# Verify Krab

## Launch

Run the install and security steps in [setup](../../../OPERATIONS.md). Start Docker with the [pinned image](../../../scripts/playwright-image.ts) already pulled (`mcr.microsoft.com/playwright:v<installed @playwright/test version>-noble`). Live Street checks need OpenFreeMap access. Use the [feature map](features/README.md) to choose coverage.

From the repository root run `bun scripts/verify-krab/run.ts`. For [UI review](../review-krab-ui/handoff.md), also run `bun scripts/verify-krab/run.ts --visual`. Run serially. Freeze edits and other builds in this checkout until each [run](../../../scripts/verify-krab/run.ts) exits. Playwright filters limit the evidence to selected tests.

Set `KRAB_VERIFY_EVIDENCE_ROOT` to an absolute path before launch for durable evidence outside a disposable checkout. Otherwise use the ignored `.scratch/on-water-workflow/verify-evidence/`. Keep evidence outside `test-results/` and Git.

## Doctor and cleanup

Require [doctor](../../../scripts/verify-krab/doctor.ts) success before each drive. After HTTP readiness, wait for the first UI state. If a live run behaves unexpectedly, run `bun scripts/verify-krab/run.ts --doctor` while its container is active. Stop driving on failure. Report the exact error. Never reuse another preview or bypass a failed readiness check. After a failed drive, clean up and relaunch even if the listener was healthy.

If interrupted, inspect `docker ps --filter volume="$PWD"` and `test-results/verify-krab-lock`. Match checkout, image, command and start time before using `docker stop <container-id>`. Never kill by name. Copy the lock directory to durable evidence and check the copy before removing only that run's lock. If ownership is uncertain, leave it intact and report the blocker.

## Drive

Use a fresh browser context with empty site data and [fictional positions](../../../playwright.config.ts) only. Never use a personal profile, real coordinates or real trip data. Drive visible UI by accessible role and name. Wait for the required state. Never seed records, call state setters or substitute a different path. With clock jumps, use [held fixes](../../../e2e/held-geolocation.ts) and set the time zone for day boundaries.

Import tests from [recipe.ts](../../../scripts/verify-krab/recipe.ts) for the automatic doctor. Keep assertions common to live and [fixture runs](../../../scripts/verify-krab.fixtures.config.ts). Gate only real provider content, CORS and attribution on `liveProviders`. When going offline, cut off fixture providers too and restore both together.

- `bun run test:recipes:container` runs the recipes with fixture providers. Use the wrapper for retained live evidence.
- `bun run test:e2e:container` covers browser tests including the two builds for updates. Use `bun run test:unit` for unit tests.
- For the [visual variants](../../../scripts/verify-krab.visual.config.ts), distinguish fixture inventory from live supplemental checks. Placeholder tiles and open sea cannot establish contrast on a busy coast. Inspect below the fold. Record incomplete axe results as gaps.
- Use the [device checklist](features/device-checks.md) for native claims. Linux WebKit, CSS enlargement and simulated permissions or sensors cannot establish iPhone behavior.

## Evidence

Require exit 0 and the printed retained path. After cleanup, open that directory. Check `manifest.json` for matching source identities, `run.log`, `index.md` and `artifacts/results.json` for the tests reached. Check each journey's `doctor.json`, `actions.jsonl` and manual PNGs with ARIA and state companions. Keep partial evidence on failure. Report the path, failed action, missing prerequisite and unverified scope.

For writes, reloads, Undo and refusals, compare [read-only IndexedDB snapshots](../../../scripts/verify-krab/evidence.ts) before and after with the visible result. For privacy, retain `requests.json` and check the URLs against the fictional fix. Report observations separately from assertions.

When the UI changes, reconcile the map and both capture modes with `$maintain-verification-skill`. Re-drive changed recipes and report product regressions separately.
