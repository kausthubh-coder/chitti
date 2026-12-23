---- MODULE CodeBox ----
EXTENDS Naturals

VARIABLES card, box, held, mail, typing, typed, told, up, restarts

vars == <<card, box, held, mail, typing, typed, told, up, restarts>>

\* sign_in with waiting has just returned: keepBox() in loginTools.ts posted the card and holds the box in memory.
Init ==
  /\ card = "open" /\ box = TRUE /\ held = FALSE
  /\ mail = FALSE /\ typing = "no" /\ typed = 0 /\ told = 0
  /\ up = TRUE /\ restarts = 0

MailComes ==
  /\ ~mail /\ mail' = TRUE
  /\ UNCHANGED <<card, box, held, typing, typed, told, up, restarts>>

\* typeInBox(): one typist, on an open card nobody has taken over. typeWhenFound() keeps trying after a refusal.
Starts(who) ==
  /\ up /\ box /\ card = "open" /\ ~held /\ typing = "no"
  /\ typing' = who
  /\ UNCHANGED <<card, box, held, mail, typed, told, up, restarts>>

ChittiTypes == mail /\ Starts("chitti")
HeTypes == Starts("him")

\* closeCard() with said: the close and the bot's message are one commit, only while the card is open.
Close ==
  /\ card' = "closed" /\ box' = FALSE
  /\ told' = IF card = "open" THEN told + 1 ELSE told

TypingEnds ==
  /\ up /\ typing # "no"
  /\ typing' = "no"
  /\ typed' \in {typed, typed + 1}
  /\ Close
  /\ UNCHANGED <<held, mail, up, restarts>>

NotNow ==
  /\ up /\ card = "open" /\ ~held
  /\ Close
  /\ UNCHANGED <<held, mail, typing, typed, up, restarts>>

HeTakesOver ==
  /\ up /\ card = "open" /\ ~held /\ typing = "no"
  /\ held' = TRUE
  /\ UNCHANGED <<card, box, mail, typing, typed, told, up, restarts>>

HeGivesBack ==
  /\ up /\ held
  /\ held' = FALSE /\ Close
  /\ UNCHANGED <<mail, typing, typed, up, restarts>>

\* The box lives in memory. The card, his takeover and what the bot was told are in the log.
ChittiStops ==
  /\ up /\ restarts < 2
  /\ up' = FALSE /\ restarts' = restarts + 1
  /\ box' = FALSE /\ typing' = "no"
  /\ typed' \in IF typing = "no" THEN {typed} ELSE {typed, typed + 1}
  /\ UNCHANGED <<card, held, mail, told>>

\* closeLeftBoxes(). A box he holds waits for HeGivesBack.
ChittiStarts ==
  /\ ~up /\ up' = TRUE
  /\ IF card = "open" /\ ~held THEN Close ELSE UNCHANGED <<card, box, told>>
  /\ UNCHANGED <<held, mail, typing, typed, restarts>>

Next ==
  \/ MailComes \/ ChittiTypes \/ HeTypes \/ TypingEnds \/ NotNow
  \/ HeTakesOver \/ HeGivesBack \/ ChittiStops \/ ChittiStarts
  \/ UNCHANGED vars

Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(ChittiTypes) /\ WF_vars(TypingEnds) /\ WF_vars(HeGivesBack) /\ WF_vars(ChittiStarts)

TypedOnce == typed <= 1
TheBotHearsOnce == told = (IF card = "closed" THEN 1 ELSE 0)
NoTypingWhileHeHolds == held => typing = "no"
HeldBoxStaysOpen == held => card = "open"
NoDeadBox == up /\ card = "open" /\ ~held => box
AMailedCodeEndsTheWait == mail ~> card = "closed"
====
