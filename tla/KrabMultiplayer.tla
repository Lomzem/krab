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
  badGenAdmitted

vars == <<
  scenario, srv, members, drops, opLog, opReceipts,
  auth, disk, inflight, delayedHead, endingResumable, uploads,
  healed, pullFailArmed,
  submitted, dismissed, supersededBy, submittedGen,
  highConfirmed, casViolated, removedEver, removedAtRev,
  badGenAdmitted
>>

-----------------------------------------------------------------------------
(* Finite helper constants and domain sets *)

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
  committed |-> FALSE,
  ackKind |-> "none",
  ackRev |-> 0,
  ackFields |-> {}
]

NoDelayedHead == [
  pending |-> FALSE,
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

VisibleSession(d) ==
  IF auth[d].user # NONE /\ disk[d].owner = auth[d].user /\
     disk[d].session # NONE /\ ~disk[d].endedKnown
    THEN disk[d].session
    ELSE NONE

VisibleConflicts(d) ==
  IF auth[d].user = NONE THEN {}
  ELSE {c \in disk[d].conflicts : c.owner = auth[d].user}

VisibleRecovery(d) ==
  IF auth[d].user = NONE THEN {}
  ELSE {r \in disk[d].recovery : r.owner = auth[d].user}

VisibleArchives(d) ==
  IF auth[d].user = NONE THEN {}
  ELSE {a \in disk[d].archives : a.owner = auth[d].user}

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
  \E dm \in dismissed :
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
  \/ \E r \in disk[d].recovery :
       /\ r.owner = e.owner
       /\ r.session = e.session
       /\ r.opType = "editDrop"
       /\ r.drop = e.drop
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
  \/ \E r \in disk[d].recovery :
       /\ r.owner = e.owner
       /\ r.session = e.session
       /\ r.opType = e.opType
       /\ r.drop = e.drop
       /\ (r.id = e.opId \/ r.id = cid)

IntentSafe(e) ==
  IF ~e.recoverable THEN TRUE
  ELSE IF e.opType = "editDrop" THEN
    \A f \in e.fields : EditFieldSafe(e, f)
  ELSE
    LET cid == NextSupersededChain(e.opId) IN
    \/ \E dm \in dismissed : dm.id = e.opId \/ dm.id = cid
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
  ELSE
    [s \in Sessions |-> [
      exists |-> TRUE, host |-> HostUser, rev |-> 0, memberRev |-> 0,
      ended |-> FALSE, retentionExpired |-> FALSE,
      invite |-> Inv1, inviteValid |-> TRUE
    ]]

InitMembers ==
  IF Lane = "accounts-switch" THEN
    [s \in Sessions |-> [u \in Users |->
      IF s = PrimarySession THEN
        IF u = HostUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE IF u = MemberUser THEN [role |-> "member", status |-> "active", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
      ELSE
        IF u = ThirdUser THEN [role |-> "host", status |-> "active", gen |-> 1]
        ELSE [role |-> "none", status |-> "absent", gen |-> 0]
    ]]
  ELSE
    [s \in Sessions |-> [u \in Users |->
      IF u = HostUser THEN [role |-> "host", status |-> "active", gen |-> 1]
      ELSE IF u = MemberUser THEN [role |-> "member", status |-> "active", gen |-> 1]
      ELSE [role |-> "none", status |-> "absent", gen |-> 0]
    ]]

InitDrops(sc) ==
  [s \in Sessions |-> [dr \in Drops |->
    IF dr = PrimaryDrop
      THEN SeededDrop(InitSrvFor(sc)[s].host)
      ELSE EmptyDrop
  ]]

InitAuth ==
  IF Lane = "accounts-switch" THEN
    [d \in Devices |->
      IF d = Device1
        THEN [user |-> MemberUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
        ELSE [user |-> HostUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
    ]
  ELSE
    [d \in Devices |->
      IF d = Device1
        THEN [user |-> HostUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
        ELSE [user |-> MemberUser, verified |-> TRUE, online |-> TRUE, epoch |-> 1]
    ]

InitDisk(sc) ==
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
    archivedSessions |-> [u \in Users |-> {}]
  ]]

Init ==
  /\ scenario \in ScenarioChoices
  /\ srv = InitSrvFor(scenario)
  /\ members = InitMembers
  /\ drops = InitDrops(scenario)
  /\ opLog = [s \in Sessions |-> <<>>]
  /\ opReceipts = [s \in Sessions |-> [oid \in OpIds |-> EmptyReceipt]]
  /\ auth = InitAuth
  /\ disk = InitDisk(scenario)
  /\ inflight = [d \in Devices |-> NoInflight]
  /\ delayedHead = [d \in Devices |-> NoDelayedHead]
  /\ endingResumable = [d \in Devices |-> NoEnding]
  /\ uploads = {}
  /\ healed = FALSE
  /\ pullFailArmed = (Lane = "ending" /\ scenario = 1)
  /\ submitted = {}
  /\ dismissed = {}
  /\ supersededBy = [oid \in OpIds |-> NONE]
  /\ submittedGen = [oid \in OpIds |-> 0]
  /\ highConfirmed = [d \in Devices |-> [u \in Users |-> [s \in Sessions |-> 0]]]
  /\ casViolated = FALSE
  /\ removedEver = [s \in Sessions |-> {}]
  /\ removedAtRev = [s \in Sessions |-> [u \in Users |-> 0]]
  /\ badGenAdmitted = FALSE

-----------------------------------------------------------------------------
(* User intent submissions into durable local outbox *)

CanSubmitOn(d) ==
  /\ auth[d].user # NONE
  /\ disk[d].owner = auth[d].user
  /\ disk[d].session # NONE
  /\ ~disk[d].endedKnown
  /\ Len(disk[d].outbox) < MaxOutbox

EnqueueLocal(d, oid, op, isRec) ==
  LET u == auth[d].user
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
          removedEver, removedAtRev, badGenAdmitted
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

-----------------------------------------------------------------------------
(* Sending outbox ops, server commit, ack delivery & loss *)

SendOutboxOp(d) ==
  /\ auth[d].user # NONE
  /\ auth[d].verified
  /\ auth[d].online
  /\ inflight[d].kind = "none"
  /\ ~endingResumable[d].active
  /\ disk[d].owner = auth[d].user
  /\ disk[d].session # NONE
  /\ ~disk[d].endedKnown
  /\ LET idx == FirstUnsentIndex(disk[d].outbox, auth[d].user, disk[d].session)
     IN /\ idx > 0
        /\ LET entry == disk[d].outbox[idx]
           IN /\ entry.gen = disk[d].membershipGen
              /\ ~HasBlockedAcked(disk[d].outbox, auth[d].user, disk[d].session, entry.op)
              /\ inflight' = [inflight EXCEPT ![d] = [
                   NoInflight EXCEPT
                     !.kind = "apply",
                     !.owner = entry.owner,
                     !.session = entry.session,
                     !.gen = entry.gen,
                     !.authEpoch = auth[d].epoch,
                     !.opId = entry.opId
                 ]]
              /\ UNCHANGED <<
                   scenario, srv, members, drops, opLog, opReceipts,
                   auth, disk, delayedHead, endingResumable, uploads,
                   healed, pullFailArmed,
                   submitted, dismissed, supersededBy, submittedGen,
                   highConfirmed, casViolated, removedEver, removedAtRev,
                   badGenAdmitted
                 >>

QuarantineStaleOutbox(d) ==
  /\ auth[d].user # NONE
  /\ disk[d].owner = auth[d].user
  /\ disk[d].session # NONE
  /\ LET staleIdxs == {
           i \in 1..Len(disk[d].outbox) :
             disk[d].outbox[i].owner = auth[d].user /\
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
               keep(e) == ~(e.owner = auth[d].user /\ e.session = disk[d].session /\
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
                   badGenAdmitted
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
     IN IF ~OutboxHasOp(disk[d].outbox, oid) THEN
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE
          LET idx == CHOOSE i \in 1..Len(disk[d].outbox) : disk[d].outbox[i].opId = oid
              entry == disk[d].outbox[idx]
              op == entry.op
          IN /\ IF ~srv[s].exists \/ srv[s].retentionExpired THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "expired"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                ELSE IF mem.status = "removed" THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "removed"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                ELSE IF mem.status = "left" \/ mem.status = "absent" THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "left"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                ELSE IF req.gen # mem.gen THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "stale-membership"]
                  /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                ELSE IF rec.present THEN
                  IF rec.actor = u /\ rec.gen = req.gen /\ rec.opType = op.type /\
                     rec.drop = op.drop /\ rec.fields = op.fields /\ rec.vals = op.vals
                    THEN /\ inflight' = [inflight EXCEPT
                              ![d].committed = TRUE, ![d].ackKind = "ok", ![d].ackRev = rec.rev]
                         /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                    ELSE /\ inflight' = [inflight EXCEPT
                              ![d].committed = TRUE, ![d].ackKind = "invalid"]
                         /\ UNCHANGED <<srv, members, drops, opLog, opReceipts, delayedHead, casViolated, badGenAdmitted>>
                ELSE IF srv[s].ended THEN
                  /\ inflight' = [inflight EXCEPT ![d].committed = TRUE, ![d].ackKind = "ended", ![d].ackRev = srv[s].rev]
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
                          /\ inflight' = [inflight EXCEPT
                               ![d].committed = TRUE, ![d].ackKind = "ok", ![d].ackRev = newRev]
                          /\ delayedHead' = [dev \in Devices |->
                               IF disk[dev].session = s /\ auth[dev].user # NONE /\
                                  members[s][auth[dev].user].status = "active"
                                 THEN [
                                   pending |-> TRUE, session |-> s, rev |-> newRev,
                                   ended |-> FALSE, memberStatus |-> "active",
                                   gen |-> members[s][auth[dev].user].gen
                                 ]
                                 ELSE delayedHead[dev]]
                          /\ UNCHANGED <<members>>
                        ELSE
                          /\ casViolated' = (casViolated \/ badEdit)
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
                  highConfirmed, removedEver, removedAtRev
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
       badGenAdmitted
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
               badGenAdmitted
             >>
        ELSE IF req.ackKind \in {"removed", "left", "expired"} THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, req.owner, req.session, req.ackKind, FALSE)]
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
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
               badGenAdmitted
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
               badGenAdmitted
             >>
        ELSE IF ~OutboxHasOp(cur.outbox, req.opId) THEN
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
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
                    badGenAdmitted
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
                    badGenAdmitted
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
                    badGenAdmitted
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
                    badGenAdmitted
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
       badGenAdmitted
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
         u == auth[d].user
     IN IF u = NONE \/ cur.owner # u \/ cur.session # h.session THEN
          /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE IF h.memberStatus \in {"removed", "left"} THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, h.session, h.memberStatus, FALSE)]
          /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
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
               badGenAdmitted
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
                  badGenAdmitted
                >>
        ELSE
          /\ delayedHead' = [delayedHead EXCEPT ![d] = NoDelayedHead]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>

