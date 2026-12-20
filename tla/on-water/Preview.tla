----------------------------- MODULE Preview -----------------------------
EXTENDS Naturals

Files == {1, 2, 3}
Sender(f) == IF f = 3 THEN "B" ELSE "A"
Rows(f) == CASE f = 1 -> {"pot", "net"} [] f = 3 -> {"move"} [] OTHER -> {}
Operations == {"pot", "net", "move", "unrelated"}
Empty == [peer \in {"A", "B"} |-> 0]

VARIABLES generation, token, finished, confirmed, newest, visible, cancelled, completed
vars == <<generation, token, finished, confirmed, newest, visible, cancelled, completed>>

Init ==
    /\ generation = 1 /\ token = [f \in Files |-> 0] /\ finished = {}
    /\ confirmed = {} /\ newest = Empty /\ visible = {}
    /\ cancelled = {} /\ completed = {}

Open(f) ==
    /\ token[f] = 0
    /\ token' = [token EXCEPT ![f] = generation]
    /\ UNCHANGED <<generation, finished, confirmed, newest, visible, cancelled, completed>>

Finish(f) ==
    /\ token[f] # 0 /\ f \notin finished
    /\ finished' = finished \cup {f}
    /\ IF token[f] = generation /\ f > newest[Sender(f)]
       THEN /\ newest' = [newest EXCEPT ![Sender(f)] = f]
            /\ LET other == {id \in visible : id \notin Rows(newest[Sender(f)])}
               IN visible' = other \cup (Rows(f) \ confirmed)
       ELSE UNCHANGED <<newest, visible>>
    /\ completed' = IF f \in cancelled THEN completed ELSE completed \cup {f}
    /\ UNCHANGED <<generation, token, confirmed, cancelled>>

Close ==
    /\ generation = 1
    /\ generation' = generation + 1
    /\ newest' = Empty /\ visible' = {}
    /\ cancelled' = {f \in Files : token[f] # 0}
    /\ completed' = {}
    /\ UNCHANGED <<token, finished, confirmed>>

Refresh(id) ==
    /\ id \in Operations \ confirmed
    /\ confirmed' = confirmed \cup {id}
    /\ visible' = visible \ {id}
    /\ UNCHANGED <<generation, token, finished, newest, cancelled, completed>>

Done == finished = Files /\ generation = 2 /\ confirmed = Operations /\ UNCHANGED vars

Next ==
    \/ \E f \in Files : Open(f)
    \/ \E f \in Files : Finish(f)
    \/ Close
    \/ \E id \in Operations : Refresh(id)
    \/ Done

PreviewIsolation ==
    LET fromA == IF 1 \in completed /\ 2 \notin completed THEN {"pot", "net"} ELSE {}
        fromB == IF 3 \in completed THEN {"move"} ELSE {}
    IN visible = (fromA \cup fromB) \ confirmed
=============================================================================
