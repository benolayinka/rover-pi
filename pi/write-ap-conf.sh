#!/bin/bash
# Schreibt /etc/hostapd/rover.conf:  write-ap-conf.sh <ssid> <passwort>
set -e
SSID="$1"; PASS="$2"
[[ ${#PASS} -ge 8 && ${#PASS} -le 63 ]] || { echo "Passwort: 8–63 Zeichen"; exit 1; }
mkdir -p /etc/hostapd
cat > /etc/hostapd/rover.conf <<EOF
interface=wlan0
driver=nl80211
ssid=$SSID
country_code=DE
hw_mode=g
channel=6
ieee80211n=1
wmm_enabled=1
auth_algs=1
wpa=2
wpa_key_mgmt=WPA-PSK
rsn_pairwise=CCMP
wpa_passphrase=$PASS
EOF
chmod 600 /etc/hostapd/rover.conf
