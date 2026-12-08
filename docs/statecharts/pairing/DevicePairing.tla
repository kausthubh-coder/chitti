---- MODULE DevicePairing ----
EXTENDS Naturals

CONSTANT Lifetime
VARIABLES phase, clock, redemptions, approved, keyStored, hasSession
vars == <<phase, clock, redemptions, approved, keyStored, hasSession>>

Init ==
  /\ phase = "code"
  /\ clock = 0
  /\ redemptions = 0
  /\ approved = FALSE
  /\ keyStored = FALSE
  /\ hasSession = FALSE

Redeem ==
  /\ phase = "code"
  /\ redemptions' = redemptions + 1
  /\ phase' = "pending"
  /\ UNCHANGED <<clock, approved, keyStored, hasSession>>

Wait ==
  /\ phase = "pending"
  /\ clock < Lifetime - 1
  /\ clock' = clock + 1
  /\ UNCHANGED <<phase, redemptions, approved, keyStored, hasSession>>

Expire ==
  /\ phase = "pending"
  /\ clock = Lifetime - 1
  /\ clock' = Lifetime
  /\ phase' = "expired"
  /\ UNCHANGED <<redemptions, approved, keyStored, hasSession>>

Deny ==
  /\ phase = "pending"
  /\ phase' = "denied"
  /\ UNCHANGED <<clock, redemptions, approved, keyStored, hasSession>>

Cancel ==
  /\ phase = "pending"
  /\ phase' = "cancelled"
  /\ UNCHANGED <<clock, redemptions, approved, keyStored, hasSession>>

Approve ==
  /\ phase = "pending"
  /\ clock < Lifetime
  /\ phase' = "approved"
  /\ approved' = TRUE
  /\ keyStored' = TRUE
  /\ UNCHANGED <<clock, redemptions, hasSession>>

SignIn ==
  /\ keyStored
  /\ hasSession' = TRUE
  /\ UNCHANGED <<phase, clock, redemptions, approved, keyStored>>

Done ==
  /\ phase \in {"denied", "expired", "cancelled"} \/ hasSession
  /\ UNCHANGED vars

Next == Redeem \/ Wait \/ Expire \/ Deny \/ Cancel \/ Approve \/ SignIn \/ Done
Spec == Init /\ [][Next]_vars

CodeWorksOnce == redemptions <= 1
OnlyApprovedPhonesSignIn == hasSession => approved
PendingHasNoTrustedKey == phase = "pending" => ~keyStored
ClosedRequestHasNoTrustedKey == phase \in {"denied", "expired", "cancelled"} => ~keyStored
ExpiredRequestNotApproved == approved => clock < Lifetime
====
