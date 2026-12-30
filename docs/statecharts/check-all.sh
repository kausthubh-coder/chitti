#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tool=""
for candidate in "$HOME/.claude/skills/statechart/scripts/statechart" "$HOME/.agents/skills/statechart/scripts/statechart"; do
  if [ -x "$candidate" ]; then tool="$candidate"; break; fi
done
if [ -z "$tool" ]; then echo "statechart skill not found in ~/.claude/skills or ~/.agents/skills" >&2; exit 2; fi
out="$(mktemp -d "${TMPDIR:-/tmp}/chitti-models.XXXXXX")"
passed="$HOME/.cache/chitti/models"
mkdir -p "$passed"
tool_files="$(dirname "$(realpath "$tool")")"
tool_hash="$(cd "$tool_files" && find . -type f -not -path './test/*' -not -path './node_modules/*' | LC_ALL=C sort | tr '\n' '\0' | xargs -0 shasum -a 256 | shasum -a 256 | cut -c1-64)"
cacheable=1
if [ -n "${TLA2TOOLS:-}" ] || [ -n "${JAVA:-}" ]; then cacheable=0; fi
export here tool out passed tool_hash cacheable

inputs() {
  local spec="$1" config="$2" view="$3" sibling
  local files=("$config")
  if [ -n "$view" ]; then files+=("$view"); fi
  for sibling in *.tla; do
    if [ "$sibling" != "$spec" ] && grep -qw -- "${sibling%.tla}" "$spec"; then
      files+=(*.tla)
      break
    fi
  done
  echo "$tool_hash"
  shasum -a 256 "$spec" "${files[@]}"
}

run() {
  local folder="$1" spec="$2" config="$3" view="${4:-}"
  local name="${config%.cfg}"
  cd "$here/$folder"
  local key
  key="$(inputs "$spec" "$config" "$view" | shasum -a 256 | cut -c1-64)"
  if [ "$cacheable" = 1 ] && [ "${FRESH:-}" != 1 ] && [ -s "$passed/$key" ]; then
    printf '%-24s holds   %s states (same files passed before)\n' "$name" "$(cat "$passed/$key")"
    return 0
  fi
  local args=("$spec" --config "$config" --out "$out/$name")
  if [ -n "$view" ]; then args+=(--view "$view"); fi
  local status=0
  "$tool" "${args[@]}" >"$out/$name.log" 2>&1 || status=$?
  local report="$out/$name/report.md"
  local states
  states="$(grep -o -m1 'TLC reached [0-9,]* states' "$report" 2>/dev/null | grep -o '[0-9,]*' || true)"
  if [ "$status" -eq 0 ] && [ -n "$states" ] && ! grep -q -e '^## .* breaks$' -e '^## Rules not checked' "$report"; then
    printf '%-24s holds   %s states\n' "$name" "$states"
    if [ "$cacheable" = 1 ] && [ "$key" = "$(inputs "$spec" "$config" "$view" | shasum -a 256 | cut -c1-64)" ]; then
      echo "$states" >"$passed/$key.$$" && mv "$passed/$key.$$" "$passed/$key"
    fi
  else
    printf '%-24s FAILS   see %s\n' "$name" "$out/$name"
    return 1
  fi
}
export -f inputs run

failed=0
xargs -L 1 -P "${JOBS:-3}" bash -c 'set -euo pipefail; run "$@"' run <<'MODELS' || failed=1
bot BotAtWork.tla BotAtWork.cfg view.ts
bot LoginSwitch.tla LoginSwitch.cfg
voice VoiceTask.tla VoiceTask.cfg
voice VoiceDecision.tla VoiceDecision.cfg
voice CallLife.tla CallLife.cfg
voice VoiceJobs.tla VoiceJobs.cfg
screen TakeOver.tla TakeOver.cfg
screen ViewerStream.tla ViewerStream.cfg
bot WorkerClaims.tla WorkerClaims.cfg
bot WorkerReports.tla WorkerReports.cfg
bot SafeRestart.tla SafeRestart.cfg
bot Delivery.tla Delivery.cfg
bot StoppedJob.tla StoppedJob.cfg
card CardLife.tla CardLife-stages-1-2.cfg view.ts
card CardLife.tla CardLife.cfg view.ts
card ApprovalExecution.tla ApprovalExecution.cfg
card CodeStep.tla CodeStep.cfg
card CodeBox.tla CodeBox.cfg
card ApprovedCall.tla ApprovedCall.cfg
card RunApproval.tla RunApproval.cfg
card EmailEdit.tla EmailEdit.cfg
card CardGroup.tla CardGroup.cfg group-view.ts
signals Signals.tla Signals.cfg view.ts
signals Signals.tla Signals-live.cfg
signals WebhookRuns.tla WebhookRuns.cfg webhookView.ts
routines TimedRuns.tla TimedRuns.cfg
routines SetAside.tla SetAside.cfg
handoff Handoff.tla Handoff.cfg view.ts
handoff Inbox.tla Inbox.cfg
reconnect Reconnect.tla Reconnect.cfg view.ts
reconnect OutboundChat.tla OutboundChat.cfg
pairing DevicePairing.tla DevicePairing.cfg
phone PhoneApps.tla PhoneApps.cfg
notice PhoneNotices.tla PhoneNotices.cfg view.ts
notice AccountReconnect.tla AccountReconnect.cfg
notice AccountReplacement.tla AccountReplacement.cfg
MODELS

echo "reports: $out"
exit "$failed"
