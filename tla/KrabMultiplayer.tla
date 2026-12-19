--------------------------- MODULE KrabMultiplayer ---------------------------
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS
  Lane,
  Users,
  Devices,
  Sessions,
  Drops,
  Gear,
  Fields,
  Values,
  OpIds,
  MaxRev,
  MaxGen,
  InviteTokens,
  NONE

VARIABLES
  scenario,
  srv,
  members,
  drops,
  opLog,
  opReceipts,
  auth,
  disk,
  inflight,
  delayedHead,
  endingResumable,
  uploads,
  healed,
  pullFailArmed,
  submitted,
  dismissed,
  supersededBy,
  submittedGen,
  highConfirmed,
  casViolated,
  removedEver,
  removedAtRev,
  badGenAdmitted,
  guestCreds,
  revokedHashes,
  guestDisk,
  pendingRevocations,
  inflightJoin,
  guestAuthViolated,
  guestIdReuseViolated,
  signInMethod

guestVars == <<
  guestCreds, revokedHashes, guestDisk, pendingRevocations, inflightJoin,
  guestAuthViolated, guestIdReuseViolated, signInMethod
>>

vars == <<
  scenario, srv, members, drops, opLog, opReceipts,
  auth, disk, inflight, delayedHead, endingResumable, uploads,
  healed, pullFailArmed,
  submitted, dismissed, supersededBy, submittedGen,
  highConfirmed, casViolated, removedEver, removedAtRev,
  badGenAdmitted,
  guestCreds, revokedHashes, guestDisk, pendingRevocations, inflightJoin,
  guestAuthViolated, guestIdReuseViolated, signInMethod
>>

-----------------------------------------------------------------------------
(* Finite helper constants and domain sets *)

IsGuestLane == Lane \in {"guest-auth", "guest-identity"}

Guest1 == "guest:g1"
Guest2 == "guest:g2"
Guest3 == "guest:g3"
GuestIds == IF IsGuestLane THEN {Guest1, Guest2, Guest3} ELSE {}
PrincipalIds == Users \cup GuestIds
GuestTokens == IF IsGuestLane THEN {"tok1", "tok2", "tok3", "tokWrong"} ELSE {}
JoinOpIds == IF IsGuestLane THEN {"jop1", "jop2", "jop3"} ELSE {}
TokenHash(tok) == tok
IsGuestPrincipal(p) == p \in GuestIds

CodeAliases == {"Red", "red_alias"}

CanonicalGear(code) ==
  IF code \in CodeAliases THEN CHOOSE g \in Gear : TRUE ELSE NONE

PrimaryGear == CHOOSE g \in Gear : TRUE
SecondaryGear ==
  IF Cardinality(Gear) > 1
    THEN CHOOSE g \in Gear : g # PrimaryGear
    ELSE PrimaryGear

PrimaryDrop == CHOOSE dr \in Drops : TRUE
SecondaryDrop ==
  IF Cardinality(Drops) > 1
    THEN CHOOSE dr \in Drops : dr # PrimaryDrop
    ELSE PrimaryDrop

PrimarySession == CHOOSE s \in Sessions : TRUE
SecondarySession ==
  IF Cardinality(Sessions) > 1
    THEN CHOOSE s \in Sessions : s # PrimarySession
    ELSE PrimarySession

HostUser == CHOOSE u \in Users : TRUE
MemberUser ==
  IF Cardinality(Users) > 1
    THEN CHOOSE u \in Users : u # HostUser
    ELSE HostUser
ThirdUser ==
  IF Cardinality(Users) > 2
    THEN CHOOSE u \in Users : u # HostUser /\ u # MemberUser
    ELSE HostUser

Device1 == CHOOSE d \in Devices : TRUE
Device2 ==
  IF Cardinality(Devices) > 1
    THEN CHOOSE d \in Devices : d # Device1
    ELSE Device1

Inv1 == CHOOSE t \in InviteTokens : TRUE
Inv2 ==
  IF Cardinality(InviteTokens) > 1
    THEN CHOOSE t \in InviteTokens : t # Inv1
    ELSE Inv1

MaxOutbox == 2
AuthEpochs == 0..3
Revs == 0..MaxRev
Gens == 0..MaxGen
MemberRoles == {"host", "member", "none"}
MemberStatuses == {"absent", "active", "left", "removed"}
DropStates == {"water", "collected"}
RecoverableOpTypes == {"placeDrop", "editDrop", "collectDrop"}

ZeroFieldRevs == [f \in Fields |-> 0]
InitFieldVals == [f \in Fields |-> "init"]
EmptyFieldOps == [f \in Fields |-> {}]

EmptyDrop == [
  exists |-> FALSE,
  deleted |-> FALSE,
  state |-> "water",
  gear |-> NONE,
  vals |-> InitFieldVals,
  fieldRevs |-> ZeroFieldRevs,
  rev |-> 0,
  createdBy |-> NONE,
  createdOp |-> NONE,
  lastRetrBy |-> NONE,
  lastRetrOp |-> NONE
]

SeededDrop(host) == [
  exists |-> TRUE,
  deleted |-> FALSE,
  state |-> "water",
  gear |-> PrimaryGear,
  vals |-> InitFieldVals,
  fieldRevs |-> ZeroFieldRevs,
  rev |-> 0,
  createdBy |-> host,
  createdOp |-> NONE,
  lastRetrBy |-> NONE,
  lastRetrOp |-> NONE
]

EmptyReceipt == [
  present |-> FALSE,
  actor |-> NONE,
  gen |-> 0,
  opType |-> "editDrop",
  drop |-> PrimaryDrop,
  fields |-> {},
  vals |-> InitFieldVals,
  rev |-> 0
]

NoInflight == [
  kind |-> "none",
  owner |-> NONE,
  session |-> NONE,
  gen |-> 0,
  authEpoch |-> 0,
  opId |-> NONE,
  token |-> NONE,
  committed |-> FALSE,
  ackKind |-> "none",
  ackRev |-> 0,
  ackFields |-> {}
]

EmptyGuestCredRow == [
  present |-> FALSE,
  guestId |-> NONE,
  session |-> NONE,
  gen |-> 0,
  tokenHash |-> NONE,
  joinOpId |-> NONE,
  replacedGuest |-> NONE,
  revoked |-> FALSE,
  revokedReason |-> "none",
  preRevoked |-> FALSE
]

NoGuestCred == [
  present |-> FALSE,
  guestId |-> NONE,
  session |-> NONE,
  gen |-> 0,
  token |-> NONE,
  joinOpId |-> NONE
]

NoPreparedJoin == [
  present |-> FALSE,
  guestId |-> NONE,
  session |-> NONE,
  token |-> NONE,
  joinOpId |-> NONE
]

EmptyGuestDisk == [
  activeGuest |-> NONE,
  cred |-> NoGuestCred,
  preparedJoin |-> NoPreparedJoin,
  guestOwners |-> {},
  mappedOwners |-> {},
  displacedGuests |-> {},
  joinRecovery |-> "none",
  switchSourceEnded |-> FALSE
]

NoInflightJoin == [
  pending |-> FALSE,
  guestId |-> NONE,
  session |-> NONE,
  token |-> NONE,
  joinOpId |-> NONE,
  committed |-> FALSE,
  result |-> "none",
  responseLost |-> FALSE
]

NoDelayedHead == [
  pending |-> FALSE,
  owner |-> NONE,
  session |-> NONE,
  rev |-> 0,
  ended |-> FALSE,
  memberStatus |-> "none",
  gen |-> 0
]

NoEnding == [
  active |-> FALSE,
  user |-> NONE,
  session |-> NONE,
  targetRev |-> 0
]

-----------------------------------------------------------------------------
(* Derived helpers *)

ActiveDropForGear(dropMap, g) ==
  LET active == {
    dr \in Drops :
      dropMap[dr].exists /\ ~dropMap[dr].deleted /\
      dropMap[dr].state = "water" /\ dropMap[dr].gear = g
  }
  IN IF active = {} THEN NONE ELSE CHOOSE dr \in active : TRUE

UsedOpIds == {s.opId : s \in submitted}

Max2(a, b) == IF a >= b THEN a ELSE b

OutboxHasOp(ob, oid) == \E i \in 1..Len(ob) : ob[i].opId = oid

FilterOutbox(ob, Pred(_)) ==
  LET RECURSIVE Helper(_, _)
      Helper(seq, acc) ==
        IF seq = <<>> THEN acc
        ELSE LET h == Head(seq)
                 t == Tail(seq)
             IN IF Pred(h) THEN Helper(t, Append(acc, h)) ELSE Helper(t, acc)
  IN Helper(ob, <<>>)

MapOutbox(ob, Fn(_)) ==
  [i \in 1..Len(ob) |-> Fn(ob[i])]

FirstUnsentIndex(ob, u, s) ==
  LET idxs == {
    i \in 1..Len(ob) :
      ob[i].owner = u /\ ob[i].session = s /\
      ob[i].ackedRev = 0 /\ ob[i].supersededRev = 0
  }
  IN IF idxs = {} THEN 0 ELSE CHOOSE i \in idxs : \A j \in idxs : i <= j

HasBlockedAcked(ob, u, s, op) ==
  \E i \in 1..Len(ob) :
    ob[i].owner = u /\ ob[i].session = s /\
    ob[i].ackedRev > 0 /\
    ob[i].op.type = "editDrop" /\ op.type = "editDrop" /\
    ob[i].op.drop = op.drop /\
    (ob[i].op.fields \cap op.fields) # {}

Principal(d) ==
  IF IsGuestLane /\ auth[d].user = NONE /\ guestDisk[d].activeGuest # NONE
    THEN guestDisk[d].activeGuest
    ELSE auth[d].user

PrincipalCanSync(d) ==
  IF ~IsGuestLane THEN
    auth[d].user # NONE /\ auth[d].verified
  ELSE IF auth[d].user # NONE THEN
    auth[d].verified
  ELSE
    guestDisk[d].activeGuest # NONE /\ guestDisk[d].cred.present

CanAccountActivateShared(d) ==
  IF ~IsGuestLane THEN TRUE ELSE pendingRevocations[d] = {}

CanInvokeHostAction(actor, s) ==
  /\ actor \in Users
  /\ members[s][actor].status = "active"
  /\ members[s][actor].role = "host"

ServerAcceptsGuestCred(tok, member, reqSession, gen, allowEnded) ==
  /\ IsGuestPrincipal(member)
  /\ tok \in GuestTokens
  /\ tok # "tokWrong"
  /\ \E g \in GuestIds :
       LET c == guestCreds[g] IN
       /\ c.present
       /\ c.tokenHash = TokenHash(tok)
       /\ c.guestId = member
       /\ c.session = reqSession
       /\ c.gen = gen
       /\ ~c.revoked
       /\ c.tokenHash \notin revokedHashes
       /\ srv[c.session].exists
       /\ ~srv[c.session].retentionExpired
       /\ (allowEnded \/ ~srv[c.session].ended)
       /\ members[c.session][c.guestId].status = "active"
       /\ members[c.session][c.guestId].role = "member"
       /\ members[c.session][c.guestId].gen = c.gen

OracleGuestAuthorized(tok, member, reqSession, gen, allowEnded) ==
  /\ member \in GuestIds
  /\ tok \in GuestTokens
  /\ tok # "tokWrong"
  /\ TokenHash(tok) \notin revokedHashes
  /\ guestCreds[member].present
  /\ ~guestCreds[member].revoked
  /\ ~guestCreds[member].preRevoked
  /\ guestCreds[member].tokenHash = TokenHash(tok)
  /\ guestCreds[member].session = reqSession
  /\ guestCreds[member].gen = gen
  /\ srv[reqSession].exists
  /\ ~srv[reqSession].retentionExpired
  /\ (allowEnded \/ ~srv[reqSession].ended)
  /\ members[reqSession][member].status = "active"
  /\ members[reqSession][member].role = "member"
  /\ members[reqSession][member].gen = gen

CanAdmitFreshGuest(newId, newTok) ==
  /\ newId \in GuestIds
  /\ newTok \in GuestTokens
  /\ newTok # "tokWrong"
  /\ ~guestCreds[newId].present
  /\ TokenHash(newTok) \notin revokedHashes
  /\ \A g \in GuestIds : guestCreds[g].present => guestCreds[g].tokenHash # TokenHash(newTok)
  /\ \A s \in Sessions : members[s][newId].status = "absent"

ClearGuestActive(gd, g) ==
  [gd EXCEPT
    !.activeGuest = NONE,
    !.cred = NoGuestCred,
    !.guestOwners = IF g \in GuestIds THEN @ \cup {g} ELSE @,
    !.mappedOwners = IF g \in GuestIds THEN @ \cup {g} ELSE @
  ]

IsGuestArchive(a) == a.owner \in GuestIds

VisibleSession(d) ==
  LET p == Principal(d) IN
  IF p # NONE /\ disk[d].owner = p /\
     disk[d].session # NONE /\ ~disk[d].endedKnown
    THEN disk[d].session
    ELSE NONE

VisibleConflicts(d) ==
  LET p == Principal(d) IN
  IF p = NONE THEN {}
  ELSE {c \in disk[d].conflicts : c.owner = p}

RecoveryOwned(d, account, r) ==
  IF account # NONE THEN r.owner = account
  ELSE r.owner \in GuestIds /\
       (r.owner = guestDisk[d].activeGuest \/ r.owner \in guestDisk[d].guestOwners)

VisibleRecovery(d) ==
  {r \in disk[d].recovery : RecoveryOwned(d, auth[d].user, r)}

VisibleArchives(d) ==
  IF ~IsGuestLane THEN
    IF auth[d].user = NONE THEN {}
    ELSE {a \in disk[d].archives : a.owner = auth[d].user}
  ELSE IF auth[d].user # NONE THEN
    {a \in disk[d].archives :
       /\ ~IsGuestArchive(a)
       /\ (a.owner \in guestDisk[d].mappedOwners => a.owner = auth[d].user)
       /\ (a.owner \notin guestDisk[d].mappedOwners => a.owner = auth[d].user)}
  ELSE
    {a \in disk[d].archives :
       /\ IsGuestArchive(a)
       /\ (a.owner = guestDisk[d].activeGuest \/ a.owner \in guestDisk[d].guestOwners)}

UploadEligible(d) ==
  IF ~IsGuestLane THEN VisibleArchives(d)
  ELSE IF auth[d].user = NONE \/ ~auth[d].verified THEN {}
  ELSE
    {a \in disk[d].archives :
       /\ ~IsGuestArchive(a)
       /\ (a.owner \in guestDisk[d].mappedOwners => a.owner = auth[d].user)}

IsAccepted(s, oid, u) ==
  LET r == opReceipts[s][oid]
  IN r.present /\ r.actor = u

NextSupersededChain(oid) ==
  IF supersededBy[oid] = NONE THEN oid
  ELSE IF supersededBy[supersededBy[oid]] = NONE THEN supersededBy[oid]
  ELSE supersededBy[supersededBy[oid]]

SupersededByNewerOwnEdit(e, f) ==
  \E e2 \in submitted :
    /\ e2.reapplyOf # e.opId
    /\ e2.owner = e.owner
    /\ e2.session = e.session
    /\ e2.opType = "editDrop"
    /\ e2.drop = e.drop
    /\ f \in e2.fields
    /\ e2.seq > e.seq

FieldDismissed(e, f) ==
  \E dm \in dismissed.conflicts :
    /\ dm.owner = e.owner
    /\ dm.session = e.session
    /\ dm.drop = e.drop
    /\ e.opId \in dm.fieldOps[f]

FieldAcceptedWithValue(e, f) ==
  \E oid \in OpIds :
    LET r == opReceipts[e.session][oid] IN
    /\ r.present
    /\ r.actor = e.owner
    /\ r.opType = "editDrop"
    /\ r.drop = e.drop
    /\ f \in r.fields
    /\ r.vals[f] = e.vals[f]

RecoveryEvidence(d) == disk[d].recovery \cup dismissed.recovery[d]

RecoveryMatches(r, e) ==
  /\ r.owner = e.owner
  /\ r.session = e.session
  /\ r.opType = e.opType
  /\ r.drop = e.drop
  /\ (r.id = e.opId \/ r.id = NextSupersededChain(e.opId))

FieldCoveredOnDevice(e, f, d) ==
  \/ \E i \in 1..Len(disk[d].outbox) :
       LET ob == disk[d].outbox[i] IN
       /\ ob.owner = e.owner
       /\ ob.session = e.session
       /\ ob.supersededRev = 0
       /\ ob.op.type = "editDrop"
       /\ ob.op.drop = e.drop
       /\ f \in ob.op.fields
       /\ ob.op.vals[f] = e.vals[f]
       /\ (ob.ackedRev > 0 => IsAccepted(e.session, ob.opId, e.owner))
  \/ \E c \in disk[d].conflicts :
       /\ c.owner = e.owner
       /\ c.session = e.session
       /\ c.drop = e.drop
       /\ f \in c.patchFields
       /\ c.vals[f] = e.vals[f]
  \/ \E r \in RecoveryEvidence(d) :
       /\ RecoveryMatches(r, e)
       /\ f \in r.fields
       /\ r.vals[f] = e.vals[f]

EditFieldSafe(e, f) ==
  \/ SupersededByNewerOwnEdit(e, f)
  \/ FieldDismissed(e, f)
  \/ FieldAcceptedWithValue(e, f)
  \/ \E d \in Devices : FieldCoveredOnDevice(e, f, d)

NonEditIntentCoveredOnDevice(e, d) ==
  LET cid == NextSupersededChain(e.opId) IN
  \/ \E i \in 1..Len(disk[d].outbox) :
       /\ (disk[d].outbox[i].opId = e.opId \/ disk[d].outbox[i].opId = cid)
       /\ disk[d].outbox[i].owner = e.owner
       /\ disk[d].outbox[i].session = e.session
       /\ disk[d].outbox[i].supersededRev = 0
       /\ (disk[d].outbox[i].ackedRev > 0 =>
            IsAccepted(e.session, disk[d].outbox[i].opId, e.owner))
  \/ \E r \in RecoveryEvidence(d) : RecoveryMatches(r, e)

IntentSafe(e) ==
  IF ~e.recoverable THEN TRUE
  ELSE IF e.opType = "editDrop" THEN
    \A f \in e.fields : EditFieldSafe(e, f)
  ELSE
    LET cid == NextSupersededChain(e.opId) IN
    \/ IsAccepted(e.session, e.opId, e.owner)
    \/ IsAccepted(e.session, cid, e.owner)
    \/ \E d \in Devices : NonEditIntentCoveredOnDevice(e, d)

-----------------------------------------------------------------------------
(* Pure reducer matching convex/sharedReducer.ts and shared-reducer.ts *)

