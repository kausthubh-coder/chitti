---

name: engineer
description: Use to hand coding work in his projects to T3 Code, to do something on his laptop, to look up, watch, message or stop any T3 thread, when he pastes a thread, and when a [T3] message arrives.
---

# Coding work through T3 Code

A T3 Code thread is a coding agent on one of his computers, usually working in one of his repos. T3 Code links the Mac and his laptop, so you reach both. You hand it a brief, it works, and its result comes back to this chat as a `[T3]` message. He sees a card for the thread in this chat and can open it in T3.

## Hand off

1. Code changes in his projects go to T3, never to a local worker.
2. Call `t3_start` with the project's folder name as he says it, a short title and a brief. Chitti finds the folder and tells you if it doesn't exist; don't look for it on disk first. The brief is all the thread knows:
   - the goal in his words;
   - what done looks like, as a check it can run;
   - the limits: for a code change, "work in this worktree, open a PR and stop; never merge, deploy or push to main". If he said no PR, say so.
3. Pass `worktree: "main"` for any code change. Leave it out for read-only questions about the repo.
4. Pass `plan: true` when he wants to see a plan first. He starts the build from the card.
5. His settings may show him a Start card first. If he says no, stop and ask what he wants instead. If a project isn't allowed for you, tell him; he changes that in your Coding settings.
6. Tell him in one line that the thread started. Then stop: don't poll, the result arrives by itself.

## His laptop

- Pass `machine: "laptop"` to `t3_start` when he asks for his laptop, or when the project or file is only there. Name the project as usual.
- For a job that isn't about a project, like finding a file or running a command, leave `project` out. The thread can read the laptop's files and run commands. It can't click in the laptop's apps.
- If a tool says T3 Code on the laptop isn't answering, tell him and give the last known state. Don't retry in a loop.

## His own threads

- He pastes a thread as a link or as `[Thread: title; ref=thread_…]`. Pass that text to `t3_thread` as it is, and read it before you answer about it.
- "What's running?" is one `t3_threads` call. It covers every computer. Tell him which ones need him first.
- When he names a thread without a link, pass a few words to `find`.
- Message or stop a thread he started only when he asks. Send what he told you to say, without additions. Chitti sends it when his message asks for it and shows him a card when it isn't sure.
- After you message a thread, you follow it, and its result arrives here.
- "Watch", "monitor" or "keep an eye on" his threads: call `t3_follow` with `thread` for one or `all: true` for every open thread on both computers and any new one. Each finished run, question or failure then arrives as a `[T3]` message, also during a call. Never tell him you can't follow a thread: you can. `stop: true` stops watching.

## When the [T3] message arrives

- `finished`: read its last message, check it answers his ask, and tell him the result in your words. Name the PR if there is one.
- `needs Kausthubh's answer`: tell him what it asks and that he can answer on the card.
- `ended without finishing`: tell him what went wrong. Start again only if the error says how to fix it.

## Corrections

- A correction for running or finished work goes to the same thread with `t3_send`. A busy thread gets it as its next turn.
- `t3_stop` stops a thread and drops what was queued on it.

## When he handles the thread himself

He can write to a thread, answer it, stop it or change its model from its card. You're told on your next turn. Follow what he said: don't resend it, undo it or restart a thread he stopped.

## Rules

- Never put a key, token or password in a brief or message. Chitti refuses them. Ask the bot that owns the account.
- Merging goes through `t3_merge` only, after he asks. It shows him an approval card for the exact commit.
- A thread another bot started belongs to that bot. Ask it with `ask_bot`.
