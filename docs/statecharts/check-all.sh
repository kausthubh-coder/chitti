#!/bin/bash
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
tool=""
for candidate in "$HOME/.claude/skills/statechart/scripts/statechart" "$HOME/.agents/skills/statechart/scripts/statechart"; do
  if [ -x "$candidate" ]; then tool="$candidate"; break; fi
done
if [ -z "$tool" ]; then echo "statechart skill not found in ~/.claude/skills or ~/.agents/skills" >&2; exit 2; fi
out="$(mktemp -d "${TMPDIR:-/tmp}/chitti-models.XXXXXX")"
failed=0

run() {
  local folder="$1" spec="$2" config="$3" view="$4"
  local name="${config%.cfg}"
  local args=("$spec" --config "$config" --out "$out/$name")
  if [ -n "$view" ]; then args+=(--view "$view"); fi
  local status=0
  (cd "$here/$folder" && "$tool" "${args[@]}" >"$out/$name.log" 2>&1) || status=$?
  local report="$out/$name/report.md"
  local states
  states="$(grep -o -m1 'TLC reached [0-9,]* states' "$report" 2>/dev/null | grep -o '[0-9,]*' || true)"
  if [ "$status" -eq 0 ] && [ -n "$states" ] && ! grep -q -e '^## .* breaks$' -e '^## Rules not checked' "$report"; then
    printf '%-24s holds   %s states\n' "$name" "$states"
  else
    printf '%-24s FAILS   see %s\n' "$name" "$out/$name"
    failed=1
  fi
}

run bot BotAtWork.tla BotAtWork.cfg view.ts
run bot LoginSwitch.tla LoginSwitch.cfg ""
run voice VoiceTask.tla VoiceTask.cfg ""
run voice VoiceDecision.tla VoiceDecision.cfg ""
run voice CallLife.tla CallLife.cfg ""
run voice VoiceJobs.tla VoiceJobs.cfg ""
run screen TakeOver.tla TakeOver.cfg ""
run screen ViewerStream.tla ViewerStream.cfg ""
run bot WorkerClaims.tla WorkerClaims.cfg ""
run bot WorkerReports.tla WorkerReports.cfg ""
run bot SafeRestart.tla SafeRestart.cfg ""
run bot Delivery.tla Delivery.cfg ""
run bot StoppedJob.tla StoppedJob.cfg ""

run card CardLife.tla CardLife-stages-1-2.cfg view.ts
run card CardLife.tla CardLife.cfg view.ts
run card ApprovalExecution.tla ApprovalExecution.cfg ""
run card CodeStep.tla CodeStep.cfg ""
run card CodeBox.tla CodeBox.cfg ""
run card ApprovedCall.tla ApprovedCall.cfg ""
run card RunApproval.tla RunApproval.cfg ""
run card EmailEdit.tla EmailEdit.cfg ""
run card CardGroup.tla CardGroup.cfg group-view.ts
run signals Signals.tla Signals.cfg view.ts
run signals Signals.tla Signals-live.cfg ""
run signals WebhookRuns.tla WebhookRuns.cfg webhookView.ts
run routines TimedRuns.tla TimedRuns.cfg ""
run routines SetAside.tla SetAside.cfg ""
run handoff Handoff.tla Handoff.cfg view.ts
run handoff Inbox.tla Inbox.cfg ""
run reconnect Reconnect.tla Reconnect.cfg view.ts
run reconnect OutboundChat.tla OutboundChat.cfg ""
run reconnect Redial.tla Redial.cfg ""
run pairing DevicePairing.tla DevicePairing.cfg ""
run notice PhoneNotices.tla PhoneNotices.cfg view.ts
run notice AccountReconnect.tla AccountReconnect.cfg ""
run notice AccountReplacement.tla AccountReplacement.cfg ""

echo "reports: $out"
exit "$failed"