EditConflictedFields(dr, op) ==
  {f \in op.fields : dr.fieldRevs[f] # op.baseRevs[f]}

ApplyOpToDrops(dropMap, op, actor, oid, newRev) ==
  CASE op.type = "placeDrop" ->
    LET targetGear ==
          IF op.code \in CodeAliases THEN CanonicalGear(op.code) ELSE op.gear
        activeOnGear == ActiveDropForGear(dropMap, targetGear)
        resolvedGear ==
          IF activeOnGear = NONE THEN targetGear
          ELSE IF SecondaryGear # targetGear /\ ActiveDropForGear(dropMap, SecondaryGear) = NONE
                 THEN SecondaryGear
                 ELSE NONE
    IN IF dropMap[op.drop].exists THEN [ok |-> FALSE, kind |-> "invalid", drops |-> dropMap, fields |-> {}]
       ELSE IF resolvedGear = NONE THEN [ok |-> FALSE, kind |-> "invalid", drops |-> dropMap, fields |-> {}]
       ELSE [
         ok |-> TRUE,
         kind |-> "ok",
         drops |-> [dropMap EXCEPT ![op.drop] = [
           exists |-> TRUE,
           deleted |-> FALSE,
           state |-> "water",
           gear |-> resolvedGear,
           vals |-> op.vals,
           fieldRevs |-> ZeroFieldRevs,
           rev |-> newRev,
           createdBy |-> actor,
           createdOp |-> oid,
           lastRetrBy |-> NONE,
           lastRetrOp |-> NONE
         ]],
         fields |-> {}
       ]
  [] op.type = "editDrop" ->
    LET dr == dropMap[op.drop] IN
    IF ~dr.exists THEN [ok |-> FALSE, kind |-> "not-found", drops |-> dropMap, fields |-> {}]
    ELSE IF dr.deleted THEN [ok |-> FALSE, kind |-> "deleted", drops |-> dropMap, fields |-> {}]
    ELSE LET conflicted == EditConflictedFields(dr, op)
         IN IF conflicted # {}
              THEN [ok |-> FALSE, kind |-> "conflict", drops |-> dropMap, fields |-> conflicted]
              ELSE [
                ok |-> TRUE,
                kind |-> "ok",
                drops |-> [dropMap EXCEPT ![op.drop] = [
                  dr EXCEPT
                    !.vals = [f \in Fields |-> IF f \in op.fields THEN op.vals[f] ELSE dr.vals[f]],
                    !.fieldRevs = [f \in Fields |-> IF f \in op.fields THEN newRev ELSE dr.fieldRevs[f]],
                    !.rev = newRev
                ]],
                fields |-> {}
              ]
  [] op.type = "collectDrop" ->
    LET dr == dropMap[op.drop] IN
    IF ~dr.exists THEN [ok |-> FALSE, kind |-> "not-found", drops |-> dropMap, fields |-> {}]
    ELSE IF dr.deleted THEN [ok |-> FALSE, kind |-> "deleted", drops |-> dropMap, fields |-> {}]
    ELSE IF dr.state = "collected" THEN [ok |-> FALSE, kind |-> "noop", drops |-> dropMap, fields |-> {}]
    ELSE [
      ok |-> TRUE,
      kind |-> "ok",
      drops |-> [dropMap EXCEPT ![op.drop] = [
        dr EXCEPT
          !.state = "collected",
          !.rev = newRev,
          !.lastRetrBy = actor,
          !.lastRetrOp = oid
      ]],
      fields |-> {}
    ]
  [] op.type = "restoreDrop" ->
    LET dr == dropMap[op.drop] IN
    IF ~dr.exists THEN [ok |-> FALSE, kind |-> "not-found", drops |-> dropMap, fields |-> {}]
    ELSE IF ~dr.deleted THEN [ok |-> FALSE, kind |-> "noop", drops |-> dropMap, fields |-> {}]
    ELSE IF dr.state = "water" /\ ActiveDropForGear(dropMap, dr.gear) # NONE
      THEN [ok |-> FALSE, kind |-> "conflict", drops |-> dropMap, fields |-> {}]
      ELSE [
        ok |-> TRUE,
        kind |-> "ok",
        drops |-> [dropMap EXCEPT ![op.drop] = [dr EXCEPT !.deleted = FALSE, !.rev = newRev]],
        fields |-> {}
      ]
  [] op.type = "undoRetrieval" ->
    LET dr == dropMap[op.drop] IN
    IF ~dr.exists THEN [ok |-> FALSE, kind |-> "not-found", drops |-> dropMap, fields |-> {}]
    ELSE IF dr.deleted \/ dr.state # "collected" \/ dr.lastRetrBy # actor \/ dr.lastRetrOp # op.origOp
      THEN [ok |-> FALSE, kind |-> "changed", drops |-> dropMap, fields |-> {}]
    ELSE IF ActiveDropForGear(dropMap, dr.gear) # NONE
      THEN [ok |-> FALSE, kind |-> "changed", drops |-> dropMap, fields |-> {}]
      ELSE [
        ok |-> TRUE,
        kind |-> "ok",
        drops |-> [dropMap EXCEPT ![op.drop] = [
          dr EXCEPT
            !.state = "water",
            !.rev = newRev,
            !.lastRetrBy = NONE,
            !.lastRetrOp = NONE
        ]],
        fields |-> {}
      ]
  [] op.type = "deleteDrop" ->
    LET dr == dropMap[op.drop] IN
    IF ~dr.exists THEN [ok |-> FALSE, kind |-> "not-found", drops |-> dropMap, fields |-> {}]
    ELSE IF dr.deleted THEN [ok |-> FALSE, kind |-> "noop", drops |-> dropMap, fields |-> {}]
    ELSE [
      ok |-> TRUE,
      kind |-> "ok",
      drops |-> [dropMap EXCEPT ![op.drop] = [dr EXCEPT !.deleted = TRUE, !.rev = newRev]],
      fields |-> {}
    ]
  [] OTHER ->
    [ok |-> FALSE, kind |-> "invalid", drops |-> dropMap, fields |-> {}]

RebaseOwnEdit(entry, dropId, prevDrop, appliedFields, newRev) ==
  IF entry.ackedRev # 0 \/ entry.supersededRev # 0 \/
     entry.op.type # "editDrop" \/ entry.op.drop # dropId
    THEN entry
    ELSE [
      entry EXCEPT !.op.baseRevs = [
        f \in Fields |->
          IF f \in appliedFields /\ f \in entry.op.fields /\
             entry.op.baseRevs[f] = prevDrop.fieldRevs[f]
            THEN newRev
            ELSE entry.op.baseRevs[f]
      ]
    ]

AckedOutboxAfterOk(curOb, idx, reqOpId, ackRev, confirmedRev) ==
  IF ackRev <= confirmedRev
    THEN FilterOutbox(curOb, LAMBDA e : e.opId # reqOpId)
    ELSE [curOb EXCEPT ![idx].ackedRev = ackRev]

-----------------------------------------------------------------------------
(* Initial state per bounded scenario lane *)

ScenarioChoices ==
  IF Lane = "protocol" THEN {1, 2, 3}
  ELSE IF Lane = "accounts-switch" THEN {1, 2}
  ELSE IF Lane = "ending" THEN {1, 2, 3}
  ELSE IF Lane = "guest-auth" THEN {1, 2, 3, 4, 5}
  ELSE IF Lane = "guest-identity" THEN {1, 2, 3}
  ELSE {1}

InitSrvFor(sc) ==
  IF Lane = "accounts-switch" THEN
    [s \in Sessions |->
      IF s = PrimarySession THEN [
        exists |-> TRUE, host |-> HostUser, rev |-> 0, memberRev |-> 0,
        ended |-> FALSE, retentionExpired |-> FALSE,
        invite |-> Inv1, inviteValid |-> TRUE
      ] ELSE [
        exists |-> TRUE, host |-> ThirdUser, rev |-> 0, memberRev |-> 0,
        ended |-> FALSE, retentionExpired |-> FALSE,
        invite |-> Inv1, inviteValid |-> (sc = 1)
      ]]
  ELSE IF Lane = "guest-auth" THEN
    [s \in Sessions |->
      IF s = PrimarySession THEN [
        exists |-> TRUE, host |-> HostUser, rev |-> IF sc = 5 THEN 2 ELSE 0, memberRev |-> 0,
        ended |-> (sc = 5), retentionExpired |-> FALSE,
        invite |-> Inv1, inviteValid |-> TRUE
      ] ELSE [
        exists |-> TRUE, host |-> MemberUser, rev |-> 0, memberRev |-> 0,
        ended |-> FALSE, retentionExpired |-> FALSE,
        invite |-> Inv1, inviteValid |-> (sc # 4)
      ]]
  ELSE IF Lane = "guest-identity" THEN
    [s \in Sessions |->
      IF s = PrimarySession THEN [
        exists |-> TRUE, host |-> MemberUser, rev |-> 0, memberRev |-> 0,
        ended |-> FALSE, retentionExpired |-> FALSE,
        invite |-> Inv1, inviteValid |-> TRUE
      ] ELSE [
        exists |-> TRUE, host |-> HostUser, rev |-> 0, memberRev |-> 0,
        ended |-> (sc = 3), retentionExpired |-> FALSE,
        invite |-> Inv1, inviteValid |-> TRUE
      ]]
  ELSE
    [s \in Sessions |-> [
      exists |-> TRUE, host |-> HostUser, rev |-> 0, memberRev |-> 0,
      ended |-> FALSE, retentionExpired |-> FALSE,
      invite |-> Inv1, inviteValid |-> TRUE
    ]]

InitMembersFor(sc) ==
  IF Lane = "accounts-switch" THEN
    [s \in Sessions |-> [u \in PrincipalIds |->
      IF s = PrimarySession THEN
        IF u = HostUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE IF u = MemberUser THEN [role |-> "member", status |-> "active", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
      ELSE
        IF u = ThirdUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
    ]]
  ELSE IF Lane = "guest-auth" THEN
    [s \in Sessions |-> [p \in PrincipalIds |->
      IF s = PrimarySession THEN
        IF p = HostUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE IF p = Guest1 THEN [role |-> "member", status |-> "active", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
      ELSE
        IF p = MemberUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE IF sc = 2 /\ p = Guest2 THEN [role |-> "member", status |-> "active", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
    ]]
  ELSE IF Lane = "guest-identity" THEN
    [s \in Sessions |-> [p \in PrincipalIds |->
      IF s = PrimarySession THEN
        IF p = MemberUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE IF sc = 1 /\ p = Guest1 THEN [role |-> "member", status |-> "active", gen |-> 1]
        ELSE IF sc = 3 /\ p \in {Guest1, Guest3} THEN [role |-> "member", status |-> "left", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
      ELSE
        IF p = HostUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
    ]]
  ELSE
    [s \in Sessions |-> [u \in PrincipalIds |->
      IF u = HostUser THEN [role |-> "host", status |-> "active", gen |-> 1]
      ELSE IF u = MemberUser THEN [role |-> "member", status |-> "active", gen |-> 1]
      ELSE [role |-> "none", status |-> "absent", gen |-> 0]
    ]]

InitDrops(sc) ==
  [s \in Sessions |-> [dr \in Drops |->
    IF Lane = "guest-auth" /\ sc = 5 /\ s = PrimarySession /\ dr = PrimaryDrop
      THEN [SeededDrop(HostUser) EXCEPT
             !.vals = [InitFieldVals EXCEPT !["bait"] = "v2"],
             !.fieldRevs = [ZeroFieldRevs EXCEPT !["bait"] = 1],
             !.rev = 1
           ]
    ELSE IF dr = PrimaryDrop
      THEN SeededDrop(InitSrvFor(sc)[s].host)
      ELSE EmptyDrop
  ]]

InitOpLog(sc) ==
  IF Lane = "guest-auth" /\ sc = 5 THEN
    [s \in Sessions |->
      IF s = PrimarySession THEN <<
        [
          rev |-> 1, opId |-> "o2", actor |-> HostUser,
          op |-> [
            type |-> "editDrop", drop |-> PrimaryDrop,
            gear |-> NONE, code |-> NONE,
            fields |-> {"bait"},
            vals |-> [InitFieldVals EXCEPT !["bait"] = "v2"],
            baseRevs |-> ZeroFieldRevs, origOp |-> NONE
          ]
        ],
        [
          rev |-> 2, opId |-> NONE, actor |-> HostUser,
          op |-> [
            type |-> "endSession", drop |-> PrimaryDrop,
            gear |-> NONE, code |-> NONE,
            fields |-> {}, vals |-> InitFieldVals,
            baseRevs |-> ZeroFieldRevs, origOp |-> NONE
          ]
        ]
      >> ELSE <<>>]
  ELSE
    [s \in Sessions |-> <<>>]

InitOpReceipts(sc) ==
  IF Lane = "guest-auth" /\ sc = 5 THEN
    [s \in Sessions |-> [oid \in OpIds |->
      IF s = PrimarySession /\ oid = "o2" THEN [
        present |-> TRUE, actor |-> HostUser, gen |-> 1,
        opType |-> "editDrop", drop |-> PrimaryDrop,
        fields |-> {"bait"},
        vals |-> [InitFieldVals EXCEPT !["bait"] = "v2"],
        rev |-> 1
      ] ELSE EmptyReceipt]]
  ELSE
    [s \in Sessions |-> [oid \in OpIds |-> EmptyReceipt]]

InitAuth ==
  IF Lane = "accounts-switch" THEN
    [d \in Devices |->
      IF d = Device1
        THEN [user |-> MemberUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
        ELSE [user |-> HostUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
    ]
  ELSE IF Lane = "guest-auth" THEN
    [d \in Devices |->
      IF d = Device1
        THEN [user |-> HostUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
        ELSE [user |-> NONE, verified |-> FALSE, online |-> TRUE, epoch |-> 1]
    ]
  ELSE IF Lane = "guest-identity" THEN
    [d \in Devices |->
      IF d = Device1
        THEN [user |-> MemberUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
        ELSE [user |-> NONE, verified |-> FALSE, online |-> TRUE, epoch |-> 1]
    ]
  ELSE
    [d \in Devices |->
      IF d = Device1
        THEN [user |-> HostUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
        ELSE [user |-> MemberUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
    ]

InitGuestCreds(sc) ==
  IF ~IsGuestLane THEN
    [g \in GuestIds |-> EmptyGuestCredRow]
  ELSE IF Lane = "guest-auth" THEN
    [g \in GuestIds |->
      IF g = Guest1 THEN [
        present |-> TRUE, guestId |-> Guest1, session |-> PrimarySession,
        gen |-> 1, tokenHash |-> TokenHash("tok1"), joinOpId |-> "jop1",
        replacedGuest |-> NONE, revoked |-> FALSE, revokedReason |-> "none",
        preRevoked |-> FALSE
      ]
      ELSE IF sc = 2 /\ g = Guest2 THEN [
        present |-> TRUE, guestId |-> Guest2, session |-> SecondarySession,
        gen |-> 1, tokenHash |-> TokenHash("tok2"), joinOpId |-> "jop2",
        replacedGuest |-> NONE, revoked |-> FALSE, revokedReason |-> "none",
        preRevoked |-> FALSE
      ]
      ELSE EmptyGuestCredRow]
  ELSE
    [g \in GuestIds |->
      IF sc = 1 /\ g = Guest1 THEN [
        present |-> TRUE, guestId |-> Guest1, session |-> PrimarySession,
        gen |-> 1, tokenHash |-> TokenHash("tok1"), joinOpId |-> "jop1",
        replacedGuest |-> NONE, revoked |-> FALSE, revokedReason |-> "none",
        preRevoked |-> FALSE
      ]
      ELSE IF sc = 3 /\ g = Guest1 THEN [
        present |-> TRUE, guestId |-> Guest1, session |-> PrimarySession,
        gen |-> 1, tokenHash |-> TokenHash("tok1"), joinOpId |-> "jop1",
        replacedGuest |-> NONE, revoked |-> TRUE, revokedReason |-> "left",
        preRevoked |-> FALSE
      ]
      ELSE IF sc = 3 /\ g = Guest3 THEN [
        present |-> TRUE, guestId |-> Guest3, session |-> PrimarySession,
        gen |-> 1, tokenHash |-> TokenHash("tok3"), joinOpId |-> "jop3",
        replacedGuest |-> NONE, revoked |-> TRUE, revokedReason |-> "left",
        preRevoked |-> FALSE
      ]
      ELSE EmptyGuestCredRow]

InitRevokedHashes(sc) ==
  IF Lane = "guest-identity" /\ sc = 3
    THEN {TokenHash("tok1"), TokenHash("tok3")}
    ELSE {}

InitGuestDisk(sc) ==
  IF ~IsGuestLane THEN
    [d \in Devices |-> EmptyGuestDisk]
  ELSE IF Lane = "guest-auth" THEN
    [d \in Devices |->
      IF d = Device2 THEN [
        activeGuest |-> Guest1,
        cred |-> [
          present |-> TRUE, guestId |-> Guest1, session |-> PrimarySession,
          gen |-> 1, token |-> "tok1", joinOpId |-> "jop1"
        ],
        preparedJoin |-> NoPreparedJoin,
        guestOwners |-> {Guest1},
        mappedOwners |-> {Guest1},
        displacedGuests |-> {},
        joinRecovery |-> "none",
        switchSourceEnded |-> FALSE
      ] ELSE EmptyGuestDisk]
  ELSE
    [d \in Devices |->
      IF d = Device2 THEN
        IF sc = 1 THEN [
          activeGuest |-> Guest1,
          cred |-> [
            present |-> TRUE, guestId |-> Guest1, session |-> PrimarySession,
            gen |-> 1, token |-> "tok1", joinOpId |-> "jop1"
          ],
          preparedJoin |-> NoPreparedJoin,
          guestOwners |-> {Guest1},
          mappedOwners |-> {Guest1, HostUser},
          displacedGuests |-> {},
          joinRecovery |-> "none",
          switchSourceEnded |-> FALSE
        ]
        ELSE IF sc = 2 THEN [
          activeGuest |-> NONE,
          cred |-> NoGuestCred,
          preparedJoin |-> [
            present |-> TRUE, guestId |-> Guest1, session |-> PrimarySession,
            token |-> "tok1", joinOpId |-> "jop1"
          ],
          guestOwners |-> {},
          mappedOwners |-> {},
          displacedGuests |-> {},
          joinRecovery |-> "none",
          switchSourceEnded |-> FALSE
        ]
        ELSE [
          activeGuest |-> NONE,
          cred |-> NoGuestCred,
          preparedJoin |-> NoPreparedJoin,
          guestOwners |-> {Guest1},
          mappedOwners |-> {Guest1, HostUser},
          displacedGuests |-> {},
          joinRecovery |-> "none",
          switchSourceEnded |-> FALSE
        ]
      ELSE EmptyGuestDisk]

InitInflightJoin(sc) ==
  [d \in Devices |->
    IF Lane = "guest-identity" /\ sc = 2 /\ d = Device2 THEN [
      pending |-> TRUE,
      guestId |-> Guest1,
      session |-> PrimarySession,
      token |-> "tok1",
      joinOpId |-> "jop1",
      committed |-> FALSE,
      result |-> "none",
      responseLost |-> FALSE
    ] ELSE NoInflightJoin]

InitDisk(sc) ==
  IF ~IsGuestLane THEN
    [d \in Devices |-> [
      owner |-> InitAuth[d].user,
      session |-> PrimarySession,
      membershipGen |-> 1,
      metaRev |-> 0,
      endedKnown |-> FALSE,
      confirmedRev |-> 0,
      confirmedDrops |-> InitDrops(sc)[PrimarySession],
      outbox |-> <<>>,
      conflicts |-> {},
      recovery |-> {},
      archives |-> {},
      archivedSessions |-> [u \in PrincipalIds |-> {}]
    ]]
  ELSE IF Lane = "guest-auth" THEN
    [d \in Devices |->
      IF sc = 5 THEN
        IF d = Device1 THEN [
          owner |-> HostUser,
          session |-> NONE,
          membershipGen |-> 1,
          metaRev |-> 2,
          endedKnown |-> FALSE,
          confirmedRev |-> 2,
          confirmedDrops |-> InitDrops(sc)[PrimarySession],
          outbox |-> <<>>,
          conflicts |-> {},
          recovery |-> {},
          archives |-> {[
            owner |-> HostUser, session |-> PrimarySession,
            reason |-> "ended", rev |-> 2, finalSynced |-> TRUE
          ]},
          archivedSessions |-> [u \in PrincipalIds |-> IF u = HostUser THEN {PrimarySession} ELSE {}]
        ] ELSE [
          owner |-> Guest1,
          session |-> PrimarySession,
          membershipGen |-> 1,
          metaRev |-> 0,
          endedKnown |-> FALSE,
          confirmedRev |-> 0,
          confirmedDrops |-> [dr \in Drops |-> IF dr = PrimaryDrop THEN SeededDrop(HostUser) ELSE EmptyDrop],
          outbox |-> <<>>,
          conflicts |-> {},
          recovery |-> {},
          archives |-> {},
          archivedSessions |-> [u \in PrincipalIds |-> {}]
        ]
      ELSE [
        owner |-> IF d = Device1 THEN HostUser ELSE Guest1,
        session |-> PrimarySession,
        membershipGen |-> 1,
        metaRev |-> 0,
        endedKnown |-> FALSE,
        confirmedRev |-> 0,
        confirmedDrops |-> InitDrops(sc)[PrimarySession],
        outbox |-> <<>>,
        conflicts |-> {},
        recovery |-> {},
        archives |-> {},
        archivedSessions |-> [u \in PrincipalIds |-> {}]
      ]]
  ELSE
    [d \in Devices |->
      IF d = Device1 THEN [
        owner |-> MemberUser,
        session |-> PrimarySession,
        membershipGen |-> 1,
        metaRev |-> 0,
        endedKnown |-> FALSE,
        confirmedRev |-> 0,
        confirmedDrops |-> InitDrops(sc)[PrimarySession],
        outbox |-> <<>>,
        conflicts |-> {},
        recovery |-> {},
        archives |-> {},
        archivedSessions |-> [u \in PrincipalIds |-> {}]
      ]
      ELSE IF sc = 1 THEN [
        owner |-> Guest1,
        session |-> PrimarySession,
        membershipGen |-> 1,
        metaRev |-> 0,
        endedKnown |-> FALSE,
        confirmedRev |-> 0,
        confirmedDrops |-> InitDrops(sc)[PrimarySession],
        outbox |-> <<>>,
        conflicts |-> {},
        recovery |-> {},
        archives |-> {[
          owner |-> HostUser, session |-> SecondarySession,
          reason |-> "signed-out", rev |-> 0, finalSynced |-> FALSE
        ]},
        archivedSessions |-> [u \in PrincipalIds |-> {}]
      ]
      ELSE IF sc = 2 THEN [
        owner |-> NONE,
        session |-> NONE,
        membershipGen |-> 0,
        metaRev |-> 0,
        endedKnown |-> FALSE,
        confirmedRev |-> 0,
        confirmedDrops |-> InitDrops(sc)[PrimarySession],
        outbox |-> <<>>,
        conflicts |-> {},
        recovery |-> {},
        archives |-> {},
        archivedSessions |-> [u \in PrincipalIds |-> {}]
      ]
      ELSE [
        owner |-> NONE,
        session |-> NONE,
        membershipGen |-> 0,
        metaRev |-> 0,
        endedKnown |-> FALSE,
        confirmedRev |-> 0,
        confirmedDrops |-> InitDrops(sc)[PrimarySession],
        outbox |-> <<>>,
        conflicts |-> {},
        recovery |-> {},
        archives |-> {
          [owner |-> Guest1, session |-> PrimarySession, reason |-> "left", rev |-> 0, finalSynced |-> FALSE],
          [owner |-> Guest3, session |-> PrimarySession, reason |-> "left", rev |-> 0, finalSynced |-> FALSE],
          [owner |-> HostUser, session |-> SecondarySession, reason |-> "ended", rev |-> 0, finalSynced |-> TRUE]
        },
        archivedSessions |-> [u \in PrincipalIds |-> IF u = HostUser THEN {SecondarySession} ELSE {}]
      ]]

Init ==
  /\ scenario \in ScenarioChoices
  /\ srv = InitSrvFor(scenario)
  /\ members = InitMembersFor(scenario)
  /\ drops = InitDrops(scenario)
  /\ opLog = InitOpLog(scenario)
  /\ opReceipts = InitOpReceipts(scenario)
  /\ auth = InitAuth
  /\ disk = InitDisk(scenario)
  /\ inflight = [d \in Devices |-> NoInflight]
  /\ delayedHead = [d \in Devices |-> NoDelayedHead]
  /\ endingResumable = [d \in Devices |-> NoEnding]
  /\ uploads = {}
  /\ healed = FALSE
  /\ pullFailArmed = (Lane = "ending" /\ scenario = 1)
  /\ submitted = {}
  /\ dismissed = [conflicts |-> {}, recovery |-> [d \in Devices |-> {}], pending |-> {}]
  /\ supersededBy = [oid \in OpIds |-> NONE]
  /\ submittedGen = [oid \in OpIds |-> 0]
  /\ highConfirmed = [d \in Devices |-> [u \in PrincipalIds |-> [s \in Sessions |-> 0]]]
  /\ casViolated = FALSE
  /\ removedEver = [s \in Sessions |-> {}]
  /\ removedAtRev = [s \in Sessions |-> [u \in PrincipalIds |-> 0]]
  /\ badGenAdmitted = FALSE
  /\ guestCreds = InitGuestCreds(scenario)
  /\ revokedHashes = InitRevokedHashes(scenario)
  /\ guestDisk = InitGuestDisk(scenario)
  /\ pendingRevocations = [d \in Devices |-> {}]
  /\ inflightJoin = InitInflightJoin(scenario)
  /\ guestAuthViolated = FALSE
  /\ guestIdReuseViolated = FALSE
  /\ signInMethod = "none"

-----------------------------------------------------------------------------
(* User intent submissions into durable local outbox *)

CanSubmitOn(d) ==
  LET p == Principal(d) IN
  /\ p # NONE
  /\ disk[d].owner = p
  /\ disk[d].session # NONE
  /\ ~disk[d].endedKnown
  /\ Len(disk[d].outbox) < MaxOutbox

EnqueueLocal(d, oid, op, isRec) ==
  LET u == Principal(d)
      s == disk[d].session
      g == disk[d].membershipGen
      entry == [
        opId |-> oid,
        owner |-> u,
        session |-> s,
        gen |-> g,
        op |-> op,
        fieldOps |-> [f \in Fields |-> IF f \in op.fields THEN {oid} ELSE {}],
        ackedRev |-> 0,
        supersededRev |-> 0
      ]
      intent == [
        opId |-> oid,
        device |-> d,
        owner |-> u,
        session |-> s,
        opType |-> op.type,
        drop |-> op.drop,
        fields |-> op.fields,
        vals |-> op.vals,
        recoverable |-> isRec,
        seq |-> Cardinality({x \in submitted : x.owner = u /\ x.session = s /\ x.drop = op.drop}) + 1,
        reapplyOf |-> NONE
      ]
  IN /\ oid \notin UsedOpIds
     /\ ~OutboxHasOp(disk[d].outbox, oid)
     /\ disk' = [disk EXCEPT ![d].outbox = Append(@, entry)]
     /\ submitted' = submitted \cup {intent}
     /\ submittedGen' = [submittedGen EXCEPT ![oid] = g]
     /\ UNCHANGED <<
          scenario, srv, members, drops, opLog, opReceipts,
          auth, inflight, delayedHead, endingResumable, uploads,
          healed, pullFailArmed,
          dismissed, supersededBy, highConfirmed, casViolated,
          removedEver, removedAtRev, badGenAdmitted,
          guestVars
        >>

(* Lane 1: protocol — 3 focused sub-scenarios covering place+code-alias+not-found, disjoint/conflicting CAS, collect/delete/restore/undo *)
SubmitProtocolOp(d) ==
  /\ Lane = "protocol"
  /\ CanSubmitOn(d)
  /\ LET dr1 == disk[d].confirmedDrops[PrimaryDrop] IN
     \/ (* Scenario 1: place race with normalized code aliases "Red" vs "red_alias" + missing-drop edit (not-found -> recovery) *)
        /\ scenario = 1
        /\ \/ /\ d = Device1
              /\ EnqueueLocal(d, "o1", [
                   type |-> "placeDrop", drop |-> SecondaryDrop,
                   gear |-> NONE, code |-> "Red",
                   fields |-> {}, vals |-> InitFieldVals,
                   baseRevs |-> ZeroFieldRevs, origOp |-> NONE
                 ], TRUE)
           \/ /\ d = Device2
              /\ EnqueueLocal(d, "o2", [
                   type |-> "placeDrop", drop |-> SecondaryDrop,
                   gear |-> NONE, code |-> "red_alias",
                   fields |-> {}, vals |-> InitFieldVals,
                   baseRevs |-> ZeroFieldRevs, origOp |-> NONE
                 ], TRUE)
           \/ /\ d = Device1
              /\ ~disk[d].confirmedDrops[SecondaryDrop].exists
              /\ EnqueueLocal(d, "o3", [
                   type |-> "editDrop", drop |-> SecondaryDrop,
                   gear |-> NONE, code |-> NONE,
                   fields |-> {"notes"}, vals |-> [InitFieldVals EXCEPT !["notes"] = "v1"],
                   baseRevs |-> ZeroFieldRevs, origOp |-> NONE
                 ], TRUE)
     \/ (* Scenario 2: disjoint vs same-field conflicting edits + exact CAS + Reapply/KeepLatest *)
        /\ scenario = 2
        /\ \/ /\ d = Device1
              /\ EnqueueLocal(d, "o1", [
                   type |-> "editDrop", drop |-> PrimaryDrop,
                   gear |-> NONE, code |-> NONE,
                   fields |-> {"notes"}, vals |-> [InitFieldVals EXCEPT !["notes"] = "v1"],
                   baseRevs |-> dr1.fieldRevs, origOp |-> NONE
                 ], TRUE)
           \/ /\ d = Device2
              /\ \E f \in Fields :
                   EnqueueLocal(d, "o2", [
                     type |-> "editDrop", drop |-> PrimaryDrop,
                     gear |-> NONE, code |-> NONE,
                     fields |-> {f}, vals |-> [InitFieldVals EXCEPT ![f] = "v2"],
                     baseRevs |-> dr1.fieldRevs, origOp |-> NONE
                   ], TRUE)
     \/ (* Scenario 3: collect, op-aware undoRetrieval, partner delete, and restore *)
        /\ scenario = 3
        /\ \/ /\ d = Device1
              /\ dr1.exists /\ ~dr1.deleted /\ dr1.state = "water"
              /\ EnqueueLocal(d, "o1", [
                   type |-> "collectDrop", drop |-> PrimaryDrop,
                   gear |-> NONE, code |-> NONE,
                   fields |-> {}, vals |-> InitFieldVals,
                   baseRevs |-> ZeroFieldRevs, origOp |-> NONE
                 ], TRUE)
           \/ /\ d = Device1
              /\ dr1.exists /\ ~dr1.deleted /\ dr1.state = "collected"
              /\ dr1.lastRetrBy = auth[d].user /\ dr1.lastRetrOp # NONE
              /\ EnqueueLocal(d, "o3", [
                   type |-> "undoRetrieval", drop |-> PrimaryDrop,
                   gear |-> NONE, code |-> NONE,
                   fields |-> {}, vals |-> InitFieldVals,
                   baseRevs |-> ZeroFieldRevs, origOp |-> dr1.lastRetrOp
                 ], FALSE)
           \/ /\ d = Device2
              /\ dr1.exists /\ ~dr1.deleted
              /\ EnqueueLocal(d, "o2", [
                   type |-> "deleteDrop", drop |-> PrimaryDrop,
                   gear |-> NONE, code |-> NONE,
                   fields |-> {}, vals |-> InitFieldVals,
                   baseRevs |-> ZeroFieldRevs, origOp |-> NONE
                 ], FALSE)
           \/ /\ d = Device2
              /\ dr1.exists /\ dr1.deleted
              /\ EnqueueLocal(d, "o3", [
                   type |-> "restoreDrop", drop |-> PrimaryDrop,
                   gear |-> NONE, code |-> NONE,
                   fields |-> {}, vals |-> InitFieldVals,
                   baseRevs |-> ZeroFieldRevs, origOp |-> NONE
                 ], FALSE)

(* Lane 2: rebase — chained own edits on d1 + concurrent partner edit on d2 *)
SubmitRebaseOp(d) ==
  /\ Lane = "rebase"
  /\ CanSubmitOn(d)
  /\ LET dr1 == disk[d].confirmedDrops[PrimaryDrop] IN
     \/ /\ d = Device1
        /\ EnqueueLocal(d, "o1", [
             type |-> "editDrop", drop |-> PrimaryDrop,
             gear |-> NONE, code |-> NONE,
             fields |-> {"notes"},
             vals |-> [InitFieldVals EXCEPT !["notes"] = "v1"],
             baseRevs |-> dr1.fieldRevs, origOp |-> NONE
           ], TRUE)
     \/ /\ d = Device1
        /\ "o1" \in UsedOpIds
        /\ EnqueueLocal(d, "o2", [
             type |-> "editDrop", drop |-> PrimaryDrop,
             gear |-> NONE, code |-> NONE,
             fields |-> {"notes", "bait"},
             vals |-> [InitFieldVals EXCEPT !["notes"] = "v2", !["bait"] = "v2"],
             baseRevs |-> dr1.fieldRevs, origOp |-> NONE
           ], TRUE)
     \/ /\ d = Device2
        /\ EnqueueLocal(d, "o3", [
             type |-> "editDrop", drop |-> PrimaryDrop,
             gear |-> NONE, code |-> NONE,
             fields |-> {"notes"},
             vals |-> [InitFieldVals EXCEPT !["notes"] = "vp"],
             baseRevs |-> dr1.fieldRevs, origOp |-> NONE
           ], TRUE)

(* Lane 3: accounts-switch — member edit on d1 before switch/remove/rejoin/account-change *)
SubmitAccountSwitchOp(d) ==
  /\ Lane = "accounts-switch"
  /\ CanSubmitOn(d)
  /\ d = Device1
  /\ auth[d].user = MemberUser
  /\ LET dr1 == disk[d].confirmedDrops[PrimaryDrop] IN
     EnqueueLocal(d, "o1", [
       type |-> "editDrop", drop |-> PrimaryDrop,
       gear |-> NONE, code |-> NONE,
       fields |-> {"notes"},
       vals |-> [InitFieldVals EXCEPT !["notes"] = "v1"],
       baseRevs |-> dr1.fieldRevs, origOp |-> NONE
     ], TRUE)

(* Lane 4: ending — Scenario 1: end+delayed op+pullFail+crash; Scenario 2: end+retention expiry; Scenario 3: remove last-known archive *)
SubmitEndingOp(d) ==
  /\ Lane = "ending"
  /\ CanSubmitOn(d)
  /\ LET dr1 == disk[d].confirmedDrops[PrimaryDrop] IN
     \/ /\ scenario = 1
        /\ d = Device1
        /\ EnqueueLocal(d, "o1", [
             type |-> "editDrop", drop |-> PrimaryDrop,
             gear |-> NONE, code |-> NONE,
             fields |-> {"notes"},
             vals |-> [InitFieldVals EXCEPT !["notes"] = "v1"],
             baseRevs |-> dr1.fieldRevs, origOp |-> NONE
           ], TRUE)
     \/ /\ d = Device2
        /\ EnqueueLocal(d, "o2", [
             type |-> "editDrop", drop |-> PrimaryDrop,
             gear |-> NONE, code |-> NONE,
             fields |-> {"bait"},
             vals |-> [InitFieldVals EXCEPT !["bait"] = "vp"],
             baseRevs |-> dr1.fieldRevs, origOp |-> NONE
           ], TRUE)

(* Lane 5: guest-auth — guest & host edits across collaboration, removal/rejoin, and crew switch *)
SubmitGuestAuthOp(d) ==
  /\ Lane = "guest-auth"
  /\ CanSubmitOn(d)
  /\ LET dr1 == disk[d].confirmedDrops[PrimaryDrop] IN
     \/ /\ d = Device2
        /\ Principal(d) = Guest1
        /\ disk[d].session = PrimarySession
        /\ EnqueueLocal(d, "o1", [
             type |-> "editDrop", drop |-> PrimaryDrop,
             gear |-> NONE, code |-> NONE,
             fields |-> {"notes"},
             vals |-> [InitFieldVals EXCEPT !["notes"] = "v1"],
             baseRevs |-> dr1.fieldRevs, origOp |-> NONE
           ], TRUE)
     \/ /\ scenario = 1
        /\ d = Device1
        /\ Principal(d) = HostUser
        /\ disk[d].session = PrimarySession
        /\ EnqueueLocal(d, "o2", [
             type |-> "editDrop", drop |-> PrimaryDrop,
             gear |-> NONE, code |-> NONE,
             fields |-> {"bait"},
             vals |-> [InitFieldVals EXCEPT !["bait"] = "v2"],
             baseRevs |-> dr1.fieldRevs, origOp |-> NONE
           ], TRUE)

(* Lane 6: guest-identity — guest edit before displacement so recovery preservation is proved *)
SubmitGuestIdentityOp(d) ==
  /\ Lane = "guest-identity"
  /\ scenario = 1
  /\ CanSubmitOn(d)
  /\ d = Device2
  /\ Principal(d) = Guest1
  /\ disk[d].session = PrimarySession
  /\ LET dr1 == disk[d].confirmedDrops[PrimaryDrop] IN
     EnqueueLocal(d, "o1", [
       type |-> "editDrop", drop |-> PrimaryDrop,
       gear |-> NONE, code |-> NONE,
       fields |-> {"notes"},
       vals |-> [InitFieldVals EXCEPT !["notes"] = "v1"],
       baseRevs |-> dr1.fieldRevs, origOp |-> NONE
     ], TRUE)

-----------------------------------------------------------------------------
(* Sending outbox ops, server commit, ack delivery & loss *)

SendOutboxOp(d) ==
  /\ PrincipalCanSync(d)
  /\ auth[d].online
  /\ inflight[d].kind = "none"
  /\ ~endingResumable[d].active
  /\ LET p == Principal(d) IN
     /\ p # NONE
     /\ disk[d].owner = p
     /\ disk[d].session # NONE
     /\ ~disk[d].endedKnown
     /\ LET idx == FirstUnsentIndex(disk[d].outbox, p, disk[d].session)
        IN /\ idx > 0
           /\ LET entry == disk[d].outbox[idx]
                  tok == IF IsGuestPrincipal(p) THEN guestDisk[d].cred.token ELSE NONE
              IN /\ entry.gen = disk[d].membershipGen
                 /\ ~HasBlockedAcked(disk[d].outbox, p, disk[d].session, entry.op)
                 /\ inflight' = [inflight EXCEPT ![d] = [
                      NoInflight EXCEPT
                        !.kind = "apply",
                        !.owner = entry.owner,
                        !.session = entry.session,
                        !.gen = entry.gen,
                        !.authEpoch = auth[d].epoch,
                        !.opId = entry.opId,
                        !.token = tok
                    ]]
                 /\ UNCHANGED <<
                      scenario, srv, members, drops, opLog, opReceipts,
                      auth, disk, delayedHead, endingResumable, uploads,
                      healed, pullFailArmed,
                      submitted, dismissed, supersededBy, submittedGen,
                      highConfirmed, casViolated, removedEver, removedAtRev,
                      badGenAdmitted,
                      guestVars
                    >>

QuarantineStaleOutbox(d) ==
  LET p == Principal(d) IN
  /\ p # NONE
  /\ disk[d].owner = p
  /\ disk[d].session # NONE
  /\ LET staleIdxs == {
           i \in 1..Len(disk[d].outbox) :
             disk[d].outbox[i].owner = p /\
             disk[d].outbox[i].session = disk[d].session /\
             disk[d].outbox[i].ackedRev = 0 /\
             disk[d].outbox[i].supersededRev = 0 /\
             disk[d].outbox[i].gen < disk[d].membershipGen
         }
     IN /\ staleIdxs # {}
        /\ LET added == {
                 [
                   id |-> disk[d].outbox[i].opId,
                   owner |-> disk[d].outbox[i].owner,
                   session |-> disk[d].outbox[i].session,
                   reason |-> "rejected",
                   opType |-> disk[d].outbox[i].op.type,
                   drop |-> disk[d].outbox[i].op.drop,
                   fields |-> disk[d].outbox[i].op.fields,
                   vals |-> disk[d].outbox[i].op.vals
                 ] : i \in staleIdxs
               }
               keep(e) == ~(e.owner = p /\ e.session = disk[d].session /\
                            e.ackedRev = 0 /\ e.supersededRev = 0 /\
                            e.gen < disk[d].membershipGen)
           IN /\ disk' = [disk EXCEPT
                   ![d].outbox = FilterOutbox(@, keep),
                   ![d].recovery = @ \cup added
                 ]
              /\ UNCHANGED <<
                   scenario, srv, members, drops, opLog, opReceipts,
                   auth, inflight, delayedHead, endingResumable, uploads,
                   healed, pullFailArmed,
                   submitted, dismissed, supersededBy, submittedGen,
                   highConfirmed, casViolated, removedEver, removedAtRev,
                   badGenAdmitted,
                   guestVars
                 >>

ServerCommitApply(d) ==
  /\ inflight[d].kind = "apply"
  /\ ~inflight[d].committed
  /\ LET req == inflight[d]
         s == req.session
         u == req.owner
         oid == req.opId
         mem == members[s][u]
         rec == opReceipts[s][oid]
         isGuest == IsGuestPrincipal(u)
         guestServerOk == IF isGuest THEN ServerAcceptsGuestCred(req.token, u, s, req.gen, TRUE) ELSE TRUE
         guestBadAuth == IF isGuest THEN ~OracleGuestAuthorized(req.token, u, s, req.gen, TRUE) ELSE FALSE
     IN IF ~OutboxHasOp(disk[d].outbox, oid) THEN
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE
          LET idx == CHOOSE i \in 1..Len(disk[d].outbox) : disk[d].outbox[i].opId = oid
              entry == disk[d].outbox[idx]
              op == entry.op
          IN /\ IF ~srv[s].exists \/ srv[s].retentionExpired THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "expired"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted, guestAuthViolated>>
                ELSE IF isGuest /\ ~guestServerOk THEN
                  LET rejectKind ==
                        IF (guestCreds[u].present /\ guestCreds[u].revokedReason = "removed") \/ mem.status = "removed"
                          THEN "removed"
                        ELSE IF (guestCreds[u].present /\ guestCreds[u].revoked) \/ mem.status \in {"left", "absent"}
                          THEN "left"
                        ELSE "invalid"
                  IN /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = rejectKind]
                     /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted, guestAuthViolated>>
                ELSE IF ~isGuest /\ mem.status = "removed" THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "removed"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted, guestAuthViolated>>
                ELSE IF ~isGuest /\ (mem.status = "left" \/ mem.status = "absent") THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "left"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted, guestAuthViolated>>
                ELSE IF req.gen # mem.gen THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "stale-membership"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted, guestAuthViolated>>
                ELSE IF rec.present THEN
                  IF rec.actor = u /\ rec.gen = req.gen /\ rec.opType = op.type /\
                     rec.drop = op.drop /\ rec.fields = op.fields /\ rec.vals = op.vals
                    THEN /\ inflight' = [inflight EXCEPT
                              ![d].committed = TRUE, ![d].ackKind = "ok", ![d].ackRev = rec.rev]
                         /\ guestAuthViolated' = (guestAuthViolated \/ guestBadAuth)
                         /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                    ELSE /\ inflight' = [inflight EXCEPT
                              ![d].committed = TRUE, ![d].ackKind = "invalid"]
                         /\ guestAuthViolated' = (guestAuthViolated \/ guestBadAuth)
                         /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                ELSE IF srv[s].ended THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "ended", ![d].ackRev = srv[s].rev]
                  /\ guestAuthViolated' = (guestAuthViolated \/ guestBadAuth)
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                ELSE
                  /\ srv[s].rev < MaxRev
                  /\ LET newRev == srv[s].rev + 1
                         preDrop == drops[s][op.drop]
                         outcome == ApplyOpToDrops(drops[s], op, u, oid, newRev)
                         postDrop == outcome.drops[op.drop]
                         badEdit ==
                           op.type = "editDrop" /\ (
                             \/ (outcome.ok /\
                                  (\E f \in op.fields : op.baseRevs[f] # preDrop.fieldRevs[f]))
                             \/ (outcome.ok /\
                                  (\E f \in (Fields \ op.fields) : postDrop.fieldRevs[f] # preDrop.fieldRevs[f]))
                             \/ (~outcome.ok /\ postDrop # preDrop)
                           )
                     IN IF outcome.ok THEN
                          /\ srv' = [srv EXCEPT ![s].rev = newRev]
                          /\ drops' = [drops EXCEPT ![s] = outcome.drops]
                          /\ opLog' = [opLog EXCEPT ![s] = Append(@, [
                               rev |-> newRev, opId |-> oid, actor |-> u, op |-> op
                             ])]
                          /\ opReceipts' = [opReceipts EXCEPT ![s][oid] = [
                               present |-> TRUE, actor |-> u, gen |-> req.gen,
                               opType |-> op.type, drop |-> op.drop,
                               fields |-> op.fields, vals |-> op.vals, rev |-> newRev
                             ]]
                          /\ casViolated' = (casViolated \/ badEdit)
                          /\ badGenAdmitted' = (badGenAdmitted \/ (req.gen # mem.gen))
                          /\ guestAuthViolated' = (guestAuthViolated \/ guestBadAuth)
                          /\ inflight' = [inflight EXCEPT
                               ![d].committed = TRUE, ![d].ackKind = "ok", ![d].ackRev = newRev]
                          /\ delayedHead' = [dev \in Devices |->
                               LET p == Principal(dev) IN
                               IF disk[dev].session = s /\ p # NONE /\
                                  members[s][p].status = "active"
                                 THEN [
                                   pending |-> TRUE,
                                   owner |-> IF IsGuestLane THEN p ELSE NONE,
                                   session |-> s, rev |-> newRev,
                                   ended |-> FALSE, memberStatus |-> "active",
                                   gen |-> members[s][p].gen
                                 ]
                                 ELSE delayedHead[dev]]
                          /\ UNCHANGED <<members>>
                        ELSE
                          /\ casViolated' = (casViolated \/ badEdit)
                          /\ guestAuthViolated' = (guestAuthViolated \/ guestBadAuth)
                          /\ inflight' = [inflight EXCEPT
                               ![d].committed = TRUE,
                               ![d].ackKind = outcome.kind,
                               ![d].ackRev = srv[s].rev,
                               ![d].ackFields = outcome.fields]
                          /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, badGenAdmitted>>
             /\ UNCHANGED <<
                  scenario, auth, disk, endingResumable, uploads,
                  healed, pullFailArmed,
                  submitted, dismissed, supersededBy, submittedGen,
                  highConfirmed, removedEver, removedAtRev,
                  guestCreds, revokedHashes, guestDisk, pendingRevocations, inflightJoin,
                  guestIdReuseViolated, signInMethod
                >>

LoseAck(d) ==
  /\ ~healed
  /\ inflight[d].kind = "apply"
  /\ inflight[d].committed
  /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       auth, disk, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

FinalizeState(cur, u, s, reason, isFinalSync) ==
  LET matchesActive == cur.owner = u /\ cur.session = s
      alreadyArch == s \in cur.archivedSessions[u]
      hasDrops == \E dr \in Drops : cur.confirmedDrops[dr].exists /\ ~cur.confirmedDrops[dr].deleted
      newArchive ==
        IF matchesActive /\ ~alreadyArch /\ hasDrops
          THEN {[
            owner |-> u, session |-> s, reason |-> reason,
            rev |-> cur.confirmedRev, finalSynced |-> isFinalSync
          ]}
          ELSE {}
      nextArchived ==
        IF matchesActive /\ ~alreadyArch /\ isFinalSync
          THEN [cur.archivedSessions EXCEPT ![u] = @ \cup {s}]
          ELSE cur.archivedSessions
      unsentRec == {
        [
          id |-> cur.outbox[i].opId, owner |-> u, session |-> s,
          reason |-> reason, opType |-> cur.outbox[i].op.type,
          drop |-> cur.outbox[i].op.drop,
          fields |-> cur.outbox[i].op.fields, vals |-> cur.outbox[i].op.vals
        ] : i \in {
          k \in 1..Len(cur.outbox) :
            cur.outbox[k].owner = u /\ cur.outbox[k].session = s /\
            cur.outbox[k].ackedRev = 0 /\ cur.outbox[k].supersededRev = 0
        }
      }
      confRec == {
        [
          id |-> c.id, owner |-> u, session |-> s,
          reason |-> reason, opType |-> "editDrop",
          drop |-> c.drop,
          fields |-> c.patchFields, vals |-> c.vals
        ] : c \in {x \in cur.conflicts : x.owner = u /\ x.session = s}
      }
      keepOb(e) == ~(e.owner = u /\ e.session = s)
  IN [
    cur EXCEPT
      !.session = IF matchesActive THEN NONE ELSE cur.session,
      !.endedKnown = IF matchesActive THEN FALSE ELSE cur.endedKnown,
      !.outbox = IF matchesActive THEN FilterOutbox(cur.outbox, keepOb) ELSE cur.outbox,
      !.conflicts = {c \in cur.conflicts : ~(c.owner = u /\ c.session = s)},
      !.recovery = cur.recovery \cup unsentRec \cup confRec,
      !.archives = cur.archives \cup newArchive,
      !.archivedSessions = nextArchived
  ]

DeliverApplyAck(d) ==
  /\ inflight[d].kind = "apply"
  /\ inflight[d].committed
  /\ LET req == inflight[d]
         cur == disk[d]
         staleCtx ==
           auth[d].epoch # req.authEpoch \/
           cur.owner # req.owner \/
           cur.session # req.session \/
           cur.membershipGen # req.gen
     IN IF staleCtx THEN
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE IF req.ackKind \in {"removed", "left", "expired"} THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, req.owner, req.session, req.ackKind, FALSE)]
          /\ guestDisk' =
               IF IsGuestPrincipal(req.owner)
                 THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, req.owner)]
                 ELSE guestDisk
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE IF req.ackKind = "ended" THEN
          /\ endingResumable' = [endingResumable EXCEPT ![d] = [
               active |-> TRUE, user |-> req.owner, session |-> req.session,
               targetRev |-> req.ackRev
             ]]
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE IF req.ackKind = "stale-membership" THEN
          /\ inflight' = [inflight EXCEPT ![d] = [
               NoInflight EXCEPT
                 !.kind = "snapshot", !.owner = req.owner,
                 !.session = req.session, !.authEpoch = auth[d].epoch
             ]]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE IF ~OutboxHasOp(cur.outbox, req.opId) THEN
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE
          LET idx == CHOOSE i \in 1..Len(cur.outbox) : cur.outbox[i].opId = req.opId
              entry == cur.outbox[idx]
              cRev == cur.confirmedRev
          IN
          IF req.ackKind = "ok" THEN
            LET nextOb == AckedOutboxAfterOk(cur.outbox, idx, req.opId, req.ackRev, cRev)
            IN /\ disk' = [disk EXCEPT ![d].outbox = nextOb]
               /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
               /\ UNCHANGED <<
                    scenario, srv, members, drops, opLog, opReceipts,
                    auth, delayedHead, endingResumable, uploads,
                    healed, pullFailArmed,
                    submitted, dismissed, supersededBy, submittedGen,
                    highConfirmed, casViolated, removedEver, removedAtRev,
                    badGenAdmitted,
                    guestVars
                  >>
          ELSE IF req.ackKind = "conflict" THEN
            LET priorMatches == {
                  c \in cur.conflicts :
                    c.owner = entry.owner /\ c.session = entry.session /\ c.drop = entry.op.drop
                }
                hasPrior == priorMatches # {}
                prior == IF hasPrior THEN CHOOSE c \in priorMatches : TRUE ELSE [
                  id |-> entry.opId, owner |-> entry.owner, session |-> entry.session,
                  drop |-> entry.op.drop, fields |-> {}, patchFields |-> {},
                  vals |-> InitFieldVals, fieldOps |-> EmptyFieldOps, targetRev |-> req.ackRev
                ]
                mergedConfFields == prior.fields \cup req.ackFields
                mergedPatchFields == prior.patchFields \cup entry.op.fields
                mergedVals == [
                  f \in Fields |->
                    IF f \in entry.op.fields THEN entry.op.vals[f] ELSE prior.vals[f]
                ]
                foldable == {
                  i \in 1..Len(cur.outbox) :
                    i # idx /\ cur.outbox[i].ackedRev = 0 /\ cur.outbox[i].supersededRev = 0 /\
                    cur.outbox[i].op.type = "editDrop" /\ entry.op.type = "editDrop" /\
                    cur.outbox[i].op.drop = entry.op.drop /\
                    (cur.outbox[i].op.fields \cap mergedConfFields) # {}
                }
                foldedVals == [
                  f \in Fields |->
                    LET withF == {i \in foldable : f \in cur.outbox[i].op.fields}
                    IN IF f \in mergedConfFields /\ withF # {}
                         THEN LET lastI == CHOOSE i \in withF : \A j \in withF : i >= j
                              IN cur.outbox[lastI].op.vals[f]
                         ELSE mergedVals[f]
                ]
                mergedFieldOps == [
                  f \in Fields |->
                    prior.fieldOps[f]
                    \cup (IF f \in entry.op.fields THEN entry.fieldOps[f] ELSE {})
                    \cup (IF f \in mergedConfFields
                            THEN UNION {cur.outbox[i].fieldOps[f] : i \in {k \in foldable : f \in cur.outbox[k].op.fields}}
                            ELSE {})
                ]
                finalConf == [
                  id |-> prior.id,
                  owner |-> entry.owner,
                  session |-> entry.session,
                  drop |-> entry.op.drop,
                  fields |-> mergedConfFields,
                  patchFields |-> mergedPatchFields,
                  vals |-> foldedVals,
                  fieldOps |-> mergedFieldOps,
                  targetRev |-> req.ackRev
                ]
                transform(e) ==
                  IF e.opId = entry.opId THEN
                    [e EXCEPT !.supersededRev = req.ackRev]
                  ELSE IF e.ackedRev = 0 /\ e.supersededRev = 0 /\
                          e.op.type = "editDrop" /\ entry.op.type = "editDrop" /\
                          e.op.drop = entry.op.drop /\ (e.op.fields \cap mergedConfFields) # {} THEN
                    LET rem == e.op.fields \ mergedConfFields
                    IN IF rem # {}
                         THEN [e EXCEPT
                                !.op.fields = rem,
                                !.fieldOps = [f \in Fields |-> IF f \in rem THEN e.fieldOps[f] ELSE {}]
                              ]
                         ELSE [e EXCEPT !.supersededRev = req.ackRev]
                  ELSE e
                keepAfter(e) ==
                  ~(e.supersededRev > 0 /\ e.supersededRev <= cRev)
                nextOb == FilterOutbox(MapOutbox(cur.outbox, transform), keepAfter)
                nextSup == [
                  oid \in OpIds |->
                    IF hasPrior /\ oid = entry.opId THEN prior.id
                    ELSE IF \E i \in foldable :
                         cur.outbox[i].opId = oid /\ (cur.outbox[i].op.fields \ mergedConfFields) = {}
                      THEN prior.id
                      ELSE supersededBy[oid]
                ]
            IN /\ disk' = [disk EXCEPT
                    ![d].outbox = nextOb,
                    ![d].conflicts = (@ \ priorMatches) \cup {finalConf}
                  ]
               /\ supersededBy' = nextSup
               /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
               /\ UNCHANGED <<
                    scenario, srv, members, drops, opLog, opReceipts,
                    auth, delayedHead, endingResumable, uploads,
                    healed, pullFailArmed,
                    submitted, dismissed, submittedGen,
                    highConfirmed, casViolated, removedEver, removedAtRev,
                    badGenAdmitted,
                    guestVars
                  >>
          ELSE IF req.ackKind \in {"deleted", "not-found", "invalid"} THEN
            LET recReason == IF req.ackKind = "deleted" THEN "deleted" ELSE "rejected"
                newRec ==
                  IF entry.op.type \in RecoverableOpTypes
                    THEN {[
                      id |-> entry.opId, owner |-> entry.owner, session |-> entry.session,
                      reason |-> recReason, opType |-> entry.op.type,
                      drop |-> entry.op.drop,
                      fields |-> entry.op.fields, vals |-> entry.op.vals
                    ]}
                    ELSE {}
                nextOb == FilterOutbox(cur.outbox, LAMBDA e : e.opId # req.opId)
            IN /\ disk' = [disk EXCEPT ![d].outbox = nextOb, ![d].recovery = @ \cup newRec]
               /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
               /\ UNCHANGED <<
                    scenario, srv, members, drops, opLog, opReceipts,
                    auth, delayedHead, endingResumable, uploads,
                    healed, pullFailArmed,
                    submitted, dismissed, supersededBy, submittedGen,
                    highConfirmed, casViolated, removedEver, removedAtRev,
                    badGenAdmitted,
                    guestVars
                  >>
          ELSE
            LET nextOb == FilterOutbox(cur.outbox, LAMBDA e : e.opId # req.opId)
            IN /\ disk' = [disk EXCEPT ![d].outbox = nextOb]
               /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
               /\ UNCHANGED <<
                    scenario, srv, members, drops, opLog, opReceipts,
                    auth, delayedHead, endingResumable, uploads,
                    healed, pullFailArmed,
                    submitted, dismissed, supersededBy, submittedGen,
                    highConfirmed, casViolated, removedEver, removedAtRev,
                    badGenAdmitted,
                    guestVars
                  >>

-----------------------------------------------------------------------------
(* Live head push, contiguous pullOps catch-up, and snapshot install *)

DropDelayedHead(d) ==
  /\ ~healed
  /\ delayedHead[d].pending
  /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       auth, disk, inflight, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

ApplyContiguousOp(d, s) ==
  LET cur == disk[d]
      nextR == cur.confirmedRev + 1
      rem == opLog[s][nextR]
      prevDrop == cur.confirmedDrops[rem.op.drop]
      outcome == ApplyOpToDrops(cur.confirmedDrops, rem.op, rem.actor, rem.opId, nextR)
      nextDrops == IF outcome.ok THEN outcome.drops ELSE cur.confirmedDrops
      wasOwn == OutboxHasOp(cur.outbox, rem.opId)
      keepOb(e) ==
        e.opId # rem.opId /\
        (e.ackedRev = 0 \/ e.ackedRev > nextR) /\
        (e.supersededRev = 0 \/ e.supersededRev > nextR)
      filteredOb == FilterOutbox(cur.outbox, keepOb)
      rebasedOb ==
        IF wasOwn /\ outcome.ok /\ rem.op.type = "editDrop"
          THEN MapOutbox(filteredOb, LAMBDA e : RebaseOwnEdit(e, rem.op.drop, prevDrop, rem.op.fields, nextR))
          ELSE filteredOb
  IN [
    cur EXCEPT
      !.confirmedRev = nextR,
      !.metaRev = Max2(@, nextR),
      !.endedKnown = (cur.endedKnown \/ rem.op.type = "endSession"),
      !.confirmedDrops = nextDrops,
      !.outbox = rebasedOb
  ]

DeliverHead(d) ==
  /\ delayedHead[d].pending
  /\ auth[d].online
  /\ LET h == delayedHead[d]
         cur == disk[d]
         u == Principal(d)
     IN IF u = NONE \/ cur.owner # u \/ cur.session # h.session \/
           (h.owner # NONE /\ h.owner # u) THEN
          /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE IF h.memberStatus \in {"removed", "left"} THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, h.session, h.memberStatus, FALSE)]
          /\ guestDisk' =
               IF IsGuestPrincipal(u)
                 THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, u)]
                 ELSE guestDisk
          /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE IF h.ended THEN
          /\ endingResumable' = [endingResumable EXCEPT ![d] = [
               active |-> TRUE, user |-> u, session |-> h.session, targetRev |-> h.rev
             ]]
          /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE IF h.rev = cur.confirmedRev + 1 /\ h.rev <= Len(opLog[h.session]) THEN
          LET nextDisk == ApplyContiguousOp(d, h.session)
          IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
             /\ highConfirmed' = [highConfirmed EXCEPT ![d][u][h.session] = Max2(@, nextDisk.confirmedRev)]
             /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
             /\ UNCHANGED <<
                  scenario, srv, members, drops, opLog, opReceipts,
                  auth, inflight, endingResumable, uploads,
                  healed, pullFailArmed,
                  submitted, dismissed, supersededBy, submittedGen,
                  casViolated, removedEver, removedAtRev,
                  badGenAdmitted,
                  guestVars
                >>
        ELSE
          /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>

