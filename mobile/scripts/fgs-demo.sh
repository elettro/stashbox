#!/usr/bin/env bash
# Records the Play "foreground service: media playback" demo on an emulator:
# start the radio, go Home (music keeps playing), use the notification controls,
# then lock the phone and show the lock screen controls.
set -u
OUT=${OUT:-fgs-out}
mkdir -p "$OUT"
APK=$1
PKG=com.stashbox.radio
n=0
shot() { n=$((n+1)); adb exec-out screencap -p > "$OUT/$(printf %02d $n)-$1.png"; }
dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/ui-$1.xml" >/dev/null 2>&1; }
# tap NAME REGEX: find a node whose text or content-desc matches, tap its centre.
tap() {
  dump "$1"
  local xy
  xy=$(python3 - "$OUT/ui-$1.xml" "$2" <<'PY'
import re, sys, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(0)
rx = re.compile(sys.argv[2], re.I)
for n in root.iter('node'):
    label = (n.get('text') or '') + '|' + (n.get('content-desc') or '')
    if rx.search(label):
        a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds')))
        if c > a and d > b:
            print((a + c) // 2, (b + d) // 2); break
PY
)
  if [ -n "$xy" ]; then echo "tap $1 at $xy"; adb shell input tap $xy; else echo "NOT FOUND: $1 ($2)"; fi
}

adb install -r -g "$APK"
adb shell settings put system screen_off_timeout 600000
adb shell settings put secure show_media_when_locked 1 || true
adb shell input keyevent 82   # unlock
adb shell input keyevent 3
adb shell screenrecord --bit-rate 6000000 --time-limit 175 /sdcard/fgs.mp4 &
REC=$!
sleep 2
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 25; shot launched
# Dismiss anything in the way (permission prompt for notifications, etc.)
tap allow '^(Allow)$'; sleep 2
tap start 'Start the radio'; sleep 15; shot playing
# An ad break may play first; let it run, then show the app playing.
tap skip 'Skip'; sleep 6; shot playing2
adb shell input keyevent 3; sleep 6; shot home
adb shell cmd statusbar expand-notifications; sleep 4; shot shade
# Media card buttons in the shade (Pixel 6, 1080x2400): play/pause, then next.
adb shell input tap 928 732; sleep 4; shot paused
adb shell input tap 928 732; sleep 5; shot resumed
adb shell input tap 972 904; sleep 6; shot next
adb shell cmd statusbar collapse; sleep 3
adb shell locksettings set-disabled false || true
adb shell input keyevent 26; sleep 3      # screen off: music keeps going
adb shell input keyevent 26; sleep 5; shot lock
sleep 8; shot lockplay
adb shell dumpsys media_session | grep -E 'state=|package=' | head -20 > "$OUT/media_session.txt"
adb shell dumpsys activity services $PKG > "$OUT/services.txt" 2>&1
adb shell pkill -INT screenrecord || true
wait $REC 2>/dev/null; sleep 3
adb pull /sdcard/fgs.mp4 "$OUT/fgs-demo.mp4"
adb logcat -d > "$OUT/logcat.txt" 2>&1
ls -la "$OUT"