PullNextOp(d) ==
  /\ auth[d].user # NONE
  /\ auth[d].verified
  /\ auth[d].online
  /\ inflight[d].kind = "none"
  /\ disk[d].owner = auth[d].user
  /\ disk[d].session # NONE
  /\ LET u == auth[d].user
         s == disk[d].session
         mem == members[s][u]
     IN IF srv[s].retentionExpired THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, "expired", FALSE)]
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE IF mem.status \in {"removed", "left"} THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, mem.status, FALSE)]
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE IF disk[d].confirmedRev < Len(opLog[s]) THEN
          /\ ~(endingResumable[d].active /\ pullFailArmed)
          /\ LET nextDisk == ApplyContiguousOp(d, s)
             IN /\ disk' = [disk EXCEPT ![d] = nextDisk]
                /\ highConfirmed' = [highConfirmed EXCEPT ![d][u][s] = Max2(@, nextDisk.confirmedRev)]
                /\ UNCHANGED <<
                     scenario, srv, members, drops, opLog, opReceipts,
                     auth, inflight, delayedHead, endingResumable, uploads,
                     healed, pullFailArmed,
                     submitted, dismissed, supersededBy, submittedGen,
                     casViolated, removedEver, removedAtRev,
                     badGenAdmitted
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
               badGenAdmitted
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
     IN IF auth[d].epoch # req.authEpoch \/ auth[d].user # u THEN
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE IF srv[s].retentionExpired THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, "expired", FALSE)]
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE IF mem.status \in {"removed", "left"} THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, u, s, mem.status, FALSE)]
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE IF srv[s].ended THEN
          /\ disk' = [disk EXCEPT ![d] =
               LET synced == InstallSnapshotState(@, u, s, srv[s].rev, mem.gen, drops[s])
               IN FinalizeState(synced, u, s, "ended", TRUE)]
          /\ highConfirmed' = [highConfirmed EXCEPT ![d][u][s] = Max2(@, srv[s].rev)]
          /\ inflight' = [inflight EXCEPT ![d] = NoInflight]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, delayedHead, endingResumable, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               casViolated, removedEver, removedAtRev,
               badGenAdmitted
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
                  badGenAdmitted
                >>

