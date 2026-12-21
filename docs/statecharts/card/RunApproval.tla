------------------------------- MODULE RunApproval -------------------------------
EXTENDS TLC

Origins == {"chat", "card", "routine", "signal", "handoff"}
Restricted == {"pay", "submit", "send", "phone", "mac-apps"}
Actions == Restricted \cup {"read", "draft"}
Rules == {"allow", "ask", "never"}
Unattended == {"routine", "signal", "handoff"}

VARIABLES phase, origin, action, rule, cardOrigin, approved, auditOrigin, bySetting

vars == <<phase, origin, action, rule, cardOrigin, approved, auditOrigin, bySetting>>

Init ==
  /\ phase = "idle"
  /\ origin = "none"
  /\ action = "none"
  /\ rule = "none"
  /\ cardOrigin = "none"
  /\ approved = FALSE
  /\ auditOrigin = "none"
  /\ bySetting = FALSE

Start ==
  /\ phase = "idle"
  /\ origin' \in Origins
  /\ phase' = "running"
  /\ UNCHANGED <<action, rule, cardOrigin, approved, auditOrigin, bySetting>>

Decide ==
  /\ phase = "running"
  /\ action' \in Actions
  /\ rule' \in Rules
  /\ LET ask == rule' = "ask" \/ (origin \in Unattended /\ action' \in Restricted)
     IN /\ phase' = IF rule' = "never" THEN "refused" ELSE IF ask THEN "waiting" ELSE "ran"
        /\ cardOrigin' = IF phase' = "waiting" THEN origin ELSE "none"
        /\ auditOrigin' = IF phase' = "waiting" THEN "none" ELSE origin
  /\ UNCHANGED <<origin, approved, bySetting>>

\* request_approval in cards/cards.ts for a browser control. formsUnasked in
\* packages/core/src/screenAccess.logic.ts lets the bot's Forms setting approve
\* only a submit in a run he started. postDecided in cards/ledger.ts commits the
\* card and its close together, so the card is the record either way.
DecideScreen ==
  /\ phase = "running"
  /\ action' \in {"pay", "submit", "send"}
  /\ \E forms \in BOOLEAN:
       LET allowed == forms /\ action' = "submit" /\ origin \notin Unattended
       IN /\ rule' = IF allowed THEN "allow" ELSE "ask"
          /\ phase' = IF allowed THEN "ran" ELSE "waiting"
          /\ auditOrigin' = IF allowed THEN origin ELSE "none"
          /\ bySetting' = allowed
  /\ cardOrigin' = origin
  /\ UNCHANGED <<origin, approved>>

Answer ==
  /\ phase = "waiting"
  /\ approved' \in BOOLEAN
  /\ phase' = IF approved' THEN "ran" ELSE "refused"
  /\ auditOrigin' = origin
  /\ UNCHANGED <<origin, action, rule, cardOrigin, bySetting>>

Done ==
  /\ phase \in {"refused", "ran"}
  /\ UNCHANGED vars

Spec == Init /\ [][Start \/ Decide \/ DecideScreen \/ Answer \/ Done]_vars

UnattendedRestrictedActionsNeedApproval ==
  phase = "ran" /\ origin \in Unattended /\ action \in Restricted => approved
AskStaysAsk == phase = "ran" /\ rule = "ask" => approved
NeverStaysNever == phase = "refused" \/ rule # "never"
CardKeepsOrigin == cardOrigin # "none" => cardOrigin = origin
AuditKeepsOrigin == phase \in {"refused", "ran"} => auditOrigin = origin
SettingAllowsOnlyAttendedForms == bySetting => action = "submit" /\ origin \notin Unattended
SettingKeepsTheCard == bySetting => cardOrigin = origin

==================================================================================
