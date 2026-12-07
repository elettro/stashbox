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
adb shell input keyevent 82; adb shell input keyevent 3; sleep 3
# Warm up once so the recorded launch is fast (first launch compiles the web view).
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null; sleep 30
adb shell am force-stop $PKG; adb shell input keyevent 3; sleep 3
ICON=$(center '^Stashbox Radio$|Stashbox')
[ -z "$ICON" ] && ICON="920 1960"
echo "icon at $ICON"

adb shell screenrecord --bit-rate 8000000 --time-limit 170 /sdcard/fgs.mp4 &
REC=$!
sleep 1; T0=$(now); mark start
sleep 1.5
mark icon; adb shell input tap $ICON
sleep 2.5; mark splash
sleep 12; mark loaded; shot app
adb shell input tap 624 1245; sleep 4; shot song                # a Featured song
adb shell input tap 390 2091; sleep 4.5; shot player            # open Now playing
adb shell input keyevent 3; sleep 3; shot home                  # Home: music keeps playing
adb shell cmd statusbar expand-notifications; sleep 3; shot shade
adb shell input tap 928 732; sleep 2.5; shot paused             # pause from notification
adb shell input tap 928 732; sleep 3; shot resumed              # play
adb shell cmd statusbar collapse; sleep 1
adb shell locksettings set-disabled false || true
adb shell input keyevent 26; sleep 1.5
adb shell input keyevent 26; sleep 4.5; shot lock               # lock screen controls
mark end
adb shell pkill -INT screenrecord || true
wait $REC 2>/dev/null; sleep 3
adb pull /sdcard/fgs.mp4 "$OUT/raw.mp4"
adb shell dumpsys media_session | grep -E 'state=PLAYING' | head -3 > "$OUT/media_session.txt"
cat "$OUT/marks.txt"
# Cut: keep the icon tap + start of the splash, jump the web view loading, keep the rest.
I=$(awk '$1=="icon"{print $2-0.6}' "$OUT/marks.txt")
S=$(awk '$1=="splash"{print $2}' "$OUT/marks.txt")
L=$(awk '$1=="loaded"{print $2-0.8}' "$OUT/marks.txt")
E=$(awk '$1=="end"{print $2}' "$OUT/marks.txt")
ffmpeg -y -loglevel error -i "$OUT/raw.mp4" -filter_complex \
 "[0:v]trim=$I:$S,setpts=PTS-STARTPTS[a];[0:v]trim=$L:$E,setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1,fps=30,scale=720:-2,format=yuv420p[v]" \
 -map "[v]" -c:v libx264 -crf 20 -preset medium -movflags +faststart "$OUT/fgs-demo.mp4"
ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/fgs-demo.mp4"
ls -la "$OUT"
