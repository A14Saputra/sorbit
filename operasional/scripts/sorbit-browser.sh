#!/usr/bin/env bash
# Sesi browser milik Bos (Chromium profil tetap) + jendela noVNC.
# Dipakai agen hanya untuk MEMBACA halaman setelah Bos login sendiri.
set -u
export DISPLAY=:98
CHROME="$HOME/.hermes/tools/chromium-1254/chrome-linux64/chrome"

cleanup() {
  pkill -f "websockify.*6082" 2>/dev/null
  pkill -f "x11vnc.*5902" 2>/dev/null
  pkill -f "user-data-dir=$HOME/.sorbit/browser-profile" 2>/dev/null
  pkill -f "Xvfb :98" 2>/dev/null
}
trap cleanup EXIT

Xvfb :98 -screen 0 900x1600x24 -nolisten tcp &
sleep 1
openbox &
sleep 1

"$CHROME" \
  --no-sandbox --disable-dev-shm-usage --disable-gpu \
  --user-data-dir="$HOME/.sorbit/browser-profile" \
  --remote-debugging-port=9223 --remote-debugging-address=127.0.0.1 \
  --no-first-run --no-default-browser-check \
  --window-size=900,1600 --window-position=0,0 --start-maximized \
  --lang=id-ID --test-type --disable-features=Translate,ChromeWhatsNewUI \
  "https://projects.co.id/" &

sleep 6
# Maksimalkan jendela Chromium supaya mengisi layar 900x1600 (tanpa pita hitam).
for WID in $(xdotool search --onlyvisible --class chromium 2>/dev/null); do
  xdotool windowactivate "$WID" 2>/dev/null
  xdotool windowsize "$WID" 900 1600 2>/dev/null
  xdotool windowmove "$WID" 0 0 2>/dev/null
done

x11vnc -display :98 -localhost -nopw -forever -shared -repeat -noxdamage -rfbport 5902 &
sleep 1
websockify --web=/usr/share/novnc 127.0.0.1:6082 localhost:5902 &

wait
