---- MODULE ReviewedSteps ----
EXTENDS Naturals
VARIABLES kind, decision, live, claimed, fresh, preflight, sent, verified
vars == <<kind, decision, live, claimed, fresh, preflight, sent, verified>>

Init == /\ kind \in {"picker", "skills"} /\ decision = "open"
        /\ live = FALSE /\ claimed = FALSE /\ fresh = TRUE /\ preflight = FALSE /\ sent = 0 /\ verified = TRUE
Limit == IF kind = "picker" THEN 1 ELSE 2

Decide == /\ decision = "open" /\ decision' \in {"approve","decline"}
          /\ UNCHANGED <<kind, live, claimed, fresh, preflight, sent, verified>>
Expire == /\ fresh /\ fresh' = FALSE
          /\ UNCHANGED <<kind, decision, live, claimed, preflight, sent, verified>>
Start(matches) ==
  /\ decision = "approve" /\ fresh /\ ~claimed
  /\ (kind = "picker" \/ matches)
  /\ live' = TRUE /\ claimed' = TRUE /\ preflight' = matches
  /\ UNCHANGED <<kind, decision, fresh, sent, verified>>
Step(current, sameInput) ==
  /\ live /\ fresh /\ sent < Limit /\ current
  /\ (kind = "skills" \/ sameInput)
  /\ verified' = (verified /\ fresh /\ current /\ (kind = "skills" \/ sameInput))
  /\ sent' = sent + 1
  /\ UNCHANGED <<kind, decision, live, claimed, fresh, preflight>>
Stop == /\ live /\ live' = FALSE
        /\ UNCHANGED <<kind, decision, claimed, fresh, preflight, sent, verified>>

Next == Decide \/ Expire \/ Stop \/ (\E m \in BOOLEAN : Start(m))
        \/ (\E c, i \in BOOLEAN : Step(c, i)) \/ UNCHANGED vars
ReviewedOnce == sent > 0 => (claimed /\ decision = "approve" /\ sent <= Limit)
EachStepMatches == sent > 0 => verified
AllSkillsReviewed == kind = "skills" /\ claimed => preflight
====
