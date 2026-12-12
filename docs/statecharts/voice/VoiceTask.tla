---- MODULE VoiceTask ----
EXTENDS Naturals

VARIABLES live, direct, received, sends, finished, inChat, staleSpeech
vars == <<live, direct, received, sends, finished, inChat, staleSpeech>>

Init ==
  /\ live = TRUE /\ direct \in BOOLEAN
  /\ received = FALSE /\ sends = 0
  /\ finished = FALSE /\ inChat = FALSE /\ staleSpeech = FALSE

Transcript ==
  /\ live /\ ~received
  /\ received' = TRUE
  /\ sends' = IF direct THEN 1 ELSE 0
  /\ UNCHANGED <<live, direct, finished, inChat, staleSpeech>>

Coordinate ==
  /\ live /\ received /\ (direct \/ sends = 0)
  /\ sends' = IF direct THEN sends ELSE sends + 1
  /\ UNCHANGED <<live, direct, received, finished, inChat, staleSpeech>>

HangUp ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<direct, received, sends, finished, inChat, staleSpeech>>

Reply ==
  /\ sends > 0 /\ ~finished
  /\ finished' = TRUE /\ inChat' = TRUE
  /\ LET relay == live IN staleSpeech' = (relay /\ ~live)
  /\ UNCHANGED <<live, direct, received, sends>>

Next == Transcript \/ Coordinate \/ HangUp \/ Reply \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

DirectRequestSentOnce == direct /\ received => sends = 1
ResultStaysInChat == finished => inChat
NoSpeechAfterHangup == ~staleSpeech
====
