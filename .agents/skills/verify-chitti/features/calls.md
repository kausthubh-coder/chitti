# Calls

## Sub-features

- Call a bot: the phone button in the chat header (`Call <bot>`). A call opens full screen in that bot's chat (the whole screen on a phone, the chat column on desktop): the talking blob, captions (your last line, then the bot's current line), Sol's current step, a pending card, and Mute, Chat, End. Minimize (the chevron, Chat, Escape on web, system back on Android) shrinks it into a strip at the top of the chat with the bot's name, timer, voice wave, Mute (and Speaker on Android), End and a Full screen button; the line being spoken shows as a "Saying" bubble at the end of the chat. Web: `M` mutes while focus is in the call. Another chat or page shows a green bar ("Return to call") that opens the call full screen again.
- A bot calls you: its manager uses `call_me`; an open web app shows a full-screen ring (phone) or a toast (desktop) with the reason, Decline, Answer and "Text me instead". Android rings through FCM (`chitti_kind: call`).
- Chat items: "Call · 4 min" with what Sol did, Transcript and Call back; "Missed call", "Declined call", "Call didn't connect".
- During a call, typing in that bot's chat goes to the call (shown as `(typed)` in the transcript). Small `send`/`other` approvals settle by saying yes or no; pay and submit still need the card.
- After a call, Opus gets the transcript with the next message ("Calls since your last turn"). A missed or declined bot call makes the manager text instead.

## Android

- Calls run natively in `modules/chitti-notifications` (`ChittiCalls.kt`): WebRTC (`io.getstream:stream-webrtc-android`), the mic, the call setup with the Mac (`/api/calls`, `/answer`, `/connected`), mute and speaker. A `microphone` foreground service (`ChittiCallService`) keeps the call alive with the screen off and shows Android's ongoing-call notification with Hang up.
- A `call` push rings through the "Calls" channel (ringtone, CallStyle with Decline and Answer, full-screen intent). The full-screen intent opens `ChittiRingActivity`, a native ring screen that shows over the lock screen. Answer starts the call natively, then opens the app's `/call` route, which opens that bot's chat with the call full screen. `call-answered` and `call-ended` pushes stop the ring; `call-ended` also ends a call the app still holds. `call-ended` carries `status`; a missed bot call also carries a title, the reason and a path, and the phone posts "Missed call from <bot>" on the "Missed calls" channel (skipped when that bot's chat is open). Tapping it opens the chat. A declined call posts nothing.
- With the app open, React Native rings instead (`CallOverlay`). The call lives in the bot's chat (`b/[id].tsx`): `CallFull` (captions, Sol's step, pending card, Mute, Speaker, Chat, End) grows out of `CallStrip` and shrinks back into it, and system back minimizes instead of leaving. Full or minimized is JS state (`full` in `callStore.ts`); every new call starts full. Other screens show a green "Tap to return" bar.
- JS talks to the native call through `ChittiNotifications.startCall`, `answerCall`, `endCall`, `setCallMuted`, `setCallSpeaker`, `requestMicrophone` and the `onCallState` event (`src/features/call/callStore.ts`).

## How to get to it (user POV)

Open a bot's chat and press the phone button. To be called, tell a bot "call me about …".

## Driving it

Without model usage: `bun run build`, export `PORT` and `CHITTI_HOME` from `.env.local`, then `bun run e2e:call-view`. It starts Chitti on your dev port with the lab seed and a scripted fake voice, fakes WebRTC and the microphone in the page, and drives Chromium and Firefox at 390 and 1440 in light and dark: the call opens full screen with focus inside, Escape minimizes into the strip with focus on Full screen, captions stay in the chat, `M` mutes and unmutes, Full screen and Chat switch back and forth, another chat shows the return bar, and End in the strip hangs up. Screenshots, frames of both transitions and a video per browser land in `.agents/reports/call-view/`.

With the real voice (calls use Codex's realtime voice; the fake harness answers "Calls need the real Codex harness on this Mac."). Make a bot named `school`, then `bun run e2e:call <webUrl> [1440|390] [dark]`. The script feeds `say` recordings in as the microphone (Web Audio, no real mic), checks the call goes live, asks "what is seven times eight", waits for "56" in the transcript, hangs up and opens the transcript. `DELEGATE=1` also asks Sol to count the files in the bot's folder and waits for `call.did`. `RING="<message asking it to call you>"` makes the manager call instead, answers the ring and records its opener. Screenshots land in `.verify/call/`.

Each run spends a little of the ChatGPT plan (voice) and, with `DELEGATE` or `RING`, Sol or Opus usage.

## Gotchas

- `/api/calls*` require same origin; the Vite proxy keeps the Host header (`changeOrigin: false`) so dev works.
- The bot speaks first only once audio flows: the client posts `/api/calls/<id>/connected` when the peer connects, and Chitti sends the opener with `appendSpeech`.
- Calls need the ChatGPT backend's v3 protocol; v1 is refused there ("AVAS requires OpenAI-Alpha: quicksilver=v2").
- Tests: `bun test apps/server/src/calls/` uses `FakeVoice` through the real HTTP routes and websocket.