PullNextOp(d) ==
  /\ PrincipalCanSync(d)
  /\ auth[d].online
  /\ inflight[d].kind = "none"
  /\ LET u == Principal(d)
         s == disk[d].session
     IN /\ u # NONE
        /\ disk[d].owner = u
        /\ s # NONE
        /\ LET mem == members[s][u]
               isGuest == IsGuestPrincipal(u)
               guestRevoked == isGuest /\ guestCreds[u].present /\ guestCreds[u].revoked
               revokedReason ==
                 IF mem.status = "removed" \/ (guestRevoked /\ guestCreds[u].revokedReason = "removed")
                   THEN "removed"
                   ELSE "left"
           IN IF srv[s].retentionExpired THEN
                /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, "expired", FALSE)]
                /\ guestDisk' =
                     IF isGuest THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, u)] ELSE guestDisk
                /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
                /\ UNCHANGED <<
                     scenario, srv, members, drops, opLog, opReceipts,
                     auth, inflight, delayedHead, uploads,
                     healed, pullFailArmed,
                     submitted, dismissed, supersededBy, submittedGen,
                     highConfirmed, casViolated, removedEver, removedAtRev,
                     badGenAdmitted,
                     guestCreds, revokedHashes, pendingRevocations, inflightJoin,
                     guestAuthViolated, guestIdReuseViolated, signInMethod
                   >>
              ELSE IF mem.status \in {"removed", "left"} \/ guestRevoked THEN
                /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, revokedReason, FALSE)]
                /\ guestDisk' =
                     IF isGuest THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, u)] ELSE guestDisk
                /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
                /\ UNCHANGED <<
                     scenario, srv, members, drops, opLog, opReceipts,
                     auth, inflight, delayedHead, uploads,
                     healed, pullFailArmed,
                     submitted, dismissed, supersededBy, submittedGen,
                     highConfirmed, casViolated, removedEver, removedAtRev,
                     badGenAdmitted,
                     guestCreds, revokedHashes, pendingRevocations, inflightJoin,
                     guestAuthViolated, guestIdReuseViolated, signInMethod
                   >>
              ELSE IF disk[d].confirmedRev < Len(opLog[s]) THEN
                /\ ~(endingResumable[d].active /\ pullFailArmed)
                /\ (IF isGuest THEN ServerAcceptsGuestCred(guestDisk[d].cred.token, u, s, disk[d].membershipGen, TRUE) ELSE TRUE)
                /\ LET nextDisk == ApplyContiguousOp(d, s)
                       badAuth == IF isGuest THEN ~OracleGuestAuthorized(guestDisk[d].cred.token, u, s, disk[d].membershipGen, TRUE) ELSE FALSE
                   IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
                      /\ highConfirmed' = [highConfirmed EXCEPT ![d][u][s] = Max2(@, nextDisk.confirmedRev)]
                      /\ guestAuthViolated' = (guestAuthViolated \/ badAuth)
                      /\ UNCHANGED <<
                           scenario, srv, members, drops, opLog, opReceipts,
                           auth, inflight, delayedHead, endingResumable, uploads,
                           healed, pullFailArmed,
                           submitted, dismissed, supersededBy, submittedGen,
                           casViolated, removedEver, removedAtRev,
                           badGenAdmitted,
                           guestCreds, revokedHashes, guestDisk, pendingRevocations, inflightJoin,
                           guestIdReuseViolated, signInMethod
                         >>
              ELSE IF srv[s].ended /\ ~endingResumable[d].active THEN
                /\ endingResumable' = [endingResumable EXCEPT ![d] = [
                     active |-> TRUE, user |-> u, session |-> s, targetRev |-> srv[s].rev
                   ]]
                /\ UNCHANGED <<
                     scenario, srv, members, drops, opLog, opReceipts,
                     auth, disk, inflight, delayedHead, uploads,
                     healed, pullFailArmed,
                     submitted, dismissed, supersededBy, submittedGen,
                     highConfirmed, casViolated, removedEver, removedAtRev,
                     badGenAdmitted,
                     guestVars
                   >>
              ELSE FALSE

