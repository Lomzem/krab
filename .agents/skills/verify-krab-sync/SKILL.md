---
name: verify-krab-sync
description: 'Formally verify Krab multiplayer sync protocol invariants with TLC. Use when changing shared sessions, offline outbox rebase or conflict recovery, sign-in/sign-out account switches, accountless guest auth/revocation/displacement, shared or guest archive isolation, or files under tla/.'
---

# Verify Krab Sync

Model-checks Krab's multiplayer and accountless guest sync protocol (`tla/KrabMultiplayer.tla`) across 6 exhaustive TLC lanes.

**Sync commit:** `ec9528db8942ed4c564f7155670de7984abfcacd`

## Workflow

### 1. Check scope against the sync commit

Check committed and working-tree changes since the sync commit:

```sh
git diff --stat ec9528db8942ed4c564f7155670de7984abfcacd -- \
  convex/shared.ts convex/sharedReducer.ts \
  src/lib/features/trip/storage.ts src/lib/features/trip/sync.ts \
  src/lib/features/trip/shared-store.ts src/lib/features/trip/shared-projection.ts \
  src/lib/features/trip/shared-reducer.ts src/lib/features/trip/shared-types.ts \
  src/lib/features/cloud-sync/controller.svelte.ts \
  src/lib/features/cloud-sync/shared-controller.svelte.ts \
  src/lib/features/cloud-sync/live-convex.ts \
  tla/ scripts/check-tla.ts
```

- If none of those paths changed, skip TLC.
- If application code changed, compare every changed guard, state transition, and atomicity boundary against the mapped TLA+ actions in the Coverage Map below. TLC checks `tla/KrabMultiplayer.tla`, not TypeScript directly: mirror any changed protocol transition or removed guard in `tla/KrabMultiplayer.tla` before running TLC so the checker exercises the real change.

**Done when:** every changed covered symbol maps to its TLA+ actions and lanes, and any protocol change in code is reflected in `tla/KrabMultiplayer.tla`.

### 2. Run TLC

```sh
bun run test:tla                         # all 6 exhaustive lanes (~2 min)
bun run test:tla -- --lane <lane>        # single lane while iterating
bun run test:tla -- --report-dir /tmp/krab-tla-report
```

Lanes: `protocol`, `rebase`, `accounts-switch`, `ending`, `guest-auth`, `guest-identity`.

**Done when:** every affected lane (and all 6 lanes before finishing) exits 0 with `Model checking completed. No error has been found.`, `0 states left on queue`, and `scripts/check-tla.ts` directive checks green.

### 3. Read every TLC result with `/statechart`

Read every TLC pass or failure with `/statechart` (invoke `/statechart` by name and follow its own instructions). On a violation, `/statechart` gives the shortest counterexample path in plain words; report it to the user as a short numbered sequence using Krab's real file and function names. On a pass, `/statechart` draws the state transition chart.

**Done when:** every failure is explained in Krab code terms and every pass is confirmed with `/statechart`.

### 4. Triage failures and keep code and model in step

- **Real protocol bug** (code or design breaks a property): keep the finding as a finding, report the counterexample in code terms, and fix the protocol or product code. Keep every safety invariant, `PROPERTY EventualConvergence`, `SPECIFICATION Spec`, and the `SYMMETRY`/`CONSTRAINT` bans intact instead of weakening checks to pass.
- **Intended change / modeling mismatch** (the code intentionally changed a modeled transition and still upholds every property):
  1. Update the mapped actions in `tla/KrabMultiplayer.tla`, keeping one TLA+ step equal to one Convex mutation or one IndexedDB `readModifyWrite`. Update `scripts/check-tla.ts` only when expected invariants or pinned legacy state counts genuinely change.
  2. Prove the check still goes red: introduce a temporary broken mutant of the changed guard or transition, run `bun run test:tla -- --lane <lane>`, observe the expected invariant or `EventualConvergence` violation, then drop the mutant.
  3. Re-run `bun run test:tla` across all 6 lanes until green.
  4. Advance **Sync commit** above only after confirming full code-to-model correspondence at the new commit (use `/maintain-formal-verification-skill` to reconcile multi-commit drift).

**Done when:** all 6 lanes pass, any model edit proved red on a broken mutant, and **Sync commit** matches the last confirmed commit.

## Properties and User Harms

