#!/bin/bash
# Eigener Hotspot mit hostapd + dnsmasq (NetworkManager-Hotspot klappt mit dem Pi-3-WLAN-Chip nicht).
# Wird von rover-ap.service gestartet; Einstellungen in /etc/hostapd/rover.conf
set -e
nmcli dev disconnect wlan0 2>/dev/null || true
nmcli dev set wlan0 managed no
ip addr flush dev wlan0
ip link set wlan0 up
ip addr add 10.42.0.1/24 dev wlan0

dnsmasq --keep-in-foreground --conf-file=/dev/null --interface=wlan0 --bind-interfaces \
  --dhcp-range=10.42.0.10,10.42.0.254,12h --dhcp-option=3 --dhcp-option=6,10.42.0.1 \
  --address=/rover.lan/10.42.0.1 --address=/goodrobot.live/10.42.0.1 --no-resolv --pid-file= &
DNSMASQ=$!
trap 'kill $DNSMASQ 2>/dev/null; ip addr flush dev wlan0; nmcli dev set wlan0 managed yes' EXIT

hostapd /etc/hostapd/rover.conf
