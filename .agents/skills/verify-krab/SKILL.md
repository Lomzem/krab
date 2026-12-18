---
name: verify-krab
description: Verify Krab journeys on the built app in Linux WebKit and retain evidence for UI review.
---

# Verify Krab

## Launch

Run the install and security steps in [setup](../../../OPERATIONS.md). Live Street checks need OpenFreeMap access. Use the [feature map](features/README.md) to choose coverage.

From the repository root run [scripts/verify-krab/run.ts](../../../scripts/verify-krab/run.ts) (and pass `--visual` for [UI review](../review-krab-ui/handoff.md)). Freeze edits and other builds in this checkout until each run exits.

Set `KRAB_VERIFY_EVIDENCE_ROOT` to an absolute path before launch for durable evidence outside a disposable checkout. Keep evidence outside `test-results/` and Git.

## Doctor and cleanup

After HTTP readiness, wait for the first UI state. If a live run behaves unexpectedly, inspect the active container with `--doctor`, report the exact error, and never bypass a failed readiness check. After a failed drive, clean up and relaunch even if the listener was healthy.

If interrupted, inspect `docker ps --filter volume="$PWD"` and `test-results/verify-krab-lock`. Match checkout, image, command and start time before using `docker stop <container-id>`. Never kill by name. Copy the lock directory to durable evidence and check the copy before removing only that run's lock. If ownership is uncertain, leave it intact and report the blocker.

## Drive

Use a fresh browser context with empty site data and [fictional positions](../../../playwright.config.ts) only. Never use a personal profile, real coordinates or real trip data. Drive visible UI by accessible role and name. Wait for the required state. Never seed records, call state setters or substitute a different path. With clock jumps, use [held fixes](../../../e2e/held-geolocation.ts) and set the time zone for day boundaries.

Keep assertions common to live and [fixture runs](../../../scripts/verify-krab.fixtures.config.ts). Gate only real provider content, CORS and attribution on `liveProviders`. When going offline, cut off fixture providers too and restore both together.

- Use the wrapper (`bun scripts/verify-krab/run.ts`) for retained live evidence.
- For [visual variants](../../../scripts/verify-krab.visual.config.ts), distinguish fixture inventory from live supplemental checks. Placeholder tiles and open sea cannot establish contrast on a busy coast. Inspect below the fold. Record incomplete axe results as gaps.
- Use the [device checklist](features/device-checks.md) for native claims. Linux WebKit, CSS enlargement and simulated permissions or sensors cannot establish iPhone behavior.

## Evidence

After cleanup, open the retained directory. Check `manifest.json` for matching source identities, `run.log`, `index.md` and `artifacts/results.json` for the tests reached, plus each journey's `doctor.json`, `actions.jsonl` and manual PNGs with ARIA and state companions. Keep partial evidence on failure. Report the path, failed action, missing prerequisite and unverified scope.

For writes, reloads, Undo and refusals, compare [read-only IndexedDB snapshots](../../../scripts/verify-krab/evidence.ts) before and after with the visible result. For live privacy checks, retain `requests.json` and check URLs against the fictional fix. Report observations separately from assertions.

When the UI changes, reconcile the map and both capture modes with `$maintain-verification-skill`. Re-drive changed recipes and report product regressions separately.
