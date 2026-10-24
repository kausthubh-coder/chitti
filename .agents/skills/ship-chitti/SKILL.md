---

name: ship-chitti
description: "Ship Chitti: merge the PR, deploy the server and web app to the Mac's LaunchAgent service, build the Android APK when it changed, check production, clean up. Use only when Kausthubh says ship, deploy, release, or merge and deploy."
---

# Ship: Chitti

Until `scripts/service.mjs` exists (it arrives with the LaunchAgent stage), ship stops after step 2 and says so.

"Ship" is the go for every step below. When a step fails because of this change, fix it, rerun the checks, carry on.
1. **Ready.**
   - `git status` is clean; `git fetch origin && git rebase origin/main` (never force-push a branch someone else uses).
   - `bun run check` passes.
   - Every changed feature was driven with `verify-chitti` and has evidence.
   - `git log --oneline origin/main..HEAD` lists what goes out. Note which surfaces it touches: server, web, Android.
   - Rollback: the previous release is the commit `~/.chitti/release` names; `node scripts/service.mjs deploy <sha>` puts it back.
2. **Land.** Push the branch, open or update the PR (`gh pr create --fill` or `gh pr view`), wait for CI with `gh pr checks --watch`, then `gh pr merge --squash`. Every change goes through a PR.
3. **Deploy** the server and web app: `node scripts/service.mjs deploy origin/main`. It checks out that commit into `~/.chitti/app`, installs, builds the web app, restarts the `box.chitti` LaunchAgent and waits for `/api/health` to report the new version. Watch it to the end.
4. **Android**, only when `apps/android/**` or `packages/core/**` changed: follow "Release build" in `apps/android/README.md`, then install it on the emulator and check it opens.
5. **Check production**, read-only: `curl -s http://127.0.0.1:4870/api/health` shows the new version; `curl -sI https://chitti.taile36082.ts.net/` answers 200.
6. **Main checkout.** If `~/dev/chitti` is clean and on `main`: `git -C ~/dev/chitti pull --ff-only`. Otherwise leave it and say so.
7. **Clean up.** Delete the merged branch locally and on the remote (`git push origin --delete <branch>`). List this worktree for removal later; a thread can't remove its own.
8. **Report** in a few lines: what shipped, to which surfaces, the evidence, anything skipped.

Never force-push, never skip checks.
