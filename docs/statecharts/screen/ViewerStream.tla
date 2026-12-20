------------------------ MODULE ViewerStream ------------------------
VARIABLES tab, owner, queued, wrong, latest, pending, stale
vars == <<tab, owner, queued, wrong, latest, pending, stale>>
Init == /\ tab = "A" /\ owner = "web" /\ queued = [sender |-> "none", shown |-> "none"] /\ wrong = FALSE
        /\ latest = "A" /\ pending = "none" /\ stale = FALSE

Switch == /\ tab' = IF tab = "A" THEN "B" ELSE "A"
          /\ UNCHANGED <<owner, queued, wrong, latest, pending, stale>>
Handoff == /\ owner' \in {"web", "phone", "none"}
           /\ UNCHANGED <<tab, queued, wrong, latest, pending, stale>>
Queue == /\ owner # "none" /\ queued = [sender |-> "none", shown |-> "none"]
         /\ queued' = [sender |-> owner, shown |-> latest]
         /\ UNCHANGED <<tab, owner, wrong, latest, pending, stale>>
Apply == /\ queued.sender # "none"
         /\ LET accept == queued.shown = tab /\ queued.sender = owner
            IN wrong' = (wrong \/ (accept /\ (queued.shown # tab \/ queued.sender # owner)))
         /\ queued' = [sender |-> "none", shown |-> "none"]
         /\ UNCHANGED <<tab, owner, latest, pending, stale>>
Buffer == /\ latest' = tab /\ pending' = tab
          /\ UNCHANGED <<tab, owner, queued, wrong, stale>>
Drain == /\ pending # "none" /\ stale' = (stale \/ pending # latest)
         /\ pending' = "none"
         /\ UNCHANGED <<tab, owner, queued, wrong, latest>>
Next == Switch \/ Handoff \/ Queue \/ Apply \/ Buffer \/ Drain
OnlyCurrentViewerAndTab == ~wrong
DrainSendsNewest == ~stale
=====================================================================
