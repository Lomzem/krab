------------------------------ MODULE Soak ------------------------------
EXTENDS Naturals, FiniteSets

VARIABLES plan, current, prior, active, rev, moveRev, accepted, admissionOK
vars == <<plan, current, prior, active, rev, moveRev, accepted, admissionOK>>

\* Each set describes requests from a shared snapshot. Replace and restore
\* both use the first fix. Late uses the snapshot just after move A.
Alarms == {"ack", "short", "long", "rearm"}
Fixes == {"fix", "rival", "replace", "restore"}
Plans == {Alarms \cup {"fix", "move", "collect"},
          Fixes \cup {"ack", "move", "undo"},
          {"move", "undo", "again", "late"}}

Alarm(id) == [id |-> id, ack |-> FALSE, until |-> 0]
Placement(mark) ==
    [position |-> mark, original |-> "none", correction |-> "none",
     placementId |-> IF mark \in {"move", "again"} THEN mark ELSE "none",
     alarm |-> Alarm("none"), placedAt |-> 100]

Init ==
    /\ plan \in Plans
    /\ current = [Placement("skipped") EXCEPT !.alarm = Alarm("due")]
    /\ prior = Placement("none")
    /\ active = TRUE
    /\ rev = 0
    /\ moveRev = 0
    /\ accepted = {}
    /\ admissionOK = TRUE

\* Commit order is arbitrary. A rejected request probes a self-loop, so
\* only successful writes need to consume an operation ID.
Ready(op) == op \in plan \ accepted
Moved == "again" \in accepted \/ ("move" \in accepted /\ "undo" \notin accepted)

Expected(op) ==
    CASE op = "late" -> Moved /\ "again" \notin accepted
      [] op \in Alarms -> ~Moved /\ "collect" \notin accepted /\ "rearm" \notin accepted
      [] op \in {"fix", "rival"} ->
          ~Moved /\ "collect" \notin accepted /\ accepted \cap {"fix", "rival"} = {}
      [] OTHER -> ~Moved /\ accepted \cap {"replace", "restore"} = {}

Commit(op, allowed, expected, patch) ==
    /\ admissionOK' = (allowed = expected)
    /\ IF allowed
       THEN /\ current' = patch
            /\ accepted' = accepted \cup {op}
            /\ rev' = rev + 1
       ELSE UNCHANGED <<current, accepted, rev>>
    /\ UNCHANGED plan

ExpectedId(op) ==
    IF op \in Alarms THEN "due"
    ELSE IF op \in {"restore", "replace"} THEN "fix" ELSE "none"

Matches(op) ==
    /\ active
    /\ current.placedAt = 100
    /\ current.placementId = (IF op = "late" THEN "move" ELSE "none")
    /\ (IF op = "late" THEN 1 ELSE 0) = (IF moveRev = 0 THEN 0 ELSE 1)
    /\ ExpectedId(op) = (IF op \in Alarms THEN current.alarm.id ELSE current.correction)

Patch(op) ==
    CASE op = "rearm" -> [current EXCEPT !.alarm = Alarm("new")]
      [] op = "ack" -> [current EXCEPT !.alarm.ack = TRUE]
      [] op \in {"short", "long"} ->
           LET endTime == IF op = "short" THEN 40 ELSE 45
           IN [current EXCEPT !.alarm.until = IF @ > endTime THEN @ ELSE endTime]
      [] op = "restore" ->
           [current EXCEPT !.position = current.original, !.correction = op]
      [] OTHER ->
           [current EXCEPT !.position = op, !.correction = op,
              !.original = IF current.correction = "none" THEN current.position ELSE @]

Adjust(op) ==
    /\ Ready(op)
    /\ (op \in {"replace", "restore"} => "fix" \in accepted)
    /\ (op = "late" => "move" \in accepted)
    /\ Commit(op, Matches(op), Expected(op), Patch(op))
    /\ UNCHANGED <<prior, active, moveRev>>

Move(op) ==
    /\ Ready(op) /\ active
    /\ (op = "again" => "undo" \in accepted)
    /\ prior' = current
    /\ moveRev' = rev + 1
    /\ Commit(op, TRUE, TRUE, Placement(op))
    /\ UNCHANGED active

Undo ==
    /\ Ready("undo") /\ "move" \in accepted
    /\ LET allowed == moveRev = rev
       IN /\ Commit("undo", allowed, "late" \notin accepted, prior)
          /\ IF allowed
             THEN /\ prior' = Placement("none") /\ moveRev' = 0
             ELSE UNCHANGED <<prior, moveRev>>
    /\ UNCHANGED active

Collect ==
    /\ Ready("collect") /\ moveRev = 0
    /\ active' = FALSE
    /\ Commit("collect", TRUE, TRUE, current)
    /\ UNCHANGED <<prior, moveRev>>

Next ==
    \/ \E op \in Alarms \cup Fixes \cup {"late"} : Adjust(op)
    \/ Move("move")
    \/ Undo
    \/ Move("again")
    \/ Collect
    \/ /\ plan \ accepted \subseteq {"move", "collect"}
       /\ UNCHANGED vars

CorrectAdmission == admissionOK
FirstSoak == IF Moved THEN prior ELSE current

AlarmAgreement ==
    IF "rearm" \in accepted THEN FirstSoak.alarm = Alarm("new")
    ELSE /\ FirstSoak.alarm.id = "due"
         /\ FirstSoak.alarm.ack = ("ack" \in accepted)
         /\ FirstSoak.alarm.until =
             (IF "long" \in accepted THEN 45 ELSE IF "short" \in accepted THEN 40 ELSE 0)

MarkAgreement ==
    LET last == CASE "restore" \in accepted -> "restore"
                  [] "replace" \in accepted -> "replace"
                  [] "rival" \in accepted -> "rival"
                  [] "fix" \in accepted -> "fix"
                  [] OTHER -> "none"
    IN /\ FirstSoak.correction = last
       /\ FirstSoak.original = (IF last = "none" THEN "none" ELSE "skipped")
       /\ FirstSoak.position = (IF last \in {"restore", "none"} THEN "skipped" ELSE last)

MoveIsolation ==
    /\ FirstSoak.placedAt = 100
    /\ FirstSoak.placementId = "none"
    /\ active = ("collect" \notin accepted)
    /\ rev = Cardinality(accepted)
    /\ IF Moved
       THEN current = (IF "late" \in accepted
                       THEN [Placement("move") EXCEPT !.position = "late",
                                  !.original = "move", !.correction = "late"]
                       ELSE Placement(IF "again" \in accepted THEN "again" ELSE "move"))
       ELSE prior = Placement("none")
=============================================================================
