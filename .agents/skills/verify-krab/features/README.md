# Verification map

Use the [runner](../SKILL.md) for retained evidence. Follow the assertions in each linked file. A recipe log alone proves no outcome.

- **Drop and restore** · [Map and denial](../../../../scripts/verify-krab/placing-drop.ts), [one tap](../../../../e2e/drop-and-restore.test.ts), [Next drop and Undo](../../../../e2e/prepare-drop.test.ts), [position problems](../../../../e2e/position-problems.test.ts).
- **Named gear** · [Prepare, rename, drop, collect and remove gear](../../../../e2e/roster.test.ts), [offline retries after storage failures](../../../../e2e/roster-storage.test.ts), [change and swap labels without moving drops](../../../../scripts/verify-krab/named-gear.ts).
- **Gear sheet** · [Edit, save and delete](../../../../scripts/verify-krab/drop-details.ts), [Move here and Undo](../../../../e2e/move-drop.test.ts), [discard, pending Save and catch retries that preserve newer edits](../../../../e2e/gear-sheet.test.ts), [bait](../../../../e2e/bait.test.ts).
- **Collect and drop again** · [Kept and released by species](../../../../scripts/verify-krab/collecting.ts), [catch entry and conflicts](../../../../e2e/collect-and-catch.test.ts).
- **Find gear** · [Street and Show on map](../../../../scripts/verify-krab/finding-gear.ts), [drop dock details and tracking selected gear](../../../../e2e/map-dock.test.ts), [pins, credits, outage retries and request privacy](../../../../e2e/chart-map.test.ts).
- **Days and filters** · [Overnight trip](../../../../scripts/verify-krab/days-and-filter.ts) checks only Time in the water on reload. See [filter tests](../../../../e2e/days-and-filter.test.ts).
- **Compass** · [Unsupported and denied](../../../../scripts/verify-krab/compass.ts), [permission UI](../../../../e2e/compass.test.ts), [north-up without a heading](../../../../src/lib/features/compass/heading.ts), [sensor lifecycle](../../../../src/lib/features/compass/sensor.test.ts).
- **End trip and Past trips** · [Confirmation, restore and delete](../../../../scripts/verify-krab/end-and-past-trips.ts), [grouped pins, past days and offline CSV export](../../../../e2e/end-and-past-trips.test.ts).
- **Recovery** · [Storage failures](../../../../e2e/storage-problems.test.ts), [Undo, Retry and Dismiss](../../../../e2e/undo.test.ts), [trip transactions](../../../../src/lib/features/trip/trip.test.ts).
- **Account** · [Signed-out Account with and without sync configured](../../../../e2e/account.test.ts), [sync, retries and tombstones](../../../../src/lib/features/cloud-sync/sync.test.ts). Live sign-in requires [configured services](../../../../OPERATIONS.md) and a test account.
- **Offline and screen on** · [Two-build update](../../../../e2e/offline-and-update.test.ts), [worker recovery](../../../../src/service-worker/worker.test.ts), [simulated wake lock](../../../../e2e/wake-lock.test.ts). Check actual screen behavior on an [iPhone](device-checks.md).
- **UI** · [Visual inventory](../../../../scripts/verify-krab/visual-states.ts), [supplemental checks](../../../../scripts/verify-krab/ui-review.ts), [input text size and simulated keyboard](../../../../e2e/sheet-viewport.test.ts), [motion](../../../../e2e/motion.test.ts).
