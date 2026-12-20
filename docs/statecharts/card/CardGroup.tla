---- MODULE CardGroup ----
EXTENDS Naturals, FiniteSets

CONSTANTS ChartRun, GroupLimit

VARIABLES outside, cards, seen, group, acted

vars == <<outside, cards, seen, group, acted>>

Similar == {"draft", "request", "extra", "copy"}
Ids == Similar \cup {"outside"}
PostOrder == [draft |-> 1, request |-> 2, extra |-> 3, copy |-> 4, outside |-> 5]
LinkedIn == outside \in {"wrong-profile", "wrong-step", "unverified", "application"}
GroupKey == IF LinkedIn THEN <<"jobs", "images", "owner">> ELSE <<"inbox", "send", "mail">>
Answers == {"approve", "decline"}
Surfaces == {"web", "android", "notification", "call"}

OutsideKinds ==
  IF ChartRun THEN {"different-account"}
  ELSE {"different-account", "different-action", "pay", "submit", "merge",
        "answer-on-card", "review-in-chat", "no-account", "phone-waiter", "question",
        "wrong-profile", "wrong-step", "unverified", "application"}

Action(id) ==
  IF LinkedIn THEN
    CASE id # "outside" -> "images"
      [] outside = "wrong-step" -> "saves"
      [] outside = "application" -> "submit"
      [] OTHER -> "images"
  ELSE IF id # "outside" THEN "send"
  ELSE CASE outside = "different-action" -> "other"
         [] outside \in {"pay", "submit", "merge"} -> outside
         [] OTHER -> "send"

Account(id) ==
  IF LinkedIn THEN (IF id = "outside" /\ outside = "wrong-profile" THEN "another" ELSE "owner")
  ELSE IF id # "outside" THEN "mail"
  ELSE CASE outside = "different-account" -> "work"
         [] outside = "no-account" -> ""
         [] OTHER -> "mail"

Key(id) == <<IF LinkedIn THEN "jobs" ELSE "inbox", Action(id), Account(id)>>

CanGroup(id) ==
  /\ (id # "outside" \/ outside \notin {"answer-on-card", "review-in-chat", "question"})
  /\ IF LinkedIn THEN Action(id) \in {"images", "saves"} /\ (id # "outside" \/ outside # "unverified")
                 ELSE Action(id) \in {"send", "other"}
  /\ Account(id) # ""
  /\ cards[id].waiter \in {"tool", "message"}

Matches(id, key) ==
  /\ cards[id].status = "open"
  /\ ~cards[id].held
  /\ CanGroup(id)
  /\ Key(id) = key

Part(id, key) ==
  Cardinality({earlier \in Ids : Matches(earlier, key) /\ PostOrder[earlier] < PostOrder[id]}) \div GroupLimit

CrossesParts(listed, key) ==
  \E a, b \in listed : Matches(a, key) /\ Matches(b, key) /\ Part(a, key) # Part(b, key)

StartCard(id, open) ==
  [status |-> IF open THEN "open" ELSE "unposted",
   waiter |-> CASE id = "draft" -> "tool"
                [] id = "outside" /\ outside = "phone-waiter" -> "phone"
                [] OTHER -> "message",
   held |-> FALSE, closes |-> 0, answer |-> "none", together |-> 0,
   toolAnswers |-> 0, queueEntries |-> 0]

NoView == [ids |-> {}, posted |-> {}, key |-> <<>>]
NoPress == [via |-> "none", answer |-> "none", key |-> <<>>, accepted |-> FALSE,
            closed |-> {}, changed |-> {}, postedLater |-> {}, tooBig |-> FALSE, crossesParts |-> FALSE]

Init ==
  /\ outside \in OutsideKinds
  /\ \E extraOpen \in IF ChartRun THEN {FALSE} ELSE BOOLEAN :
       cards = [id \in Ids |-> StartCard(id, id \in {"draft", "request", "outside"}
                                           \/ (id = "extra" /\ extraOpen))]
  /\ seen = NoView /\ group = NoPress /\ acted = {}

ReviewGroup ==
  /\ seen = NoView
  /\ LET shown == {id \in Ids : Matches(id, GroupKey) /\ Part(id, GroupKey) = 0}
     IN /\ Cardinality(shown) >= 2
        /\ seen' = [ids |-> shown, posted |-> {id \in Ids : cards[id].status # "unposted"},
                    key |-> GroupKey]
  /\ UNCHANGED <<outside, cards, group, acted>>

ReviewOpen == seen # NoView /\ group = NoPress

Close(card, reason, answer, together) ==
  [card EXCEPT !.status = reason, !.closes = @ + 1, !.answer = answer, !.together = together]

RouteAnswer(card) ==
  CASE card.waiter = "tool" -> [card EXCEPT !.toolAnswers = @ + 1]
    [] card.waiter = "message" -> [card EXCEPT !.queueEntries = @ + 1]
    [] OTHER -> card

AnswerOne(id, answer) ==
  /\ ReviewOpen /\ cards[id].status = "open"
  /\ cards' = [cards EXCEPT ![id] = RouteAnswer(Close(@, "answered", answer, 0))]
  /\ UNCHANGED <<outside, seen, group, acted>>

AnswerInChat == \E id \in seen.ids, answer \in Answers : AnswerOne(id, answer)
AnswerFromNotification == \E id \in seen.ids, answer \in Answers : AnswerOne(id, answer)

WaitTimesOut ==
  /\ ReviewOpen
  /\ \E id \in seen.ids :
       /\ cards[id].status = "open" /\ cards[id].waiter = "tool"
       /\ cards' = [cards EXCEPT ![id] = Close(@, "expired", "none", 0)]
       /\ UNCHANGED <<outside, seen, group, acted>>

WithdrawWaiters ==
  /\ ReviewOpen
  /\ LET lost == {id \in Ids : cards[id].status = "open" /\ (cards[id].waiter = "tool" \/ cards[id].held)}
     IN /\ lost # {}
        /\ cards' = [id \in Ids |-> IF id \in lost
                                     THEN Close(cards[id], "withdrawn", "none", 0)
                                     ELSE cards[id]]
        /\ UNCHANGED <<outside, seen, group, acted>>

