---- MODULE CallLife ----
EXTENDS Naturals, FiniteSets
CONSTANTS MaxAttempts, MaxDrops, MaxRestarts
VARIABLES phase, line, attempt, drops, opening, sockets, device, log, up, restarts, returning, message, textHim
vars == <<phase, line, attempt, drops, opening, sockets, device, log, up, restarts, returning, message, textHim>>

Phases == {"none", "ringing", "connecting", "live", "over"}
Lines == {"none", "opening", "waiting", "open", "held"}
Unended == {"none", "ringing", "live"}

Init ==
  /\ phase = "none" /\ line = "none" /\ attempt = 0 /\ drops = 0
  /\ opening = {} /\ sockets = {} /\ device = "away"
  /\ log = <<"none", 0>> /\ up = TRUE /\ restarts = 0 /\ returning = FALSE
  /\ message = 0 /\ textHim = 0

Logs(status) == log' = <<status, log[2]>>
Ends(status) ==
  /\ phase' = "over" /\ line' = "none" /\ sockets' = {}
  /\ log' = <<status, log[2] + 1>>

Opens ==
  /\ attempt < MaxAttempts /\ attempt' = attempt + 1
  /\ opening' = opening \cup {attempt + 1} /\ line' = "opening"

HeCalls ==
  /\ up /\ phase = "none" /\ phase' = "connecting" /\ Opens /\ Logs("ringing")
  /\ UNCHANGED <<drops, sockets, device, up, restarts, returning, message, textHim>>

BotRings ==
  /\ up /\ phase = "none" /\ phase' = "ringing" /\ Logs("ringing")
  /\ UNCHANGED <<line, attempt, opening, drops, sockets, device, up, restarts, returning, message, textHim>>

HePicksUp ==
  /\ up /\ phase = "ringing" /\ phase' = "connecting" /\ Opens
  /\ UNCHANGED <<drops, sockets, device, log, up, restarts, returning, message, textHim>>

NobodyPicksUp ==
  /\ up /\ phase = "ringing" /\ Ends("missed") /\ textHim' = textHim + 1
  /\ UNCHANGED <<attempt, opening, drops, device, up, restarts, returning, message>>

Wanted(a) == phase \in {"connecting", "live"} /\ line = "opening" /\ a = attempt

VoiceAnswers(a) ==
  /\ up /\ a \in opening /\ opening' = opening \ {a}
  /\ IF Wanted(a)
     THEN /\ line' = "open" /\ sockets' = sockets \cup {a} /\ phase' = "live"
          /\ log' = <<"live", log[2]>>
     ELSE UNCHANGED <<line, sockets, phase, log>>
  /\ UNCHANGED <<attempt, drops, device, up, restarts, returning, message, textHim>>

VoiceRefuses(a) ==
  /\ up /\ a \in opening /\ opening' = opening \ {a}
  /\ IF ~Wanted(a) THEN UNCHANGED <<phase, line, sockets, log, drops>>
     ELSE IF phase = "connecting" \/ drops >= MaxDrops THEN Ends("failed") /\ drops' = drops
     ELSE line' = "waiting" /\ drops' = drops + 1 /\ UNCHANGED <<phase, sockets, log>>
  /\ UNCHANGED <<attempt, device, up, restarts, returning, message, textHim>>

VoiceDrops ==
  /\ up /\ phase = "live" /\ line = "open"
  /\ IF drops >= MaxDrops THEN Ends("failed") /\ drops' = drops
     ELSE line' = "waiting" /\ sockets' = {} /\ drops' = drops + 1 /\ UNCHANGED <<phase, log>>
  /\ UNCHANGED <<attempt, opening, device, up, restarts, returning, message, textHim>>

TriesAgain ==
  /\ up /\ phase = "live" /\ line = "waiting" /\ device = "here" /\ Opens
  /\ UNCHANGED <<phase, drops, sockets, device, log, up, restarts, returning, message, textHim>>

HeChangesVoice ==
  /\ up /\ phase = "live" /\ line = "open" /\ Opens /\ sockets' = {} /\ drops' = 0
  /\ UNCHANGED <<phase, device, log, up, restarts, returning, message, textHim>>

HeHolds ==
  /\ up /\ phase = "live" /\ device = "here" /\ line # "held" /\ line' = "held" /\ sockets' = {} /\ drops' = 0
  /\ UNCHANGED <<phase, attempt, opening, device, log, up, restarts, returning, message, textHim>>

HeResumes ==
  /\ up /\ phase = "live" /\ device = "here" /\ line = "held" /\ Opens
  /\ UNCHANGED <<phase, drops, sockets, device, log, up, restarts, returning, message, textHim>>