AdoptServerSession(d) ==
  /\ auth[d].user # NONE
  /\ auth[d].verified
  /\ auth[d].online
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
                   badGenAdmitted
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
                  removedEver, removedAtRev, badGenAdmitted
                >>

ResolveConflictKeepLatest(d) ==
  /\ Lane \in {"protocol", "rebase"}
  /\ auth[d].user # NONE
  /\ \E c \in VisibleConflicts(d) :
       /\ disk' = [disk EXCEPT ![d].conflicts = @ \ {c}]
       /\ dismissed' = dismissed \cup {[
            id |-> c.id,
            owner |-> c.owner,
            session |-> c.session,
            drop |-> c.drop,
            fieldOps |-> c.fieldOps
          ]}
       /\ UNCHANGED <<
            scenario, srv, members, drops, opLog, opReceipts,
            auth, inflight, delayedHead, endingResumable, uploads,
            healed, pullFailArmed,
            submitted, supersededBy, submittedGen,
            highConfirmed, casViolated, removedEver, removedAtRev,
            badGenAdmitted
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
                  pending |-> TRUE, session |-> PrimarySession,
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
             badGenAdmitted
           >>

HostRemoveMember ==
  /\ (Lane = "accounts-switch" \/ (Lane = "ending" /\ scenario = 3))
  /\ removedEver[PrimarySession] = {}
  /\ srv[PrimarySession].exists /\ ~srv[PrimarySession].ended
  /\ members[PrimarySession][HostUser].status = "active"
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
           pending |-> TRUE, session |-> PrimarySession,
           rev |-> srv[PrimarySession].rev, ended |-> FALSE,
           memberStatus |-> "removed", gen |-> members[PrimarySession][MemberUser].gen
         ]
         ELSE delayedHead[d]]
  /\ UNCHANGED <<
       scenario, drops, opLog, opReceipts, auth, disk, inflight, endingResumable, uploads,
       healed, pullFailArmed,
       submitted, dismissed, supersededBy, submittedGen,
       highConfirmed, casViolated, badGenAdmitted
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
       badGenAdmitted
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
       badGenAdmitted
     >>