| Property                             | Plain-English Promise                                                                                                                              | User Harm Prevented                                                                     | Lanes     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------- |
| `NoCrossAccountLeak`                 | Sessions, conflicts, recovery, archives, and solo uploads stay strictly owned by the active principal.                                             | Private trip data leaks into another account or backup.                                 | All 6     |
| `GuestNoCrossAccountLeak`            | Accounts never view or upload guest archives (`VisibleArchives`, `UploadEligible`), and signed-out views hide account data.                        | Guest trips pollute an account backup or expose account trips.                          | `guest-*` |
| `GuestTokenScopedAndRevoked`         | Guest tokens bind one `(guestId, session, gen)` with fresh non-host IDs, and revoked or pre-revoked tombstones block joins and replays.            | Stolen, cross-session, or revoked tokens hijack a trip or strand an orphan member.      | `guest-*` |
| `GuestSwitchLineageUnique`           | Sign-in or restore displaces guests and drains `pendingRevocations` before adoption; switches keep one lineage and preserve source on bad targets. | Split-brain dual membership or ghost guest sessions survive sign-in or failed switches. | `guest-*` |
| `ConfirmedMonotonic`                 | A device's `confirmedRev` for any `(principal, session)` never moves backwards.                                                                    | Delayed responses roll back newer crew drops.                                           | All 6     |
| `NoSilentDataLoss`                   | Every recoverable edit or drop is committed, kept in owner-scoped outbox/conflicts/recovery, dismissed, or superseded by a newer own edit.         | Offline drops or edits vanish silently during sync, rebase, switch, or displacement.    | All 6     |
| `NoIncompleteArchiveBeforeFinalSync` | Final `ended` archives require `confirmedRev >= srv.rev`, and ended-source switches keep source read access until the final archive is saved.      | Final crew drops are lost when a trip ends or during an ended-source switch.            | All 6     |
| `ExactFieldCASNoStaleOverwrite`      | Committed field edits match exact per-field `baseFieldRev` and rejected edits mutate zero fields.                                                  | Stale offline edits silently overwrite a partner's newer field values.                  | All 6     |
| `SingleActivePhysicalGearDeployment` | At most one in-water drop exists per canonical physical gear per session across aliases, collect, restore, and undo.                               | The same physical pot or net appears deployed in two places at once.                    | All 6     |
| `RemovedCannotWriteOrRejoin`         | Removing a member permanently blocks later writes and rejoins under that principal in that session.                                                | A kicked crew member keeps editing or re-entering the trip.                             | All 6     |
| `OutboxGenerationFenced`             | Outbox entries keep their submission generation forever and stale-generation entries quarantine to recovery.                                       | Ops from an earlier membership silently apply after leave and rejoin.                   | All 6     |
| `AtomicSwitchNoDualMembership`       | A principal holds at most one active membership across live sessions, and failed switches keep the old session.                                    | A user writes to two live trips at once or gets stranded in neither.                    | All 6     |
| `NoAckFlicker`                       | Accepted ops remain in the submitting outbox until `confirmedRev` reaches their committed revision.                                                | Drops disappear briefly between server ack and head catch-up.                           | All 6     |
| `TypeOK`                             | Server, device, outbox, guest credential, and revocation state stays within valid domain bounds with unique op IDs.                                | Malformed protocol state breaks reducer or storage assumptions.                         | All 6     |
| `EventualConvergence`                | Once online and idle, admitted accounts and guests converge, boot reconciles crashed joins, and `pendingRevocations` drains to empty.              | Crew stays permanently out of sync or blocked from adopting shared trips.               | All 6     |

## Coverage Map