DeviceComes ==
  /\ up /\ phase = "live" /\ device = "away" /\ device' = "here" /\ returning' = FALSE
  /\ UNCHANGED <<phase, line, attempt, opening, drops, sockets, log, up, restarts, message, textHim>>

DeviceGoes ==
  /\ device = "here" /\ device' = "away"
  /\ UNCHANGED <<phase, line, attempt, opening, drops, sockets, log, up, restarts, returning, message, textHim>>

DeviceStaysAway ==
  /\ up /\ phase = "live" /\ device = "away" /\ Ends("ended")
  /\ message' = IF returning THEN message + 1 ELSE message
  /\ returning' = FALSE
  /\ UNCHANGED <<attempt, opening, drops, device, up, restarts, textHim>>

HangsUp ==
  /\ up /\ phase \in {"connecting", "live"} /\ Ends("ended")
  /\ returning' = FALSE
  /\ UNCHANGED <<attempt, opening, drops, device, up, restarts, message, textHim>>

Declines ==
  /\ up /\ phase = "ringing" /\ Ends("declined") /\ textHim' = textHim + 1
  /\ UNCHANGED <<attempt, opening, drops, device, up, restarts, returning, message>>

ServerStops ==
  /\ up /\ restarts < MaxRestarts /\ up' = FALSE /\ restarts' = restarts + 1
  /\ phase' = "none" /\ line' = "none" /\ opening' = {} /\ sockets' = {} /\ device' = "away" /\ drops' = 0
  /\ returning' = FALSE
  /\ UNCHANGED <<attempt, log, message, textHim>>

ServerStarts ==
  /\ ~up /\ up' = TRUE
  /\ CASE log[1] = "live" -> phase' = "live" /\ line' = "waiting" /\ returning' = TRUE /\ UNCHANGED <<log, textHim>>
       [] log[1] = "ringing" ->
            /\ phase' = "over" /\ log' = <<"missed", log[2] + 1>> /\ textHim' = textHim + 1
            /\ UNCHANGED <<line, returning>>
       [] OTHER -> phase' = (IF log[1] = "none" THEN "none" ELSE "over") /\ UNCHANGED <<line, log, returning, textHim>>
  /\ UNCHANGED <<attempt, opening, drops, sockets, device, restarts, message>>

Next ==
  \/ HeCalls \/ BotRings \/ HePicksUp \/ NobodyPicksUp \/ Declines
  \/ \E a \in 1..MaxAttempts: VoiceAnswers(a) \/ VoiceRefuses(a)
  \/ VoiceDrops \/ TriesAgain \/ HeChangesVoice \/ HeHolds \/ HeResumes
  \/ DeviceComes \/ DeviceGoes \/ DeviceStaysAway \/ HangsUp
  \/ ServerStops \/ ServerStarts
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars
  /\ WF_vars(ServerStarts) /\ WF_vars(NobodyPicksUp) /\ WF_vars(DeviceStaysAway) /\ WF_vars(TriesAgain)
  /\ \A a \in 1..MaxAttempts: WF_vars(VoiceAnswers(a) \/ VoiceRefuses(a))

TypeOK == phase \in Phases /\ line \in Lines
OneVoiceAtMost == Cardinality(sockets) <= 1
AVoiceOnlyWhileTheLineIsOpen == sockets # {} <=> line = "open"
HoldAndTheEndAreSilent == (line = "held" \/ phase = "over") => sockets = {}
ACallEndsOnce == log[2] <= 1 /\ (log[1] \in Unended <=> log[2] = 0)
TheRecordMatchesTheCall == up =>
  /\ phase = "live" <=> log[1] = "live"
  /\ phase = "over" <=> log[2] = 1
ARestartKeepsALiveCall == [][(~up /\ up' /\ log[1] = "live") => phase' = "live"]_vars
HeHearsAboutADroppedCallOnce == message <= 1
AMissedCallBecomesOneText == textHim <= 1 /\ (log[1] = "missed" => textHim = 1)
NoCallRingsForever == (phase = "ringing") ~> (phase # "ringing")
NoCallWaitsForever == (log[1] = "live" /\ device = "away") ~> (device = "here" \/ log[2] = 1)
NoSilentLineForever ==
  (phase = "live" /\ line \in {"opening", "waiting"} /\ attempt < MaxAttempts)
    ~> (line \in {"open", "held"} \/ phase = "over" \/ device = "away" \/ ~up \/ attempt = MaxAttempts)
====