ReconcileSnapshotOutbox(preservedOb, sGen) ==
  LET isStale(e) == e.gen # sGen /\ e.ackedRev = 0 /\ e.supersededRev = 0
      staleRec == {
        [
          id |-> preservedOb[i].opId, owner |-> preservedOb[i].owner,
          session |-> preservedOb[i].session, reason |-> "rejected",
          opType |-> preservedOb[i].op.type,
          drop |-> preservedOb[i].op.drop,
          fields |-> preservedOb[i].op.fields, vals |-> preservedOb[i].op.vals
        ] : i \in {k \in 1..Len(preservedOb) : isStale(preservedOb[k])}
      }
      freshOb == FilterOutbox(preservedOb, LAMBDA e : ~isStale(e))
  IN [outbox |-> freshOb, recovery |-> staleRec]

DisplacedSnapshotBase(cur, u, s) ==
  IF cur.owner # NONE /\ cur.session # NONE /\ (cur.owner # u \/ cur.session # s)
    THEN FinalizeState(cur, cur.owner, cur.session, IF cur.owner # u THEN "signed-out" ELSE "left", FALSE)
    ELSE cur

InstallSnapshotState(cur, u, s, sRev, sGen, sDrops) ==
  LET isRollback ==
        cur.owner = u /\ cur.session = s /\
        (sRev < Max2(cur.metaRev, cur.confirmedRev) \/ sGen < cur.membershipGen)
      baseDisk == DisplacedSnapshotBase(cur, u, s)
      preservedOb ==
        IF baseDisk.owner = u /\ baseDisk.session = s THEN
          FilterOutbox(baseDisk.outbox, LAMBDA e :
            e.owner = u /\ e.session = s /\
            (e.ackedRev = 0 \/ e.ackedRev > sRev) /\
            (e.supersededRev = 0 \/ e.supersededRev > sRev))
        ELSE <<>>
      reconciled == ReconcileSnapshotOutbox(preservedOb, sGen)
      cleanedArchives ==
        IF s \notin baseDisk.archivedSessions[u]
          THEN {a \in baseDisk.archives : ~(a.owner = u /\ a.session = s /\ ~a.finalSynced)}
          ELSE baseDisk.archives
  IN IF isRollback THEN cur
     ELSE [
       baseDisk EXCEPT
         !.owner = u,
         !.session = s,
         !.membershipGen = sGen,
         !.metaRev = sRev,
         !.endedKnown = FALSE,
         !.confirmedRev = sRev,
         !.confirmedDrops = sDrops,
         !.outbox = reconciled.outbox,
         !.recovery = baseDisk.recovery \cup reconciled.recovery,
         !.archives = cleanedArchives
     ]

CompleteSnapshot(d) ==
  /\ inflight[d].kind = "snapshot"
  /\ auth[d].online
  /\ LET req == inflight[d]
         u == req.owner
         s == req.session
         mem == members[s][u]
         isGuest == IsGuestPrincipal(u)
     IN IF auth[d].epoch # req.authEpoch \/ Principal(d) # u \/
           (u \in Users /\ ~CanAccountActivateShared(d)) THEN
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE IF srv[s].retentionExpired THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, "expired", FALSE)]
          /\ guestDisk' =
               IF isGuest THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, u)] ELSE guestDisk
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE IF mem.status \in {"removed", "left"} THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, mem.status, FALSE)]
          /\ guestDisk' =
               IF isGuest THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, u)] ELSE guestDisk
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE IF srv[s].ended THEN
          /\ disk' = [disk EXCEPT ![d] =
               LET synced == InstallSnapshotState(@, u, s, srv[s].rev, mem.gen, drops[s])
               IN FinalizeState(synced, u, s, "ended", TRUE)]
          /\ guestDisk' =
               IF isGuest THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, u)] ELSE guestDisk
          /\ highConfirmed' = [highConfirmed EXCEPT ![d][u][s] = Max2(@, srv[s].rev)]
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE
          LET nextDisk == InstallSnapshotState(disk[d], u, s, srv[s].rev, mem.gen, drops[s])
          IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
             /\ highConfirmed' = [highConfirmed EXCEPT ![d][u][s] = Max2(@, nextDisk.confirmedRev)]
             /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
             /\ UNCHANGED <<
                  scenario, srv, members, drops, opLog, opReceipts,
                  auth, delayedHead, endingResumable, uploads,
                  healed, pullFailArmed,
                  submitted, dismissed, supersededBy, submittedGen,
                  casViolated, removedEver, removedAtRev,
                  badGenAdmitted,
                  guestVars
                >>