-----------------------------------------------------------------------------
(* Lane 4: ending — Scenario 1: Host EndSession + failed final pull + crash/reload + expiry; Scenario 2: Host remove *)

HostEndSession ==
  /\ Lane = "ending"
  /\ scenario \in {1, 2}
  /\ srv[PrimarySession].exists
  /\ ~srv[PrimarySession].ended
  /\ ~srv[PrimarySession].retentionExpired
  /\ members[PrimarySession][HostUser].status = "active"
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
             IF disk[d].session = PrimarySession
               THEN [
                 pending |-> TRUE, session |-> PrimarySession,
                 rev |-> newRev, ended |-> TRUE,
                 memberStatus |-> members[PrimarySession][auth[d].user].status,
                 gen |-> members[PrimarySession][auth[d].user].gen
               ]
               ELSE delayedHead[d]]
        /\ UNCHANGED <<
             scenario, members, drops, opReceipts,
             auth, disk, inflight, endingResumable, uploads,
             healed, pullFailArmed,
             submitted, dismissed, supersededBy, submittedGen,
             highConfirmed, casViolated, removedEver, removedAtRev,
             badGenAdmitted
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
       badGenAdmitted
     >>

FinishEnded(d) ==
  /\ endingResumable[d].active
  /\ auth[d].online
  /\ auth[d].verified
  /\ LET pend == endingResumable[d]
         cur == disk[d]
     IN IF auth[d].user # pend.user \/ cur.owner # pend.user \/ cur.session # pend.session THEN
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE IF srv[pend.session].retentionExpired THEN
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, pend.user, pend.session, "expired", FALSE)]
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
             >>
        ELSE
          /\ cur.confirmedRev >= pend.targetRev
          /\ cur.confirmedRev >= srv[pend.session].rev
          /\ disk' = [disk EXCEPT ![d] = FinalizeState(@, pend.user, pend.session, "ended", TRUE)]
          /\ endingResumable' = [endingResumable EXCEPT ![d] = NoEnding]
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, inflight, delayedHead, uploads,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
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
       badGenAdmitted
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
       badGenAdmitted
     >>

