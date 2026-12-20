---- MODULE Inbox ----
VARIABLES sender, receiver, policy, reviewed, staleSave, phase, kind, offer, queue, staleSend
settings == <<sender, receiver, policy>>
message == <<phase, kind, offer, queue>>
vars == <<settings, reviewed, staleSave, message, staleSend>>
Policies == {"all", "selected", "closed"}

\* One settings form selecting the sender, and one potential question or informational note.
Init ==
  /\ sender = 1 /\ receiver = 1 /\ policy \in Policies
  /\ reviewed = settings /\ staleSave = FALSE
  /\ phase = "idle" /\ kind \in {"question", "note"}
  /\ offer = <<>> /\ queue = "empty" /\ staleSend = FALSE

\* inboxGuard includes the recipient, the old selection and both old and proposed senders.
Save ==
  /\ settings = reviewed
  /\ policy' = "selected" /\ staleSave' = (settings # reviewed)
  /\ UNCHANGED <<sender, receiver, reviewed, message, staleSend>>

AnotherEditor ==
  /\ policy' \in Policies
  /\ UNCHANGED <<sender, receiver, reviewed, staleSave, message, staleSend>>

\* bot.delete closes pending exchanges and removes queue entries and explicit grants.
Replace(which) ==
  /\ IF which = "sender"
       THEN /\ sender = 1 /\ sender' = 2 /\ UNCHANGED receiver
            /\ policy' = IF policy = "selected" THEN "closed" ELSE policy
       ELSE /\ receiver = 1 /\ receiver' = 2 /\ UNCHANGED sender /\ policy' = "all"
  /\ phase' = IF phase \in {"sent", "read", "answered"} THEN "removed" ELSE phase
  /\ queue' = "empty"
  /\ UNCHANGED <<reviewed, staleSave, kind, offer, staleSend>>

Ask ==
  /\ phase = "idle" /\ policy # "closed"
  /\ phase' = "checking" /\ offer' = settings
  /\ UNCHANGED <<settings, reviewed, staleSave, kind, queue, staleSend>>

\* pluginGate and ask_bot recheck the sender, recipient and accepted senders after approval.
Deliver ==
  /\ phase = "checking" /\ settings = offer /\ policy # "closed"
  /\ phase' = "sent" /\ queue' = "recipient"
  /\ staleSend' = (offer # settings \/ policy = "closed")
  /\ UNCHANGED <<settings, reviewed, staleSave, kind, offer>>

Read ==
  /\ queue # "empty" /\ queue' = "empty"
  /\ phase' = IF queue = "recipient" THEN "read" ELSE phase
  /\ UNCHANGED <<settings, reviewed, staleSave, kind, offer, staleSend>>

\* pendingHandoff excludes notes. reply_bot checks the original pair, even after an inbox change.
Reply ==
  /\ phase = "read" /\ kind = "question"
  /\ phase' = "answered" /\ queue' = "sender"
  /\ UNCHANGED <<settings, reviewed, staleSave, kind, offer, staleSend>>

Next == Save \/ AnotherEditor \/ Ask \/ Deliver \/ Read \/ Reply
        \/ \E which \in {"sender", "receiver"} : Replace(which)

OnlyReviewedGrant == ~staleSave
SendChecksCurrentInbox == ~staleSend
DeletedPairsLeaveNoMail == phase = "removed" => queue = "empty"
NotesNeedNoAnswer == kind = "note" => phase # "answered"
RequestedReplyStillAllowed == (kind = "question" /\ phase = "read") => ENABLED Reply
====
