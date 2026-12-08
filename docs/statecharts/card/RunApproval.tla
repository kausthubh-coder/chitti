------------------------------- MODULE RunApproval -------------------------------
EXTENDS TLC

Origins == {"chat", "card", "routine", "signal", "handoff"}
Restricted == {"pay", "submit", "send", "phone", "mac-apps"}
Actions == Restricted \cup {"read", "draft"}
Rules == {"allow", "ask", "never"}
Unattended == {"routine", "signal", "handoff"}

VARIABLES phase, origin, action, rule, cardOrigin, approved, auditOrigin

vars == <<phase, origin, action, rule, cardOrigin, approved, auditOrigin>>

Init ==
  /\ phase = "idle"
  /\ origin = "none"
  /\ action = "none"
  /\ rule = "none"
  /\ cardOrigin = "none"
  /\ approved = FALSE
  /\ auditOrigin = "none"

Start ==
  /\ phase = "idle"
  /\ origin' \in Origins
  /\ phase' = "running"
  /\ UNCHANGED <<action, rule, cardOrigin, approved, auditOrigin>>

Decide ==
  /\ phase = "running"
  /\ action' \in Actions
  /\ rule' \in Rules
  /\ LET ask == rule' = "ask" \/ (origin \in Unattended /\ action' \in Restricted)
     IN /\ phase' = IF rule' = "never" THEN "refused" ELSE IF ask THEN "waiting" ELSE "ran"
        /\ cardOrigin' = IF phase' = "waiting" THEN origin ELSE "none"
        /\ auditOrigin' = IF phase' = "waiting" THEN "none" ELSE origin
  /\ UNCHANGED <<origin, approved>>

Answer ==
  /\ phase = "waiting"
  /\ approved' \in BOOLEAN
  /\ phase' = IF approved' THEN "ran" ELSE "refused"
  /\ auditOrigin' = origin
  /\ UNCHANGED <<origin, action, rule, cardOrigin>>

Done ==
  /\ phase \in {"refused", "ran"}
  /\ UNCHANGED vars

Spec == Init /\ [][Start \/ Decide \/ Answer \/ Done]_vars

UnattendedRestrictedActionsNeedApproval ==
  phase = "ran" /\ origin \in Unattended /\ action \in Restricted => approved
AskStaysAsk == phase = "ran" /\ rule = "ask" => approved
NeverStaysNever == phase = "refused" \/ rule # "never"
CardKeepsOrigin == cardOrigin # "none" => cardOrigin = origin
AuditKeepsOrigin == phase \in {"refused", "ran"} => auditOrigin = origin

==================================================================================
