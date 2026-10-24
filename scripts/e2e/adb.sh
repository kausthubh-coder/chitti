#!/bin/zsh
# usage: scripts/e2e/adb.sh <ui|tap x y|tapon "label"|text "..."|key CODE|shot name|open path|back>
set -e
ADB=${ADB:-$HOME/Library/Android/sdk/platform-tools/adb}
DEV=${CHITTI_EMULATOR:-emulator-5580}
OUT=${0:a:h}/../../.verify/android
mkdir -p $OUT
ui() { $ADB -s $DEV exec-out uiautomator dump /dev/tty 2>/dev/null | python3 -c '
import sys,re
for m in re.finditer(r"(?:text|content-desc)=\"([^\"]+)\"[^>]*bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"", sys.stdin.read()):
  l,x1,y1,x2,y2=m.group(1),*map(int,m.groups()[1:])
  print(f"{(x1+x2)//2} {(y1+y2)//2}\t{l[:70]}")'; }
case $1 in
  ui) ui ;;
  tap) $ADB -s $DEV shell input tap $2 $3 ;;
  tapon) xy=$(ui | awk -F'\t' -v l="$2" '$2==l {print $1; exit}'); [ -n "$xy" ] || { echo "no element labelled $2" >&2; exit 1; }; $ADB -s $DEV shell input tap ${=xy} ;;
  text) $ADB -s $DEV shell input text "${2// /%s}" ;;
  key) $ADB -s $DEV shell input keyevent $2 ;;
  back) $ADB -s $DEV shell input keyevent KEYCODE_BACK ;;
  open) $ADB -s $DEV shell am start -a android.intent.action.VIEW -d "chitti:/$2" dev.kausthubh.chitti >/dev/null 2>&1 ;;
  shot) $ADB -s $DEV exec-out screencap -p > $OUT/$2.png && echo $OUT/$2.png ;;
  *) echo "usage: $0 ui|tap x y|tapon label|text s|key CODE|back|open /path|shot name" >&2; exit 2 ;;
esac
