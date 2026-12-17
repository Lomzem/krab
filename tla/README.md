# Krab Multiplayer TLA+ Formal Specification

`KrabMultiplayer.tla` models Krab's shared-session multiplayer synchronization protocol, durable IndexedDB outbox/conflict/recovery transitions, multi-account device isolation, atomic session switches, and session-ending archive semantics.

## Running TLC

```sh
bun run test:tla
bun run test:tla -- --lane protocol
bun run test:tla -- --lane rebase
bun run test:tla -- --lane accounts-switch
bun run test:tla -- --lane ending
```

`scripts/check-tla.ts` downloads and verifies `tla2tools.jar` `v1.7.4` (`TLC2 Version 2.19`) by pinned SHA-256 into `.tools/tla2tools.jar`. When local Java 21+ is unavailable, it runs TLC inside the digest-pinned `eclipse-temurin:21-jre` container with a read-only workspace mount and a 55-second hard timeout per lane. Every lane runs exhaustive BFS and full temporal liveness checking with `-workers 1` and no `SYMMETRY` reduction.

## Model-to-Source Mapping

| Model Element                                                                                                                                                                                          | Application Source                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server session metadata, idle/retention state, invite rotation, permanent removal                                                                                                                      | `convex/shared.ts` (`createSession`, `joinSession`, `applyOps`, `endSession`, `leaveSession`, `removeMember`, `rotateInvite`, `effectiveEndedAt`) |
| Pure op reducer, exact `===` field CAS, normalized gear code collision, detached gear allocation, op-aware undo                                                                                        | `convex/sharedReducer.ts`, `src/lib/features/trip/shared-reducer.ts`                                                                              |
| Durable `sync['shared']` local state, monotonic confirmed replay, no-ack-flicker outbox retention, conflict folding, stale-gen quarantine, `not-found` recovery, cross-owner displacement preservation | `src/lib/features/trip/shared-store.ts`, `src/lib/features/trip/storage.ts`, `src/lib/features/trip/shared-types.ts`                              |
| Owner-scoped projection and archive filtering                                                                                                                                                          | `src/lib/features/trip/shared-projection.ts`, `src/lib/features/trip/sync.ts`                                                                     |
| Live `watchHead` push, `pullOps` gap recovery, volatile `#pendingEnd` retry, auth/session epoch fencing                                                                                                | `src/lib/features/cloud-sync/shared-controller.svelte.ts`                                                                                         |

## Bounded Scenario Lanes

- **`tla/KrabMultiplayer.protocol.cfg` (`protocol`):** 2 accounts/devices, 1 session, 2 drops, 2 gear slots (`"Red"` / `"red_alias"` code-alias normalization to canonical gear `g1`), 2 fields, 4 op IDs, `MaxRev = 4`. Covers place races with code-alias collision, missing-drop `not-found` recovery, disjoint vs conflicting field edits, exact CAS Reapply/KeepLatest, collect/delete/restore, op-aware Undo refusal (`changed`), and replay after lost ack.
- **`tla/KrabMultiplayer.rebase.cfg` (`rebase`):** 2 active accounts/devices, 1 seeded drop, 2 fields, 4 op IDs, `MaxRev = 4`, max outbox length 2. Covers chained own offline edits + concurrent partner edit, head-before-ack and ack-before-head, gap/duplicate head delivery, conflict folding retaining latest local values, partial unconflicted field resend, and zero ack flicker.
- **`tla/KrabMultiplayer.accounts-switch.cfg` (`accounts-switch`):** 3 accounts, 2 physical devices, 2 sessions with distinct fixed hosts and 1 movable member, `MaxGen = 2`, `MaxRev = 3`. Covers atomic non-host session switch (valid and invalid target invite), host removal + invite rotation + permanent ban, leave/rejoin generation bump + stale generation quarantine without rewriting `membershipGen`, direct account switch on a shared device with delayed response/head fencing, cross-owner snapshot displacement preserving prior owner recovery and last-known archive, and owner-scoped archive upload.
- **`tla/KrabMultiplayer.ending.cfg` (`ending`):** 2 accounts/devices, 1 session/drop, 2 outstanding user intents, `MaxRev = 3`. Covers dedicated host `EndSession` with delayed partner op, end head delivery, failed final pull keeping volatile `endingResumable` with no premature `ended` archive, crash/reload clearing volatile state and rediscovering ended status, retention expiry (`expired` last-known archive + recovery), host removal (`removed` last-known archive + recovery), full-sync `ended` archive, and owner-scoped solo archive upload.

## Checked Properties

All 4 lanes check all 11 safety invariants plus temporal liveness:

1. `TypeOK`: finite domains, bounded revisions/generations, unique outbox op IDs.
2. `ConfirmedMonotonic`: for any `(device, owner, session)` identity, `confirmedRev` never moves backwards below its high-water mark.
3. `NoSilentDataLoss`: every durably submitted recoverable user intent (including every edited field's exact submitted value across conflict folding and Reapply) is committed in a matching server receipt, preserved with exact value in non-superseded owner-scoped outbox/conflicts/recovery, explicitly dismissed, or superseded by a newer own user decision on that field.
4. `NoCrossAccountLeak`: visible session, conflicts, recovery, archives, and every emitted solo archive upload carry only records owned by the authenticated active user, and every raw `disk[d]` outbox, conflict, recovery, and archive record traces to its owner's own submitted intent or active session membership.
5. `RemovedCannotWriteOrRejoin`: per-session removal is permanent; removed users cannot commit new ops or rejoin with stale or rotated invites.
6. `ExactFieldCASNoStaleOverwrite`: committed edits satisfy exact `baseFieldRev = preCommitFieldRev` on every patched field, leave unpatched fields intact, and rejected edits mutate zero fields.
7. `SingleActivePhysicalGearDeployment`: at most one non-deleted active drop per canonical physical gear per session across place, code aliases, collect, restore, and undo.
8. `OutboxGenerationFenced`: outbox entries keep their submission generation forever; server admission requires exact generation match; stale entries are quarantined to recovery.
9. `AtomicSwitchNoDualMembership`: at most one active membership per account across all non-ended sessions; failed target admission preserves old membership.
10. `NoIncompleteArchiveBeforeFinalSync`: `ended` archives require final sync at `confirmedRev >= srv.rev`; failed final pulls create no `ended` archive; `left`/`removed`/`expired`/`signed-out` archives are explicitly last-known.
11. `NoAckFlicker`: accepted ops remain in the submitting device's outbox until `confirmedRev` reaches their committed revision.
12. `EventualConvergence`: `([]Stable)` implies `<>[]Converged` under weak fairness of `Heal` and progressing protocol transitions.

## Explicit Model Boundaries

- Convex mutations are modeled as serial atomic transactions and each IndexedDB `readModifyWrite` as one atomic transition; deployed Convex runtime isolation and IndexedDB browser durability remain tested by backend and storage suites.
- Coordinates, timestamps, emails, CSPRNG invite collision probabilities, 512 KiB byte ceilings, and 8-hex archive owner hashes are abstracted to finite opaque model values and remain proved at `shared-backend.test.ts`, `shared-parity.test.ts`, `shared-storage.test.ts`, and `shared.test.ts`.
