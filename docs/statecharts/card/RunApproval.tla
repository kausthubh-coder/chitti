------------------------------- MODULE RunApproval -------------------------------
EXTENDS TLC

Origins == {"chat", "card", "routine", "signal", "handoff"}
Restricted == {"pay", "submit", "send", "phone", "mac-apps"}
Actions == Restricted \cup {"read", "draft", "other"}
Grantable == {"submit", "send", "other"}
Rules == {"allow", "ask", "never"}
Unattended == {"routine", "signal", "handoff"}

VARIABLES phase, origin, action, rule, cardOrigin, approved, auditOrigin, bySaved,
          grants, screen, saved

vars == <<phase, origin, action, rule, cardOrigin, approved, auditOrigin, bySaved,
          grants, screen, saved>>

Init ==
  /\ phase = "idle"
  /\ origin = "none"
  /\ action = "none"
  /\ rule = "none"
  /\ cardOrigin = "none"
  /\ approved = FALSE
  /\ auditOrigin = "none"
  /\ bySaved = FALSE
  /\ grants \in SUBSET Grantable
  /\ screen = FALSE
  /\ saved = FALSE

Start ==
  /\ phase = "idle"
  /\ origin' \in Origins
  /\ phase' = "running"
  /\ UNCHANGED <<action, rule, cardOrigin, approved, auditOrigin, bySaved, grants, screen, saved>>

Decide ==
  /\ phase = "running"
  /\ action' \in Actions
  /\ rule' \in Rules
  /\ LET ask == rule' = "ask" \/ (origin \in Unattended /\ action' \in Restricted)
     IN /\ phase' = IF rule' = "never" THEN "refused" ELSE IF ask THEN "waiting" ELSE "ran"
        /\ cardOrigin' = IF phase' = "waiting" THEN origin ELSE "none"
        /\ auditOrigin' = IF phase' = "waiting" THEN "none" ELSE origin
  /\ UNCHANGED <<origin, approved, bySaved, grants, screen, saved>>

\* confirm_action in approvals/approvals.ts, for a website or a Mac app. The model
\* follows one site, so grants holds the kinds of action he saved there. grantFor
\* in approvals/approvals.logic.ts uses one only in a run he started. postDecided
\* in cards/ledger.ts commits the card and its close together, so the card is the
\* record either way.
Confirm ==
  /\ phase = "running"
  /\ action' \in Grantable \cup {"pay"}
  /\ LET known == action' \in grants /\ origin \notin Unattended
     IN /\ rule' = IF known THEN "allow" ELSE "ask"
        /\ phase' = IF known THEN "ran" ELSE "waiting"
        /\ auditOrigin' = IF known THEN origin ELSE "none"
        /\ bySaved' = known
  /\ cardOrigin' = origin
  /\ screen' = TRUE
  /\ UNCHANGED <<origin, approved, grants, saved>>

Answer ==
  /\ phase = "waiting"
  /\ approved' \in BOOLEAN
  /\ phase' = IF approved' THEN "ran" ELSE "refused"
  /\ auditOrigin' = origin
  /\ UNCHANGED <<origin, action, rule, cardOrigin, bySaved, grants, screen, saved>>

\* card.answer with always in commands/commands.logic.ts. grantOffered in
\* packages/core/src/approval.logic.ts offers it only on a confirm_action card in
\* a run he started, and never for a payment. The close and grant.added commit
\* together.
AnswerAlways ==
  /\ phase = "waiting"
  /\ screen
  /\ action \in Grantable
  /\ origin \notin Unattended
  /\ approved' = TRUE
  /\ phase' = "ran"
  /\ auditOrigin' = origin
  /\ grants' = grants \cup {action}
  /\ saved' = TRUE
  /\ UNCHANGED <<origin, action, rule, cardOrigin, bySaved, screen>>

\* card.always in commands/commands.logic.ts, the line under a card he already
\* said yes to. alwaysOffer in packages/core/src/settled.logic.ts offers it only
\* after his own yes, on a card grantOffered covers. A card a saved approval let
\* through has no offer.
AlwaysAfter ==
  /\ phase = "ran"
  /\ approved
  /\ ~saved
  /\ screen
  /\ action \in Grantable
  /\ origin \notin Unattended
  /\ grants' = grants \cup {action}
  /\ saved' = TRUE
  /\ UNCHANGED <<phase, origin, action, rule, cardOrigin, approved, auditOrigin, bySaved, screen>>

Done ==
  /\ phase \in {"refused", "ran"}
  /\ UNCHANGED vars

Spec == Init /\ [][Start \/ Decide \/ Confirm \/ Answer \/ AnswerAlways \/ AlwaysAfter \/ Done]_vars

UnattendedRestrictedActionsNeedApproval ==
  phase = "ran" /\ origin \in Unattended /\ action \in Restricted => approved
AskStaysAsk == phase = "ran" /\ rule = "ask" => approved
NeverStaysNever == phase = "refused" \/ rule # "never"
CardKeepsOrigin == cardOrigin # "none" => cardOrigin = origin
AuditKeepsOrigin == phase \in {"refused", "ran"} => auditOrigin = origin
SavedCoversOnlyItsAction == bySaved => action \in grants /\ origin \notin Unattended
SavedKeepsTheCard == bySaved => cardOrigin = origin
PaymentsAlwaysAsk == screen /\ action = "pay" /\ phase = "ran" => approved
AlwaysOnlyWhenAttended ==
  saved => screen /\ action \in Grantable /\ origin \notin Unattended /\ approved /\ action \in grants

==================================================================================
