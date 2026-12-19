import { strict as assert } from 'node:assert';

export type CaseLane =
  | 'protocol'
  | 'accounts-switch'
  | 'guest-auth'
  | 'guest-identity';

export type TlaWitness = {
  readonly id: string;
  readonly lane: CaseLane;
  readonly description: string;
  readonly negatedInvariantBody: string;
};

export type TlaMutant = {
  readonly id: string;
  readonly lane: CaseLane;
  readonly description: string;
  readonly expect: { readonly exit: 12 | 13; readonly failure: string };
  readonly mutate: (spec: string) => string;
};

export const replaceExact = (
  src: string,
  target: string,
  replacement: string
): string => {
  assert.ok(
    src.includes(target),
    `Target snippet not found in spec:\n${target}`
  );
  const first = src.indexOf(target);
  const last = src.lastIndexOf(target);
  assert.equal(
    first,
    last,
    `Target snippet matched multiple times:\n${target}`
  );
  return src.slice(0, first) + replacement + src.slice(first + target.length);
};

export const TLA_WITNESSES: readonly TlaWitness[] = [
  {
    id: 'WR1-member-undo',
    lane: 'accounts-switch',
    description: 'Undo returns the discarded edit to the member',
    negatedInvariantBody:
      "~(auth[Device1].user = MemberUser /\\ (\\E r \\in dismissed.recovery[Device1] : ENABLED (UpdateRecovery /\\ r \\in VisibleRecovery(Device1)' /\\ dismissed'.recovery[Device1] = {})))"
  },
  {
    id: 'WR2-member-discard-after-switch',
    lane: 'accounts-switch',
    description:
      'A captured member discard can settle under a different account',
    negatedInvariantBody:
      "~(auth[Device1].user = ThirdUser /\\ (\\E r \\in disk[Device1].recovery : r.owner = MemberUser /\\ ENABLED (UpdateRecovery /\\ r \\in dismissed'.recovery[Device1] /\\ disk'[Device1].recovery = {})))"
  },
  {
    id: 'WR3-guest-undo-after-sign-in',
    lane: 'guest-identity',
    description:
      'Guest Undo can settle after sign-in without exposing the restored row',
    negatedInvariantBody:
      "~(auth[Device2].user = HostUser /\\ (\\E r \\in dismissed.recovery[Device2] : r.owner = Guest1 /\\ ENABLED (UpdateRecovery /\\ r \\in disk'[Device2].recovery /\\ VisibleRecovery(Device2)' = {} /\\ dismissed'.recovery[Device2] = {})))"
  },
  {
    id: 'WR4-guest-discard-after-sign-out',
    lane: 'guest-identity',
    description: 'After sign-out the guest can discard a retained edit',
    negatedInvariantBody:
      '~(auth[Device2].epoch = 3 /\\ auth[Device2].user = NONE /\\ dismissed.recovery[Device2] # {})'
  },
  {
    id: 'WR5-discard-one-of-two',
    lane: 'protocol',
    description: 'Discarding the edit leaves the rejected placement visible',
    negatedInvariantBody:
      '~((\\E r \\in dismissed.recovery[Device1] : r.id = "o3") /\\ (\\E r \\in VisibleRecovery(Device1) : r.id = "o1"))'
  },
  {
    id: 'W1-guest-op-syncs-with-host',
    lane: 'guest-auth',
    description: 'Admitted guest commits op o1 (notes=v1) and host confirms it',
    negatedInvariantBody:
      '~(opReceipts["s1"]["o1"].present /\\ opReceipts["s1"]["o1"].actor = "guest:g1" /\\ disk["d1"].confirmedRev >= opReceipts["s1"]["o1"].rev /\\ disk["d1"].confirmedDrops["dr1"].vals["notes"] = "v1")'
  },
  {
    id: 'W2-guest-switches-crews',
    lane: 'guest-auth',
    description:
      'Guest switches crews s1->s2 with fresh ID guest:g2 and tok1 revoked',
    negatedInvariantBody:
      '~(guestDisk["d2"].activeGuest = "guest:g2" /\\ disk["d2"].session = "s2" /\\ "tok1" \\in revokedHashes /\\ members["s1"]["guest:g1"].status = "left" /\\ guestCreds["guest:g2"].replacedGuest = "guest:g1")'
  },
  {
    id: 'W2b-failed-switch-preserves-source',
    lane: 'guest-auth',
    description:
      'Failed switch on invalid s2 invite preserves guest:g1 active in s1',
    negatedInvariantBody:
      '~(scenario = 4 /\\ srv["s2"].memberRev = 1 /\\ members["s1"]["guest:g1"].status = "active" /\\ ~guestCreds["guest:g1"].revoked /\\ disk["d2"].session = "s1")'
  },
  {
    id: 'W3a-displaced-interactive-drained',
    lane: 'guest-identity',
    description:
      'Interactive sign-in displaces guest, drains pendingRevocations, activates u1 on s2',
    negatedInvariantBody:
      '~(scenario = 1 /\\ signInMethod = "interactive" /\\ auth["d2"].user = "u1" /\\ pendingRevocations["d2"] = {} /\\ "tok1" \\in revokedHashes /\\ disk["d2"].owner = "u1" /\\ disk["d2"].session = "s2")'
  },
  {
    id: 'W3b-displaced-restore-drained',
    lane: 'guest-identity',
    description:
      'Automatic #restore sign-in displaces guest, drains pendingRevocations, activates u1 on s2',
    negatedInvariantBody:
      '~(scenario = 1 /\\ signInMethod = "restore" /\\ auth["d2"].user = "u1" /\\ pendingRevocations["d2"] = {} /\\ "tok1" \\in revokedHashes /\\ disk["d2"].owner = "u1" /\\ disk["d2"].session = "s2")'
  },
  {
    id: 'W4-delayed-join-blocked-by-tombstone',
    lane: 'guest-identity',
    description:
      'leaveSession(cancelJoinOpId) inserts pre-revoked tombstone before delayed joinSession arrives',
    negatedInvariantBody:
      '~(scenario = 2 /\\ guestCreds["guest:g1"].preRevoked /\\ inflightJoin["d2"].committed /\\ inflightJoin["d2"].result = "left" /\\ members["s1"]["guest:g1"].status = "absent")'
  },
  {
    id: 'W4b-join-before-leave-revoked',
    lane: 'guest-identity',
    description:
      'Delayed joinSession commits before leaveSession, then leaveSession revokes admitted guest',
    negatedInvariantBody:
      '~(scenario = 2 /\\ auth["d2"].user = "u1" /\\ pendingRevocations["d2"] = {} /\\ guestCreds["guest:g1"].present /\\ ~guestCreds["guest:g1"].preRevoked /\\ guestCreds["guest:g1"].revoked /\\ members["s1"]["guest:g1"].status = "left")'
  },
  {
    id: 'W5a-guest-archive-written-locally',
    lane: 'guest-auth',
    description:
      'Guest archive written locally by protocol (ended/left) is visible while signed out and not upload-eligible',
    negatedInvariantBody:
      '~(auth["d2"].user = NONE /\\ guestDisk["d2"].activeGuest = NONE /\\ (\\E a \\in VisibleArchives("d2") : a.owner = "guest:g1") /\\ UploadEligible("d2") = {})'
  },
  {
    id: 'W5a2-guest-archive-visible-after-signout',
    lane: 'guest-identity',
    description:
      'After Account A signs in and signs out, guest archive is visible while signed out and Account A archive is hidden',
    negatedInvariantBody:
      '~(scenario = 3 /\\ auth["d2"].user = NONE /\\ auth["d2"].epoch = 3 /\\ (\\E a \\in VisibleArchives("d2") : a.owner = "guest:g1") /\\ ~(\\E a \\in VisibleArchives("d2") : a.owner = "u1") /\\ UploadEligible("d2") = {})'
  },
  {
    id: 'W5b-account-a-solo-upload-succeeds',
    lane: 'guest-identity',
    description:
      'Positive solo upload control: Account A uploads its own s2 archive',
    negatedInvariantBody:
      '~(\\E up \\in uploads : up.actor = "u1" /\\ up.archiveOwner = "u1" /\\ up.session = "s2")'
  },
  {
    id: 'W6-valid-read-and-cross-session-reject',
    lane: 'guest-auth',
    description:
      'Live guest creds pass on own session while s2 cred is rejected on s1',
    negatedInvariantBody:
      '~(scenario = 2 /\\ ServerAcceptsGuestCred("tok1", "guest:g1", "s1", 1, TRUE) /\\ ServerAcceptsGuestCred("tok2", "guest:g2", "s2", 1, TRUE) /\\ ~ServerAcceptsGuestCred("tok2", "guest:g2", "s1", 1, TRUE))'
  },
  {
    id: 'W7-interrupted-join-recovered-on-boot',
    lane: 'guest-identity',
    description:
      'Crash/reload after server admission while preparedJoin is in IDB recovers original guest:g1 seamlessly via boot watchHead',
    negatedInvariantBody:
      '~(scenario = 2 /\\ guestDisk["d2"].joinRecovery = "recovered" /\\ guestDisk["d2"].activeGuest = "guest:g1" /\\ disk["d2"].owner = "guest:g1" /\\ disk["d2"].session = "s1" /\\ ~guestDisk["d2"].preparedJoin.present /\\ members["s1"]["guest:g1"].status = "active")'
  },
  {
    id: 'W8-ended-source-switch-preserves-final-drops',
    lane: 'guest-auth',
    description:
      'Switch from ended s1 while confirmedRev < srv.rev returns source-ended without revoking s1, catches up rev 2, persists complete final archive, then switches to s2 as guest:g2',
    negatedInvariantBody:
      '~(scenario = 5 /\\ guestDisk["d2"].switchSourceEnded /\\ ~guestCreds["guest:g1"].revoked /\\ (\\E a \\in disk["d2"].archives : a.owner = "guest:g1" /\\ a.session = "s1" /\\ a.reason = "ended" /\\ a.finalSynced /\\ a.rev = 2) /\\ guestDisk["d2"].activeGuest = "guest:g2" /\\ disk["d2"].session = "s2" /\\ members["s2"]["guest:g2"].status = "active")'
  },
  {
    id: 'W7b-interrupted-join-unadmitted-boot-cancelled',
    lane: 'guest-identity',
    description:
      'Crash/reload before server admission reconciles lone preparedJoin via watchHead unauthenticated -> pendingRevocations -> pre-revoked tombstone -> delayed join returns left',
    negatedInvariantBody:
      '~(scenario = 2 /\\ guestDisk["d2"].joinRecovery = "cancelled" /\\ auth["d2"].user = NONE /\\ guestCreds["guest:g1"].preRevoked /\\ inflightJoin["d2"].committed /\\ inflightJoin["d2"].result = "left" /\\ members["s1"]["guest:g1"].status = "absent")'
  }
];

