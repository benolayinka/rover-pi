#!/bin/bash
# Richtet den Pi als Rover ein: WLAN-Hotspot, Kamera-Stream, Steuer-Server, Autostart.
# Auf dem Pi ausführen, solange er noch im Heim-WLAN ist (braucht Internet):
#   cd ~/rover-pi && sudo bash pi/setup.sh
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo starten"; exit 1; }
DIR="$(cd "$(dirname "$0")/.." && pwd)"
SSID="${SSID:-rover}"
PASS="${PASS:-goodrobot}"

echo "==> Pakete"
apt-get update
apt-get install -y nodejs npm curl network-manager

echo "==> Node-Abhängigkeiten"
cd "$DIR"
# --ignore-scripts: die alte serialport@8 von johnny-five muss nicht gebaut werden,
# wir benutzen serialport@13 mit fertigen Binaries.
npm install --omit=dev --ignore-scripts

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
nmcli con delete rover-hotspot 2>/dev/null || true
nmcli con add type wifi ifname wlan0 con-name rover-hotspot autoconnect yes ssid "$SSID" \
  802-11-wireless.mode ap 802-11-wireless.band bg \
  ipv4.method shared ipv4.addresses 10.42.0.1/24 \
  wifi-sec.key-mgmt wpa-psk wifi-sec.psk "$PASS" \
  connection.autoconnect no
# Hotspot nur, wenn beim Start kein bekanntes WLAN da ist
install -m 755 "$DIR/pi/wifi-fallback.sh" /usr/local/bin/rover-wifi-fallback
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
# Name statt IP: http://rover.lan
mkdir -p /etc/NetworkManager/dnsmasq-shared.d
echo "address=/rover.lan/10.42.0.1" > /etc/NetworkManager/dnsmasq-shared.d/rover.conf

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
