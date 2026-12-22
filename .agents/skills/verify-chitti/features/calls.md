# Calls

## Sub-features

- Call a bot: the voice button at the end of the message box (`Call <bot>`), which is Send once there is text.
- Web: the header's name capsule (`.capsule`) grows into the call card in place, in 0.5 s: the face, a wave that follows the real sound (the bot's colour for the bot, green for him), the time, Sound and voice, Transcript, Mute and a red X (`End call`). It shrinks back when the call ends. Back and Screen stay beside it at 390. The transcript is closed until he opens it. `M` mutes while focus is in the card. Escape folds what is open.
- Android: the same capsule grows in the chat header (`CallCapsule.tsx`), with Call settings, Speaker, Transcript, Mute and End call under the wave. The chat moves down to make room. An open panel covers Back and Screen, and Back on the phone folds it.
- While it connects the card shows "Calling…" where the wave goes. A dropped connection shows "Reconnecting…".
- Another chat, Settings, or a page over the chat: a green pill at the top ("Return to call"). On Android the pill turns red and says "The call stopped" when a call fails while he is elsewhere; it opens the chat, which says why. Calling a second bot asks "End it and call <bot>?" with Stay, in that bot's own capsule.
- Sound and voice (Call settings on Android): on the web, Sound first when the browser can pick a speaker (Chrome) and there is more than one; then Voice, Speed, Language, then "How it's running" folded last (three lines at most). Settings → Calls lists each voice, why it isn't ready, and the ElevenLabs key.
- No voice ready: "No voice is available right now." with Open Settings.
- A bot calls you: its manager uses `call_me`; an open web app shows a full-screen ring (phone) or a toast (desktop) with the reason, Decline, Answer and "Text me instead". Android rings through FCM (`chitti_kind: call`).
- Chat items appear when a call is over: "Voice call" with its length, what was done and a folded Transcript; "Missed call", "Declined call", "Call didn't connect".
- He can talk over the bot or tap the bars (`Stop talking`). The bot stops, and a reply that arrives while he talks waits for a short gap, at most 10 seconds. Words he says to someone else in the room get no answer and start no work.
- A voice that drops mid-call is replaced in the same call: one short line, and his words reach the bot once. A message the bot sends for a routine or another thread is not read out.
- During a call, typing in that bot's chat goes to the same bot and stays silent on the call. One open send or small approval accepts a spoken yes or no after his device has played the question. A typed or spoken correction or a second card cancels it. Pay and submit still need the card. Check that private messages, codes and card answers are never read aloud.
- His words and the replies on a call are ordinary chat messages in the bot's session, so nothing is handed over after it. A missed or declined bot call makes the manager text instead.

## Voice

- Voice: profile → Voice has Pick for me or one of nine voices (Cove, Juniper, Maple, Spruce, Ember, Vale, Breeze, Arbor, Sol). Speed and language are in the call. A tap saves `bot.voiceSettings`; the next call uses it and other bots keep their own.
- An ended call is an item in the chat with its transcript.
- Call transcripts stay out of automatic shared memory. A restart keeps a live call open for 45 seconds and the app rejoins it. `bun scripts/calls.ts [count]` prints the last calls without words (`CHITTI_HOME` picks the data folder).
- Proof: `bun scripts/e2e/profile.ts [firefox]` (see `SKILL.md`), `bun test packages/core/src/voice.logic.test.ts packages/core/src/call.logic.test.ts apps/server/src/calls/`. Then on Android open a lab bot's details and check Voice, Calls and assistant and Call <bot>, which closes details and opens the chat with the call.

## Voice notes

- A bot sends one with `send_voice_note` (English, up to about 4 minutes), also from a routine. It appears as a player: play or pause, a wave to scrub, the length, "Show the words". Only one plays at a time, and a call pauses it.
- The sound is made on the Mac by Kokoro in its own process. The first note downloads the model (about 97 MB) to `~/.cache/chitti/kokoro`. A minute of sound takes about 25 seconds.
- Proof: `bun run build`, export `PORT` and `CHITTI_HOME` from `.env.local`, then `bun run e2e:voice-note` (makes a real note, plays it in Chromium and Firefox at 390 and 1440, light and dark; about 25 seconds). `bun test apps/server/src/voiceNotes` covers the tool. Screenshots land in `.agents/reports/voice-note/`. On Android the player is `features/voiceNote/` over `expo-audio`, which streams the file through a signed link; play, scrub, pause and play two notes in a row on the emulator.

