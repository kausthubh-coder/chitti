---- MODULE VoiceTask ----
EXTENDS Naturals
CONSTANTS Replies, MaxSaid, MaxSilent
VARIABLES live, held, line, talking, n, final, handed, answered, sent,
          handing, keeping, finished, inChat, queue, asked, playing, sounded, late, silent, aside, joining
vars == <<live, held, line, talking, n, final, handed, answered, sent,
          handing, keeping, finished, inChat, queue, asked, playing, sounded, late, silent, aside, joining>>
words == <<n, final, handed, answered, sent, handing, keeping, aside, joining>>
replies == <<finished, inChat, queue, asked, playing, sounded, late, silent>>

Said == 1..n
Fresh == Said \ handed
Owed == Fresh \ answered

Init ==
  /\ live = TRUE /\ held = FALSE /\ line = TRUE /\ talking = FALSE
  /\ n = 0 /\ final = {} /\ handed = {} /\ answered = {}
  /\ sent = [u \in 1..MaxSaid |-> 0]
  /\ handing = FALSE /\ keeping = FALSE
  /\ finished = {} /\ inChat = {} /\ queue = {} /\ asked = 0 /\ playing = 0 /\ sounded = {}
  /\ late = {} /\ silent = 0 /\ aside = {} /\ joining = {}

Send(us) == sent' = [u \in 1..MaxSaid |-> IF u \in us THEN sent[u] + 1 ELSE sent[u]]

Join(us) == handed' = handed \cup us /\ joining' = joining \cup us

CallerStarts ==
  /\ live /\ ~held /\ line /\ ~talking /\ n < MaxSaid
  /\ talking' = TRUE /\ n' = n + 1
  /\ UNCHANGED <<joining, aside, live, held, line, final, handed, answered, sent, handing, keeping>>
  /\ UNCHANGED replies

CutOff ==
  /\ live /\ line /\ talking /\ playing # 0 /\ playing' = 0
  /\ queue' = queue \cup {playing} /\ sounded' = sounded \ {playing} /\ late' = late \ {playing}
  /\ silent < MaxSilent /\ silent' = silent + 1
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, asked>> /\ UNCHANGED words

MeantForSomeoneElse ==
  /\ live /\ line /\ ~talking /\ final \ (handed \cup answered) # {}
  /\ aside' = IF joining = {} THEN aside \cup (final \ handed) ELSE aside
  /\ joining' = IF joining = {} THEN {} ELSE joining \cup (final \ handed)
  /\ answered' = answered \cup final /\ handed' = handed \cup final
  /\ UNCHANGED <<live, held, line, talking, n, final, sent, handing, keeping>>
  /\ UNCHANGED replies

CallerPauses ==
  /\ talking /\ talking' = FALSE
  /\ UNCHANGED <<live, held, line>> /\ UNCHANGED words /\ UNCHANGED replies

WordsSettle ==
  /\ live /\ line /\ ~talking /\ final # Said
  /\ final' = Said
  /\ UNCHANGED <<joining, aside, live, held, line, talking, n, handed, answered, sent, handing, keeping>>
  /\ UNCHANGED replies

VoiceAnswers ==
  /\ live /\ line /\ ~talking /\ final \ answered # {}
  /\ answered' = answered \cup final
  /\ UNCHANGED <<joining, aside, live, held, line, talking, n, final, handed, sent, handing, keeping>>
  /\ UNCHANGED replies

HandOffArrives ==
  /\ live /\ line /\ ~handing /\ n > 0
  /\ handing' = TRUE
  /\ UNCHANGED <<joining, aside, live, held, line, talking, n, final, handed, answered, sent, keeping>>
  /\ UNCHANGED replies

HandOffRuns ==
  /\ live /\ handing /\ handing' = FALSE
  /\ Join(Fresh)
  /\ UNCHANGED <<sent, aside, live, held, line, talking, n, final, answered, keeping>>
  /\ UNCHANGED replies

RequestGoes ==
  /\ live /\ joining # {} /\ ~talking
  /\ Send(joining \cup Fresh) /\ handed' = handed \cup Fresh /\ joining' = {}
  /\ UNCHANGED <<aside, live, held, line, talking, n, final, answered, handing, keeping>>
  /\ UNCHANGED replies

LineGoes(onHold) ==
  /\ live /\ line /\ line' = FALSE /\ held' = onHold
  /\ talking' = FALSE /\ final' = Said /\ keeping' = TRUE
  /\ queue' = queue \cup ({asked, playing} \ {0})
  /\ sounded' = sounded \ {playing} /\ late' = late \ {playing}
  /\ asked' = 0 /\ playing' = 0
  /\ UNCHANGED <<joining, aside, live, n, handed, answered, sent, handing, finished, inChat, silent>>

