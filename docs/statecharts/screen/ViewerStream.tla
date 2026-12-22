------------------------ MODULE ViewerStream ------------------------
\* The last four variables are one need_you card about tab "A", while the bot's other jobs use "B".
VARIABLES tab, owner, queued, wrong, latest, pending, stale, front, open, picked, card
screen == <<tab, queued, wrong, latest, pending, stale>>
about == <<front, open, picked, card>>
vars == <<screen, owner, about>>
Init == /\ tab = "A" /\ owner = "web" /\ queued = [sender |-> "none", shown |-> "none"] /\ wrong = FALSE
        /\ latest = "A" /\ pending = "none" /\ stale = FALSE
        /\ front = "A" /\ open = {"A", "B"} /\ picked = "none" /\ card = "waiting"

Switch == /\ tab' = IF tab = "A" THEN "B" ELSE "A"
          /\ UNCHANGED <<owner, queued, wrong, latest, pending, stale, about>>
Handoff == /\ owner' \in {"web", "phone", "none"}
           /\ picked' = "none" /\ card' = "waiting"
           /\ UNCHANGED <<screen, front, open>>
Queue == /\ owner # "none" /\ queued = [sender |-> "none", shown |-> "none"]
         /\ queued' = [sender |-> owner, shown |-> latest]
         /\ UNCHANGED <<tab, owner, wrong, latest, pending, stale, about>>
Apply == /\ queued.sender # "none"
         /\ LET accept == queued.shown = tab /\ queued.sender = owner
            IN wrong' = (wrong \/ (accept /\ (queued.shown # tab \/ queued.sender # owner)))
         /\ queued' = [sender |-> "none", shown |-> "none"]
         /\ UNCHANGED <<tab, owner, latest, pending, stale, about>>
Buffer == /\ latest' = tab /\ pending' = tab
          /\ UNCHANGED <<tab, owner, queued, wrong, stale, about>>
Drain == /\ pending # "none" /\ stale' = (stale \/ pending # latest)
         /\ pending' = "none"
         /\ UNCHANGED <<tab, owner, queued, wrong, latest, about>>
\* Another job brings a tab to the front, or opens or closes one.
Front == /\ front' \in open /\ UNCHANGED <<screen, owner, open, picked, card>>
Close(t) == /\ t \in open /\ open' = open \ {t}
            /\ picked' = IF picked = t THEN "none" ELSE picked
            /\ card' = IF card = t THEN "waiting" ELSE card
            /\ UNCHANGED <<screen, owner, front>>
\* While he drives, he picks a tab in the viewer or his click opens one.
Pick(t) == /\ owner # "none" /\ t \in open /\ picked' = t /\ card' = "waiting"
           /\ UNCHANGED <<screen, owner, front, open>>
\* poll() with a cardTab: his pick, else the card's own tab, else it says the tab is closed.
Poll == /\ card' = IF picked # "none" THEN picked ELSE IF "A" \in open THEN "A" ELSE "closed"
        /\ UNCHANGED <<screen, owner, front, open, picked>>
Next == Switch \/ Handoff \/ Queue \/ Apply \/ Buffer \/ Drain
        \/ Front \/ Poll \/ \E t \in {"A", "B"} : Close(t) \/ Pick(t)
OnlyCurrentViewerAndTab == ~wrong
DrainSendsNewest == ~stale
TheCardShowsItsOwnTab == card \in {"waiting", "closed", "A"} \/ card = picked
=====================================================================