AdoptServerSession(d) ==
  /\ auth[d].user \in Users
  /\ auth[d].verified
  /\ auth[d].online
  /\ CanAccountActivateShared(d)
  /\ inflight[d].kind = "none"
  /\ ~endingResumable[d].active
  /\ LET u == auth[d].user
         liveSessions == {
           s \in Sessions :
             srv[s].exists /\ ~srv[s].ended /\ ~srv[s].retentionExpired /\
             members[s][u].status = "active"
         }
     IN /\ liveSessions # {}
        /\ LET target == CHOOSE s \in liveSessions : TRUE
           IN /\ (disk[d].owner # u \/ disk[d].session # target \/
                  disk[d].membershipGen # members[target][u].gen)
              /\ inflight' = [inflight EXCEPT ![d] = [
                   NoInflight EXCEPT
                     !.kind = "snapshot", !.owner = u,
                     !.session = target, !.authEpoch = auth[d].epoch
                 ]]
              /\ UNCHANGED <<
                   scenario, srv, members, drops, opLog, opReceipts,
                   auth, disk, delayedHead, endingResumable, uploads,
                   healed, pullFailArmed,
                   submitted, dismissed, supersededBy, submittedGen,
                   highConfirmed, casViolated, removedEver, removedAtRev,
                   badGenAdmitted,
                   guestVars
                 >>

-----------------------------------------------------------------------------
(* Conflict resolution: CAS Reapply (fresh opId) or explicit KeepLatest *)

ResolveConflictReapply(d) ==
  /\ Lane \in {"protocol", "rebase"}
  /\ auth[d].user # NONE
  /\ disk[d].owner = auth[d].user
  /\ disk[d].session # NONE
  /\ ~disk[d].endedKnown
  /\ Len(disk[d].outbox) < MaxOutbox
  /\ \E c \in VisibleConflicts(d) :
       /\ "o4" \notin UsedOpIds
       /\ c.session = disk[d].session
       /\ LET dr == disk[d].confirmedDrops[c.drop]
              op == [
                type |-> "editDrop", drop |-> c.drop,
                gear |-> NONE, code |-> NONE,
                fields |-> c.patchFields, vals |-> c.vals,
                baseRevs |-> dr.fieldRevs, origOp |-> NONE
              ]
              entry == [
                opId |-> "o4", owner |-> c.owner, session |-> c.session,
                gen |-> disk[d].membershipGen, op |-> op,
                fieldOps |-> [f \in Fields |-> IF f \in c.patchFields THEN c.fieldOps[f] \cup {"o4"} ELSE {}],
                ackedRev |-> 0, supersededRev |-> 0
              ]
              intent == [
                opId |-> "o4", device |-> d, owner |-> c.owner,
                session |-> c.session, opType |-> "editDrop", drop |-> c.drop,
                fields |-> c.patchFields, vals |-> c.vals, recoverable |-> TRUE,
                seq |-> Cardinality({x \in submitted : x.owner = c.owner /\ x.session = c.session /\ x.drop = c.drop}) + 1,
                reapplyOf |-> c.id
              ]
          IN /\ dr.exists /\ ~dr.deleted
             /\ disk' = [disk EXCEPT
                  ![d].conflicts = @ \ {c},
                  ![d].outbox = Append(@, entry)
                ]
             /\ submitted' = submitted \cup {intent}
             /\ submittedGen' = [submittedGen EXCEPT !["o4"] = disk[d].membershipGen]
             /\ supersededBy' = [supersededBy EXCEPT ![c.id] = "o4"]
             /\ UNCHANGED <<
                  scenario, srv, members, drops, opLog, opReceipts,
                  auth, inflight, delayedHead, endingResumable, uploads,
                  healed, pullFailArmed,
                  dismissed, highConfirmed, casViolated,
                  removedEver, removedAtRev, badGenAdmitted,
                  guestVars
                >>

ResolveConflictKeepLatest(d) ==
  /\ Lane \in {"protocol", "rebase"}
  /\ auth[d].user # NONE
  /\ \E c \in VisibleConflicts(d) :
       /\ disk' = [disk EXCEPT ![d].conflicts = @ \ {c}]
       /\ dismissed' = [dismissed EXCEPT !.conflicts = @ \cup {[
            id |-> c.id,
            owner |-> c.owner,
            session |-> c.session,
            drop |-> c.drop,
            fieldOps |-> c.fieldOps
          ]}]
       /\ UNCHANGED <<
            scenario, srv, members, drops, opLog, opReceipts,
            auth, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            guestVars
          >>

(* One outstanding choice. Only the transaction changes durable recovery. *)
CaptureRecovery(d) ==
  /\ ~healed
  /\ scenario = 1
  /\ dismissed.pending = {}
  /\ \/ Lane \in {"accounts-switch", "guest-identity"}
     \/ Lane = "protocol" /\ Cardinality(RecoveryEvidence(d)) = 2
  /\ LET undo == dismissed.recovery[d]
         choices == IF undo = {} THEN VisibleRecovery(d)
                    ELSE {r \in undo : RecoveryOwned(d, auth[d].user, r)}
     IN \E r \in choices :
          dismissed' = [dismissed EXCEPT !.pending = {[
            device |-> d, account |-> auth[d].user, item |-> r, restore |-> undo # {}
          ]}]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       auth, disk, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed, submitted, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev, badGenAdmitted, guestVars
     >>

DiscardRecovery(d, r) ==
  /\ disk' = [disk EXCEPT ![d].recovery =
       {x \in @ : x.owner # r.owner \/ x.id # r.id}]
  /\ dismissed' = [dismissed EXCEPT !.pending = {}, !.recovery[d] = @ \cup {r}]

RestoreRecovery(d, r) ==
  /\ disk' = [disk EXCEPT ![d].recovery =
       IF \E x \in @ : x.id = r.id THEN @ ELSE @ \cup {r}]
  /\ dismissed' = [dismissed EXCEPT !.pending = {}, !.recovery[d] = @ \ {r}]

UpdateRecovery ==
  /\ \E req \in dismissed.pending :
       /\ RecoveryOwned(req.device, req.account, req.item)
       /\ IF req.restore THEN RestoreRecovery(req.device, req.item)
          ELSE DiscardRecovery(req.device, req.item)
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       auth, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed, submitted, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev, badGenAdmitted, guestVars
     >>

-----------------------------------------------------------------------------
(* Lane 3: accounts-switch — atomic switch, remove+rotate, leave+rejoin, account change *)

SwitchMembersUpdate(curMembers, nextGen) ==
  [curMembers EXCEPT
    ![PrimarySession][MemberUser].status = "left",
    ![SecondarySession][MemberUser] = [role |-> "member", status |-> "active", gen |-> nextGen]
  ]

AtomicSwitchSession ==
  /\ Lane = "accounts-switch"
  /\ members[PrimarySession][MemberUser].status = "active"
  /\ members[PrimarySession][MemberUser].role = "member"
  /\ srv[SecondarySession].exists /\ ~srv[SecondarySession].ended
  /\ members[SecondarySession][MemberUser].status = "absent"
  /\ LET nextGen == members[SecondarySession][MemberUser].gen + 1
     IN /\ nextGen <= MaxGen
        /\ IF srv[SecondarySession].inviteValid THEN
             /\ members' = SwitchMembersUpdate(members, nextGen)
             /\ srv' = [srv EXCEPT
                  ![PrimarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @,
                  ![SecondarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @
                ]
             /\ delayedHead' = [delayedHead EXCEPT ![Device1] = [
                  pending |-> TRUE, owner |-> NONE, session |-> PrimarySession,
                  rev |-> srv[PrimarySession].rev, ended |-> FALSE,
                  memberStatus |-> "left", gen |-> members[PrimarySession][MemberUser].gen
                ]]
           ELSE
             /\ srv' = [srv EXCEPT ![SecondarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @]
             /\ UNCHANGED <<members, delayedHead>>
        /\ UNCHANGED <<
             scenario, drops, opLog, opReceipts, auth, disk, inflight, endingResumable, uploads,
             healed, pullFailArmed,
             submitted, dismissed, supersededBy, submittedGen,
             highConfirmed, casViolated, removedEver, removedAtRev,
             badGenAdmitted,
             guestVars
           >>

HostRemoveMember ==
  /\ (Lane = "accounts-switch" \/ (Lane = "ending" /\ scenario = 3))
  /\ removedEver[PrimarySession] = {}
  /\ srv[PrimarySession].exists /\ ~srv[PrimarySession].ended
  /\ CanInvokeHostAction(HostUser, PrimarySession)
  /\ members[PrimarySession][MemberUser].status = "active"
  /\ members' = [members EXCEPT ![PrimarySession][MemberUser].status = "removed"]
  /\ srv' = [srv EXCEPT
       ![PrimarySession].invite = Inv2,
       ![PrimarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @
     ]
  /\ removedEver' = [removedEver EXCEPT ![PrimarySession] = @ \cup {MemberUser}]
  /\ removedAtRev' = [removedAtRev EXCEPT ![PrimarySession][MemberUser] = srv[PrimarySession].rev]
  /\ delayedHead' = [d \in Devices |->
       IF disk[d].owner = MemberUser /\ disk[d].session = PrimarySession
         THEN [
           pending |-> TRUE, owner |-> NONE, session |-> PrimarySession,
           rev |-> srv[PrimarySession].rev, ended |-> FALSE,
           memberStatus |-> "removed", gen |-> members[PrimarySession][MemberUser].gen
         ]
         ELSE delayedHead[d]]
  /\ UNCHANGED <<
       scenario, drops, opLog, opReceipts, auth, disk, inflight, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, badGenAdmitted,
       guestVars
     >>

MemberLeaveAndRejoin ==
  /\ Lane = "accounts-switch"
  /\ members[PrimarySession][MemberUser].status = "active"
  /\ members[PrimarySession][MemberUser].gen < MaxGen
  /\ ~srv[PrimarySession].ended
  /\ srv[PrimarySession].inviteValid
  /\ members' = [members EXCEPT ![PrimarySession][MemberUser].gen = @ + 1]
  /\ srv' = [srv EXCEPT ![PrimarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @]
  /\ UNCHANGED <<
       scenario, drops, opLog, opReceipts, auth, disk, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

SwitchAccountOnDevice1 ==
  /\ Lane = "accounts-switch"
  /\ ~healed
  /\ auth[Device1].user = MemberUser
  /\ auth[Device1].epoch < 3
  /\ auth' = [auth EXCEPT ![Device1] = [
       user |-> ThirdUser, verified |-> TRUE, online |-> TRUE, epoch |-> @.epoch + 1
     ]]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       disk, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

-----------------------------------------------------------------------------
(* Lane 4: ending — Scenario 1: Host EndSession + failed final pull + crash/reload + expiry; Scenario 2: Host remove *)

