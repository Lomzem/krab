---
name: verify-krab-sync
description: 'Formally verify Krab multiplayer sync protocol invariants with TLC. Use when changing shared sessions, offline outbox rebase or conflict recovery, sign-in/sign-out account switches, accountless guest auth/revocation/displacement, shared or guest archive isolation, or files under tla/.'
---

# Verify Krab Sync

Model-checks Krab's multiplayer and accountless guest sync protocol (`tla/KrabMultiplayer.tla`) across its 6 exhaustive TLC lanes.

**Sync commit:** `4e0e6021e848021053054f3a712fa30e37a661e4`

## Workflow

### 1. Check scope against the sync commit

```sh
git diff --stat 4e0e6021e848021053054f3a712fa30e37a661e4 -- \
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
- If application code changed, compare every changed guard, transition, and atomicity boundary against the Coverage Map below. TLC checks `tla/KrabMultiplayer.tla`, not TypeScript: mirror any changed protocol transition or removed guard in `tla/KrabMultiplayer.tla` before running TLC.

**Done when:** every changed covered symbol maps to its TLA+ actions and lanes, and any protocol change in code is mirrored in `tla/KrabMultiplayer.tla`.

### 2. Run TLC

```sh
bun run test:tla
bun run test:tla -- --lane <lane>
```

For guest or recovery changes, also run `bun scripts/check-tla.ts --mutants`. It checks reachability and kills the guest and recovery mutants. It is opt-in and stays out of CI.

**Done when:** every affected lane (and all 6 lanes before finishing) exits 0 with `Model checking completed. No error has been found.` and `0 states left on queue`.

### 3. Read every TLC result with `/statechart`

Read every TLC pass or failure with `/statechart` (invoke `/statechart` by name and follow its own instructions). On a violation, report the shortest counterexample to the user as a short numbered sequence using Krab's real file and function names. On a pass, confirm the state transition chart with `/statechart`.

**Done when:** every failure is explained in Krab code terms and every pass is confirmed with `/statechart`.

### 4. Triage failures and keep code and model in step

- **Real protocol bug:** keep the finding, report the counterexample in code terms, and fix the protocol or product code. Keep every safety invariant, `EventualConvergence`, and the config bans intact instead of weakening checks.
- **Intended change / modeling mismatch:**
  1. Update the mapped actions in `tla/KrabMultiplayer.tla` (one TLA+ step = one Convex mutation or one IndexedDB `readModifyWrite`). Update `scripts/check-tla.ts` only when expected invariants or pinned state counts genuinely change; update `scripts/tla-mutants.ts` when a mutated or witnessed definition moves.
  2. Prove the check still goes red: introduce a temporary broken mutant of the changed guard or transition, run `bun run test:tla -- --lane <lane>`, observe the expected violation, then drop the mutant.
  3. Re-run `bun run test:tla` across all 6 lanes until green.
  4. Advance **Sync commit** above only after confirming full code-to-model correspondence at the new commit (use `/maintain-formal-verification-skill` for multi-commit drift).

**Done when:** all 6 lanes pass, any model edit proved red on a broken mutant, and **Sync commit** matches the last confirmed commit.

## Properties and User Harms

| Property                             | Plain-English Promise                                                                                                                              | User Harm Prevented                                                                     | Lanes     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------- |
| `NoCrossAccountLeak`                 | Sessions, conflicts, recovery, archives, and solo uploads stay strictly owned by the active principal.                                             | Private trip data leaks into another account or backup.                                 | All 6     |
| `GuestNoCrossAccountLeak`            | Accounts never view or upload guest archives (`VisibleArchives`, `UploadEligible`), and signed-out views hide account data.                        | Guest trips pollute an account backup or expose account trips.                          | `guest-*` |
| `GuestTokenScopedAndRevoked`         | Guest tokens bind one `(guestId, session, gen)` with fresh non-host IDs, and revoked or pre-revoked tombstones block joins and replays.            | Stolen, cross-session, or revoked tokens hijack a trip or strand an orphan member.      | `guest-*` |
| `GuestSwitchLineageUnique`           | Sign-in or restore displaces guests and drains `pendingRevocations` before adoption; switches keep one lineage and preserve source on bad targets. | Split-brain dual membership or ghost guest sessions survive sign-in or failed switches. | `guest-*` |
| `ConfirmedMonotonic`                 | A device's `confirmedRev` for any `(principal, session)` never moves backwards.                                                                    | Delayed responses roll back newer crew drops.                                           | All 6     |
| `NoSilentDataLoss`                   | Each recoverable intent needs a commit, owner copy, explicit dismissal or newer own edit. Undo removes the dismissal as evidence.                  | Offline drops or edits vanish silently during sync, rebase, switch, or displacement.    | All 6     |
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
- **`src/lib/features/cloud-sync/shared-controller.svelte.ts`** (`#syncRecovery`, `discardRecovery`, `undoDiscardRecovery`) and **`src/lib/features/trip/shared-store.ts`** (`updateRecovery`) → `VisibleRecovery`, `CaptureRecovery`, `UpdateRecovery` (`DiscardRecovery`, `RestoreRecovery`). Scenario 1 covers two rejected items (`protocol`), a member account switch (`accounts-switch`), and guest removal, sign-in and sign-out (`guest-identity`). Only a visible choice can start. Settlement checks the captured account or the device's current guest lineage.
- **`src/lib/features/trip/shared-projection.ts`** (`projectVisibleTrips`, `isGuestArchiveTripId`, `guestArchiveOwnerOf`, `archiveOwnerOf`, `isArchiveOwnedBy`, `isForeignArchive`, `isSharedActiveFor`, `activeSharedTarget`) → `VisibleSession`, `VisibleConflicts`, `VisibleRecovery`, `VisibleArchives`, `IsGuestArchive` (`accounts-switch`, `guest-identity`).
- **`src/lib/features/cloud-sync/controller.svelte.ts`** (`onBeforeSignIn`, `onBeforeSignOut`, `#restore`, `#signIn`, `signOut`, `#begin`) → `AccountSignInInteractive`, `AccountSignInViaRestore`, `AccountSignOut`, `SwitchAccountOnDevice1`, `DisplaceGuestOnSignIn` (`accounts-switch`, `guest-identity`).
- **`src/lib/features/cloud-sync/shared-controller.svelte.ts`** (`displaceGuestForSignIn`, `drainPendingRevocations`, `reconcilePreparedJoin`, `#runReconcilePreparedJoin`, `#finishEndedGuestBeforeSwitch`, `#finishEndedSourceAfterSwitchRefusal`, `#finishEnded`, `#joinSessionGuest`, `#attemptGuestJoin`, `joinSession`, `endSession`, `leaveSession`, `removeMember`, `rotateInvite`, `resolveConflictReapply`, `resolveConflictKeepLatest`, `#adoptServerSession`, `#applyPulledPage`, `signOut`) → `SendOutboxOp`, `DeliverHead`, `PullNextOp`, `AdoptServerSession`, `ResolveConflictReapply`, `ResolveConflictKeepLatest`, `FailFinalPull`, `FinishEnded`, `GuestAtomicSwitch`, `GuestJoinAfterEndedSwitch`, `BootReconcilePreparedJoin`, `DrainPendingRevocation` (all 6 lanes).
- **`src/lib/features/cloud-sync/live-convex.ts`** (`liveConvexTransport`, `revokeGuestOnSeparateTransport`, `decodeJoinSession`, `decodeLeaveSession`) → `RevocationSettled`, `source-ended` switch refusal, independent guest revocation transport during sign-in displacement (`guest-auth`, `guest-identity`).

