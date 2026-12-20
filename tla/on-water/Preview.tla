----------------------------- MODULE Preview -----------------------------
EXTENDS Naturals

\* Two valid files from one peer. File 2 is newer and has revision 2.
\* The receiver starts at revision 1 with NearbyLink.refresh already run.
Files == {1, 2}
VARIABLES generation, token, finished, rev, dismissed, received, latest, eligible
vars == <<generation, token, finished, rev, dismissed, received, latest, eligible>>

Init ==
    /\ generation = 0 /\ token = [f \in Files |-> 0] /\ finished = {}
    /\ rev = 1 /\ dismissed = FALSE /\ received = 0
    /\ latest = 0 /\ eligible = {}

Open(f) ==
    /\ token[f] = 0
    /\ generation' = generation + 1
    /\ token' = [token EXCEPT ![f] = generation + 1]
    /\ latest' = f
    /\ UNCHANGED <<finished, rev, dismissed, received, eligible>>

Finish(f) ==
    /\ token[f] # 0 /\ f \notin finished
    /\ finished' = finished \cup {f}
    /\ received' = IF token[f] = generation /\ f >= rev /\ f >= received
                   THEN f ELSE received
    /\ eligible' = IF f = latest /\ ~(f = 1 /\ rev = 2)
                   THEN eligible \cup {f} ELSE eligible
    /\ UNCHANGED <<generation, token, rev, dismissed, latest>>

Invalidate ==
    /\ generation' = generation + 1
    /\ received' = 0
    /\ latest' = 0 /\ eligible' = {}
    /\ UNCHANGED <<token, finished>>

Close == ~dismissed /\ dismissed' = TRUE /\ Invalidate /\ UNCHANGED rev
Refresh == rev = 1 /\ rev' = 2 /\ Invalidate /\ UNCHANGED dismissed
Done == finished = Files /\ dismissed /\ rev = 2 /\ UNCHANGED vars

Next ==
    \/ \E f \in Files : Open(f)
    \/ \E f \in Files : Finish(f)
    \/ Close
    \/ Refresh
    \/ Done

\* Of the files that finished while still selected since the last close
\* or cloud update, show the newest one the cloud hasn't overtaken.
PreviewIsolation ==
    received = (IF 2 \in eligible THEN 2 ELSE IF 1 \in eligible THEN 1 ELSE 0)
=============================================================================
