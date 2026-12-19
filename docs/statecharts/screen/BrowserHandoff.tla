---- MODULE BrowserHandoff ----
EXTENDS Naturals
VARIABLES card, waiting, cooling, attention, phase, correction, carried, delivered
vars == <<card, waiting, cooling, attention, phase, correction, carried, delivered>>

Init == /\ card = 0 /\ waiting = 0 /\ cooling = FALSE /\ attention = FALSE
        /\ phase = "running" /\ correction = FALSE /\ carried = FALSE /\ delivered = FALSE

\* cards.ts need_you joins matching requests, timeout holds off repeats until a user event or expiry.
Ask == /\ phase = "running" /\ cooling = FALSE /\ waiting < 2
       /\ card' = IF waiting = 0 THEN card + 1 ELSE card
       /\ waiting' = waiting + 1
       /\ UNCHANGED <<cooling, attention, phase, correction, carried, delivered>>
Timeout == /\ card > 0 /\ card' = 0 /\ waiting' = 0 /\ cooling' = TRUE /\ attention' = TRUE
           /\ UNCHANGED <<phase, correction, carried, delivered>>
Clear == /\ cooling' = FALSE /\ attention' = FALSE
Reset == /\ cooling /\ Clear /\ UNCHANGED <<card, waiting, phase, correction, carried, delivered>>

\* runner.ts waitForMac retains accepted messages for drain after Give back.
Steer == /\ phase = "running" /\ correction' = TRUE /\ Clear
         /\ UNCHANGED <<phase, waiting, card, carried, delivered>>
Take == /\ phase = "running" /\ phase' = "human" /\ carried' = correction /\ Clear
        /\ waiting' = 0 /\ card' = 0 /\ UNCHANGED <<correction, delivered>>
Give == /\ phase = "human" /\ phase' = "resumed" /\ delivered' = carried /\ carried' = FALSE
        /\ UNCHANGED <<waiting, card, attention, cooling, correction>>
Stop == /\ phase' = "stopped" /\ carried' = FALSE /\ waiting' = 0 /\ card' = 0
        /\ UNCHANGED <<correction, delivered, attention, cooling>>

Next == Ask \/ Timeout \/ Reset \/ Steer \/ Take \/ Give \/ Stop
Spec == Init /\ [][Next]_vars
OneCard == card <= 1
NoRepeatedPrompt == attention => card = 0
ResumeHearsCorrection == phase = "resumed" => delivered = correction
StopDiscardsCarry == phase = "stopped" => carried = FALSE
====