- **`convex/shared.ts`** (`createSession`, `joinSession`, `applyOps`, `endSession`, `leaveSession`, `removeMember`, `rotateInvite`, `effectiveEndedAt`, `watchHead`, `pullOps`, `getSnapshot`) → `ServerCommitApply`, `AtomicSwitchSession`, `HostRemoveMember`, `MemberLeaveAndRejoin`, `HostEndSession`, `ExpireRetention` (`protocol`, `accounts-switch`, `ending`).
- **`convex/shared.ts`** (`resolveGuestCredential`, `validateReplaceGuest`, `joinSessionGuest`, `leaveSessionGuest`, `insertPreRevokedTombstone`, `revokeGuestCredentialsRemoved`) → `ServerAcceptsGuestCred`, `GuestReadProbe`, `GuestAttemptHostAction`, `GuestHostRemoveMember`, `GuestVoluntaryLeave`, `GuestRejoinFresh`, `GuestAtomicSwitch`, `ServerCommitGuestJoin`, `DrainPendingRevocation` (`guest-auth`, `guest-identity`).
- **`convex/sharedReducer.ts`**, **`src/lib/features/trip/shared-reducer.ts`** (`applySharedOp`, `gearCodeKey`, `entityKeysOf`, `buildConfirmedState`, `replaySharedState`) → `ApplyOpToDrops`, `CanonicalGear`, `ExactFieldCASNoStaleOverwrite`, `SingleActivePhysicalGearDeployment` (`protocol`, `rebase`).
- **`src/lib/features/trip/storage.ts`** (`tripStorage` `readModifyWrite` on `sync['state']`, `sync['shared']`, `sync['guest']`, `queue`) → atomic single-step device disk transitions on `disk[d]` and `guestDisk[d]` (all 6 lanes).
- **`src/lib/features/trip/sync.ts`** (`tripSync`: `remotePlan`, `ackPlan`, `isExcludedFromSoloSync`) → `UploadEligible`, `SoloArchiveUpload`, `NoCrossAccountLeak`, `GuestNoCrossAccountLeak` (`accounts-switch`, `ending`, `guest-identity`).
- **`src/lib/features/trip/shared-store.ts`**, **`src/lib/features/trip/shared-types.ts`** (`sharedTripStore`: `installSnapshot`, `enqueueOp`, `applyRemoteOps`, `recordOpResults`, `finalizeSession`, `quarantineStaleOutbox`, `displaceGuestForSignIn`, `prepareGuestJoin`, `commitGuestJoin`, `clearPreparedGuestJoin`, `enqueuePendingRevocations`, `settlePendingRevocation`, `clearActiveForSignOut`) → `EnqueueLocal`, `DeliverApplyAck`, `ApplyContiguousOp`, `CompleteSnapshot`, `FinalizeState`, `QuarantineStaleOutbox`, `DisplaceGuestOnSignIn`, `CompleteGuestJoin`, `BootReconcilePreparedJoin`, `DrainPendingRevocation`, `RebaseOwnEdit` (all 6 lanes).
- **`src/lib/features/trip/shared-projection.ts`** (`projectVisibleTrips`, `isGuestArchiveTripId`, `guestArchiveOwnerOf`, `archiveOwnerOf`, `isArchiveOwnedBy`, `isForeignArchive`, `isSharedActiveFor`, `activeSharedTarget`) → `VisibleSession`, `VisibleConflicts`, `VisibleRecovery`, `VisibleArchives`, `IsGuestArchive` (`accounts-switch`, `guest-identity`).
- **`src/lib/features/cloud-sync/controller.svelte.ts`** (`onBeforeSignIn`, `onBeforeSignOut`, `#restore`, `#signIn`, `signOut`, `#begin`) → `AccountSignInInteractive`, `AccountSignInViaRestore`, `AccountSignOut`, `SwitchAccountOnDevice1`, `DisplaceGuestOnSignIn` (`accounts-switch`, `guest-identity`).
- **`src/lib/features/cloud-sync/shared-controller.svelte.ts`** (`displaceGuestForSignIn`, `drainPendingRevocations`, `reconcilePreparedJoin`, `#runReconcilePreparedJoin`, `#finishEndedGuestBeforeSwitch`, `#finishEndedSourceAfterSwitchRefusal`, `#finishEnded`, `#joinSessionGuest`, `#attemptGuestJoin`, `joinSession`, `endSession`, `leaveSession`, `removeMember`, `rotateInvite`, `resolveConflictReapply`, `resolveConflictKeepLatest`, `#adoptServerSession`, `#applyPulledPage`, `signOut`) → `SendOutboxOp`, `DeliverHead`, `PullNextOp`, `AdoptServerSession`, `ResolveConflictReapply`, `ResolveConflictKeepLatest`, `FailFinalPull`, `FinishEnded`, `GuestAtomicSwitch`, `GuestJoinAfterEndedSwitch`, `BootReconcilePreparedJoin`, `DrainPendingRevocation` (all 6 lanes).
- **`src/lib/features/cloud-sync/live-convex.ts`** (`liveConvexTransport`, `revokeGuestOnSeparateTransport`, `decodeJoinSession`, `decodeLeaveSession`) → `RevocationSettled`, `source-ended` switch refusal, independent guest revocation transport during sign-in displacement (`guest-auth`, `guest-identity`).

## Scope, Tool Rationale, and Boundaries

- **Why TLA+ / TLC:** Sync defects arise from interleavings of concurrent devices, offline outboxes, lost acks, mid-join crashes, delayed heads, and sign-in displacement races. `bun run test:tla` runs SHA-256-pinned `tla2tools.jar` `v1.7.4` (`TLC2 Version 2.19`) on local Java 21+ or digest-pinned Docker `eclipse-temurin:21-jre` with `-workers 1` exhaustive BFS to check every reachable schedule within bounded configs.
- **Bounds and assumptions:** Each `.cfg` lane is finite (`Devices = 2`, `Users <= 3`, `GuestIds <= 3`, `Sessions <= 2`, `Drops <= 2`, `Gear <= 2`, `OpIds <= 4`, `MaxOutbox = 2`, `MaxRev <= 4`, `MaxGen <= 2`). `scripts/check-tla.ts` enforces exact `SPECIFICATION Spec`, exact per-lane `INVARIANT` sets, exact `PROPERTY EventualConvergence`, zero `SYMMETRY`/`CONSTRAINT` pruning, pinned exact legacy state counts, and a `< 45s` guest-lane budget (`55s` legacy timeout). Each Convex mutation and each IndexedDB `readModifyWrite` is modeled as one atomic step. See `tla/README.md` for per-lane state counts and the 15-mutant proof log (`G1`–`G14`).
- **Out of scope (covered by other suites):**
  - Cryptographic SHA-256 hashing, CSPRNG entropy, rate-limit buckets, 512 KiB ceilings, and Convex V8 runtime → `src/lib/features/cloud-sync/shared-backend.test.ts`, `src/lib/features/trip/shared-parity.test.ts`, `bun run test:unit`.
  - IndexedDB durability quirks, archive ID regex parsing, and multi-tab locks → `src/lib/features/trip/shared-storage.test.ts`, `src/lib/features/cloud-sync/shared.test.ts`.
  - UI rendering, WebKit offline journeys, and randomized UI properties → `e2e/` (`bun run test:e2e:container`), `verify-krab`, `bun run test:properties`.