## Phone assistant (opt-in)

Android Settings → Digital assistant ("Swipe from a corner to open the assistant") opens Android's Default apps. Chitti answers the corner swipe only after he picks it as the Digital assistant app. The sheet shares the current screen through Android Assist. "Stop sharing this screen" drops it for that session. "Keep talking in the background" hands the session to the call service, and Hang up ends it. Leaving the sheet with Home ends its call. When the screen turns off, the call moves to the call service and goes on, if Android allows its notification. Pick Chitti on the emulator before checking the sheet, and set the default back when done.

## Android

- Calls run natively in `modules/chitti-notifications`. `ChittiCalls.kt` has the microphone, one WebSocket to `/api/calls/<id>/audio` with sound both ways, and playback. `ChittiTelecom.kt` registers each call with Android as a self-managed phone call (`androidx.core.telecom`), which owns audio focus, routing, mute from a headset and holds. `ChittiCallService` (`phoneCall|microphone`) shows the ongoing call notification with the timer, Mute and Hang up, also on the lock screen.
- A real phone call coming in: Android offers to hold or end ours. On hold the card shows "On hold" with Resume call, the microphone is released and the voice hangs up on the Mac. Afterwards the call resumes by itself.
- Held to the ear with the earpiece on, the screen turns off. The Speaker button and Call settings → Sound choose the speaker, earpiece, Bluetooth or a headset.
- Losing the network shows "Reconnecting…" and the app rejoins the same call as soon as there is one, for up to 30 seconds.
- On phones that may cut background work (not a Google one, or battery use set to restricted) the card says so once, with Fix it and Not now.
- Always make two calls in a row without restarting the app. On 2026-12-21 every second call failed with "Android couldn't start call audio", because Android's registration of the first call never finished.
- To prove a network switch, set Settings → Custom address to `http://10.0.2.2:<PORT>` (a port forwarded with `adb reverse` never leaves the cable), then `adb shell svc wifi disable` and `enable` during a call. Check both directions: the sound and the transcript must keep going.
- Answer a simulated phone call by pressing Answer on the screen. `gsm accept` skips Android's hold.
- To prove calls with the screen off: `adb shell input keyevent KEYCODE_SLEEP`, `adb shell dumpsys deviceidle force-idle`, and afterwards `adb shell dumpsys deviceidle unforce`. Simulate a phone call with `adb emu gsm call 5551234`, press Answer on the phone, and end it with `gsm cancel 5551234`. Check audio both ways after each.
- After hangup, check that the service, the Telecom call, the wake lock and the audio track are gone (`dumpsys telecom`, `dumpsys media.audio_flinger`, `dumpsys power`).
- A `call` push rings through the "Calls" channel (ringtone, CallStyle with Decline and Answer, full-screen intent). The full-screen intent opens `ChittiRingActivity`, a native ring screen that shows over the lock screen. Answer starts the call natively, then opens the app's `/call` route, which opens that bot's chat with the call card. `call-answered` and `call-ended` pushes stop the ring; `call-ended` also ends a call the app still holds. `call-ended` carries `status`; a missed bot call also carries a title, the reason and a path, and the phone posts "Missed call from <bot>" on the "Missed calls" channel (skipped when that bot's chat is open). Tapping it opens the chat. A declined call posts nothing.
- With the app open, React Native rings instead (`Ringing.tsx`). `CallLayer.tsx` sits above every screen: the "Return to call" pill at the top of any screen but the bot's own chat, which moves down to make room. The call card itself is the chat's header (`CallCapsule.tsx`). Answering a second bot opens its chat, where its capsule asks. The open pane and the second-call question are JS state in `callStore.ts`; everything else comes from Kotlin.
- Open the Android assistant. Without a shared screen, voice can start while suggestions load. With a screen, the Mac routes it first. Check for silence at startup and no call tones or notification. The pill should show “Starting voice…” until live mic samples arrive, then “Listening”. Speak and check for “Hearing you”, green bars and a moving halo. The reply should show the bot’s name and color. Interrupt and check that input takes over. In silence the bars settle. Reduced motion keeps the labels. Verify that the wheel pauses voice, the keyboard stops it and dismissing releases the mic. A silent session leaves no chat item. A spoken session leaves one expandable voice card. Collect timing with the ChittiVoice log tag.
- Check that the assistant sheet opens with voice every time: `node scripts/e2e/assistant-sheet.mjs <agent-device command> <adb serial> [opens]`. It opens the sheet 17 times, leaving with Home each time. It passes only if every open logs `sheet created`, `voice armed` and `mic open` and shows Keep talking in the background. A sheet that survives Home would share the old screen with the bot. To check the screen timeout, set `adb shell settings put system screen_off_timeout 30000`, open the sheet, keep talking for 45 seconds and confirm that the call is still live, then put the old timeout back. Run the script with production JavaScript (`js_dev_mode_debug` false in the app's shared preferences, then relaunch). On 2026-12-21 the sheet opened without voice in 15 of 17 tries that way, while development JavaScript was slow enough to hide it.
- JS talks to the native call through `ChittiNotifications.startCall`, `answerCall`, `endCall`, `resumeCall`, `setCallMuted`, `setCallSound`, `interruptCall`, `callNeedsBattery`, `callBatteryAsked`, `requestMicrophone`, and the `onCallState` and `onVoiceLevel` events (`src/features/call/callStore.ts`).

## How to get to it (user POV)

Open a bot's chat and press the voice button in the message box (`Call <bot>`), or Call <bot> in its details. To be called, tell a bot "call me about …". On Android, swipe from a corner for the assistant once Chitti is the Digital assistant app.

## Driving it

Without model usage: `bun run build`, export `PORT` and `CHITTI_HOME` from `.env.local`, then `bun run e2e:call-view`. It starts Chitti on your dev port with the lab seed and scripted voices, fakes the microphone in the page, and drives Chromium and Firefox at 390 and 1440 in light and dark: Send and the voice button swapping, the capsule growing and shrinking back, the green wave, his words live and in the transcript, the reply playing, settings and How it's running, stopping the bot, a voice that dies and its replacement, Escape, `M`, another chat, the second-call question, the red X, and the Voice call card afterwards. To finish in 30 seconds, run the four parts side by side, each on its own free `PORT`: `bun apps/server/src/calls/callView.e2e.ts <chromium|firefox> <390|1440>`. Screenshots and a film per browser land in `.agents/reports/call-view/`.

With a real voice and a real bot: save an ElevenLabs key in the dev server's Settings → Calls (or sign Codex in), start dev with `CHITTI_HARNESS=real`, make a new bot, then `BOT=<id> VIDEO=1 bun run e2e:call <webUrl> [1440|390] [dark]`. Use a new bot each time. Real calls cost his ElevenLabs credits, so keep them few and short. The script plays `say` recordings into the page as the microphone: it says hello, asks for a reminder and waits to hear the result, asks for a long count and talks over it, then hangs up and checks that the request reached the bot once. It prints the time to first sound, the time from result to hearing it, how fast talking over the bot stopped it, and gaps in the sound. `--pin` records the installed Codex version after a pass on the Codex voice. Screenshots land in `.verify/call/`. Don't edit server files during a run, because dev restarts the server and drops the call.

How fast ElevenLabs answers: `bun scripts/e2e/voice-turns.ts <name> [patch.json] [turns]` talks to the real voice with the dev key and no bot. It plays the same `say` recordings every time and prints the time from his last sound to the first sound back, for small talk and for work, plus hand-offs and answers that cut into a pause. A full run is about two minutes of ElevenLabs credits. Pass `""` for the patch and turn numbers like `2,6` to run a few. The patch changes the agent or adds to the prompt, to compare two settings.

Requests he pauses inside: `bun scripts/e2e/voice-split.ts <name> [pauses] [calls at once] [requests]` makes 12 real calls through a whole server with the real voice and a stand-in manager. He says half a request, pauses 400 to 1,500 ms and says the rest. It prints whether the bot spoke in the pause and every message the manager got. Each case must end with one message that has both halves. It takes about 35 seconds and uses about 160 seconds of voice credits.

## Gotchas

- `/api/calls*` require same origin, and every write must be JSON. The Vite proxy keeps the Host header (`changeOrigin: false`) so dev works.
- Never test with the keychain entry `chitti-elevenlabs`; that is production's. A dev server uses `chitti-elevenlabs-dev`.
- Use `bun test apps/server/src/bots/unified.test.ts` for shared sessions, deduplication, privacy, approval safety and hangup. `bun test apps/server/src/calls/` uses `FakeVoice` through the real HTTP routes and WebSocket.