YouPressStop == WithdrawWaiters
ChittiRestarts == WithdrawWaiters

YouTakeOver ==
  /\ ReviewOpen
  /\ \E id \in seen.ids :
       /\ cards[id].status = "open" /\ ~cards[id].held
       /\ cards' = [cards EXCEPT ![id].held = TRUE, ![id].waiter = "message"]
       /\ UNCHANGED <<outside, seen, group, acted>>

BotReplacesRequest ==
  /\ ReviewOpen
  /\ cards["request"].status = "open" /\ cards["copy"].status = "unposted"
  /\ cards' = [cards EXCEPT !["request"] = Close(@, "superseded", "none", 0),
                            !["copy"] = StartCard("copy", TRUE)]
  /\ UNCHANGED <<outside, seen, group, acted>>

BotPostsAnother ==
  /\ ReviewOpen
  /\ cards["extra"].status = "unposted"
  /\ cards' = [cards EXCEPT !["extra"] = StartCard("extra", TRUE)]
  /\ UNCHANGED <<outside, seen, group, acted>>

CloseForGroup(card, answer, together) == RouteAnswer(Close(card, "answered", answer, together))

GroupPress(via, answer, listed) ==
  LET eligible == {id \in listed : Matches(id, seen.key)}
      tooBig == Cardinality(listed) > GroupLimit
      crossesParts == CrossesParts(listed, seen.key)
      accepted == via \in {"web", "android"} /\ eligible # {} /\ ~tooBig /\ ~crossesParts
      closed == IF accepted THEN eligible ELSE {}
  IN /\ cards' = [id \in Ids |-> IF id \in closed
                                   THEN CloseForGroup(cards[id], answer, Cardinality(closed))
                                   ELSE cards[id]]
     /\ group' = [via |-> via, answer |-> answer, key |-> seen.key, accepted |-> accepted,
                   closed |-> closed,
                   changed |-> {id \in closed : cards[id].closes > 0 \/ cards[id].held},
                   postedLater |-> closed \ seen.posted, tooBig |-> tooBig, crossesParts |-> crossesParts]
     /\ UNCHANGED <<outside, seen, acted>>

YouPressGroupAnswer ==
  /\ ReviewOpen
  /\ LET crossPartPairs == {pair \in {{a, b} : a, b \in Ids} : CrossesParts(pair, seen.key)}
         requests == IF ChartRun THEN {seen.ids}
                     ELSE {seen.ids, {"draft", "outside"}, seen.ids \cup {"outside"}, Similar} \cup crossPartPairs
     IN \E via \in Surfaces, answer \in Answers, listed \in requests :
       GroupPress(via, answer, listed)

BotActs ==
  /\ group # NoPress
  /\ LET approved == {id \in Ids : cards[id].answer = "approve"}
     IN /\ approved \ acted # {}
        /\ acted' = acted \cup approved
  /\ UNCHANGED <<outside, cards, seen, group>>

Done == group # NoPress /\ UNCHANGED vars

Next ==
  \/ ReviewGroup
  \/ AnswerInChat \/ AnswerFromNotification \/ WaitTimesOut \/ YouPressStop \/ ChittiRestarts
  \/ YouTakeOver \/ BotReplacesRequest \/ BotPostsAnother \/ YouPressGroupAnswer
  \/ BotActs
  \/ Done

AllowAllOnlyWhatHeSaw == group.closed \subseteq seen.ids

OneGroupPerAnswer == (group.tooBig \/ group.crossesParts) => ~group.accepted /\ group.closed = {}

ChangedItemDropsOut == group.changed = {} /\ group.postedLater = {}

OnlySimilarGrouped ==
  \A id \in group.closed :
    /\ Key(id) = group.key
    /\ (id \in Similar \/ outside \notin {"answer-on-card", "review-in-chat", "question"})
    /\ IF LinkedIn THEN id \in Similar /\ Action(id) = "images" /\ Account(id) = "owner"
                   ELSE Action(id) \in {"send", "other"}
    /\ Account(id) # ""
    /\ cards[id].waiter \in {"tool", "message"}

NoGroupAnswerFromNotificationOrVoice ==
  group.via \in {"notification", "call"} => ~group.accepted /\ group.closed = {}

OneCloseEvent == \A id \in Ids : cards[id].closes <= 1

EachWaiterHearsOnce ==
  \A id \in group.closed :
    /\ cards[id].status = "answered" /\ cards[id].answer = group.answer
    /\ cards[id].together = Cardinality(group.closed)
    /\ cards[id].toolAnswers = (IF cards[id].waiter = "tool" THEN 1 ELSE 0)
    /\ cards[id].queueEntries = (IF cards[id].waiter = "message" THEN 1 ELSE 0)

SendsOnlyOnApproval ==
  \A id \in acted : cards[id].status = "answered" /\ cards[id].answer = "approve"

ChartView ==
  IF group # NoPress THEN
    <<"finished", CASE group.accepted -> group.answer
                     [] group.via \in {"notification", "call"} -> "wrong-surface"
                     [] OTHER -> "empty">>
  ELSE <<seen.ids, {id \in seen.ids : Matches(id, seen.key)}>>

====