export const TLA_MUTANTS: readonly TlaMutant[] = [
  {
    id: 'R1-discard-without-evidence',
    lane: 'accounts-switch',
    description: 'Remove the row without recording the discard',
    expect: { exit: 12, failure: 'NoSilentDataLoss' },
    mutate: (spec) =>
      replaceExact(spec, '!.recovery[d] = @ \\cup {r}', '!.recovery[d] = @')
  },
  {
    id: 'R2-undo-loses-value',
    lane: 'guest-identity',
    description: 'Restore the correct ID with an empty patch value',
    expect: { exit: 12, failure: 'NoSilentDataLoss' },
    mutate: (spec) =>
      replaceExact(
        spec,
        'THEN @ ELSE @ \\cup {r}',
        'THEN @ ELSE @ \\cup {[r EXCEPT !.vals = InitFieldVals]}'
      )
  },
  {
    id: 'R3-undo-changes-owner',
    lane: 'accounts-switch',
    description: 'Use the account at settlement instead of the original member',
    expect: { exit: 12, failure: 'NoCrossAccountLeak' },
    mutate: (spec) =>
      replaceExact(
        spec,
        'THEN @ ELSE @ \\cup {r}',
        'THEN @ ELSE @ \\cup {[r EXCEPT !.owner = auth[d].user]}'
      )
  },
  {
    id: 'R4-discard-all-for-owner',
    lane: 'protocol',
    description: 'Discard every row for the same owner',
    expect: { exit: 12, failure: 'NoSilentDataLoss' },
    mutate: (spec) =>
      replaceExact(
        spec,
        'x.owner # r.owner \\/ x.id # r.id',
        'x.owner # r.owner'
      )
  },
  {
    id: 'R5-undo-keeps-dismissal',
    lane: 'guest-identity',
    description: 'Keep counting a restored edit as dismissed',
    expect: { exit: 12, failure: 'NoSilentDataLoss' },
    mutate: (spec) =>
      replaceExact(spec, '!.recovery[d] = @ \\ {r}', '!.recovery[d] = @')
  },
  {
    id: 'R6-undo-reuses-sibling-id',
    lane: 'protocol',
    description: 'Restore the edit value under the placement ID',
    expect: { exit: 12, failure: 'NoSilentDataLoss' },
    mutate: (spec) =>
      replaceExact(
        spec,
        'THEN @ ELSE @ \\cup {r}',
        'THEN @ ELSE @ \\cup {[r EXCEPT !.id = "o1"]}'
      )
  },
  {
    id: 'G1-guest-host-action',
    lane: 'guest-auth',
    description:
      'Allow guest member to invoke host-only action (endSession/removeMember)',
    expect: { exit: 12, failure: 'GuestTokenScopedAndRevoked' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `CanInvokeHostAction(actor, s) ==
  /\\ actor \\in Users
  /\\ members[s][actor].status = "active"
  /\\ members[s][actor].role = "host"`,
        `CanInvokeHostAction(actor, s) ==
  /\\ actor \\in PrincipalIds
  /\\ members[s][actor].status = "active"`
      )
  },
  {
    id: 'G2-cross-session-token-replay',
    lane: 'guest-auth',
    description:
      'Omit session scoping in ServerAcceptsGuestCred (s2 token accepted on s1)',
    expect: { exit: 12, failure: 'GuestTokenScopedAndRevoked' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `       /\\ c.guestId = member
       /\\ c.session = reqSession
       /\\ c.gen = gen`,
        `       /\\ c.guestId = member
       /\\ c.gen = gen`
      )
  },
  {
    id: 'G3-revoked-tombstone-accepted',
    lane: 'guest-auth',
    description:
      'Skip revocation tombstone check in ServerAcceptsGuestCred after remove/leave',
    expect: { exit: 12, failure: 'GuestTokenScopedAndRevoked' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `       /\\ ~c.revoked
       /\\ c.tokenHash \\notin revokedHashes
       /\\ srv[c.session].exists
       /\\ ~srv[c.session].retentionExpired
       /\\ (allowEnded \\/ ~srv[c.session].ended)
       /\\ members[c.session][c.guestId].status = "active"`,
        `       /\\ srv[c.session].exists
       /\\ ~srv[c.session].retentionExpired
       /\\ (allowEnded \\/ ~srv[c.session].ended)
       /\\ members[c.session][c.guestId].status # "absent"`
      )
  },
  {
    id: 'G4-guest-archive-solo-upload',
    lane: 'guest-identity',
    description:
      'Admit mapped guest archives into Account A UploadEligible solo queue',
    expect: { exit: 12, failure: 'GuestNoCrossAccountLeak' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `UploadEligible(d) ==
  IF ~IsGuestLane THEN VisibleArchives(d)
  ELSE IF auth[d].user = NONE \\/ ~auth[d].verified THEN {}
  ELSE
    {a \\in disk[d].archives :
       /\\ ~IsGuestArchive(a)
       /\\ (a.owner \\in guestDisk[d].mappedOwners => a.owner = auth[d].user)}`,
        `UploadEligible(d) ==
  IF ~IsGuestLane THEN VisibleArchives(d)
  ELSE IF auth[d].user = NONE \\/ ~auth[d].verified THEN {}
  ELSE
    {a \\in disk[d].archives :
       a.owner = auth[d].user \\/ a.owner \\in guestDisk[d].guestOwners}`
      )
  },
  {
    id: 'G5-guest-archive-visible-to-account',
    lane: 'guest-identity',
    description:
      'Expose mapped guest archives in signed-in Account A VisibleArchives',
    expect: { exit: 12, failure: 'NoCrossAccountLeak' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `  ELSE IF auth[d].user # NONE THEN
    {a \\in disk[d].archives :
       /\\ ~IsGuestArchive(a)
       /\\ (a.owner \\in guestDisk[d].mappedOwners => a.owner = auth[d].user)
       /\\ (a.owner \\notin guestDisk[d].mappedOwners => a.owner = auth[d].user)}`,
        `  ELSE IF auth[d].user # NONE THEN
    {a \\in disk[d].archives :
       a.owner = auth[d].user \\/ a.owner \\in guestDisk[d].guestOwners}`
      )
  },
  {
    id: 'G6-restore-signin-bypasses-fence',
    lane: 'guest-identity',
    description: 'AccountSignInViaRestore bypasses guest displacement fence',
    expect: { exit: 12, failure: 'GuestSwitchLineageUnique' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `AccountSignInViaRestore(d) ==
  /\\ Lane = "guest-identity"
  /\\ d = Device2
  /\\ auth[d].user = NONE
  /\\ auth[d].epoch < 2
  /\\ DisplaceGuestOnSignIn(d, HostUser, "restore")`,
        `AccountSignInViaRestore(d) ==
  /\\ Lane = "guest-identity"
  /\\ d = Device2
  /\\ auth[d].user = NONE
  /\\ auth[d].epoch < 2
  /\\ auth' = [auth EXCEPT ![d] = [
       user |-> HostUser, verified |-> TRUE, online |-> @.online, epoch |-> @.epoch + 1
     ]]
  /\\ signInMethod' = "restore"
  /\\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       disk, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestCreds, revokedHashes, guestDisk, pendingRevocations, inflightJoin,
       guestAuthViolated, guestIdReuseViolated
     >>`
      )
  },
  {
    id: 'G7-gate-guest-sync-on-verified',
    lane: 'guest-auth',
    description:
      'Gate guest sync progress on auth[d].verified (temporal liveness failure)',
    expect: { exit: 13, failure: 'EventualConvergence' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `PrincipalCanSync(d) ==
  IF ~IsGuestLane THEN
    auth[d].user # NONE /\\ auth[d].verified
  ELSE IF auth[d].user # NONE THEN
    auth[d].verified
  ELSE
    guestDisk[d].activeGuest # NONE /\\ guestDisk[d].cred.present`,
        `PrincipalCanSync(d) ==
  Principal(d) # NONE /\\ auth[d].verified`
      )
  },
  {
    id: 'G8-failed-switch-revokes-source',
    lane: 'guest-auth',
    description:
      'Failed atomic switch on invalid target still revokes source guest membership',
    expect: { exit: 12, failure: 'GuestSwitchLineageUnique' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `     ELSE
       /\\ srv[SecondarySession].memberRev = 0
       /\\ srv' = [srv EXCEPT ![SecondarySession].memberRev = 1]
       /\\ UNCHANGED <<
            scenario, members, drops, opLog, opReceipts, auth, disk, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, dismissed, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            guestVars
          >>`,
        `     ELSE
       /\\ srv[SecondarySession].memberRev = 0
       /\\ members' = [members EXCEPT ![PrimarySession][Guest1].status = "left"]
       /\\ guestCreds' = [guestCreds EXCEPT ![Guest1].revoked = TRUE, ![Guest1].revokedReason = "switched"]
       /\\ revokedHashes' = revokedHashes \\cup {guestCreds[Guest1].tokenHash}
       /\\ srv' = [srv EXCEPT ![SecondarySession].memberRev = 1]
       /\\ UNCHANGED <<
            scenario, drops, opLog, opReceipts, auth, disk, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, dismissed, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            guestDisk, pendingRevocations, inflightJoin,
            guestAuthViolated, guestIdReuseViolated, signInMethod
          >>`
      )
  },
  {
    id: 'G9-account-activates-during-pending-revocation',
    lane: 'guest-identity',
    description:
      'Allow Account A to activate shared membership while pendingRevocations non-empty',
    expect: { exit: 12, failure: 'GuestSwitchLineageUnique' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `CanAccountActivateShared(d) ==
  IF ~IsGuestLane THEN TRUE ELSE pendingRevocations[d] = {}`,
        `CanAccountActivateShared(d) == TRUE`
      )
  },
  {
    id: 'G10-guest-id-token-reuse',
    lane: 'guest-auth',
    description:
      'Allow guest re-admission to reuse previously issued/revoked guestId and token',
    expect: { exit: 12, failure: 'GuestTokenScopedAndRevoked' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `CanAdmitFreshGuest(newId, newTok) ==
  /\\ newId \\in GuestIds
  /\\ newTok \\in GuestTokens
  /\\ newTok # "tokWrong"
  /\\ ~guestCreds[newId].present
  /\\ TokenHash(newTok) \\notin revokedHashes
  /\\ \\A g \\in GuestIds : guestCreds[g].present => guestCreds[g].tokenHash # TokenHash(newTok)
  /\\ \\A s \\in Sessions : members[s][newId].status = "absent"`,
        `CanAdmitFreshGuest(newId, newTok) ==
  /\\ newId \\in GuestIds
  /\\ newTok \\in GuestTokens
  /\\ newTok # "tokWrong"`
      )
  },
  {
    id: 'G11a-revoked-leave-retries-forever',
    lane: 'guest-identity',
    description:
      'Treat revoked leave responses (left/removed) as transient retry forever (temporal liveness)',
    expect: { exit: 13, failure: 'EventualConvergence' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `RevocationSettled(pr, res) ==
  \\/ res \\in {"ok", "left", "removed", "not-found", "ended", "expired"}
  \\/ (pr.admitted /\\ res = "unauthenticated")`,
        `RevocationSettled(pr, res) ==
  \\/ res \\in {"ok", "not-found", "ended", "expired"}
  \\/ (pr.admitted /\\ res = "unauthenticated")`
      )
  },
  {
    id: 'G11b-prepared-leave-no-tombstone-orphan',
    lane: 'guest-identity',
    description:
      'Prepared revocation settles on unauthenticated without pre-revoked tombstone; delayed join admits orphan guest',
    expect: { exit: 12, failure: 'GuestTokenScopedAndRevoked' },
    mutate: (spec) => {
      let mutated = replaceExact(
        spec,
        `RevocationSettled(pr, res) ==
  \\/ res \\in {"ok", "left", "removed", "not-found", "ended", "expired"}
  \\/ (pr.admitted /\\ res = "unauthenticated")`,
        `RevocationSettled(pr, res) ==
  res \\in {"ok", "left", "removed", "not-found", "ended", "expired", "unauthenticated"}`
      );
      mutated = replaceExact(
        mutated,
        `            ELSE
              /\\ guestCreds' = [guestCreds EXCEPT ![g] = [
                   present |-> TRUE, guestId |-> g, session |-> s,
                   gen |-> 1, tokenHash |-> TokenHash(pr.token), joinOpId |-> pr.joinOpId,
                   replacedGuest |-> NONE, revoked |-> TRUE, revokedReason |-> "left",
                   preRevoked |-> TRUE
                 ]]
              /\\ revokedHashes' = revokedHashes \\cup {TokenHash(pr.token)}
              /\\ pendingRevocations' = [pendingRevocations EXCEPT ![d] =
                   IF RevocationSettled(pr, "left") THEN @ \\ {pr} ELSE @]`,
        `            ELSE
              /\\ pendingRevocations' = [pendingRevocations EXCEPT ![d] =
                   IF RevocationSettled(pr, "unauthenticated") THEN @ \\ {pr} ELSE @]
              /\\ UNCHANGED <<guestCreds, revokedHashes>>`
      );
      return mutated;
    }
  },
  {
    id: 'G12-unmapped-guest-archive-upload-leak',
    lane: 'guest-identity',
    description:
      'Omit ~IsGuestArchive in UploadEligible so unmapped guest archive leaks into Account A solo upload',
    expect: { exit: 12, failure: 'GuestNoCrossAccountLeak' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `    {a \\in disk[d].archives :
       /\\ ~IsGuestArchive(a)
       /\\ (a.owner \\in guestDisk[d].mappedOwners => a.owner = auth[d].user)}`,
        `    {a \\in disk[d].archives :
       (a.owner \\in guestDisk[d].mappedOwners => a.owner = auth[d].user)}`
      )
  },
  {
    id: 'G13-boot-skips-prepared-join-reconcile',
    lane: 'guest-identity',
    description:
      'Boot fails to reconcile lone preparedJoin after join crash -> violates EventualConvergence / leaves stranded membership',
    expect: { exit: 13, failure: 'EventualConvergence' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `BootReconcilePreparedJoin(d) ==
  /\\ Lane = "guest-identity"
  /\\ scenario = 2`,
        `BootReconcilePreparedJoin(d) ==
  /\\ FALSE
  /\\ Lane = "guest-identity"
  /\\ scenario = 2`
      )
  },
  {
    id: 'G14-switch-revokes-ended-source-before-final-sync',
    lane: 'guest-auth',
    description:
      'Server revokes ended source during switch while confirmedRev < srv.rev -> violates final archive completeness safety invariant',
    expect: { exit: 12, failure: 'NoIncompleteArchiveBeforeFinalSync' },
    mutate: (spec) =>
      replaceExact(
        spec,
        `SourceEndedNeedsFinalSync(d) ==
  /\\ srv[PrimarySession].ended
  /\\ ~srv[PrimarySession].retentionExpired
  /\\ members[PrimarySession][Guest1].status = "active"
  /\\ ~guestCreds[Guest1].revoked
  /\\ disk[d].confirmedRev < srv[PrimarySession].rev`,
        `SourceEndedNeedsFinalSync(d) == FALSE`
      )
  }
];