WordsKept ==
  /\ live /\ keeping /\ ~handing
  /\ keeping' = FALSE
  /\ Join(IF Owed = {} THEN {} ELSE Fresh)
  /\ UNCHANGED <<sent, aside, live, held, line, talking, n, final, answered, handing>>
  /\ UNCHANGED replies

LineOpens ==
  /\ live /\ ~line /\ ~keeping
  /\ line' = TRUE /\ held' = FALSE
  /\ UNCHANGED <<live, talking>> /\ UNCHANGED words /\ UNCHANGED replies

Reply(m) ==
  /\ m \notin finished /\ \E u \in Said: sent[u] > 0
  /\ finished' = finished \cup {m} /\ inChat' = inChat \cup {m}
  /\ queue' = IF live THEN queue \cup {m} ELSE queue
  /\ UNCHANGED <<live, held, line, talking, asked, playing, sounded, late, silent>> /\ UNCHANGED words

WaitedLongEnough(m) ==
  /\ live /\ line /\ m \in queue \ late /\ late' = late \cup {m}
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, queue, asked, playing, sounded, silent>>
  /\ UNCHANGED words

Ask(m) ==
  /\ live /\ line /\ (~talking \/ m \in late) /\ asked = 0 /\ playing = 0 /\ m \in queue
  /\ asked' = m /\ queue' = queue \ {m}
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, playing, sounded, late, silent>> /\ UNCHANGED words

StaysSilent ==
  /\ live /\ line /\ asked # 0 /\ silent < MaxSilent /\ silent' = silent + 1
  /\ queue' = queue \cup {asked} /\ asked' = 0
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, playing, sounded, late>> /\ UNCHANGED words

Sounds ==
  /\ live /\ line /\ asked # 0
  /\ playing' = asked /\ sounded' = sounded \cup {asked} /\ asked' = 0
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, queue, late, silent>> /\ UNCHANGED words

PlayEnds ==
  /\ playing # 0 /\ playing' = 0
  /\ UNCHANGED <<live, held, line, talking, finished, inChat, queue, asked, sounded, late, silent>>
  /\ UNCHANGED words

HangUp ==
  /\ live /\ live' = FALSE /\ line' = FALSE /\ held' = FALSE /\ talking' = FALSE
  /\ LET last == IF Owed = {} /\ joining = {} THEN {} ELSE Fresh
     IN Send(joining \cup last) /\ handed' = handed \cup last
  /\ joining' = {}
  /\ handing' = FALSE /\ keeping' = FALSE
  /\ queue' = {} /\ asked' = 0 /\ playing' = 0
  /\ UNCHANGED <<aside, n, final, answered, finished, inChat, sounded, late, silent>>

Next ==
  \/ CallerStarts \/ CallerPauses \/ WordsSettle \/ VoiceAnswers
  \/ HandOffArrives \/ HandOffRuns \/ RequestGoes \/ LineGoes(TRUE) \/ LineGoes(FALSE) \/ WordsKept \/ LineOpens
  \/ \E m \in Replies: Reply(m) \/ Ask(m) \/ WaitedLongEnough(m)
  \/ CutOff \/ MeantForSomeoneElse \/ StaysSilent
  \/ Sounds \/ PlayEnds \/ HangUp
  \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
  /\ \A m \in Replies: WF_vars(WaitedLongEnough(m)) /\ SF_vars(Ask(m))
  /\ WF_vars(Sounds) /\ WF_vars(PlayEnds) /\ WF_vars(LineOpens) /\ WF_vars(WordsKept) /\ WF_vars(HandOffRuns)

WordsReachTheBotOnce == \A u \in 1..MaxSaid: sent[u] <= 1
NoWordsLost == (~live \/ (~line /\ ~keeping)) => Owed = {}
RequestStaysWhole == \A u \in handed: u \in aside \/ (live /\ u \in joining) \/ (u \notin joining /\ sent[u] = 1)
ResultStaysInChat == finished \subseteq inChat
ResultIsSpokenOrWaiting == live => \A m \in finished: m \in queue \/ m = asked \/ m \in sounded
TalksOverHimOnlyAfterTheWait == [][asked' # 0 /\ asked = 0 => ~talking \/ asked' \in late]_vars
OtherPeoplesWordsStartNothing == \A u \in aside: sent[u] = 0
ResultIsNeverStuck == \A m \in Replies: (m \in finished /\ m \in queue) ~> (m \in sounded \/ ~live \/ ~line)
SilentWithoutALine == ~line => (playing = 0 /\ asked = 0)
====
