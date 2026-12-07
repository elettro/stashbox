#!/usr/bin/env bash
# Records the Play "foreground service: media playback" demo on an emulator and
# cuts it to a short clip: open Stashbox Radio from the home screen, pick a song,
# open the player, go Home (music keeps playing), pause/play from the
# notification, then lock the phone and show the lock screen controls.
set -u
OUT=${OUT:-fgs-out}
mkdir -p "$OUT"
APK=$1
PKG=com.stashbox.radio
n=0
shot() { n=$((n+1)); adb exec-out screencap -p > "$OUT/$(printf %02d $n)-$1.png"; }
now() { date +%s.%N; }
mark() { echo "$1 $(echo "$(now) - $T0" | bc)" >> "$OUT/marks.txt"; }
center() {  # center REGEX -> "x y" of first node whose text/content-desc matches
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1
  python3 - "$OUT/ui.xml" "$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(0)
rx = re.compile(sys.argv[2], re.I)
for n in root.iter('node'):
    if rx.search((n.get('text') or '') + '|' + (n.get('content-desc') or '')):
        a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds')))
        if c > a and d > b: print((a + c) // 2, (b + d) // 2); break
PY
}

adb install -r -g "$APK"
adb shell settings put system screen_off_timeout 600000
adb shell settings put system show_touches 1          # visible finger taps
# Smaller screen (same dp layout) so the software-rendered emulator keeps a smooth frame rate.
adb shell wm size 540x1200; adb shell wm density 210
adb shell input keyevent 82; adb shell input keyevent 3; sleep 3
# Warm up once so the recorded launch is fast (first launch compiles the web view).
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null; sleep 30
adb shell am force-stop $PKG; adb shell input keyevent 3; sleep 3
ICON=$(center '^Stashbox Radio$|Stashbox')
[ -z "$ICON" ] && ICON="460 980"
echo "icon at $ICON"

# Record on the emulator host side (smoother than the in-phone screenrecord).
adb emu screenrecord start --fps 30 --bit-rate 6000000 --time-limit 170 "$PWD/$OUT/raw.webm"
sleep 1; T0=$(now); mark start
sleep 1.5
mark icon; adb shell input tap $ICON
sleep 2.5; mark splash
sleep 12; mark loaded; shot app
adb shell input tap 312 622; sleep 5; shot song; mark song      # a Featured song
tab() { mark "tab-$1"; adb shell input tap $2 1125; sleep $3; shot "$1"; }
tab shop 162 7
adb shell input swipe 270 900 270 400 400; sleep 2               # scroll the shop
tab shows 270 6
tab ar 378 8
adb shell input keyevent 4; sleep 3                              # back from the AR scanner
tab library 486 6
tab radio 54 4
mark home; adb shell input keyevent 3; sleep 4; shot home         # Home: music keeps playing
mark shade; adb shell cmd statusbar expand-notifications; sleep 4; shot shade
mark pause; adb shell input tap 464 366; sleep 3; shot paused     # pause from notification
mark play; adb shell input tap 464 366; sleep 4; shot resumed     # play
adb shell cmd statusbar collapse; sleep 1
adb shell locksettings set-disabled false || true
mark lock; adb shell input keyevent 26; sleep 2
adb shell input keyevent 26; sleep 6; shot lock                  # lock screen controls
mark end
adb emu screenrecord stop; sleep 5
adb shell dumpsys media_session | grep -E 'state=PLAYING' | head -3 > "$OUT/media_session.txt"
cat "$OUT/marks.txt"
ls -la "$OUT"