SoloArchiveUpload(d) ==
  /\ auth[d].user # NONE
  /\ auth[d].verified
  /\ auth[d].online
  /\ \E a \in VisibleArchives(d) :
       LET item == [device |-> d, actor |-> auth[d].user, archiveOwner |-> a.owner, session |-> a.session]
       IN /\ item \notin uploads
          /\ uploads' = uploads \cup {item}
          /\ UNCHANGED <<
               scenario, srv, members, drops, opLog, opReceipts,
               auth, disk, inflight, delayedHead, endingResumable,
               healed, pullFailArmed,
               submitted, dismissed, supersededBy, submittedGen,
               highConfirmed, casViolated, removedEver, removedAtRev,
               badGenAdmitted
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
       badGenAdmitted
     >>

DeviceConverged(d) ==
  /\ inflight[d].kind = "none"
  /\ ~delayedHead[d].pending
  /\ ~endingResumable[d].active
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

-----------------------------------------------------------------------------
(* Next-state relation and fairness *)

Next ==
  \/ Heal
  \/ Quiesce
  \/ AtomicSwitchSession
  \/ HostRemoveMember
  \/ MemberLeaveAndRejoin
  \/ SwitchAccountOnDevice1
  \/ HostEndSession
  \/ ExpireRetention
  \/ \E d \in Devices :
       \/ SubmitProtocolOp(d)
       \/ SubmitRebaseOp(d)
       \/ SubmitAccountSwitchOp(d)
       \/ SubmitEndingOp(d)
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
       \/ FailFinalPull(d)
       \/ CrashDevice(d)
       \/ SoloArchiveUpload(d)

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

-----------------------------------------------------------------------------
(* 10 Safety Invariants + NoAckFlicker + Temporal Liveness *)

