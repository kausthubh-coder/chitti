------------------------------- MODULE RunApproval -------------------------------
EXTENDS Naturals, FiniteSets, TLC

\* Two actions of one bot at one place, one saved rule that covers both, and one
\* chat message that asks for one of them. "signal" stands for every run he didn't
\* start other than a routine: emails, notifications, webhooks and other bots.
Acts == {1, 2}
Origins == {"chat", "card", "routine", "signal"}
ByHim == {"chat", "card"}
Kinds == {"read", "send", "delete", "pay"}
Covered == {"send"}
Rules == {"none", "does", "doesInRoutines", "asks", "never"}
MaxWrites == 1
MaxChanges == 1

VARIABLES rule, writes, takenBack, spent, act, changes, onlyHim

vars == <<rule, writes, takenBack, spent, act, changes, onlyHim>>

New == [phase |-> "idle", kind |-> "read", origin |-> "chat", fits |-> FALSE,
        asked |-> FALSE, seen |-> 0, by |-> "none", under |-> "none", clean |-> TRUE]

Init ==
  /\ rule \in Rules
  /\ writes = 0
  /\ takenBack = FALSE
  /\ spent = FALSE
  /\ act = [i \in Acts |-> New]
  /\ changes = 0
  /\ onlyHim = TRUE

\* decide() in packages/core/src/rules.logic.ts. Pay and merge ask before any rule
\* is read. Never beats Asks, which beats Does. A Does rule counts in a run he
\* started, and in a routine only with inRoutines. Deleting in an account is off
\* until a Does rule exists for it. Where that rule doesn't count, it asks.
Says(kind, origin, r) ==
  CASE kind = "pay" -> "asks"
    [] r \in {"never", "asks"} -> r
    [] kind = "read" -> "does"
    [] r = "none" -> IF kind = "delete" THEN "never" ELSE "asks"
    [] OTHER -> IF origin \in ByHim \/ (origin = "routine" /\ r = "doesInRoutines")
                THEN "does" ELSE "asks"

\* Decision.hisRequestCounts, with HIS_REQUEST_COVERS as Covered.
RequestCounts(kind, origin, r) ==
  /\ origin = "chat"
  /\ kind \in Covered
  /\ r # "asks"
  /\ Says(kind, origin, r) = "asks"

Start(i) ==
  /\ act[i].phase = "idle"
  /\ i = 2 => act[1].phase # "idle"
  /\ \E k \in Kinds, o \in Origins, f \in BOOLEAN:
       act' = [act EXCEPT ![i].phase = "checking", ![i].kind = k, ![i].origin = o, ![i].fits = f]
  /\ UNCHANGED <<rule, writes, takenBack, spent, changes, onlyHim>>

\* permissions.check() in approvals/permissions.ts, with find() in
\* approvals/hisRequest.ts. The small model may say no to a request that fits.
Check(i) ==
  /\ act[i].phase = "checking"
  /\ \E found \in BOOLEAN:
       /\ found => /\ RequestCounts(act[i].kind, act[i].origin, rule)
                   /\ act[i].fits
                   /\ ~takenBack
                   /\ ~spent
       /\ act' = [act EXCEPT ![i].phase = "ready", ![i].asked = found, ![i].seen = writes]
  /\ UNCHANGED <<rule, writes, takenBack, spent, changes, onlyHim>>

\* ruling.again() and letThrough(). The card and its close commit together, and the
\* same commit checks that the message has not been used (requestSpent). A card for
\* the same kind of action also uses the message up.
Dispatch(i) ==
  /\ act[i].phase = "ready"
  /\ LET a == act[i]
         says == Says(a.kind, a.origin, rule)
         byRequest == /\ a.asked
                      /\ RequestCounts(a.kind, a.origin, rule)
                      /\ writes = a.seen
                      /\ ~spent
     IN IF says = "never" THEN
          /\ act' = [act EXCEPT ![i].phase = "refused"]
          /\ UNCHANGED spent
        ELSE IF says = "does" THEN
          /\ act' = [act EXCEPT ![i].phase = "ran", ![i].under = rule,
                                ![i].by = IF a.kind = "read" THEN "usual" ELSE "rule"]
          /\ UNCHANGED spent
        ELSE IF byRequest THEN
          /\ act' = [act EXCEPT ![i].phase = "ran", ![i].under = rule, ![i].by = "request",
                                ![i].clean = ~takenBack /\ ~spent]
          /\ spent' = TRUE
        ELSE
          /\ act' = [act EXCEPT ![i].phase = "waiting"]
          /\ spent' = (spent \/ a.kind \in Covered)
  /\ UNCHANGED <<rule, writes, takenBack, changes, onlyHim>>

