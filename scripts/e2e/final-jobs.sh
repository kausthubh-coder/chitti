#!/bin/zsh
# final-jobs.sh <old checkout> [jobs]: real jobs on this checkout and on the old version, one at a time.
# <old checkout> is a worktree on the version production runs, set up with `bun run setup`. "-" tests only this checkout.
# With no jobs named, it runs every job three times and then the checks at the end. "stops" means the four stop jobs.
# RUNS=1 runs each job once. Needs CHITTI_CLAUDE_CONFIG_DIR, a signed-in Claude folder. Spends real usage.
# GUARD=<command> runs before each pair of runs and each check. When it fails, the test stops there.
# Results are saved after each job. Run the same command again to continue where it stopped.
A=${0:A:h:h:h}
RUNS=${RUNS:-3}
STOPS=(stops-greenhouse stops-lever stops-profile stops-delete)
JOBS=(sign-in viewer viewer-phone buy apply remember old-chat $STOPS)
[[ $1 == - || -d $1/scripts/e2e ]] || { echo "Give a checkout of the old version, or - for none."; exit 2 }
[[ -n $CHITTI_CLAUDE_CONFIG_DIR ]] || { echo "Set CHITTI_CLAUDE_CONFIG_DIR to a signed-in Claude folder."; exit 2 }
P=$1; shift
chosen=$#
if (( chosen )); then JOBS=($@); (( ${JOBS[(I)stops]} )) && JOBS=(${JOBS:#stops} $STOPS); fi
lock=${TMPDIR:-/tmp}/chitti-final.lock
if ! mkdir $lock 2>/dev/null; then
  if kill -0 $(cat $lock/pid 2>/dev/null) 2>/dev/null; then echo "Already running."; exit 2; fi
fi
echo $$ > $lock/pid
trap 'rm -rf $lock' EXIT
trap 'exit 130' INT TERM
cd $A && sha=$(git rev-parse --short=8 HEAD) || exit 1
out=$A/.agents/reports/real-jobs/final-$sha${DRY:+-dry}
mkdir -p $out/logs $out/shots
export CHITTI_HARNESS=real E2E_CLAUDE_FOLDER=$CHITTI_CLAUDE_CONFIG_DIR
unset CHITTI_SEED
load() { echo "$(date +%H:%M:%S) $1 load $(sysctl -n vm.loadavg | tr -d '{}') free $(memory_pressure -Q | tail -1 | grep -o '[0-9]*%')" | tee -a $out/load.txt }
guard() { [[ -z $GUARD ]] || $GUARD || { echo "Stopped by the guard before $1."; exit 4 } }
limited() { grep -qiE "usage limit|limit reached|hit your .*limit|weekly limit|session limit" $1 }

if [[ -z $DRY ]]; then
  if [[ ! -e $out/ready ]]; then
    bun install > $out/logs/install.txt 2>&1 && bun run --filter '@chitti/web' build > $out/logs/build.txt 2>&1 || { echo "The build failed, see $out/logs."; exit 1 }
    cp scripts/e2e/real-jobs.tsconfig.json apps/server/tsconfig.tmp.json
    (cd apps/server && bunx tsc -p tsconfig.tmp.json); types=$?
    rm -f apps/server/tsconfig.tmp.json
    [[ $types == 0 ]] || { echo "The job script doesn't match this main."; exit 1 }
    touch $out/ready
  fi
  if [[ $P != - ]]; then
    for f in real-jobs real-jobs-sites real-jobs-web real-jobs-viewer real-jobs-stops; do cp scripts/e2e/$f.ts $P/scripts/e2e/; done
    [[ -e $P/scripts/e2e/real-jobs-build.ts ]] || cp scripts/e2e/real-jobs-build.ts $P/scripts/e2e/
  fi
fi
run_job() { if [[ -n $DRY ]]; then $DRY $@; else bun scripts/e2e/real-jobs.ts $3; fi }

for n in {1..$RUNS}; do
  for job in $JOBS; do
    (( n % 2 )) && order=(new old) || order=(old new)
    [[ $P == - ]] && order=(new)
    [[ -s $out/new-$job-$n.json && ( $P == - || -s $out/old-$job-$n.json ) ]] || guard "$job, round $n"
    for v in $order; do
      name=$v-$job-$n
      [[ -s $out/$name.json ]] && continue
      [[ $v == new ]] && dir=$A || dir=$P
      cd $dir
      summary=.agents/reports/real-jobs/summary.json
      rm -f $summary .agents/reports/real-jobs/takeover-*.png(N)
      load "$name start"
      run_job $v $n $job > $out/logs/$name.txt 2>&1
      load "$name end"
      if limited $out/logs/$name.txt; then echo "The Claude login is at its limit, so $name was not saved. Run the same command later."; exit 3; fi
      [[ -s $summary ]] || { echo "$name left no result, see $out/logs/$name.txt"; exit 1 }
      for shot in .agents/reports/real-jobs/takeover-*.png(N); do cp $shot $out/shots/$name-${shot:t}; done
      cp $summary $out/$name.json.part && mv $out/$name.json.part $out/$name.json
      grep -E "^(finished|NOT FINISHED|secrets)" $out/logs/$name.txt
    done
  done
done
cd $A
bun scripts/e2e/compare-jobs.ts $out | tee $out/table.md
(( chosen )) && exit 0

check() {
  local name=$1; shift
  [[ -e $out/checks/$name.ok ]] && return
  mkdir -p $out/checks
  guard $name
  load "$name start"
  if [[ -n $DRY ]]; then echo "$@" > $out/logs/$name.txt; else "$@" > $out/logs/$name.txt 2>&1; fi
  local code=$?
  if limited $out/logs/$name.txt; then echo "The Claude login is at its limit during $name."; exit 3; fi
  if [[ $code == 0 ]]; then touch $out/checks/$name.ok; echo "pass $name"; else failed=1; echo "FAIL $name (exit $code), see $out/logs/$name.txt"; fi
}
failed=0
check hand-off bun scripts/e2e/confirm-action.ts opus sign-in
check memory bun run e2e:memory
check routine-session bun scripts/e2e/routine-session.ts opus
[[ -n $CODEX ]] && check routine-session-astra bun scripts/e2e/routine-session.ts astra
check web bun scripts/e2e/real-jobs.ts web
check passkey bun run e2e:logins
check duo bun run e2e:duo
check browser-runtime bun run e2e:browser-runtime
check permissions bun scripts/e2e/permissions.ts
check approval-review bun scripts/e2e/approvalReview.e2e.ts
exit $failed