HostEndSession ==
  /\ ((Lane = "ending" /\ scenario \in {1, 2}) \/ (Lane = "guest-auth" /\ scenario = 1))
  /\ srv[PrimarySession].exists
  /\ ~srv[PrimarySession].ended
  /\ ~srv[PrimarySession].retentionExpired
  /\ CanInvokeHostAction(HostUser, PrimarySession)
  /\ srv[PrimarySession].rev < MaxRev
  /\ LET newRev == srv[PrimarySession].rev + 1
     IN /\ srv' = [srv EXCEPT ![PrimarySession].ended = TRUE, ![PrimarySession].rev = newRev]
        /\ opLog' = [opLog EXCEPT ![PrimarySession] = Append(@, [
             rev |-> newRev, opId |-> NONE, actor |-> HostUser,
             op |-> [
               type |-> "endSession", drop |-> PrimaryDrop,
               gear |-> NONE, code |-> NONE,
               fields |-> {}, vals |-> InitFieldVals,
               baseRevs |-> ZeroFieldRevs, origOp |-> NONE
             ]
           ])]
        /\ delayedHead' = [d \in Devices |->
             LET p == Principal(d) IN
             IF disk[d].session = PrimarySession /\ p # NONE
               THEN [
                 pending |-> TRUE,
                 owner |-> IF IsGuestLane THEN p ELSE NONE,
                 session |-> PrimarySession,
                 rev |-> newRev, ended |-> TRUE,
                 memberStatus |-> members[PrimarySession][p].status,
                 gen |-> members[PrimarySession][p].gen
               ]
               ELSE delayedHead[d]]
        /\ UNCHANGED <<
             scenario, members, drops, opReceipts,
             auth, disk, inflight, endingResumable, uploads,
             healed, pullFailArmed,
             submitted, dismissed, supersededBy, submittedGen,
             highConfirmed, casViolated, removedEver, removedAtRev,
             badGenAdmitted,
             guestVars
           >>

DiskAfterFailedFinalPull(cur, pend) == cur

FailFinalPull(d) ==
  /\ Lane = "ending"
  /\ scenario = 1
  /\ ~healed
  /\ pullFailArmed
  /\ endingResumable[d].active
  /\ disk[d].confirmedRev < endingResumable[d].targetRev
  /\ pullFailArmed' = FALSE
  /\ disk' = [disk EXCEPT ![d] = DiskAfterFailedFinalPull(@, endingResumable[d])]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       auth, inflight, delayedHead, endingResumable, uploads,
       healed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

FinishEndedReady(d) ==
  IF ~IsGuestLane THEN auth[d].verified
  ELSE IF PrincipalCanSync(d) THEN TRUE
  ELSE Principal(d) # endingResumable[d].user

FinishEnded(d) ==
  /\ endingResumable[d].active
  /\ auth[d].online
  /\ FinishEndedReady(d)
  /\ LET pend == endingResumable[d]
         cur == disk[d]
         p == Principal(d)
         isGuest == IsGuestPrincipal(pend.user)
     IN IF p # pend.user \/ cur.owner # pend.user \/ cur.session # pend.session THEN
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>
        ELSE IF srv[pend.session].retentionExpired THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, pend.user, pend.session, "expired", FALSE)]
          /\ guestDisk' =
               IF isGuest THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, pend.user)] ELSE guestDisk
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE
          /\ cur.confirmedRev >= pend.targetRev
          /\ cur.confirmedRev >= srv[pend.session].rev
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, pend.user, pend.session, "ended", TRUE)]
          /\ guestDisk' =
               IF isGuest THEN [guestDisk EXCEPT ![d] = ClearGuestActive(@, pend.user)] ELSE guestDisk
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>

CrashDevice(d) ==
  /\ Lane = "ending"
  /\ scenario = 1
  /\ ~healed
  /\ endingResumable[d].active
  /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
  /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
  /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       auth, disk, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

ExpireRetention ==
  /\ Lane = "ending"
  /\ scenario = 2
  /\ ~healed
  /\ srv[PrimarySession].ended
  /\ ~srv[PrimarySession].retentionExpired
  /\ srv' = [srv EXCEPT ![PrimarySession].retentionExpired = TRUE]
  /\ UNCHANGED <<
       scenario, members, drops, opLog, opReceipts,
       auth, disk, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

SoloArchiveUpload(d) ==
  /\ auth[d].user \in Users
  /\ auth[d].verified
  /\ auth[d].online
  /\ \E a \in UploadEligible(d) :
       LET item == [device |-> d, actor |-> auth[d].user, archiveOwner |-> a.owner, session |-> a.session]
       IN /\ item \notin uploads
          /\ uploads' = uploads \cup {item}
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, endingResumable,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestVars
             >>

-----------------------------------------------------------------------------
(* Lanes 5 & 6: guest-auth & guest-identity — capabilities, switch, displacement, delayed join *)

GuestReadCandidates == {
  <<"tok1", Guest1, PrimarySession, 1>>,
  <<"tokWrong", Guest1, PrimarySession, 1>>,
  <<"tok2", Guest2, PrimarySession, 1>>,
  <<"tok1", Guest1, SecondarySession, 1>>,
  <<"tok3", Guest3, PrimarySession, 1>>
}

GuestReadProbe ==
  /\ Lane = "guest-auth"
  /\ \E req \in GuestReadCandidates :
       LET tok == req[1]
           mem == req[2]
           reqS == req[3]
           gen == req[4]
           admitted == ServerAcceptsGuestCred(tok, mem, reqS, gen, TRUE)
           oracleOk == OracleGuestAuthorized(tok, mem, reqS, gen, TRUE)
       IN /\ admitted
          /\ ~oracleOk
          /\ guestAuthViolated' = TRUE
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, guestDisk, pendingRevocations, inflightJoin,
               guestIdReuseViolated, signInMethod
             >>

GuestAttemptHostAction(d) ==
  /\ Lane = "guest-auth"
  /\ guestDisk[d].activeGuest # NONE
  /\ LET g == guestDisk[d].activeGuest
         s == guestDisk[d].cred.session
     IN /\ s \in Sessions
        /\ srv[s].exists /\ ~srv[s].ended
        /\ CanInvokeHostAction(g, s)
        /\ guestAuthViolated' = TRUE
        /\ UNCHANGED <<
             scenario, srv, members, drops, opLog, opReceipts,
             auth, disk, inflight, delayedHead, endingResumable, uploads,
             healed, pullFailArmed,
             submitted, dismissed, supersededBy, submittedGen,
             highConfirmed, casViolated, removedEver, removedAtRev,
             badGenAdmitted,
             guestCreds, revokedHashes, guestDisk, pendingRevocations, inflightJoin,
             guestIdReuseViolated, signInMethod
           >>

GuestHostRemoveMember ==
  /\ ((Lane = "guest-auth" /\ scenario = 2) \/ (Lane = "guest-identity" /\ scenario = 1))
  /\ removedEver[PrimarySession] = {}
  /\ srv[PrimarySession].exists /\ ~srv[PrimarySession].ended
  /\ CanInvokeHostAction(srv[PrimarySession].host, PrimarySession)
  /\ members[PrimarySession][Guest1].status = "active"
  /\ guestCreds[Guest1].present /\ ~guestCreds[Guest1].revoked
  /\ members' = [members EXCEPT ![PrimarySession][Guest1].status = "removed"]
  /\ guestCreds' = [guestCreds EXCEPT ![Guest1].revoked = TRUE, ![Guest1].revokedReason = "removed"]
  /\ revokedHashes' = revokedHashes \cup {guestCreds[Guest1].tokenHash}
  /\ srv' = [srv EXCEPT
       ![PrimarySession].invite = Inv2,
       ![PrimarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @
     ]
  /\ removedEver' = [removedEver EXCEPT ![PrimarySession] = @ \cup {Guest1}]
  /\ removedAtRev' = [removedAtRev EXCEPT ![PrimarySession][Guest1] = srv[PrimarySession].rev]
  /\ delayedHead' = [d \in Devices |->
       IF disk[d].owner = Guest1 /\ disk[d].session = PrimarySession
         THEN [
           pending |-> TRUE, owner |-> Guest1, session |-> PrimarySession,
           rev |-> srv[PrimarySession].rev, ended |-> FALSE,
           memberStatus |-> "removed", gen |-> members[PrimarySession][Guest1].gen
         ]
         ELSE delayedHead[d]]
  /\ UNCHANGED <<
       scenario, drops, opLog, opReceipts, auth, disk, inflight, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, badGenAdmitted,
       guestDisk, pendingRevocations, inflightJoin,
       guestAuthViolated, guestIdReuseViolated, signInMethod
     >>

GuestVoluntaryLeave(d) ==
  /\ Lane = "guest-auth"
  /\ scenario = 2
  /\ d = Device2
  /\ auth[d].online
  /\ auth[d].user = NONE
  /\ guestDisk[d].activeGuest = Guest1
  /\ guestDisk[d].cred.present
  /\ members[PrimarySession][Guest1].status = "active"
  /\ guestCreds[Guest1].present /\ ~guestCreds[Guest1].revoked
  /\ members' = [members EXCEPT ![PrimarySession][Guest1].status = "left"]
  /\ guestCreds' = [guestCreds EXCEPT ![Guest1].revoked = TRUE, ![Guest1].revokedReason = "left"]
  /\ revokedHashes' = revokedHashes \cup {guestCreds[Guest1].tokenHash}
  /\ srv' = [srv EXCEPT ![PrimarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @]
  /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, Guest1, PrimarySession, "left", FALSE)]
  /\ guestDisk' = [guestDisk EXCEPT ![d] = ClearGuestActive(@, Guest1)]
  /\ UNCHANGED <<
       scenario, drops, opLog, opReceipts, auth, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       pendingRevocations, inflightJoin,
       guestAuthViolated, guestIdReuseViolated, signInMethod
     >>

GuestRejoinFresh(d) ==
  /\ Lane = "guest-auth"
  /\ scenario = 2
  /\ d = Device2
  /\ auth[d].online
  /\ auth[d].user = NONE
  /\ guestDisk[d].activeGuest = NONE
  /\ disk[d].session = NONE
  /\ inflight[d].kind = "none"
  /\ members[PrimarySession][Guest1].status \in {"left", "removed"}
  /\ ~guestCreds[Guest3].present
  /\ srv[PrimarySession].exists /\ ~srv[PrimarySession].ended
  /\ \E cand \in {<<Guest1, "tok1">>, <<Guest3, "tok3">>} :
       LET newId == cand[1]
           newTok == cand[2]
           badReuse ==
             \/ guestCreds[newId].present
             \/ TokenHash(newTok) \in revokedHashes
             \/ (\E g \in GuestIds : guestCreds[g].present /\ guestCreds[g].tokenHash = TokenHash(newTok))
             \/ (\E s \in Sessions : members[s][newId].status # "absent")
       IN /\ CanAdmitFreshGuest(newId, newTok)
          /\ guestIdReuseViolated' = (guestIdReuseViolated \/ badReuse)
          /\ guestCreds' = [guestCreds EXCEPT ![newId] = [
               present |-> TRUE, guestId |-> newId, session |-> PrimarySession,
               gen |-> 1, tokenHash |-> TokenHash(newTok), joinOpId |-> "jop3",
               replacedGuest |-> NONE, revoked |-> FALSE, revokedReason |-> "none",
               preRevoked |-> FALSE
             ]]
          /\ members' = [members EXCEPT ![PrimarySession][newId] = [
               role |-> "member", status |-> "active", gen |-> 1
             ]]
          /\ srv' = [srv EXCEPT ![PrimarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @]
          /\ LET nextDisk == InstallSnapshotState(disk[d], newId, PrimarySession, srv[PrimarySession].rev, 1, drops[PrimarySession])
             IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
                /\ highConfirmed' = [highConfirmed EXCEPT ![d][newId][PrimarySession] = Max2(@, nextDisk.confirmedRev)]
          /\ guestDisk' = [guestDisk EXCEPT ![d] = [
               @ EXCEPT
                 !.activeGuest = newId,
                 !.cred = [
                   present |-> TRUE, guestId |-> newId, session |-> PrimarySession,
                   gen |-> 1, token |-> newTok, joinOpId |-> "jop3"
                 ],
                 !.guestOwners = @ \cup {newId},
                 !.mappedOwners = @ \cup {newId}
             ]]
          /\ UNCHANGED <<
               scenario, drops, opLog, opReceipts, auth, inflight, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, signInMethod
             >>

SourceEndedNeedsFinalSync(d) ==
  /\ srv[PrimarySession].ended
  /\ ~srv[PrimarySession].retentionExpired
  /\ members[PrimarySession][Guest1].status = "active"
  /\ ~guestCreds[Guest1].revoked
  /\ disk[d].confirmedRev < srv[PrimarySession].rev

GuestAtomicSwitch(d) ==
  /\ Lane = "guest-auth"
  /\ scenario \in {3, 4, 5}
  /\ d = Device2
  /\ auth[d].online
  /\ auth[d].user = NONE
  /\ guestDisk[d].activeGuest = Guest1
  /\ guestDisk[d].cred.present
  /\ ~endingResumable[d].active
  /\ ~disk[d].endedKnown
  /\ ~guestDisk[d].switchSourceEnded
  /\ ~guestCreds[Guest2].present
  /\ srv[SecondarySession].exists /\ ~srv[SecondarySession].ended
  /\ ServerAcceptsGuestCred(guestDisk[d].cred.token, Guest1, PrimarySession, 1, TRUE)
  /\ IF SourceEndedNeedsFinalSync(d) THEN
       /\ endingResumable' = [endingResumable EXCEPT ![d] = [
            active |-> TRUE, user |-> Guest1, session |-> PrimarySession,
            targetRev |-> srv[PrimarySession].rev
          ]]
       /\ guestDisk' = [guestDisk EXCEPT ![d].switchSourceEnded = TRUE]
       /\ UNCHANGED <<
            scenario, srv, members, drops, opLog, opReceipts, auth, disk, inflight, delayedHead, uploads,
            healed, pullFailArmed,
            submitted, dismissed, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            guestCreds, revokedHashes, pendingRevocations, inflightJoin,
            guestAuthViolated, guestIdReuseViolated, signInMethod
          >>
     ELSE IF srv[SecondarySession].inviteValid THEN
       /\ CanAdmitFreshGuest(Guest2, "tok2")
       /\ members' = [members EXCEPT
            ![PrimarySession][Guest1].status = IF @ = "active" THEN "left" ELSE @,
            ![SecondarySession][Guest2] = [role |-> "member", status |-> "active", gen |-> 1]
          ]
       /\ guestCreds' = [guestCreds EXCEPT
            ![Guest1].revoked = TRUE,
            ![Guest1].revokedReason = IF members[PrimarySession][Guest1].status = "removed" THEN "removed" ELSE "switched",
            ![Guest2] = [
              present |-> TRUE, guestId |-> Guest2, session |-> SecondarySession,
              gen |-> 1, tokenHash |-> TokenHash("tok2"), joinOpId |-> "jop2",
              replacedGuest |-> Guest1, revoked |-> FALSE, revokedReason |-> "none",
              preRevoked |-> FALSE
            ]
          ]
       /\ revokedHashes' = revokedHashes \cup {guestCreds[Guest1].tokenHash}
       /\ srv' = [srv EXCEPT
            ![PrimarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @,
            ![SecondarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @
          ]
       /\ LET nextDisk == InstallSnapshotState(disk[d], Guest2, SecondarySession, srv[SecondarySession].rev, 1, drops[SecondarySession])
          IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
             /\ highConfirmed' = [highConfirmed EXCEPT ![d][Guest2][SecondarySession] = Max2(@, nextDisk.confirmedRev)]
       /\ guestDisk' = [guestDisk EXCEPT ![d] = [
            @ EXCEPT
              !.activeGuest = Guest2,
              !.cred = [
                present |-> TRUE, guestId |-> Guest2, session |-> SecondarySession,
                gen |-> 1, token |-> "tok2", joinOpId |-> "jop2"
              ],
              !.guestOwners = @ \cup {Guest1, Guest2},
              !.mappedOwners = @ \cup {Guest1, Guest2}
          ]]
       /\ UNCHANGED <<
            scenario, drops, opLog, opReceipts, auth, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, dismissed, supersededBy, submittedGen,
            casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            pendingRevocations, inflightJoin,
            guestAuthViolated, guestIdReuseViolated, signInMethod
          >>
     ELSE
       /\ srv[SecondarySession].memberRev = 0
       /\ srv' = [srv EXCEPT ![SecondarySession].memberRev = 1]
       /\ UNCHANGED <<
            scenario, members, drops, opLog, opReceipts, auth, disk, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, dismissed, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            guestVars
          >>

GuestJoinAfterEndedSwitch(d) ==
  /\ Lane = "guest-auth"
  /\ scenario = 5
  /\ d = Device2
  /\ auth[d].online
  /\ auth[d].user = NONE
  /\ guestDisk[d].switchSourceEnded
  /\ guestDisk[d].activeGuest = NONE
  /\ ~guestDisk[d].cred.present
  /\ disk[d].session = NONE
  /\ inflight[d].kind = "none"
  /\ ~endingResumable[d].active
  /\ ~guestCreds[Guest2].present
  /\ srv[SecondarySession].exists /\ ~srv[SecondarySession].ended /\ srv[SecondarySession].inviteValid
  /\ \E a \in disk[d].archives :
       a.owner = Guest1 /\ a.session = PrimarySession /\
       a.reason = "ended" /\ a.finalSynced /\ a.rev >= srv[PrimarySession].rev
  /\ CanAdmitFreshGuest(Guest2, "tok2")
  /\ members' = [members EXCEPT
       ![SecondarySession][Guest2] = [role |-> "member", status |-> "active", gen |-> 1]
     ]
  /\ guestCreds' = [guestCreds EXCEPT
       ![Guest2] = [
         present |-> TRUE, guestId |-> Guest2, session |-> SecondarySession,
         gen |-> 1, tokenHash |-> TokenHash("tok2"), joinOpId |-> "jop2",
         replacedGuest |-> NONE, revoked |-> FALSE, revokedReason |-> "none",
         preRevoked |-> FALSE
       ]
     ]
  /\ srv' = [srv EXCEPT ![SecondarySession].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @]
  /\ LET nextDisk == InstallSnapshotState(disk[d], Guest2, SecondarySession, srv[SecondarySession].rev, 1, drops[SecondarySession])
     IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
        /\ highConfirmed' = [highConfirmed EXCEPT ![d][Guest2][SecondarySession] = Max2(@, nextDisk.confirmedRev)]
  /\ guestDisk' = [guestDisk EXCEPT ![d] = [
       @ EXCEPT
         !.activeGuest = Guest2,
         !.cred = [
           present |-> TRUE, guestId |-> Guest2, session |-> SecondarySession,
           gen |-> 1, token |-> "tok2", joinOpId |-> "jop2"
         ],
         !.guestOwners = @ \cup {Guest2},
         !.mappedOwners = @ \cup {Guest2}
     ]]
  /\ UNCHANGED <<
       scenario, drops, opLog, opReceipts, auth, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       revokedHashes, pendingRevocations, inflightJoin,
       guestAuthViolated, guestIdReuseViolated, signInMethod
     >>

GuestGoOffline(d) ==
  /\ ((Lane = "guest-auth" /\ scenario = 1) \/ (Lane = "guest-identity" /\ scenario \in {1, 2}))
  /\ ~healed
  /\ d = Device2
  /\ auth[d].online
  /\ auth' = [auth EXCEPT ![d].online = FALSE]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       disk, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

