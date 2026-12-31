# Phone plugins

## Sub-features

- Ten plugins bots call as Chitti tools: `phone_apps`, `phone_alarms`, `phone_calendar`, `phone_contacts`, `phone_messages`, `phone_location`, `phone_notifications`, `phone_focus`, `phone_device`, `phone_open`.
- Android Phone screen (`/phone`, from Settings → Phone): a switch per plugin that asks Android for the permission (or opens the settings page for notification access and Do Not Disturb), the bots that may use it, Allow/Ask/Never per tool group, recent uses.
- Web Settings → Accounts and plugins → his phone: what the phone has on, which bots may use it, rules. Things can only be turned on from the phone.
- Cards: `phone-access` (No, Once, Always) when a bot lacks the plugin; an approval card when the rule is Ask (a text shows its exact words). Neither card holds the turn; Chitti runs the action on Allow/Approve and messages the bot the result.
- A text or notification about a code, password or sign-in reaches bots only as `[hidden: …]`, with its sender and time.

## How to get to it (user POV)

Phone: Settings → Phone. Web: Settings, Accounts and plugins, then the phone. A bot asks in chat ("set an alarm for 6:30").

## Driving it

Server only, no phone and no model usage (lab seed, fake harness):
1. Pretend to be a phone: `POST /api/commands` with `{"type":"device.register","device":{"id":"fake-phone-1","name":"Fake phone","platform":"android","pushToken":null,"plugins":["device","calendar"]}}`.
2. Make a bot call a tool: send it `phone: phone_device {"action":"status"}` (the fake harness calls that tool with that JSON).
3. Answer the `phone-access` card with `{"type":"access","decision":"always"}`, then `GET /api/phone/requests?device=fake-phone-1` with `x-chitti: 1` and `POST /api/phone/results` with `{"id":"<request id>","ok":true,"data":{"battery":64,"charging":false,"network":"Wi-Fi","ringer":"vibrate"}}`.
4. `/api/state`: the bot's `apps` has `phone.device`, `activity` has `phone.device device.status approved`, and the bot got a `[Phone] …Battery 64%…` message.

On the emulator (real Kotlin side):
1. Build and install the debug APK with `CHITTI_SERVER=http://localhost:$PORT` (see `android.md`), `adb reverse tcp:$PORT tcp:$PORT`.
2. Open `chitti://phone` and turn plugins on; allow Android's prompts. For Do Not Disturb and notifications Android opens a settings page; `adb shell cmd notification allow_dnd dev.kausthubh.chitti` and `adb shell cmd notification allow_listener dev.kausthubh.chitti/dev.kausthubh.chitti.notifications.ChittiNotificationListener` do the same from the Mac.
3. Send a lab bot `phone: phone_alarms {"action":"set","in_minutes":1,"label":"Test"}` and allow its card in the app. Within a minute the alarm notification rings with Stop and Snooze (`dumpsys notification --noredact | rg chitti-alarm`).
4. Calendar: `phone: phone_calendar {"action":"add","title":"Dentist","start":"<tomorrow>T14:00"}`, then `{"action":"events"}` lists it. Texts: `telephony sms 5551234 "Your verification code is 482913"` with the bound `agent-device` command, then `phone: phone_messages {"action":"read"}` shows that text as `[hidden: …]`.

5. Apps and screen: turn on the service with `adb shell settings put secure enabled_accessibility_services dev.kausthubh.chitti/dev.kausthubh.chitti.notifications.ChittiControlService`, then the plugin's switch in `chitti://phone`. Send a bot `phone: phone_apps {"action":"act","steps":[{"type":"open","app":"Settings"},{"type":"tap","name":"Network & internet"}]}`. The bot's face and a bar naming each step, with Stop, show at the bottom, Settings moves, and the bot's reply lists the screen. Repeat with `{"type":"open","app":"Chitti"}`: it has to be refused. Then send twelve steps, stop the bot with `turn.stop` through `/api/commands` while they run, and check that no `ChittiPhoneUse` step is logged a second later.

6. Access from the assistant: with the plugin on and the bot not allowed yet, open the assistant and ask for an app. The card shows in the sheet with Not now, Allow and Always allow, and the app opens after Allow. Then turn the service off and on in Android's settings without opening Chitti, open the assistant, and check that `/api/state` lists `apps` in the phone's `plugins` again and still has its push token.

## Gotchas

- Look at Apps and screen with `screencap`. `uiautomator dump` and `agent-device snapshot` may switch accessibility services off while they run (not tested here).
- `am force-stop` turns the accessibility service off, as Android does for every app. Put the `enabled_accessibility_services` setting back and relaunch the app.
- `adb logcat -s ChittiPhoneUse` shows how long each step and each screen read took. Time the phone with that: the fake bot spends about 8 seconds typing its reply.
- Android hides its permission questions from Chitti, so the reply says he has to answer them.

- Without FCM (no `firebase-service-account.json`) the phone only hears about requests over its WebSocket, so the app must be open; with FCM it works with the app closed.
- Location from the background needs "Allow all the time"; without it the phone answers only while Chitti is open.
- On his real phone, notification access is a restricted setting for a sideloaded app: App info → ⋮ → Allow restricted settings first.
- The emulator has no SIM: `messages.send` fails with "no signal" unless the emulator's modem is up (it usually is on Google APIs images).
