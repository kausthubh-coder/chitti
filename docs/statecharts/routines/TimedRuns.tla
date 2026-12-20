---- MODULE TimedRuns ----
EXTENDS Naturals, Sequences

VARIABLES now, enabled, anchor, due, queue, running, revision
vars == <<now, enabled, anchor, due, queue, running, revision>>

Init ==
  /\ now = 0 /\ enabled = TRUE
  /\ anchor = 0 /\ due = FALSE
  /\ queue = <<>> /\ running = FALSE /\ revision = 0

Slot ==
  /\ now < 3
  /\ now' = now + 1
  /\ due' = enabled
  /\ UNCHANGED <<enabled, anchor, queue, running, revision>>

Request(manual) ==
  /\ manual \/ (enabled /\ anchor < now)
  /\ queue = <<>> /\ ~running
  /\ queue' = Append(queue, revision)
  /\ anchor' = now /\ due' = FALSE
  /\ UNCHANGED <<now, enabled, running, revision>>

Tick == Request(FALSE)
RunNow == Request(TRUE)

Start ==
  /\ queue # <<>> /\ ~running
  /\ queue' = Tail(queue) /\ running' = TRUE
  /\ anchor' = now /\ due' = FALSE
  /\ UNCHANGED <<now, enabled, revision>>

EndOrRestart ==
  /\ running' = FALSE
  /\ UNCHANGED <<now, enabled, anchor, due, queue, revision>>

PauseOrReschedule ==
  /\ enabled /\ revision < 2
  /\ enabled' \in BOOLEAN
  /\ revision' = revision + 1
  /\ queue' = <<>>
  /\ anchor' = IF enabled' THEN now ELSE anchor
  /\ due' = FALSE
  /\ UNCHANGED <<now, running>>

Resume ==
  /\ ~enabled
  /\ enabled' = TRUE
  /\ anchor' = now /\ due' = FALSE
  /\ UNCHANGED <<now, queue, running, revision>>

Webhook == UNCHANGED vars

Next == Slot \/ Tick \/ RunNow \/ Start \/ EndOrRestart \/ PauseOrReschedule \/ Resume \/ Webhook
SingleRequest == Len(queue) + (IF running THEN 1 ELSE 0) <= 1
NoStaleRequest == \A i \in DOMAIN queue : queue[i] = revision
DueAfterReplay == due = (enabled /\ anchor < now)
====