DisplaceGuestOnSignIn(d, newUser, method) ==
  LET cur == disk[d]
      gd == guestDisk[d]
      hasActive == gd.activeGuest # NONE /\ gd.cred.present
      hasPrep == gd.preparedJoin.present
      nextDisk ==
        IF cur.owner \in GuestIds /\ cur.session # NONE
          THEN FinalizeState(cur, cur.owner, cur.session, "signed-out", FALSE)
          ELSE cur
      activeRev ==
        IF hasActive THEN {[
          guestId |-> gd.cred.guestId,
          session |-> gd.cred.session,
          gen |-> gd.cred.gen,
          token |-> gd.cred.token,
          joinOpId |-> gd.cred.joinOpId,
          admitted |-> TRUE
        ]} ELSE {}
      prepRev ==
        IF hasPrep THEN {[
          guestId |-> gd.preparedJoin.guestId,
          session |-> gd.preparedJoin.session,
          gen |-> 1,
          token |-> gd.preparedJoin.token,
          joinOpId |-> gd.preparedJoin.joinOpId,
          admitted |-> FALSE
        ]} ELSE {}
      addedOwners ==
        (IF hasActive THEN {gd.activeGuest} ELSE {})
        \cup (IF cur.owner \in GuestIds THEN {cur.owner} ELSE {})
      addedDisplaced ==
        addedOwners \cup (IF hasPrep THEN {gd.preparedJoin.guestId} ELSE {})
  IN /\ auth' = [auth EXCEPT ![d] = [
          user |-> newUser, verified |-> TRUE,
          online |-> @.online, epoch |-> @.epoch + 1
        ]]
     /\ disk' = [disk EXCEPT ![d] = nextDisk]
     /\ guestDisk' = [guestDisk EXCEPT ![d] = [
          @ EXCEPT
            !.activeGuest = NONE,
            !.cred = NoGuestCred,
            !.preparedJoin = NoPreparedJoin,
            !.guestOwners = @ \cup addedOwners,
            !.mappedOwners = @ \cup addedOwners,
            !.displacedGuests = @ \cup addedDisplaced
        ]]
     /\ pendingRevocations' = [pendingRevocations EXCEPT ![d] = @ \cup activeRev \cup prepRev]
     /\ endingResumable' = [endingResumable EXCEPT ![d] =
          IF @.active /\ @.user \in GuestIds THEN NoEnding ELSE @]
     /\ signInMethod' = method
     /\ UNCHANGED <<
          scenario, srv, members, drops, opLog, opReceipts,
          inflight, delayedHead, uploads,
          healed, pullFailArmed,
          submitted, dismissed, supersededBy, submittedGen,
          highConfirmed, casViolated, removedEver, removedAtRev,
          badGenAdmitted,
          guestCreds, revokedHashes, inflightJoin,
          guestAuthViolated, guestIdReuseViolated
        >>

AccountSignInInteractive(d) ==
  /\ Lane = "guest-identity"
  /\ d = Device2
  /\ auth[d].user = NONE
  /\ auth[d].epoch < 2
  /\ DisplaceGuestOnSignIn(d, HostUser, "interactive")

AccountSignInViaRestore(d) ==
  /\ Lane = "guest-identity"
  /\ d = Device2
  /\ auth[d].user = NONE
  /\ auth[d].epoch < 2
  /\ DisplaceGuestOnSignIn(d, HostUser, "restore")

AccountSignOut(d) ==
  /\ Lane = "guest-identity"
  /\ (scenario = 3 \/ (scenario = 1 /\ disk[d].recovery # {} /\ dismissed.pending = {}))
  /\ ~healed
  /\ d = Device2
  /\ auth[d].user = HostUser
  /\ auth[d].epoch < 3
  /\ pendingRevocations[d] = {}
  /\ auth' = [auth EXCEPT ![d] = [
       user |-> NONE, verified |-> FALSE, online |-> @.online, epoch |-> @.epoch + 1
     ]]
  /\ disk' = [disk EXCEPT ![d] =
       IF @.owner = HostUser /\ @.session # NONE
         THEN FinalizeState(@, HostUser, @.session, "signed-out", FALSE)
         ELSE @]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

ServerCommitGuestJoin(d) ==
  /\ Lane = "guest-identity"
  /\ scenario = 2
  /\ inflightJoin[d].pending
  /\ ~inflightJoin[d].committed
  /\ LET req == inflightJoin[d]
         byOp == {g \in GuestIds : guestCreds[g].present /\ guestCreds[g].joinOpId = req.joinOpId}
     IN IF byOp # {} THEN
          LET existing == guestCreds[CHOOSE g \in byOp : TRUE]
              res ==
                IF existing.guestId # req.guestId \/ existing.tokenHash # TokenHash(req.token) \/
                   existing.session # req.session
                  THEN "invalid"
                ELSE IF existing.revoked
                  THEN IF existing.revokedReason = "removed" THEN "removed" ELSE "left"
                ELSE "ok"
          IN /\ inflightJoin' = [inflightJoin EXCEPT ![d].committed = TRUE, ![d].result = res]
             /\ UNCHANGED <<
                  scenario, srv, members, drops, opLog, opReceipts,
                  auth, disk, inflight, delayedHead, endingResumable, uploads,
                  healed, pullFailArmed,
                  submitted, dismissed, supersededBy, submittedGen,
                  highConfirmed, casViolated, removedEver, removedAtRev,
                  badGenAdmitted,
                  guestCreds, revokedHashes, guestDisk, pendingRevocations,
                  guestAuthViolated, guestIdReuseViolated, signInMethod
                >>
        ELSE IF ~CanAdmitFreshGuest(req.guestId, req.token) THEN
          /\ inflightJoin' = [inflightJoin EXCEPT ![d].committed = TRUE, ![d].result = "invalid"]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, guestDisk, pendingRevocations,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE IF srv[req.session].exists /\ ~srv[req.session].ended /\
                ~srv[req.session].retentionExpired /\ srv[req.session].inviteValid THEN
          /\ guestCreds' = [guestCreds EXCEPT ![req.guestId] = [
               present |-> TRUE, guestId |-> req.guestId, session |-> req.session,
               gen |-> 1, tokenHash |-> TokenHash(req.token), joinOpId |-> req.joinOpId,
               replacedGuest |-> NONE, revoked |-> FALSE, revokedReason |-> "none",
               preRevoked |-> FALSE
             ]]
          /\ members' = [members EXCEPT ![req.session][req.guestId] = [
               role |-> "member", status |-> "active", gen |-> 1
             ]]
          /\ srv' = [srv EXCEPT ![req.session].memberRev = IF @ < MaxRev THEN @ + 1 ELSE @]
          /\ inflightJoin' = [inflightJoin EXCEPT ![d].committed = TRUE, ![d].result = "ok"]
          /\ UNCHANGED <<
               scenario, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               revokedHashes, guestDisk, pendingRevocations,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE
          /\ inflightJoin' = [inflightJoin EXCEPT ![d].committed = TRUE, ![d].result = "not-found"]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, guestDisk, pendingRevocations,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>

CompleteGuestJoin(d) ==
  /\ Lane = "guest-identity"
  /\ scenario = 2
  /\ inflightJoin[d].pending
  /\ inflightJoin[d].committed
  /\ LET req == inflightJoin[d] IN
     IF req.responseLost \/ auth[d].user # NONE \/ ~guestDisk[d].preparedJoin.present \/
        guestDisk[d].preparedJoin.joinOpId # req.joinOpId THEN
       /\ inflightJoin' = [inflightJoin EXCEPT ![d] = NoInflightJoin]
       /\ UNCHANGED <<
            scenario, srv, members, drops, opLog, opReceipts,
            auth, disk, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, dismissed, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            guestCreds, revokedHashes, guestDisk, pendingRevocations,
            guestAuthViolated, guestIdReuseViolated, signInMethod
          >>
     ELSE IF req.result = "ok" THEN
       LET nextDisk == InstallSnapshotState(disk[d], req.guestId, req.session, srv[req.session].rev, 1, drops[req.session])
       IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
          /\ highConfirmed' = [highConfirmed EXCEPT ![d][req.guestId][req.session] = Max2(@, nextDisk.confirmedRev)]
          /\ guestDisk' = [guestDisk EXCEPT ![d] = [
               @ EXCEPT
                 !.activeGuest = req.guestId,
                 !.cred = [
                   present |-> TRUE, guestId |-> req.guestId, session |-> req.session,
                   gen |-> 1, token |-> req.token, joinOpId |-> req.joinOpId
                 ],
                 !.preparedJoin = NoPreparedJoin,
                 !.guestOwners = @ \cup {req.guestId},
                 !.mappedOwners = @ \cup {req.guestId}
             ]]
          /\ inflightJoin' = [inflightJoin EXCEPT ![d] = NoInflightJoin]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
     ELSE
       /\ guestDisk' = [guestDisk EXCEPT ![d].preparedJoin = NoPreparedJoin]
       /\ inflightJoin' = [inflightJoin EXCEPT ![d] = NoInflightJoin]
       /\ UNCHANGED <<
            scenario, srv, members, drops, opLog, opReceipts,
            auth, disk, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, dismissed, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted,
            guestCreds, revokedHashes, pendingRevocations,
            guestAuthViolated, guestIdReuseViolated, signInMethod
          >>

GuestJoinCrash(d) ==
  /\ Lane = "guest-identity"
  /\ scenario = 2
  /\ ~healed
  /\ d = Device2
  /\ auth[d].user = NONE
  /\ guestDisk[d].activeGuest = NONE
  /\ guestDisk[d].preparedJoin.present
  /\ inflightJoin[d].pending
  /\ ~inflightJoin[d].responseLost
  /\ inflightJoin' = [inflightJoin EXCEPT ![d] =
       IF @.committed THEN NoInflightJoin ELSE [@ EXCEPT !.responseLost = TRUE]]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       auth, disk, inflight, delayedHead, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestCreds, revokedHashes, guestDisk, pendingRevocations,
       guestAuthViolated, guestIdReuseViolated, signInMethod
     >>

BootReconcilePreparedJoin(d) ==
  /\ Lane = "guest-identity"
  /\ scenario = 2
  /\ d = Device2
  /\ auth[d].online
  /\ auth[d].user = NONE
  /\ guestDisk[d].activeGuest = NONE
  /\ ~guestDisk[d].cred.present
  /\ guestDisk[d].preparedJoin.present
  /\ (~inflightJoin[d].pending \/ inflightJoin[d].responseLost)
  /\ LET prep == guestDisk[d].preparedJoin
         g == prep.guestId
         s == prep.session
         c == guestCreds[g]
         mem == members[s][g]
         admitted == ServerAcceptsGuestCred(prep.token, g, s, 1, TRUE)
         badAuth == ~OracleGuestAuthorized(prep.token, g, s, 1, TRUE)
     IN IF srv[s].retentionExpired \/ (c.present /\ c.revoked) \/ mem.status \in {"left", "removed"} THEN
          /\ guestDisk' = [guestDisk EXCEPT
               ![d].preparedJoin = NoPreparedJoin,
               ![d].joinRecovery = "cancelled"
             ]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted,
               guestCreds, revokedHashes, pendingRevocations, inflightJoin,
               guestAuthViolated, guestIdReuseViolated, signInMethod
             >>
        ELSE IF admitted THEN
          IF srv[s].ended THEN
            /\ disk' = [disk EXCEPT ![d] =
                 LET synced == InstallSnapshotState(@, g, s, srv[s].rev, 1, drops[s])
                 IN FinalizeState(synced, g, s, "ended", TRUE)]
            /\ highConfirmed' = [highConfirmed EXCEPT ![d][g][s] = Max2(@, srv[s].rev)]
            /\ guestDisk' = [guestDisk EXCEPT ![d] = [
                 @ EXCEPT
                   !.preparedJoin = NoPreparedJoin,
                   !.guestOwners = @ \cup {g},
                   !.mappedOwners = @ \cup {g},
                   !.joinRecovery = "recovered"
               ]]
            /\ guestAuthViolated' = (guestAuthViolated \/ badAuth)
            /\ UNCHANGED <<
                 scenario, srv, members, drops, opLog, opReceipts,
                 auth, inflight, delayedHead, endingResumable, uploads,
                 healed, pullFailArmed,
                 submitted, dismissed, supersededBy, submittedGen,
                 casViolated, removedEver, removedAtRev,
                 badGenAdmitted,
                 guestCreds, revokedHashes, pendingRevocations, inflightJoin,
                 guestIdReuseViolated, signInMethod
               >>
          ELSE
            LET nextDisk == InstallSnapshotState(disk[d], g, s, srv[s].rev, 1, drops[s])
            IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
               /\ highConfirmed' = [highConfirmed EXCEPT ![d][g][s] = Max2(@, nextDisk.confirmedRev)]
               /\ guestDisk' = [guestDisk EXCEPT ![d] = [
                    @ EXCEPT
                      !.activeGuest = g,
                      !.cred = [
                        present |-> TRUE, guestId |-> g, session |-> s,
                        gen |-> 1, token |-> prep.token, joinOpId |-> prep.joinOpId
                      ],
                      !.preparedJoin = NoPreparedJoin,
                      !.guestOwners = @ \cup {g},
                      !.mappedOwners = @ \cup {g},
                      !.joinRecovery = "recovered"
                  ]]
               /\ guestAuthViolated' = (guestAuthViolated \/ badAuth)
               /\ UNCHANGED <<
                    scenario, srv, members, drops, opLog, opReceipts,
                    auth, inflight, delayedHead, endingResumable, uploads,
                    healed, pullFailArmed,
                    submitted, dismissed, supersededBy, submittedGen,
                    casViolated, removedEver, removedAtRev,
                    badGenAdmitted,
                    guestCreds, revokedHashes, pendingRevocations, inflightJoin,
                    guestIdReuseViolated, signInMethod
                  >>
        ELSE
          LET prepRev == [
                guestId |-> prep.guestId,
                session |-> prep.session,
                gen |-> 1,
                token |-> prep.token,
                joinOpId |-> prep.joinOpId,
                admitted |-> FALSE
              ]
          IN /\ guestDisk' = [guestDisk EXCEPT
                  ![d].preparedJoin = NoPreparedJoin,
                  ![d].joinRecovery = "cancelled"
                ]
             /\ pendingRevocations' = [pendingRevocations EXCEPT ![d] = @ \cup {prepRev}]
             /\ UNCHANGED <<
                  scenario, srv, members, drops, opLog, opReceipts,
                  auth, disk, inflight, delayedHead, endingResumable, uploads,
                  healed, pullFailArmed,
                  submitted, dismissed, supersededBy, submittedGen,
                  highConfirmed, casViolated, removedEver, removedAtRev,
                  badGenAdmitted,
                  guestCreds, revokedHashes, inflightJoin,
                  guestAuthViolated, guestIdReuseViolated, signInMethod
                >>

RevocationSettled(pr, res) ==
  \/ res \in {"ok", "left", "removed", "not-found", "ended", "expired"}
  \/ (pr.admitted /\ res = "unauthenticated")

DrainPendingRevocation(d) ==
  /\ IsGuestLane
  /\ auth[d].online
  /\ pendingRevocations[d] # {}
  /\ \E pr \in pendingRevocations[d] :
       LET g == pr.guestId
           s == pr.session
           c == guestCreds[g]
           mem == members[s][g]
       IN IF c.present THEN
            LET res ==
                  IF mem.status = "removed" \/ c.revokedReason = "removed" THEN "removed"
                  ELSE IF c.revoked THEN IF mem.status = "absent" THEN "left" ELSE "ok"
                  ELSE "ok"
                nextCred ==
                  IF mem.status = "removed" \/ c.revokedReason = "removed"
                    THEN [c EXCEPT !.revoked = TRUE, !.revokedReason = "removed"]
                  ELSE IF ~c.revoked
                    THEN [c EXCEPT !.revoked = TRUE, !.revokedReason = "left"]
                  ELSE c
                nextStatus ==
                  IF mem.status = "active" THEN "left" ELSE mem.status
            IN /\ guestCreds' = [guestCreds EXCEPT ![g] = nextCred]
               /\ revokedHashes' = revokedHashes \cup {c.tokenHash}
               /\ members' = [members EXCEPT ![s][g].status = nextStatus]
               /\ pendingRevocations' = [pendingRevocations EXCEPT ![d] =
                    IF RevocationSettled(pr, res) THEN @ \ {pr} ELSE @]
               /\ UNCHANGED <<
                    scenario, srv, drops, opLog, opReceipts,
                    auth, disk, inflight, delayedHead, endingResumable, uploads,
                    healed, pullFailArmed,
                    submitted, dismissed, supersededBy, submittedGen,
                    highConfirmed, casViolated, removedEver, removedAtRev,
                    badGenAdmitted,
                    guestDisk, inflightJoin,
                    guestAuthViolated, guestIdReuseViolated, signInMethod
                  >>
          ELSE IF ~pr.admitted /\ pr.joinOpId # NONE THEN
            IF ~srv[s].exists \/ srv[s].retentionExpired THEN
              /\ pendingRevocations' = [pendingRevocations EXCEPT ![d] =
                   IF RevocationSettled(pr, "not-found") THEN @ \ {pr} ELSE @]
              /\ UNCHANGED <<
                   scenario, srv, members, drops, opLog, opReceipts,
                   auth, disk, inflight, delayedHead, endingResumable, uploads,
                   healed, pullFailArmed,
                   submitted, dismissed, supersededBy, submittedGen,
                   highConfirmed, casViolated, removedEver, removedAtRev,
                   badGenAdmitted,
                   guestCreds, revokedHashes, guestDisk, inflightJoin,
                   guestAuthViolated, guestIdReuseViolated, signInMethod
                 >>
            ELSE IF srv[s].ended THEN
              /\ pendingRevocations' = [pendingRevocations EXCEPT ![d] =
                   IF RevocationSettled(pr, "ended") THEN @ \ {pr} ELSE @]
              /\ UNCHANGED <<
                   scenario, srv, members, drops, opLog, opReceipts,
                   auth, disk, inflight, delayedHead, endingResumable, uploads,
                   healed, pullFailArmed,
                   submitted, dismissed, supersededBy, submittedGen,
                   highConfirmed, casViolated, removedEver, removedAtRev,
                   badGenAdmitted,
                   guestCreds, revokedHashes, guestDisk, inflightJoin,
                   guestAuthViolated, guestIdReuseViolated, signInMethod
                 >>
            ELSE
              /\ guestCreds' = [guestCreds EXCEPT ![g] = [
                   present |-> TRUE, guestId |-> g, session |-> s,
                   gen |-> 1, tokenHash |-> TokenHash(pr.token), joinOpId |-> pr.joinOpId,
                   replacedGuest |-> NONE, revoked |-> TRUE, revokedReason |-> "left",
                   preRevoked |-> TRUE
                 ]]
              /\ revokedHashes' = revokedHashes \cup {TokenHash(pr.token)}
              /\ pendingRevocations' = [pendingRevocations EXCEPT ![d] =
                   IF RevocationSettled(pr, "left") THEN @ \ {pr} ELSE @]
              /\ UNCHANGED <<
                   scenario, srv, members, drops, opLog, opReceipts,
                   auth, disk, inflight, delayedHead, endingResumable, uploads,
                   healed, pullFailArmed,
                   submitted, dismissed, supersededBy, submittedGen,
                   highConfirmed, casViolated, removedEver, removedAtRev,
                   badGenAdmitted,
                   guestDisk, inflightJoin,
                   guestAuthViolated, guestIdReuseViolated, signInMethod
                 >>
          ELSE
            /\ pendingRevocations' = [pendingRevocations EXCEPT ![d] =
                 IF RevocationSettled(pr, "unauthenticated") THEN @ \ {pr} ELSE @]
            /\ UNCHANGED <<
                 scenario, srv, members, drops, opLog, opReceipts,
                 auth, disk, inflight, delayedHead, endingResumable, uploads,
                 healed, pullFailArmed,
                 submitted, dismissed, supersededBy, submittedGen,
                 highConfirmed, casViolated, removedEver, removedAtRev,
                 badGenAdmitted,
                 guestCreds, revokedHashes, guestDisk, inflightJoin,
                 guestAuthViolated, guestIdReuseViolated, signInMethod
               >>

-----------------------------------------------------------------------------
(* Monotonic network Heal and explicit terminal quiescence *)

Heal ==
  /\ ~healed
  /\ healed' = TRUE
  /\ pullFailArmed' = FALSE
  /\ auth' = [d \in Devices |-> [auth[d] EXCEPT !.online = TRUE]]
  /\ UNCHANGED <<
       scenario, srv, members, drops, opLog, opReceipts,
       disk, inflight, delayedHead, endingResumable, uploads,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, removedEver, removedAtRev,
       badGenAdmitted,
       guestVars
     >>

