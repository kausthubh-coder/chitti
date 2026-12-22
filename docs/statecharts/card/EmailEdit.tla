---- MODULE EmailEdit ----
EXTENDS Naturals

\* One email approval for a draft saved in Gmail, open in the app and on a notification, while he may edit it.
\* page: what the app shows him. "edit" is his own text, which only the app has until he presses Send.
\* editing: CardState.editing, set by the card.editing command. told: that command is still on its way.
\* card, yes, pressed, from: card.answer in commands.logic.ts. yes is the version the answer carries,
\*   pressed is the version on the screen he pressed, from is "app", "old app" or "notice".
\* draft: the message in Gmail. "other" is a change made anywhere else.
\* run: withHisEdit() and sentArgs() in connections/gatewayTools.ts, after claimApproval() let the call in once.
VARIABLES page, editing, told, card, yes, pressed, from, draft, run, sent, sends, restarts

vars == <<page, editing, told, card, yes, pressed, from, draft, run, sent, sends, restarts>>

Init ==
  /\ page = "original" /\ editing = FALSE /\ told = FALSE
  /\ card = "open" /\ yes = "none" /\ pressed = "none" /\ from = "none"
  /\ draft = "original" /\ run = "idle" /\ sent = "none" /\ sends = 0 /\ restarts = 0

StartEditing ==
  /\ card = "open" /\ page = "original" /\ ~told
  /\ page' = "edit" /\ told' = TRUE
  /\ UNCHANGED <<editing, card, yes, pressed, from, draft, run, sent, sends, restarts>>

CancelEditing ==
  /\ card = "open" /\ page = "edit" /\ ~told
  /\ page' = "original" /\ told' = TRUE
  /\ UNCHANGED <<editing, card, yes, pressed, from, draft, run, sent, sends, restarts>>

ServerHears ==
  /\ told
  /\ told' = FALSE /\ editing' = (card = "open" /\ page = "edit")
  /\ UNCHANGED <<page, card, yes, pressed, from, draft, run, sent, sends, restarts>>

Answer(version, shown, surface) ==
  /\ card = "open"
  /\ card' = "answered" /\ yes' = version /\ pressed' = shown /\ from' = surface
  /\ editing' = FALSE
  /\ UNCHANGED <<page, told, draft, run, sent, sends, restarts>>

SendFromApp == Answer(page, page, "app")
SendFromOldApp == Answer("original", "original", "old app")
SendFromNotice == ~editing /\ Answer("original", "original", "notice")

SomeoneChangesTheDraft ==
  /\ draft # "other" /\ run # "done"
  /\ draft' = "other"
  /\ UNCHANGED <<page, editing, told, card, yes, pressed, from, run, sent, sends, restarts>>

\* The binding digest covers the draft he was shown, so a changed draft stops the call here.
Claim ==
  /\ card = "answered" /\ run = "idle"
  /\ run' = IF draft = "original" THEN (IF yes = "edit" THEN "update" ELSE "send") ELSE "refused"
  /\ UNCHANGED <<page, editing, told, card, yes, pressed, from, draft, sent, sends, restarts>>

UpdateDraft ==
  /\ run = "update"
  /\ draft' = "edit" /\ run' = "send"
  /\ UNCHANGED <<page, editing, told, card, yes, pressed, from, sent, sends, restarts>>

\* The last read and the send are one step here; Composio's send can't be bound to a draft version.
ReadBackAndSend ==
  /\ run = "send"
  /\ IF draft = yes
       THEN run' = "done" /\ sent' = draft /\ sends' = sends + 1
       ELSE run' = "refused" /\ UNCHANGED <<sent, sends>>
  /\ UNCHANGED <<page, editing, told, card, yes, pressed, from, draft, restarts>>

\* The claim is saved, so a call that was cut off never runs again.
Restart ==
  /\ restarts < 1
  /\ restarts' = restarts + 1
  /\ run' = IF run \in {"update", "send"} THEN "refused" ELSE run
  /\ UNCHANGED <<page, editing, told, card, yes, pressed, from, draft, sent, sends>>

Done == run \in {"done", "refused"} /\ ~told /\ UNCHANGED vars

Next ==
  \/ StartEditing \/ CancelEditing \/ ServerHears
  \/ SendFromApp \/ SendFromOldApp \/ SendFromNotice
  \/ SomeoneChangesTheDraft \/ Claim \/ UpdateDraft \/ ReadBackAndSend \/ Restart \/ Done

\* What goes out is what the screen he pressed Send on showed.
SendsWhatHePressed == sent # "none" => sent = pressed
SendsOnce == sends <= 1
OnlyHisYesSends == sent # "none" => card = "answered"
\* A notification can't show his version, so it never sends one.
NoticeSendsOnlyWhatItShowed == from = "notice" => yes = "original"
ChangedDraftSendsNothing == sent # "other"
NoticeWaitsWhileHeEdits == [][(editing /\ card = "open" /\ card' = "answered") => from' # "notice"]_vars
====
