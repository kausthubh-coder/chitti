---

name: ship-chitti
description: "Ship Chitti: merge the PR, deploy the server and web app to the Mac's LaunchAgent service, build the Android APK when it changed, check production, clean up. Use only when Kausthubh says ship, deploy, release, or merge and deploy."
---

# Ship: Chitti

"Ship" is the go for every step below. When a step fails because of this change, fix it, rerun the checks, carry on.
1. **Ready.**
   - `git status` is clean; `git fetch origin && git rebase origin/main` (never force-push a branch someone else uses).
   - `bun run check` passes.
   - Every changed feature was driven with `verify-chitti` and has evidence.
   - When the diff touches code a model in `docs/statecharts/` names, `verify-models` passes on this commit.
   - `git log --oneline origin/main..HEAD` lists what goes out. Note which surfaces it touches: server, web, Android.
   - Save the production Tailscale HTTPS origin in `~/.config/chitti/public-url`, as a single line without a trailing slash. Deploy and Android release read it as `CHITTI_PUBLIC_URL`.
   - Rollback: the previous release is the commit `~/.chitti/release` names; `node scripts/service.mjs deploy <sha>` puts it back.
2. **Land.** Push the branch, open or update the PR (`gh pr create --fill` or `gh pr view`), wait for CI with `gh pr checks --watch`, then `gh pr merge --squash`. Every change goes through a PR.
3. **Deploy** the server and web app: `node scripts/service.mjs deploy origin/main`. Watch it to the end.
   - It builds that commit in its own folder, `~/.chitti/versions/<sha>`, so the running version keeps its files. It then asks the server for a safe point, restarts the `box.chitti` LaunchAgent and waits for `/api/health` to report the new version.
   - At a safe point no tool call is running. Working bots stop between two calls and carry on in the same turn after the restart, with their workers, Chrome tabs and typed text. It usually takes seconds.
   - It prints `waiting: ...` while something is in the way: he has Take over, a call or a meeting, a bot doing what he just approved, or one call that runs for minutes. Bots keep working meanwhile. After 30 minutes it gives up, names what was in the way, and the old version keeps running. Run it again later.
   - `--now` skips the wait and can cut a bot off in the middle of a step, so a half-typed form can be lost. Use it only when he says so.
   - "asking for a safe point got ..." means the running server refused, and nothing was stopped. 401 is a wrong token and 403 is the server's access rules: both are bugs in Chitti to fix, not a reason for `--now`. 404 means the running version is from before safe points. For that one, check that `node scripts/service.mjs status` shows an empty `busy`, then deploy once with `--now`.
   - A second deploy takes over from one that is still waiting.
4. **Android**, only when `apps/android/**` or `packages/core/**` changed: bump `version` and `android.versionCode` in `apps/android/app.json` (in the PR), then `bun run android:release`. It prints the APK path (`~/.chitti/releases/chitti-<version>.apk`) and the signing certificate, and writes `~/.chitti/releases/latest.json`. That publishes the update: every installed app checks `/api/android/latest` on launch and when it returns to the foreground (at most every 6 hours), downloads the APK from the Mac in the background, checks its SHA-256, and shows "Chitti <version> is ready" with Update. Update installs without a prompt once the phone runs a build Chitti installed itself, and opens Android's prompt otherwise. So build a release only from a merged `main`, and never with `CHITTI_RELEASES` unset for a test build. Install it on a reserved emulator (`s=$(emu get --who "chitti/ship")`, then `adb -s "$s" install -r <apk>`) and check it opens and connects (see `verify-chitti`, `features/android.md`). The emulator keeps its saved server, so it may connect to production and register as a device: open the app and look, send nothing, and run `emu done "$s"` afterward. Attach the APK to a GitHub release: `gh release create v<version> <apk> --notes "<what changed>"`.
5. **Check production**, read-only: `node scripts/service.mjs status` shows the new version; `curl -s http://127.0.0.1:4870/api/health`; `node scripts/service.mjs serve` publishes the `svc:chitti` Tailscale Service at the address in `CHITTI_PUBLIC_URL`. From the Mac itself that address answers `/api/health` with 403: the Mac's node is tagged `tag:mac-mini`, so Tailscale gives it no user, and Chitti only answers people. That 403 is expected; `tailscale serve status` listing `svc:chitti` proxying to `127.0.0.1:4870` is the tailnet check. The public link: `curl -s -o /dev/null -w '%{http_code}' https://chitti.kausthubh2007.workers.dev/device-sign-in` returns 200, and `https://chitti.kausthubh2007.workers.dev/api/bots` must not return 200 without a device session. When `deploy/cloudflare/worker/` changed, run `node scripts/service.mjs worker-deploy` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set (ask him for a token through a private card; never write it to a file in the repo).
6. **Main checkout.** If `~/dev/chitti` is clean and on `main`: `git -C ~/dev/chitti pull --ff-only`. Otherwise leave it and say so.
7. **Clean up.** Delete the merged branch locally and on the remote (`git push origin --delete <branch>`). If you built Android here, free its 3 GB once nothing else runs here: `rm -rf node_modules apps/android/android` (`bun run setup` brings them back). List this worktree for removal later; a thread can't remove its own.
8. **Report** in a few lines: what shipped, to which surfaces, the evidence, anything skipped.

Never force-push, never skip checks.
