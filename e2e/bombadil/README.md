# Bombadil UI Property Suite

Autonomous browser property testing for Krab using `@antithesishq/bombadil@0.8.1` attached to a Playwright-prepared Chromium tab via `bombadil browser test-external --remote-debugger`.

## Architecture

- **Zero production seams**: `snapshot.ts` observes only real accessible roles, labels, DOM state, bounding boxes, and performance resource URLs. No `window.krab`, `data-testid`, or debug routes are added to `src/`.
- **Same-target CDP attachment**: `scripts/test-bombadil.ts` launches headless Chromium with `--remote-debugging-port`, connects Playwright via `connectOverCDP`, installs fictional geolocation (`-47.1234, -128.6543`) and map-tile fixtures (and `e2e/convex-relay.ts` + a separate partner Chromium browser for shared runs), then attaches Bombadil `test-external` to that prepared tab while keeping real Service Worker and IndexedDB intact.
- **Discovery isolation**: Files use `*.bombadil.ts` so Playwright (`*.test.ts` / `*.spec.ts`) does not load them while `tsconfig.json`, Oxlint, and Oxfmt still check them.

## Specs

### `solo.bombadil.ts` (`solo-320` at 320x640, `solo-393` at 393x852)

- `noUncaughtErrors`: zero uncaught exceptions and zero unexpected console errors.
- `noCoordinateLeakage`: zero resource URLs containing fictional GPS coordinates (`-47.1234`, `-128.6543`).
- `appUsableAndSingleTabPanel`: primary controls usable within 5s of boot, at most one visible tabpanel at all times, and tab switches render their content within 3s.
- `sheetFocusAndNarrowGeometry`: horizontal overflow `<= 1px`; open dialogs trap focus inside the active dialog/confirmation stack and keep visible primary controls inside viewport width.
- `preparationSingleFullWidthSave`: Next drop renders one full-width Save button and only saved depth shortcuts.
- `dirtyDraftRequiresDecision`: dirty GearSheet drafts are never silently wiped, dirty Close/Escape requires an explicit user decision (`Unsaved changes`), `Keep editing` restores exact typed values within 2s, and `Discard changes` drops the draft cleanly.
- `catchValidationCoherent`: invalid catch input shows visible guidance and blocks Save without closing.
- `singleActiveDeploymentPerGear`: when Gear is unfiltered, no physical gear name appears twice as an active in-water row.
- `pastTripsIsolated`: inspecting an ended trip never exposes live active-only mutations (`Collect`, `Bring aboard`, `Move here`, `Drop again`).

### `shared.bombadil.ts` (`shared-393` at 393x852)

- `noUncaughtErrors`, `noCoordinateLeakage`, `sheetFocusAndNarrowGeometry`.
- `crewAlertNonColorAccessible`: `[data-crew-alert]` and the accessible Crew button label agree bidirectionally (`edit conflict` / `unsent edits`), and CrewSheet conflict rows offer both `Reapply` and `Keep latest`.
- `dirtySheetSurvivesPartnerEdit`: partner updates arriving while a local dirty GearSheet draft is open never silently overwrite local typed notes.
- `localUndoNotStolenByRemote`: partner events arriving while a live local Undo toast is active do not replace the local Undo notice.
- `offlineBurstSettlesWithoutLoss`: after a bounded runner-triggered offline window with concurrent local and partner edits and network heal, the UI converges to live or surfaces explicit conflict/recovery items within 10s.
- `accountSwitchHidesPriorOwnerData`: switching from Account A to Account B hides all Account A markers and active crew UI while keeping Account B usable.

## Running

```sh
bun run test:properties
bun scripts/test-bombadil.ts --scenario solo-320 --duration 30s
bun scripts/test-bombadil.ts --scenario solo-393 --duration 30s
bun scripts/test-bombadil.ts --scenario shared-393 --duration 30s
```

Every run inspects the saved trace via `bombadil browser inspect --no-open` and fails if Bombadil exits non-zero, any coordinate leaks, or any required UI milestone is not reached.

## Replaying a Trace

Prepare the target browser on `--remote-debugging-port` against the built app origin and run without `--time-limit` or `--exit-on-violation`:

```sh
./node_modules/.bin/bombadil browser test-external \
  --remote-debugger http://127.0.0.1:<port> \
  --chrome-grant-permissions geolocation,local-network-access,local-network,loopback-network \
  --width 393 --height 852 \
  --reproduce /tmp/krab-formal/bombadil/solo-393.bin \
  http://127.0.0.1:<static-port> e2e/bombadil/solo.bombadil.ts
```
