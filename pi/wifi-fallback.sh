#!/bin/bash
# Beim Start: bis zu 30 s auf ein bekanntes WLAN warten.
# Kein WLAN gefunden → eigenen Hotspot (hostapd, rover-ap.service) aufmachen.
for i in $(seq 1 30); do
  if nmcli -t -f DEVICE,STATE dev | grep -q '^wlan0:connected$'; then
    echo "Bekanntes WLAN verbunden: $(nmcli -t -f GENERAL.CONNECTION dev show wlan0 | cut -d: -f2)"
    exit 0
  fi
  sleep 1
done
echo "Kein bekanntes WLAN gefunden → Hotspot"
systemctl start rover-ap
