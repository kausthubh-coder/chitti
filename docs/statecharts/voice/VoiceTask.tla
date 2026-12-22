---- MODULE VoiceTask ----
EXTENDS Naturals
CONSTANTS Replies, MaxSaid
VARIABLES live, held, line, talking, n, final, handed, answered, sent,
          handing, keeping, finished, inChat, queue, asked, playing, sounded
vars == <<live, held, line, talking, n, final, handed, answered, sent,
          handing, keeping, finished, inChat, queue, asked, playing, sounded>>
words == <<n, final, handed, answered, sent, handing, keeping>>
replies == <<finished, inChat, queue, asked, playing, sounded>>

Said == 1..n
Fresh == Said \ handed
Owed == Fresh \ answered

Init ==
  /\ live = TRUE /\ held = FALSE /\ line = TRUE /\ talking = FALSE
  /\ n = 0 /\ final = {} /\ handed = {} /\ answered = {}
  /\ sent = [u \in 1..MaxSaid |-> 0]
  /\ handing = FALSE /\ keeping = FALSE
  /\ finished = {} /\ inChat = {} /\ queue = {} /\ asked = 0 /\ playing = 0 /\ sounded = {}

Pass(us) ==
  /\ handed' = handed \cup us
  /\ sent' = [u \in 1..MaxSaid |-> IF u \in us THEN sent[u] + 1 ELSE sent[u]]

CallerStarts ==
  /\ live /\ ~held /\ line /\ ~talking /\ n < MaxSaid
  /\ talking' = TRUE /\ n' = n + 1 /\ playing' = 0
  /\ UNCHANGED <<live, held, line, final, handed, answered, sent, handing, keeping,
                 finished, inChat, queue, asked, sounded>>

CallerPauses ==
  /\ talking /\ talking' = FALSE
  /\ UNCHANGED <<live, held, line>> /\ UNCHANGED words /\ UNCHANGED replies

WordsSettle ==
  /\ live /\ line /\ ~talking /\ final # Said
  /\ final' = Said
  /\ UNCHANGED <<live, held, line, talking, n, handed, answered, sent, handing, keeping>>
  /\ UNCHANGED replies

VoiceAnswers ==
  /\ live /\ line /\ ~talking /\ final \ answered # {}
  /\ answered' = answered \cup final
  /\ UNCHANGED <<live, held, line, talking, n, final, handed, sent, handing, keeping>>
  /\ UNCHANGED replies

HandOffArrives ==
  /\ live /\ line /\ ~handing /\ n > 0
  /\ handing' = TRUE
  /\ UNCHANGED <<live, held, line, talking, n, final, handed, answered, sent, keeping>>
  /\ UNCHANGED replies

HandOffRuns ==
  /\ live /\ handing /\ handing' = FALSE
  /\ Pass(Fresh)
  /\ UNCHANGED <<live, held, line, talking, n, final, answered, keeping>>
  /\ UNCHANGED replies

LineGoes(onHold) ==
  /\ live /\ line /\ line' = FALSE /\ held' = onHold
  /\ talking' = FALSE /\ final' = Said /\ keeping' = TRUE
  /\ queue' = IF asked = 0 THEN queue ELSE queue \cup {asked}
  /\ asked' = 0 /\ playing' = 0
  /\ UNCHANGED <<live, n, handed, answered, sent, handing, finished, inChat, sounded>>

WordsKept ==
  /\ live /\ keeping /\ ~handing
  /\ keeping' = FALSE
  /\ Pass(IF Owed = {} THEN {} ELSE Fresh)
  /\ UNCHANGED <<live, held, line, talking, n, final, answered, handing>>
  /\ UNCHANGED replies

LineOpens ==
  /\ live /\ ~line /\ ~keeping
  /\ line' = TRUE /\ held' = FALSE
  /\ UNCHANGED <<live, talking>> /\ UNCHANGED words /\ UNCHANGED replies

Reply(m) ==
  /\ m \notin finished /\ handed # {}
  /\ finished' = finished \cup {m} /\ inChat' = inChat \cup {m}
  /\ queue' = IF live THEN queue \cup {m} ELSE queue
  /\ UNCHANGED <<live, held, line, talking, asked, playing, sounded>> /\ UNCHANGED words

Ask(m) ==
  /\ live /\ line /\ ~talking /\ asked = 0 /\ playing = 0 /\ m \in queue
  /\ asked' = m /\ queue' = queue \ {m}
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, playing, sounded>> /\ UNCHANGED words

Sounds ==
  /\ live /\ line /\ ~talking /\ asked # 0
  /\ playing' = asked /\ sounded' = sounded \cup {asked} /\ asked' = 0
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, queue>> /\ UNCHANGED words

PlayEnds ==
  /\ playing # 0 /\ playing' = 0
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, queue, asked, sounded>>
  /\ UNCHANGED words

HangUp ==
  /\ live /\ live' = FALSE /\ line' = FALSE /\ held' = FALSE /\ talking' = FALSE
  /\ Pass(IF Owed = {} THEN {} ELSE Fresh)
  /\ handing' = FALSE /\ keeping' = FALSE
  /\ queue' = {} /\ asked' = 0 /\ playing' = 0
  /\ UNCHANGED <<n, final, answered, finished, inChat, sounded>>

Next ==
  \/ CallerStarts \/ CallerPauses \/ WordsSettle \/ VoiceAnswers
  \/ HandOffArrives \/ HandOffRuns \/ LineGoes(TRUE) \/ LineGoes(FALSE) \/ WordsKept \/ LineOpens
  \/ \E m \in Replies: Reply(m) \/ Ask(m)
  \/ Sounds \/ PlayEnds \/ HangUp
  \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

WordsReachTheBotOnce == \A u \in 1..MaxSaid: sent[u] <= 1
NoWordsLost == (~live \/ (~line /\ ~keeping)) => Owed = {}
ResultStaysInChat == finished \subseteq inChat
ResultIsSpokenOrWaiting == live => \A m \in finished: m \in queue \/ m = asked \/ m \in sounded
WaitForPause == ~(talking /\ playing # 0)
SilentWithoutALine == ~line => (playing = 0 /\ asked = 0)
====
