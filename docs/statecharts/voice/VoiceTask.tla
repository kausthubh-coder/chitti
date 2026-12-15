---- MODULE VoiceTask ----
EXTENDS Naturals

VARIABLES live, received, sends, finished, inChat, staleSpeech,
          speaking, held, relayed, interrupted
vars == <<live, received, sends, finished, inChat, staleSpeech,
          speaking, held, relayed, interrupted>>

Init ==
  /\ live = TRUE
  /\ received = FALSE /\ sends = 0
  /\ finished = FALSE /\ inChat = FALSE /\ staleSpeech = FALSE
  /\ speaking = FALSE /\ held = FALSE /\ relayed = FALSE /\ interrupted = FALSE

Transcript ==
  /\ live /\ ~received
  /\ received' = TRUE
  /\ sends' = 1
  /\ UNCHANGED <<live, finished, inChat, staleSpeech, speaking, held, relayed, interrupted>>

Coordinate ==
  /\ live
  /\ sends' = IF sends = 0 THEN 1 ELSE sends
  /\ UNCHANGED <<live, received, finished, inChat, staleSpeech, speaking, held, relayed, interrupted>>

HangUp ==
  /\ live /\ live' = FALSE
  /\ held' = FALSE /\ speaking' = FALSE
  /\ UNCHANGED <<received, sends, finished, inChat, staleSpeech, relayed, interrupted>>

CallerStarts ==
  /\ live /\ sends > 0 /\ ~speaking
  /\ speaking' = TRUE
  /\ UNCHANGED <<live, received, sends, finished, inChat, staleSpeech, held, relayed, interrupted>>

CallerPauses ==
  /\ live /\ speaking
  /\ speaking' = FALSE /\ held' = FALSE
  /\ relayed' = (relayed \/ held)
  /\ UNCHANGED <<live, received, sends, finished, inChat, staleSpeech, interrupted>>

Reply ==
  /\ sends > 0 /\ ~finished
  /\ finished' = TRUE /\ inChat' = TRUE
  /\ held' = (live /\ speaking)
  /\ LET relay == live /\ ~speaking IN
       /\ relayed' = relay
       /\ interrupted' = (relay /\ speaking)
       /\ staleSpeech' = (relay /\ ~live)
  /\ UNCHANGED <<live, received, sends, speaking>>

Next == Transcript \/ Coordinate \/ HangUp \/ CallerStarts \/ CallerPauses \/ Reply \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

SingleDelivery == sends <= 1
DirectRequestSentOnce == received => sends = 1
ResultStaysInChat == finished => inChat
NoSpeechAfterHangup == ~staleSpeech
WaitForPause == ~interrupted
RelayOnPause == live /\ finished /\ ~speaking => relayed
====
