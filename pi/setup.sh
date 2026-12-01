#!/bin/bash
# Richtet den Pi als Rover ein: WLAN-Hotspot, Kamera-Stream, Steuer-Server, Autostart.
# Auf dem Pi ausführen, solange er noch im Heim-WLAN ist (braucht Internet):
#   cd ~/rover-pi && sudo bash pi/setup.sh
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo starten"; exit 1; }
DIR="$(cd "$(dirname "$0")/.." && pwd)"
SSID="${SSID:-goodrobot.live}"
PASS="${PASS:-goodrobot.live}"

echo "==> Pakete"
apt-get update
apt-get install -y nodejs npm curl network-manager hostapd dnsmasq-base ffmpeg openssl alsa-utils

echo "==> Node-Abhängigkeiten"
cd "$DIR"
npm install --omit=dev

echo "==> Hardware-PWM (Lenkservo GPIO18, Regler GPIO19)"
grep -q '^dtoverlay=pwm-2chan' /boot/firmware/config.txt \
  || echo 'dtoverlay=pwm-2chan,pin=18,func=2,pin2=19,func2=2' >> /boot/firmware/config.txt

echo "==> MediaMTX (Kamera-Stream)"
case "$(uname -m)" in
  aarch64) ARCH='linux_arm64' ;;
  armv7l)  ARCH='linux_armv7' ;;
  *) echo "Unbekannte Architektur $(uname -m)"; exit 1 ;;
esac
URL=$(curl -fsSL https://api.github.com/repos/bluenviron/mediamtx/releases/latest \
  | grep -oE "https://[^\"]+_${ARCH}(v8)?\.tar\.gz" | head -1)
echo "    $URL"
mkdir -p /opt/mediamtx
curl -fsSL "$URL" | tar -xz -C /opt/mediamtx mediamtx
cp "$DIR/pi/mediamtx.yml" /opt/mediamtx/mediamtx.yml

echo "==> HTTPS-Zertifikat (selbst signiert, damit das Handy-Mikro fürs Gegensprechen erlaubt ist)"
mkdir -p /etc/rover
[ -f /etc/rover/cert.pem ] || openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout /etc/rover/key.pem -out /etc/rover/cert.pem -subj "/CN=rover.local" \
  -addext "subjectAltName=DNS:rover.local,IP:10.42.0.1"

echo "==> Webcam-Lautsprecher und -Mikro einpegeln"
amixer -q -c Pro sset PCM 90% unmute 2>/dev/null || true
amixer -q -c Pro sset Headset 75% cap 2>/dev/null || true
alsactl store 2>/dev/null || true

echo "==> Dienste"
cat > /etc/systemd/system/mediamtx.service <<EOF
[Unit]
Description=MediaMTX Kamera-Stream
After=network.target
[Service]
ExecStart=/opt/mediamtx/mediamtx /opt/mediamtx/mediamtx.yml
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/rover.service <<EOF
[Unit]
Description=Rover Steuer-Server
After=network.target mediamtx.service
[Service]
WorkingDirectory=$DIR
ExecStart=$(command -v node) $DIR/server.js
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now mediamtx rover

echo "==> Hotspot ($SSID)"
# hostapd statt NetworkManager-Hotspot: der Pi-3-WLAN-Chip schafft die Anmeldung
# mit dem NM-Hotspot nicht ("ungültiges Passwort" auf dem Handy)
nmcli con delete rover-hotspot 2>/dev/null || true
systemctl disable --now hostapd 2>/dev/null || true
install -m 755 "$DIR/pi/start-ap.sh" /usr/local/bin/rover-start-ap
install -m 755 "$DIR/pi/write-ap-conf.sh" /usr/local/bin/rover-write-ap-conf
install -m 755 "$DIR/pi/wifi-fallback.sh" /usr/local/bin/rover-wifi-fallback
rover-write-ap-conf "$SSID" "$PASS"
cat > /etc/systemd/system/rover-ap.service <<EOF
[Unit]
Description=Rover: eigener WLAN-Hotspot (hostapd)
After=NetworkManager.service
[Service]
ExecStart=/usr/local/bin/rover-start-ap
Restart=on-failure
RestartSec=3
EOF
# Hotspot nur, wenn beim Start kein bekanntes WLAN da ist
cat > /etc/systemd/system/rover-wifi-fallback.service <<EOF
[Unit]
Description=Rover: Hotspot, wenn kein bekanntes WLAN da ist
After=NetworkManager.service
Wants=NetworkManager.service
[Service]
Type=oneshot
ExecStart=/usr/local/bin/rover-wifi-fallback
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable rover-wifi-fallback

# Server-Einstellungen mit dem Hotspot abgleichen
node -e "
const f='$DIR/config.json',fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(f))}catch{}
c.hotspot={ssid:'$SSID',password:'$PASS'};fs.writeFileSync(f,JSON.stringify(c,null,2))"

echo
echo "Fertig! Beim Start sucht der Pi 30 s lang ein bekanntes WLAN:"
echo "   gefunden → http://rover.local"
echo "   nicht gefunden → eigener Hotspot  WLAN: $SSID  Passwort: $PASS  →  http://10.42.0.1"
echo
echo "Jetzt neu starten:  sudo reboot"
