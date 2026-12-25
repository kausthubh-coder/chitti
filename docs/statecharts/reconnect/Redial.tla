---- MODULE Redial ----
\* The phone app dialling Chitti while the network may be dead. Mirrors connect() in packages/core/src/client.ts
\* for a client with openSocket: dial(), lost(), succeeded(), failed(), retry() and the redial timer. A browser dials
\* once per attempt, because it won't start a second socket to one address while the first is still connecting.
\* A dial is asking until Chitti answers. The phone can't cancel a dial that is still asking, so a dropped one may
\* open later and is closed as soon as it does (abort() in apps/android/src/lib/deviceSocket.logic.ts).
\* reaches says the dial began on a live network. current holds the dials of this attempt, kept is his line.
\* hiddenExtra records a second dial in one attempt while the app was hidden.
EXTENDS Naturals, FiniteSets

CONSTANTS MaxDials, MaxChanges

VARIABLES net, changes, visible, phase, dial, reaches, dropped, helloed, current, kept, hiddenExtra

vars == <<net, changes, visible, phase, dial, reaches, dropped, helloed, current, kept, hiddenExtra>>
Dials == 1..MaxDials
Asking == {i \in current : dial[i] = "asking"}

Init ==
  /\ net = "gone" /\ changes = 0 /\ visible = TRUE /\ phase = "dialing"
  /\ dial = [i \in Dials |-> "none"] /\ reaches = [i \in Dials |-> FALSE]
  /\ dropped = [i \in Dials |-> FALSE] /\ helloed = [i \in Dials |-> FALSE]
  /\ current = {} /\ kept = 0 /\ hiddenExtra = FALSE

\* The network goes or comes back, or answers that the Mac is off.
NetworkChanges ==
  /\ changes < MaxChanges /\ changes' = changes + 1
  /\ net' \in {"gone", "back", "off"} \ {net}
  /\ UNCHANGED <<visible, phase, dial, reaches, dropped, helloed, current, kept, hiddenExtra>>

HeLooksAway ==
  /\ visible' = ~visible
  /\ UNCHANGED <<net, changes, phase, dial, reaches, dropped, helloed, current, kept, hiddenExtra>>

Start(i) ==
  /\ dial[i] \in {"none", "closed"}
  /\ dial' = [dial EXCEPT ![i] = "asking"]
  /\ reaches' = [reaches EXCEPT ![i] = net # "gone"]
  /\ dropped' = [dropped EXCEPT ![i] = FALSE]
  /\ helloed' = [helloed EXCEPT ![i] = FALSE]
  /\ current' = current \cup {i}
  /\ hiddenExtra' = (hiddenExtra \/ (~visible /\ current # {}))
  /\ UNCHANGED <<net, changes, visible, phase, kept>>

FirstDial == phase = "dialing" /\ current = {} /\ \E i \in Dials : Start(i)

FreshDial == phase = "dialing" /\ Asking # {} /\ visible /\ \E i \in Dials : Start(i)

\* Chitti accepts the socket. The app hears about it in a later step.
ChittiAccepts ==
  /\ net = "back"
  /\ \E i \in Dials : dial[i] = "asking" /\ reaches[i] /\ dial' = [dial EXCEPT ![i] = "open"]
  /\ UNCHANGED <<net, changes, visible, phase, reaches, dropped, helloed, current, kept, hiddenExtra>>

\* succeeded(): the first dial of this attempt to open is kept and greeted, and the others are dropped.
AppKeeps ==
  /\ phase = "dialing"
  /\ \E i \in current :
       /\ dial[i] = "open" /\ ~dropped[i]
       /\ kept' = i /\ helloed' = [helloed EXCEPT ![i] = TRUE]
       /\ dropped' = [j \in Dials |-> dropped[j] \/ (j \in current /\ j # i)]
  /\ phase' = "online" /\ current' = {}
  /\ UNCHANGED <<net, changes, visible, dial, reaches, hiddenExtra>>

AppClosesDropped ==
  /\ \E i \in Dials : dial[i] = "open" /\ dropped[i] /\ dial' = [dial EXCEPT ![i] = "closed"]
  /\ UNCHANGED <<net, changes, visible, phase, reaches, dropped, helloed, current, kept, hiddenExtra>>

\* lost(): a refused dial leaves. The attempt fails only when no dial of it is left.
Refused ==
  /\ net = "off"
  /\ \E i \in Dials :
       /\ dial[i] = "asking" /\ reaches[i]
       /\ dial' = [dial EXCEPT ![i] = "closed"]
       /\ IF i \in current
          THEN /\ current' = current \ {i}
               /\ phase' = IF current = {i} THEN "waiting" ELSE phase
          ELSE UNCHANGED <<current, phase>>
  /\ UNCHANGED <<net, changes, visible, reaches, dropped, helloed, kept, hiddenExtra>>

\* failed() after DIAL_LIVES_MS: every dial of the attempt is dropped and the backoff starts. sayOffline() shows the
\* offline line earlier and drops nothing, so the model leaves it out.
AttemptRunsOut ==
  /\ phase = "dialing" /\ current # {}
  /\ phase' = "waiting" /\ current' = {}
  /\ dropped' = [i \in Dials |-> dropped[i] \/ i \in current]
  /\ UNCHANGED <<net, changes, visible, dial, reaches, helloed, kept, hiddenExtra>>

BackoffEnds ==
  /\ phase = "waiting" /\ phase' = "dialing"
  /\ UNCHANGED <<net, changes, visible, dial, reaches, dropped, helloed, current, kept, hiddenExtra>>

LineCloses ==
  /\ phase = "online" /\ phase' = "dialing"
  /\ dial' = [dial EXCEPT ![kept] = "closed"] /\ kept' = 0
  /\ UNCHANGED <<net, changes, visible, reaches, dropped, helloed, current, hiddenExtra>>

Next ==
  \/ NetworkChanges \/ HeLooksAway \/ FirstDial \/ FreshDial \/ ChittiAccepts \/ AppKeeps
  \/ AppClosesDropped \/ Refused \/ AttemptRunsOut \/ BackoffEnds \/ LineCloses

Spec == Init /\ [][Next]_vars

\* Chitti never holds two lines that said hello, so nothing is sent to this app twice.
OneLine == Cardinality({i \in Dials : dial[i] = "open" /\ helloed[i]}) <= 1

\* Once he is online, every other dial is dropped, so it closes the moment it opens.
LosersClose == phase = "online" => \A i \in Dials \ {kept} : dial[i] \in {"asking", "open"} => dropped[i]

\* A fresh dial never costs an earlier one its chance: while the app dials, no dial of this attempt is dropped.
SlowDialKeepsItsChance == phase = "dialing" => \A i \in current : ~dropped[i]

\* While the app is hidden, an attempt makes one dial.
HiddenAddsNoDials == ~hiddenExtra

\* The backoff starts only when nothing of the attempt is left asking.
BackoffIsQuiet == phase = "waiting" => \A i \in Dials : dial[i] = "asking" => dropped[i]

====
