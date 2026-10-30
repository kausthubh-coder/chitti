# Chitti features

| Feature                                                      | File             | Proven by                                                                                                                            |
| ------------------------------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Chat with a bot (manager and Sol, streaming, steps line)     | `chat.md`        | `bun run e2e` (money step), real-harness drive                                                                                       |
| Cards: questions, approvals, blocked                         | `cards.md`       | `bun run e2e` (inbox, infra steps)                                                                                                   |
| Calls: call a bot, bots call you, transcripts                | `calls.md`       | `bun test apps/server/src/calls/`, `bun run e2e:call <webUrl>`                                                                       |
| Bots: sidebar order, new bot, details, delete                | `bots.md`        | `bun run e2e` (sheet step), screenshots                                                                                              |
| Memory: global and bot scopes, move, edit, pin, delete       | `memory.md`      | `node scripts/e2e/memory.mjs <webUrl>`, memory behavior tests                                                                        |
| Search (Ctrl K)                                              | `search.md`      | `bun run e2e` (last step)                                                                                                            |
| Connections: accounts, rules, access, logins, activity       | `connections.md` | screenshots, `bun run e2e:logins`, gateway tests                                                                                     |
| Phone plugins: alarms, calendar, texts, location and more    | `phone.md`       | `bun test apps/server/src/phone/`, emulator drive in `phone.md`                                                                      |
| Chitti plugins: handoffs between bots, T3 Code threads       | `plugins.md`     | `bun test apps/server/src/handoff/ apps/server/src/t3/`, `node scripts/e2e/plugins.mjs <webUrl>`, real-harness drive in `plugins.md` |
| Usage: share, limits, history                                | `usage.md`       | screenshots, `/api/usage` on the lab seed                                                                                            |
| Android app: every phone screen, notifications, take over    | `android.md`     | `scripts/e2e/adb.sh` drives, emulator screenshots                                                                                    |
| Glass UI (Beta): bubble glass toggle on web and Android      | `glass.md`       | screenshots on and off in Chromium, WebKit, Firefox and the emulator, `bun test apps/web/src/ui/liquid.logic.test.ts`                |
| School and study bots: Chrome, sign-in, kriyan, lesson pages | `school.md`      | `bun run e2e:logins`, planner tests, real-harness drive                                                                              |
