---- MODULE CodeStep ----
EXTENDS Naturals

CONSTANT Codes

VARIABLES yes, allowed, submits, asks, mailed, typed, done, told, grant, box, twice

vars == <<yes, allowed, submits, asks, mailed, typed, done, told, grant, box, twice>>

Init ==
  /\ yes = FALSE /\ allowed = 0 /\ submits = 0 /\ asks = 0
  /\ mailed = 0 /\ typed = {} /\ done = FALSE
  /\ told = FALSE /\ grant = FALSE /\ box = FALSE /\ twice = FALSE

\* confirm_action. His yes on the card allows one press of Submit.
HeAllows ==
  /\ ~yes /\ ~done
  /\ yes' = TRUE /\ allowed' = allowed + 1 /\ asks' = asks + 1
  /\ UNCHANGED <<submits, mailed, typed, done, told, grant, box, twice>>

\* The same submission again: approvals.ts sentAgain() uses up what loginTools.ts left in sendsAgain.
SameAgain ==
  /\ yes /\ grant /\ ~done
  /\ grant' = FALSE /\ allowed' = allowed + 1
  /\ UNCHANGED <<yes, submits, asks, mailed, typed, done, told, box, twice>>

\* The site mails a code for each press. It may come much later, or never.
Submit ==
  /\ submits < allowed /\ ~done /\ ~box
  /\ submits' = submits + 1
  /\ UNCHANGED <<yes, allowed, asks, mailed, typed, done, told, grant, box, twice>>

MailComes ==
  /\ mailed < submits /\ mailed < Codes
  /\ mailed' = mailed + 1
  /\ UNCHANGED <<yes, allowed, submits, asks, typed, done, told, grant, box, twice>>

\* judge() in emailedCode.logic.ts takes the newest mail that isn't used, however old it is.
TypeNewest ==
  /\ mailed > 0 /\ mailed \notin typed /\ ~done
  /\ typed' = typed \union {mailed}
  /\ twice' = (twice \/ mailed \in typed)
  /\ done' \in {TRUE, FALSE}
  /\ box' = FALSE
  /\ UNCHANGED <<yes, allowed, submits, asks, mailed, told, grant>>

\* No code is left to type. The bot is told once a form to press Submit again, then he gets the box.
Expired ==
  /\ submits > 0 /\ ~done /\ ~box /\ (mailed = 0 \/ mailed \in typed)
  /\ IF told THEN box' = TRUE /\ UNCHANGED <<told, grant>>
     ELSE told' = TRUE /\ grant' = TRUE /\ UNCHANGED box
  /\ UNCHANGED <<yes, allowed, submits, asks, mailed, typed, done, twice>>

HeTypes ==
  /\ box /\ ~done
  /\ box' = FALSE /\ done' = TRUE
  /\ UNCHANGED <<yes, allowed, submits, asks, mailed, typed, told, grant, twice>>

Next ==
  \/ HeAllows \/ SameAgain \/ Submit \/ MailComes \/ TypeNewest \/ Expired \/ HeTypes
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

NoCodeTypedTwice == ~twice
NothingGoesWithoutHisYes == submits > 0 => yes
OneYesCoversOneExtraPress == submits <= 2 /\ allowed <= 2
HeAllowsAnApplicationOnce == asks <= 1
NothingIsSentAgainAfterItWent == [][done => submits' = submits]_vars
TheBoxComesOnlyAfterTheBotTried == box => told
====
