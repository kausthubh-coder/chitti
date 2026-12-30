---- MODULE PhoneApps ----
EXTENDS Naturals

VARIABLES turn, hold, req, reqFor, asks, phone, job, known, stop, off, cmd, stopped, restarted, refused

vars == <<turn, hold, req, reqFor, asks, phone, job, known, stop, off, cmd, stopped, restarted, refused>>

\* hold numbers each time a bot takes the phone: the PHONE lease in phone.ts, sent as `hold`.
\* known, stop and off are what PhoneUse.kt remembers. cmd is a Stop on its way from the phone to the Mac.
Init ==
  /\ turn = "off" /\ hold = 0 /\ req = "none" /\ reqFor = 0 /\ asks = 0
  /\ phone = "resting" /\ job = 0 /\ known = 0 /\ stop = FALSE /\ off = FALSE
  /\ cmd = 0 /\ stopped = {} /\ restarted = FALSE /\ refused = FALSE

HeAsks ==
  /\ turn = "off" /\ hold < 3
  /\ turn' = "on" /\ hold' = hold + 1
  /\ UNCHANGED <<req, reqFor, asks, phone, job, known, stop, off, cmd, stopped, restarted, refused>>

\* execute() in phone.ts.
BotSendsSteps ==
  /\ turn = "on" /\ req = "none" /\ asks < 4
  /\ req' = "waiting" /\ reqFor' = hold /\ asks' = asks + 1
  /\ UNCHANGED <<turn, hold, phone, job, known, stop, off, cmd, stopped, restarted, refused>>

\* pull() hands a request out once. begin() forgets a Stop only for a new hold.
PhoneTakes ==
  /\ phone # "working" /\ req = "waiting"
  /\ known' = reqFor
  /\ stop' = (stop /\ known = reqFor)
  /\ IF stop'
       THEN /\ phone' = "listening" /\ req' = "none"
            /\ refused' = (refused \/ reqFor \notin stopped)
            /\ UNCHANGED <<job, off, restarted>>
       ELSE /\ phone' = "working" /\ req' = "sent" /\ job' = reqFor /\ off' = FALSE
            /\ restarted' = (restarted \/ reqFor \in stopped)
            /\ UNCHANGED refused
  /\ UNCHANGED <<turn, hold, reqFor, asks, cmd, stopped>>

WorkEnds ==
  /\ phone' = "listening" /\ off' = FALSE
  /\ req' = IF req = "sent" THEN "none" ELSE req
  /\ UNCHANGED <<turn, hold, reqFor, asks, job, known, stop, cmd, stopped, restarted, refused>>

\* No fairness: steps may take any time, so a Stop can't lean on them running out.
PhoneFinishes == phone = "working" /\ ~stop /\ ~off /\ WorkEnds
PhoneHalts == phone = "working" /\ (stop \/ off) /\ WorkEnds

\* stillWanted() in phone.ts answers stopWhenCalledOff() in ChittiPhone.kt.
PhoneHearsItIsOver ==
  /\ phone = "working" /\ req # "sent" /\ ~off
  /\ off' = TRUE
  /\ UNCHANGED <<turn, hold, req, reqFor, asks, phone, job, known, stop, cmd, stopped, restarted, refused>>

HePressesStopOnThePhone ==
  /\ phone # "resting" /\ turn = "on" /\ known = hold /\ ~stop
  /\ stop' = TRUE /\ cmd' = known /\ stopped' = stopped \cup {known}
  /\ UNCHANGED <<turn, hold, req, reqFor, asks, phone, job, known, off, restarted, refused>>

\* turn.stop aborts the call, which drops its request, and releases the phone.
TurnEnds == turn' = "off" /\ req' = "none"

StopArrives ==
  /\ cmd # 0 /\ cmd' = 0
  /\ IF turn = "on" /\ hold = cmd THEN TurnEnds ELSE UNCHANGED <<turn, req>>
  /\ UNCHANGED <<hold, reqFor, asks, phone, job, known, stop, off, stopped, restarted, refused>>

StopIsLost ==
  /\ cmd # 0 /\ cmd' = 0
  /\ UNCHANGED <<turn, hold, req, reqFor, asks, phone, job, known, stop, off, stopped, restarted, refused>>

HeStopsItElsewhere ==
  /\ turn = "on" /\ TurnEnds
  /\ stopped' = stopped \cup {hold}
  /\ UNCHANGED <<hold, reqFor, asks, phone, job, known, stop, off, cmd, restarted, refused>>

BotIsDone ==
  /\ turn = "on" /\ req = "none" /\ TurnEnds
  /\ UNCHANGED <<hold, reqFor, asks, phone, job, known, stop, off, cmd, stopped, restarted, refused>>

\* The 45 seconds in execute().
MacStopsWaiting ==
  /\ req # "none" /\ req' = "none"
  /\ UNCHANGED <<turn, hold, reqFor, asks, phone, job, known, stop, off, cmd, stopped, restarted, refused>>

Rests ==
  /\ phone' = "resting"
  /\ UNCHANGED <<turn, hold, req, reqFor, asks, job, known, stop, off, cmd, stopped, restarted, refused>>

\* next() answers 204 once nobody holds the phone. A phone that can't reach the Mac gives up by itself.
PhoneHearsItIsFree == phone = "listening" /\ turn = "off" /\ Rests
PhoneLosesTheMac == phone = "listening" /\ Rests

Next ==
  \/ HeAsks \/ BotSendsSteps \/ PhoneTakes \/ PhoneFinishes \/ PhoneHalts \/ PhoneHearsItIsOver
  \/ HePressesStopOnThePhone \/ StopArrives \/ StopIsLost \/ HeStopsItElsewhere \/ BotIsDone
  \/ MacStopsWaiting \/ PhoneHearsItIsFree \/ PhoneLosesTheMac
  \/ UNCHANGED vars

Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(PhoneHalts) /\ WF_vars(PhoneHearsItIsOver) /\ WF_vars(PhoneHearsItIsFree)

StoppedStaysStopped == ~restarted
AskingAgainWorks == ~refused
StopReachesThePhone == (phone = "working" /\ job \in stopped) ~> (phone # "working")
ThePhoneIsHisAgain == (<>[](turn = "off")) => (<>[](phone = "resting"))
====