TypeOK ==
  /\ scenario \in ScenarioChoices
  /\ healed \in BOOLEAN
  /\ pullFailArmed \in BOOLEAN
  /\ casViolated \in BOOLEAN
  /\ \A s \in Sessions :
       /\ srv[s].exists \in BOOLEAN
       /\ srv[s].rev \in Revs
       /\ srv[s].memberRev \in Revs
       /\ srv[s].ended \in BOOLEAN
       /\ srv[s].retentionExpired \in BOOLEAN
       /\ srv[s].invite \in InviteTokens
       /\ srv[s].inviteValid \in BOOLEAN
       /\ Len(opLog[s]) = srv[s].rev
       /\ \A u \in Users :
            /\ members[s][u].role \in MemberRoles
            /\ members[s][u].status \in MemberStatuses
            /\ members[s][u].gen \in Gens
       /\ \A dr \in Drops :
            /\ drops[s][dr].exists \in BOOLEAN
            /\ drops[s][dr].deleted \in BOOLEAN
            /\ drops[s][dr].state \in DropStates
            /\ drops[s][dr].gear \in Gear \cup {NONE}
            /\ drops[s][dr].rev \in Revs
  /\ \A d \in Devices :
       /\ auth[d].user \in Users \cup {NONE}
       /\ auth[d].verified \in BOOLEAN
       /\ auth[d].online \in BOOLEAN
       /\ auth[d].epoch \in AuthEpochs
       /\ disk[d].owner \in Users \cup {NONE}
       /\ disk[d].session \in Sessions \cup {NONE}
       /\ disk[d].membershipGen \in Gens
       /\ disk[d].confirmedRev \in Revs
       /\ Len(disk[d].outbox) <= MaxOutbox
       /\ \A i, j \in 1..Len(disk[d].outbox) :
            i # j => disk[d].outbox[i].opId # disk[d].outbox[j].opId

ConfirmedMonotonic ==
  \A d \in Devices :
    (disk[d].owner # NONE /\ disk[d].session # NONE) =>
      disk[d].confirmedRev >= highConfirmed[d][disk[d].owner][disk[d].session]

NoSilentDataLoss ==
  \A e \in submitted : IntentSafe(e)

NoCrossAccountLeak ==
  /\ \A d \in Devices :
       /\ (VisibleSession(d) # NONE => disk[d].owner = auth[d].user)
       /\ \A c \in VisibleConflicts(d) : c.owner = auth[d].user
       /\ \A r \in VisibleRecovery(d) : r.owner = auth[d].user
       /\ \A a \in VisibleArchives(d) : a.owner = auth[d].user
       /\ \A i \in 1..Len(disk[d].outbox) :
            \E e \in submitted :
              e.opId = disk[d].outbox[i].opId /\
              e.owner = disk[d].outbox[i].owner /\
              e.session = disk[d].outbox[i].session
       /\ \A c \in disk[d].conflicts :
            \E e \in submitted :
              e.opId = c.id /\ e.owner = c.owner /\ e.session = c.session
       /\ \A r \in disk[d].recovery :
            \E e \in submitted :
              e.opId = r.id /\ e.owner = r.owner /\ e.session = r.session
       /\ \A a \in disk[d].archives :
            members[a.session][a.owner].status # "absent" /\
            members[a.session][a.owner].gen >= 1
  /\ \A up \in uploads : up.actor = up.archiveOwner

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
  \A u \in Users :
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

NoAckFlicker ==
  \A d \in Devices, s \in Sessions, oid \in OpIds :
    LET r == opReceipts[s][oid]
    IN (r.present /\ disk[d].owner = r.actor /\ disk[d].session = s /\
        disk[d].confirmedRev < r.rev /\
        \E e \in submitted : e.opId = oid /\ e.device = d)
       => OutboxHasOp(disk[d].outbox, oid)

EventualConvergence == (<>[]Stable) => <>[]Converged

=============================================================================