## Scope and Boundaries

- **Why TLC:** Sync bugs come from interleavings of concurrent devices, offline outboxes, lost acks, mid-join crashes, delayed heads, and sign-in displacement races. `scripts/check-tla.ts` runs exhaustive BFS across all 6 lanes and enforces the lane configs.
- **Finite bounds:** `Devices = 2`, `Users <= 3`, `GuestIds <= 3`, `Sessions <= 2`, `Drops <= 2`, `Gear <= 2`, `OpIds <= 4`, `MaxOutbox = 2`, `MaxRev <= 4`, `MaxGen <= 2`. Each Convex mutation and each IndexedDB `readModifyWrite` is modeled as one atomic step.
- **Recovery bounds:** The model allows one pending choice across both devices and one outstanding discard per device. A choice starts before network healing. The protocol lane requires two rows before the first discard. Guest sign-out in scenario 1 requires a retained row and no pending choice. The model omits pending account boot, Undo lifetime across reload and concurrent clicks. Use controller and storage tests for those cases.
- **Out of scope:**
  - SHA-256 hashing, CSPRNG entropy, rate-limit counters, 512 KiB ceilings, and Convex V8 runtime → `shared-backend.test.ts`, `shared-parity.test.ts`.
  - IndexedDB durability quirks, archive ID regex parsing, and multi-tab locks → `shared-storage.test.ts`, `shared.test.ts`.
  - The model starts with typed protocol state. Use the local storage tests in `trip.test.ts` for unreadable trip records and the choice to set them aside.
  - UI rendering, WebKit offline journeys, and randomized UI properties → `e2e/`, `verify-krab`, `bun run test:properties`.
