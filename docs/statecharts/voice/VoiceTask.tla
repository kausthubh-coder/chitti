---- MODULE VoiceTask ----
EXTENDS Naturals

VARIABLES live, direct, received, sends, finished, inChat, staleSpeech,
          speaking, held, relayed, interrupted
vars == <<live, direct, received, sends, finished, inChat, staleSpeech,
          speaking, held, relayed, interrupted>>

Init ==
  /\ live = TRUE /\ direct \in BOOLEAN
  /\ received = FALSE /\ sends = 0
  /\ finished = FALSE /\ inChat = FALSE /\ staleSpeech = FALSE
  /\ speaking = FALSE /\ held = FALSE /\ relayed = FALSE /\ interrupted = FALSE

Transcript ==
  /\ live /\ ~received
  /\ received' = TRUE
  /\ sends' = IF direct THEN 1 ELSE sends
  /\ UNCHANGED <<live, direct, finished, inChat, staleSpeech, speaking, held, relayed, interrupted>>

Coordinate ==
  /\ live /\ (direct \/ received)
  /\ sends' = IF sends = 0 THEN 1 ELSE sends
  /\ UNCHANGED <<live, direct, received, finished, inChat, staleSpeech, speaking, held, relayed, interrupted>>

HangUp ==
  /\ live /\ live' = FALSE
  /\ held' = FALSE /\ speaking' = FALSE
  /\ UNCHANGED <<direct, received, sends, finished, inChat, staleSpeech, relayed, interrupted>>

CallerStarts ==
  /\ live /\ sends > 0 /\ ~speaking
  /\ speaking' = TRUE
  /\ UNCHANGED <<live, direct, received, sends, finished, inChat, staleSpeech, held, relayed, interrupted>>

CallerPauses ==
  /\ live /\ speaking
  /\ speaking' = FALSE /\ held' = FALSE
  /\ relayed' = (relayed \/ held)
  /\ UNCHANGED <<live, direct, received, sends, finished, inChat, staleSpeech, interrupted>>

Reply ==
  /\ sends > 0 /\ ~finished
  /\ finished' = TRUE /\ inChat' = TRUE
  /\ held' = (live /\ speaking)
  /\ LET relay == live /\ ~speaking IN
       /\ relayed' = relay
       /\ interrupted' = (relay /\ speaking)
       /\ staleSpeech' = (relay /\ ~live)
  /\ UNCHANGED <<live, direct, received, sends, speaking>>

Next == Transcript \/ Coordinate \/ HangUp \/ CallerStarts \/ CallerPauses \/ Reply \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

SingleDelivery == sends <= 1
DirectRequestSentOnce == direct /\ received => sends = 1
ResultStaysInChat == finished => inChat
NoSpeechAfterHangup == ~staleSpeech
WaitForPause == ~interrupted
RelayOnPause == live /\ finished /\ ~speaking => relayed
====