\* card.answer. A yes runs through check() again with approved, so a Never rule he
\* saved while the card was open still stops it.
Answer(i) ==
  /\ act[i].phase = "waiting"
  /\ \E yes \in BOOLEAN:
       act' = IF yes /\ Says(act[i].kind, act[i].origin, rule) # "never"
              THEN [act EXCEPT ![i].phase = "ran", ![i].by = "him", ![i].under = rule]
              ELSE [act EXCEPT ![i].phase = "refused"]
  /\ UNCHANGED <<rule, writes, takenBack, spent, changes, onlyHim>>

\* He writes something else, or takes the request back.
HeWrites ==
  /\ writes < MaxWrites
  /\ writes' = writes + 1
  /\ takenBack' \in {takenBack, TRUE}
  /\ UNCHANGED <<rule, spent, act, changes, onlyHim>>

Looser(new, old) ==
  \E k \in Kinds \ {"pay"}, o \in Origins:
    LET rank == [does |-> 0, asks |-> 1, never |-> 2]
    IN rank[Says(k, o, new)] < rank[Says(k, o, old)]

\* rule.save and rule.remove from his tap, and change_rule in approvals/ruleTool.ts.
\* loosens() makes a bot's change that allows more wait for his words or his yes.
ChangeRule ==
  /\ changes < MaxChanges
  /\ changes' = changes + 1
  /\ \E new \in Rules, his \in BOOLEAN:
       /\ new # rule
       /\ his \/ ~Looser(new, rule)
       /\ rule' = new
       /\ onlyHim' = (onlyHim /\ (his \/ ~Looser(new, rule)))
  /\ UNCHANGED <<writes, takenBack, spent, act>>

Done == (\A i \in Acts: act[i].phase \in {"ran", "refused"}) /\ UNCHANGED vars

Next ==
  \/ \E i \in Acts: Start(i) \/ Check(i) \/ Dispatch(i) \/ Answer(i)
  \/ HeWrites \/ ChangeRule \/ Done

Spec == Init /\ [][Next]_vars

Ran(i) == act[i].phase = "ran"

PaymentsAlwaysAsk == \A i \in Acts: Ran(i) /\ act[i].kind = "pay" => act[i].by = "him"
NeverStaysNever == \A i \in Acts: Ran(i) /\ act[i].kind # "pay" => act[i].under # "never"
AsksStaysAsks == \A i \in Acts: Ran(i) /\ act[i].under = "asks" => act[i].by = "him"
\* Without him in the run, only a rule he opened to routines lets anything but reading go ahead.
AloneItAsks ==
  \A i \in Acts:
    Ran(i) /\ act[i].origin \notin ByHim /\ act[i].kind # "read" =>
      \/ act[i].by = "him"
      \/ act[i].by = "rule" /\ act[i].origin = "routine" /\ act[i].under = "doesInRoutines"
RequestOnlyFromHisChat ==
  \A i \in Acts:
    Ran(i) /\ act[i].by = "request" =>
      act[i].origin = "chat" /\ act[i].fits /\ act[i].kind \in Covered
OneRequestOneAction == Cardinality({i \in Acts: Ran(i) /\ act[i].by = "request"}) <= 1
\* Not after he took it back, and not after a card already asked him about the same thing.
RequestStillStands == \A i \in Acts: act[i].clean
OnlyHeLoosens == onlyHim

==================================================================================