DeviceConverged(d) ==
  /\ inflight[d].kind = "none"
  /\ ~delayedHead[d].pending
  /\ ~endingResumable[d].active
  /\ (IF IsGuestLane THEN
       /\ pendingRevocations[d] = {}
       /\ ~inflightJoin[d].pending
       /\ ~guestDisk[d].preparedJoin.present
       /\ (guestDisk[d].switchSourceEnded =>
            guestDisk[d].activeGuest = Guest2 /\ disk[d].session = SecondarySession)
      ELSE TRUE)
  /\ IF auth[d].user # NONE /\ auth[d].verified THEN
       LET u == auth[d].user
           liveSessions == {
             s \in Sessions :
               srv[s].exists /\ ~srv[s].ended /\ ~srv[s].retentionExpired /\
               members[s][u].status = "active"
           }
       IN IF liveSessions # {} THEN
            LET s == CHOOSE x \in liveSessions : TRUE
            IN /\ disk[d].owner = u
               /\ disk[d].session = s
               /\ disk[d].membershipGen = members[s][u].gen
               /\ disk[d].confirmedRev = srv[s].rev
               /\ disk[d].confirmedDrops = drops[s]
               /\ disk[d].outbox = <<>>
          ELSE
            disk[d].session = NONE
     ELSE IF IsGuestLane /\ guestDisk[d].activeGuest # NONE THEN
       LET g == guestDisk[d].activeGuest
           s == guestDisk[d].cred.session
       IN IF s \in Sessions /\ srv[s].exists /\ ~srv[s].ended /\ ~srv[s].retentionExpired /\
             members[s][g].status = "active" /\ guestCreds[g].present /\ ~guestCreds[g].revoked
          THEN
            /\ disk[d].owner = g
            /\ disk[d].session = s
            /\ disk[d].membershipGen = members[s][g].gen
            /\ disk[d].confirmedRev = srv[s].rev
            /\ disk[d].confirmedDrops = drops[s]
            /\ disk[d].outbox = <<>>
          ELSE
            disk[d].session = NONE /\ guestDisk[d].activeGuest = NONE
     ELSE IF IsGuestLane THEN
       disk[d].session = NONE
     ELSE TRUE

Converged == \A d \in Devices : DeviceConverged(d)

Stable ==
  /\ healed
  /\ ~pullFailArmed
  /\ \A d \in Devices : auth[d].online

Quiesce ==
  /\ Stable
  /\ Converged
  /\ UNCHANGED vars

GuestIdleStutter ==
  /\ IsGuestLane
  /\ Stable
  /\ ~Converged
  /\ UNCHANGED vars

-----------------------------------------------------------------------------
(* Next-state relation and fairness *)

Next ==
  \/ Heal
  \/ Quiesce
  \/ GuestIdleStutter
  \/ AtomicSwitchSession
  \/ HostRemoveMember
  \/ MemberLeaveAndRejoin
  \/ SwitchAccountOnDevice1
  \/ UpdateRecovery
  \/ HostEndSession
  \/ ExpireRetention
  \/ GuestReadProbe
  \/ GuestHostRemoveMember
  \/ \E d \in Devices :
       \/ SubmitProtocolOp(d)
       \/ SubmitRebaseOp(d)
       \/ SubmitAccountSwitchOp(d)
       \/ SubmitEndingOp(d)
       \/ SubmitGuestAuthOp(d)
       \/ SubmitGuestIdentityOp(d)
       \/ SendOutboxOp(d)
       \/ QuarantineStaleOutbox(d)
       \/ ServerCommitApply(d)
       \/ DeliverApplyAck(d)
       \/ DeliverHead(d)
       \/ PullNextOp(d)
       \/ CompleteSnapshot(d)
       \/ AdoptServerSession(d)
       \/ FinishEnded(d)
       \/ LoseAck(d)
       \/ DropDelayedHead(d)
       \/ ResolveConflictReapply(d)
       \/ ResolveConflictKeepLatest(d)
       \/ CaptureRecovery(d)
       \/ FailFinalPull(d)
       \/ CrashDevice(d)
       \/ SoloArchiveUpload(d)
       \/ GuestAttemptHostAction(d)
       \/ GuestVoluntaryLeave(d)
       \/ GuestRejoinFresh(d)
       \/ GuestAtomicSwitch(d)
       \/ GuestJoinAfterEndedSwitch(d)
       \/ GuestGoOffline(d)
       \/ AccountSignInInteractive(d)
       \/ AccountSignInViaRestore(d)
       \/ AccountSignOut(d)
       \/ ServerCommitGuestJoin(d)
       \/ CompleteGuestJoin(d)
       \/ GuestJoinCrash(d)
       \/ BootReconcilePreparedJoin(d)
       \/ DrainPendingRevocation(d)

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(Heal)
  /\ \A d \in Devices :
       /\ WF_vars(SendOutboxOp(d))
       /\ WF_vars(QuarantineStaleOutbox(d))
       /\ WF_vars(ServerCommitApply(d))
       /\ WF_vars(DeliverApplyAck(d))
       /\ WF_vars(DeliverHead(d))
       /\ WF_vars(PullNextOp(d))
       /\ WF_vars(CompleteSnapshot(d))
       /\ WF_vars(AdoptServerSession(d))
       /\ WF_vars(FinishEnded(d))
       /\ WF_vars(GuestAtomicSwitch(d))
       /\ WF_vars(GuestJoinAfterEndedSwitch(d))
       /\ WF_vars(ServerCommitGuestJoin(d))
       /\ WF_vars(CompleteGuestJoin(d))
       /\ WF_vars(BootReconcilePreparedJoin(d))
       /\ WF_vars(DrainPendingRevocation(d))

-----------------------------------------------------------------------------
(* 11 Safety Invariants + 3 Guest Invariants + Temporal Liveness *)

TypeOK ==
  /\ scenario \in ScenarioChoices
  /\ healed \in BOOLEAN
  /\ pullFailArmed \in BOOLEAN
  /\ casViolated \in BOOLEAN
  /\ guestAuthViolated \in BOOLEAN
  /\ guestIdReuseViolated \in BOOLEAN
  /\ signInMethod \in {"none", "interactive", "restore"}
  /\ revokedHashes \subseteq GuestTokens
  /\ \A s \in Sessions :
       /\ srv[s].exists \in BOOLEAN
       /\ srv[s].rev \in Revs
       /\ srv[s].memberRev \in Revs
       /\ srv[s].ended \in BOOLEAN
       /\ srv[s].retentionExpired \in BOOLEAN
       /\ srv[s].invite \in InviteTokens
       /\ srv[s].inviteValid \in BOOLEAN
       /\ Len(opLog[s]) = srv[s].rev
       /\ \A u \in PrincipalIds :
            /\ members[s][u].role \in MemberRoles
            /\ members[s][u].status \in MemberStatuses
            /\ members[s][u].gen \in Gens
       /\ \A dr \in Drops :
            /\ drops[s][dr].exists \in BOOLEAN
            /\ drops[s][dr].deleted \in BOOLEAN
            /\ drops[s][dr].state \in DropStates
            /\ drops[s][dr].gear \in Gear \cup {NONE}
            /\ drops[s][dr].rev \in Revs
  /\ \A g \in GuestIds :
       /\ guestCreds[g].present \in BOOLEAN
       /\ guestCreds[g].revoked \in BOOLEAN
       /\ guestCreds[g].preRevoked \in BOOLEAN
       /\ guestCreds[g].session \in Sessions \cup {NONE}
       /\ guestCreds[g].gen \in Gens
       /\ guestCreds[g].tokenHash \in GuestTokens \cup {NONE}
       /\ guestCreds[g].joinOpId \in JoinOpIds \cup {NONE}
       /\ guestCreds[g].replacedGuest \in GuestIds \cup {NONE}
  /\ \A d \in Devices :
       /\ auth[d].user \in Users \cup {NONE}
       /\ auth[d].verified \in BOOLEAN
       /\ auth[d].online \in BOOLEAN
       /\ auth[d].epoch \in AuthEpochs
       /\ disk[d].owner \in PrincipalIds \cup {NONE}
       /\ disk[d].session \in Sessions \cup {NONE}
       /\ disk[d].membershipGen \in Gens
       /\ disk[d].confirmedRev \in Revs
       /\ Len(disk[d].outbox) <= MaxOutbox
       /\ \A i, j \in 1..Len(disk[d].outbox) :
            i # j => disk[d].outbox[i].opId # disk[d].outbox[j].opId
       /\ guestDisk[d].activeGuest \in GuestIds \cup {NONE}
       /\ guestDisk[d].cred.present \in BOOLEAN
       /\ guestDisk[d].preparedJoin.present \in BOOLEAN
       /\ guestDisk[d].guestOwners \subseteq GuestIds
       /\ guestDisk[d].mappedOwners \subseteq PrincipalIds
       /\ guestDisk[d].displacedGuests \subseteq GuestIds
       /\ guestDisk[d].joinRecovery \in {"none", "recovered", "cancelled"}
       /\ guestDisk[d].switchSourceEnded \in BOOLEAN
       /\ inflightJoin[d].pending \in BOOLEAN
       /\ inflightJoin[d].committed \in BOOLEAN
       /\ inflightJoin[d].responseLost \in BOOLEAN

ConfirmedMonotonic ==
  \A d \in Devices :
    (disk[d].owner # NONE /\ disk[d].session # NONE) =>
      disk[d].confirmedRev >= highConfirmed[d][disk[d].owner][disk[d].session]

NoSilentDataLoss ==
  /\ \A e \in submitted : IntentSafe(e)
  /\ \A d \in Devices : \A r \in dismissed.recovery[d] :
       \A live \in disk[d].recovery : live.id # r.id

NoCrossAccountLeak ==
  /\ \A d \in Devices :
       /\ (VisibleSession(d) # NONE => disk[d].owner = Principal(d))
       /\ \A c \in VisibleConflicts(d) : c.owner = Principal(d)
       /\ \A r \in VisibleRecovery(d) :
            IF auth[d].user # NONE THEN r.owner = auth[d].user
            ELSE IsGuestLane /\ r.owner \in GuestIds /\
                 (r.owner = guestDisk[d].activeGuest \/ r.owner \in guestDisk[d].guestOwners)
       /\ \A a \in VisibleArchives(d) :
            IF auth[d].user # NONE THEN a.owner = auth[d].user
            ELSE IsGuestLane /\ a.owner \in GuestIds /\
                 (a.owner = guestDisk[d].activeGuest \/ a.owner \in guestDisk[d].guestOwners)
       /\ \A i \in 1..Len(disk[d].outbox) :
            \E e \in submitted :
              e.opId = disk[d].outbox[i].opId /\
              e.owner = disk[d].outbox[i].owner /\
              e.session = disk[d].outbox[i].session
       /\ \A c \in disk[d].conflicts :
            \E e \in submitted :
              e.opId = c.id /\ e.owner = c.owner /\ e.session = c.session
       /\ \A r \in RecoveryEvidence(d) :
            \E e \in submitted :
              e.opId = r.id /\ e.device = d /\ e.owner = r.owner /\ e.session = r.session
       /\ \A a \in disk[d].archives :
            members[a.session][a.owner].status # "absent" /\
            members[a.session][a.owner].gen >= 1
  /\ \A up \in uploads : up.actor \in Users /\ up.actor = up.archiveOwner

RemovedCannotWriteOrRejoin ==
  \A s \in Sessions : \A u \in removedEver[s] :
    /\ members[s][u].status = "removed"
    /\ \A oid \in OpIds :
         (opReceipts[s][oid].present /\ opReceipts[s][oid].actor = u) =>
           opReceipts[s][oid].rev <= removedAtRev[s][u]

ExactFieldCASNoStaleOverwrite == ~casViolated

SingleActivePhysicalGearDeployment ==
  \A s \in Sessions, g \in Gear :
    Cardinality({
      dr \in Drops :
        drops[s][dr].exists /\ ~drops[s][dr].deleted /\
        drops[s][dr].state = "water" /\ drops[s][dr].gear = g
    }) <= 1

OutboxGenerationFenced ==
  /\ ~badGenAdmitted
  /\ \A d \in Devices : \A i \in 1..Len(disk[d].outbox) :
       disk[d].outbox[i].gen = submittedGen[disk[d].outbox[i].opId]

AtomicSwitchNoDualMembership ==
  \A u \in PrincipalIds :
    Cardinality({
      s \in Sessions :
        srv[s].exists /\ ~srv[s].ended /\ members[s][u].status = "active"
    }) <= 1

NoIncompleteArchiveBeforeFinalSync ==
  /\ \A d \in Devices : \A a \in disk[d].archives :
       IF a.reason = "ended"
         THEN a.finalSynced /\ srv[a.session].ended /\ a.rev >= srv[a.session].rev
         ELSE ~a.finalSynced
  /\ \A d \in Devices :
       endingResumable[d].active =>
         ~\E a \in disk[d].archives :
           a.owner = endingResumable[d].user /\
           a.session = endingResumable[d].session /\
           a.reason = "ended"
  /\ (IsGuestLane =>
       \A g \in GuestIds :
         LET c == guestCreds[g] IN
         (c.present /\ c.revoked /\ c.revokedReason = "switched" /\
          srv[c.session].ended /\ ~srv[c.session].retentionExpired) =>
           \E d \in Devices : \E a \in disk[d].archives :
             a.owner = g /\ a.session = c.session /\
             a.reason = "ended" /\ a.finalSynced /\
             a.rev >= srv[c.session].rev)

NoAckFlicker ==
  \A d \in Devices, s \in Sessions, oid \in OpIds :
    LET r == opReceipts[s][oid]
    IN (r.present /\ disk[d].owner = r.actor /\ disk[d].session = s /\
        disk[d].confirmedRev < r.rev /\
        \E e \in submitted : e.opId = oid /\ e.device = d)
       => OutboxHasOp(disk[d].outbox, oid)

DeviceHoldsGuestSecret(d, g, tok) ==
  \/ (guestDisk[d].activeGuest = g /\ guestDisk[d].cred.present /\ guestDisk[d].cred.token = tok)
  \/ (guestDisk[d].preparedJoin.present /\ guestDisk[d].preparedJoin.guestId = g /\ guestDisk[d].preparedJoin.token = tok)
  \/ (\E pr \in pendingRevocations[d] : pr.guestId = g /\ pr.token = tok)

GuestTokenScopedAndRevoked ==
  IF ~IsGuestLane THEN TRUE
  ELSE
    /\ ~guestAuthViolated
    /\ ~guestIdReuseViolated
    /\ \A s \in Sessions, g \in GuestIds :
         members[s][g].role # "host"
    /\ \A s \in Sessions : \A i \in 1..Len(opLog[s]) :
         opLog[s][i].op.type = "endSession" => opLog[s][i].actor \in Users
    /\ \A g \in GuestIds :
         LET c == guestCreds[g] IN
         c.present =>
           /\ c.guestId = g
           /\ c.session \in Sessions
           /\ c.gen = 1
           /\ c.tokenHash \in GuestTokens
           /\ c.tokenHash # "tokWrong"
           /\ (c.revoked => c.tokenHash \in revokedHashes)
           /\ (c.preRevoked => c.revoked /\ members[c.session][g].status = "absent")
           /\ (~c.revoked =>
                 /\ c.tokenHash \notin revokedHashes
                 /\ ~c.preRevoked
                 /\ members[c.session][g].status = "active"
                 /\ members[c.session][g].role = "member"
                 /\ members[c.session][g].gen = c.gen)
    /\ \A g1, g2 \in GuestIds :
         (g1 # g2 /\ guestCreds[g1].present /\ guestCreds[g2].present) =>
           /\ guestCreds[g1].tokenHash # guestCreds[g2].tokenHash
           /\ guestCreds[g1].joinOpId # guestCreds[g2].joinOpId
    /\ \A s \in Sessions, g \in GuestIds :
         members[s][g].status = "active" =>
           /\ guestCreds[g].present
           /\ ~guestCreds[g].revoked
           /\ guestCreds[g].session = s
           /\ guestCreds[g].gen = members[s][g].gen
    /\ \A g \in GuestIds :
         LET c == guestCreds[g]
             isExternalFixture == (Lane = "guest-auth" /\ scenario = 2 /\ g = Guest2)
         IN (c.present /\ ~c.revoked /\ ~isExternalFixture /\
             ~srv[c.session].ended /\ ~srv[c.session].retentionExpired) =>
              \E d \in Devices : DeviceHoldsGuestSecret(d, g, c.tokenHash)

GuestNoCrossAccountLeak ==
  IF ~IsGuestLane THEN TRUE
  ELSE
    /\ \A d \in Devices :
         IF auth[d].user \in Users THEN
           /\ (VisibleSession(d) # NONE => disk[d].owner = auth[d].user /\ disk[d].owner \in Users)
           /\ \A c \in VisibleConflicts(d) : c.owner = auth[d].user /\ c.owner \in Users
           /\ \A r \in VisibleRecovery(d) : r.owner = auth[d].user /\ r.owner \in Users
           /\ \A a \in VisibleArchives(d) : a.owner = auth[d].user /\ a.owner \in Users
           /\ \A a \in UploadEligible(d) : a.owner = auth[d].user /\ a.owner \in Users
         ELSE
           /\ (VisibleSession(d) # NONE => disk[d].owner \in GuestIds /\ disk[d].owner = guestDisk[d].activeGuest)
           /\ \A c \in VisibleConflicts(d) : c.owner \in GuestIds /\ c.owner = guestDisk[d].activeGuest
           /\ \A r \in VisibleRecovery(d) :
                r.owner \in GuestIds /\
                (r.owner = guestDisk[d].activeGuest \/ r.owner \in guestDisk[d].guestOwners)
           /\ \A a \in VisibleArchives(d) :
                a.owner \in GuestIds /\
                (a.owner = guestDisk[d].activeGuest \/ a.owner \in guestDisk[d].guestOwners)
           /\ UploadEligible(d) = {}
    /\ \A up \in uploads :
         /\ up.actor \in Users
         /\ up.archiveOwner \in Users
         /\ up.actor = up.archiveOwner

GuestSwitchLineageUnique ==
  IF ~IsGuestLane THEN TRUE
  ELSE
    /\ ~guestIdReuseViolated
    /\ \A d \in Devices :
         auth[d].user \in Users =>
           /\ guestDisk[d].activeGuest = NONE
           /\ ~guestDisk[d].cred.present
           /\ ~guestDisk[d].preparedJoin.present
    /\ \A d \in Devices :
         pendingRevocations[d] # {} =>
           /\ ~(disk[d].owner \in Users /\ disk[d].session # NONE)
           /\ ~(inflight[d].kind = "snapshot" /\ inflight[d].owner \in Users)
    /\ \A d \in Devices :
         (auth[d].user \in Users /\ disk[d].owner = auth[d].user /\ disk[d].session # NONE) =>
           \A g \in guestDisk[d].displacedGuests :
             \A s \in Sessions :
               (srv[s].exists /\ ~srv[s].ended) => members[s][g].status # "active"
    /\ \A g1, g2 \in GuestIds :
         (guestCreds[g2].present /\ guestCreds[g2].replacedGuest = g1) =>
           Cardinality({
             p \in {g1, g2} :
               \E s \in Sessions :
                 srv[s].exists /\ ~srv[s].ended /\ members[s][p].status = "active"
           }) <= 1
    /\ \A g \in GuestIds :
         (guestCreds[g].present /\ guestCreds[g].revoked /\ guestCreds[g].revokedReason = "switched") =>
           \E g2 \in GuestIds :
             g2 # g /\ guestCreds[g2].present /\ guestCreds[g2].replacedGuest = g
    /\ \A g \in GuestIds :
         guestCreds[g].present => guestCreds[g].replacedGuest # g

EventualConvergence == (<>[]Stable) => <>[]Converged

=============================================================================
