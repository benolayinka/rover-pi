# rover-pi 👾

Ein Traxxas-RC-Auto mit Raspberry Pi und Arduino, das man im Handy-Browser fährt:
Der Pi macht sein eigenes WLAN auf, zeigt das Kamerabild live und nimmt die Steuerbefehle entgegen.
Es braucht weder Internet noch eine App oder einen Server in der Cloud.

Das ist der Nachfolger von [rover-client](https://github.com/benolayinka/rover-client),
[rover-server](https://github.com/benolayinka/rover-server) und
[robot-static](https://github.com/benolayinka/robot-static), die über einen Remote-Server mit Janus liefen.

```
Handy (Browser)  ──WLAN──▶  Raspberry Pi 3  ──USB──▶  Arduino Nano (Firmata)  ──▶  Lenkservo + Regler (ESC)
   ▲                         │
   └──── Video (WebRTC) ◀────┘ Pi-Kamera → MediaMTX
```

## Hardware

| Teil | Details |
|---|---|
| Auto | Traxxas mit XL-5-Regler und Lenkservo |
| Raspberry Pi | Pi 3 / 3B+ mit Raspberry Pi OS Lite 64-bit (Trixie) |
| Kamera | Pi-Kamera am Flachbandkabel (getestet: v1, OV5647) |
| Arduino | Nano (CH340-Klon, alter Bootloader) mit StandardFirmata |

### Verkabelung

| Arduino | Ziel | Kabelfarbe |
|---|---|---|
| D2 | Signal Lenkservo | braun |
| D3 | Signal Regler (ESC) | blau |
| GND | GND von Regler / Servo | |

Der Lenkservo bekommt seinen Strom (rot) vom Spannungsregler im Regler (BEC), **nicht** von den 5 V des Arduino.
Der Arduino hängt per USB am Pi.

<img src="docs/verkabelung.jpg" width="420" alt="Verkabelung: Arduino Nano auf dem Traxxas, blaues Kabel = Regler (D3), braunes Kabel = Lenkservo (D2)">

*Arduino Nano auf dem Chassis, darunter der XL-5-Regler. Blau = Regler-Signal (D3), braun = Lenkservo-Signal (D2).*

## Bedienung

1. Rover einschalten. Nach etwa 1½ Minuten:
   - Ist ein bekanntes WLAN in der Nähe (z. B. der Handy-Hotspot), verbindet sich der Pi damit → **http://rover.local**
   - Sonst macht er seinen eigenen Hotspot auf: WLAN **rover**, Passwort **goodrobot** → **http://rover.lan** oder http://10.42.0.1
2. Die Seite im Handy öffnen (am besten über *Teilen → Zum Home-Bildschirm*, dann läuft sie im Vollbild).
3. **Linker Daumen** hoch/runter = Gas, **rechter Daumen** links/rechts = Lenkung. Man kann irgendwo in die jeweilige Hälfte tippen und ziehen.

Über das ⚙️-Zahnrad lassen sich einstellen:

- **Fahren:** Höchstgeschwindigkeit, Lenkausschlag, Lenk-Trimmung, Lenkung oder Gas umkehren
- **Video:** Auflösung, Bilder pro Sekunde, Bild um 180° drehen
- **Hotspot:** Name und Passwort

Ein Totmannschalter ist eingebaut: Kommt 0,4 s lang kein Befehl vom Handy (WLAN weg, App im Hintergrund), stoppt der Rover. Es fährt immer nur ein Handy, ein zweites kann die Steuerung übernehmen.

## Pi einrichten

1. Mit dem [Raspberry Pi Imager](https://www.raspberrypi.com/software/) *Raspberry Pi OS Lite (64-bit)* flashen. Dabei Hostname `rover`, Benutzer, ein WLAN mit Internet (z. B. den Handy-Hotspot) und SSH eintragen.
   iPhone-Hotspot: *Kompatibilität maximieren* einschalten, denn der Pi 3 kann nur 2,4 GHz.
2. Den Code auf den Pi kopieren und das Setup starten:
   ```sh
   rsync -av --exclude node_modules ./ <user>@rover.local:rover-pi/
   ssh <user>@rover.local
   cd ~/rover-pi && sudo bash pi/setup.sh          # anderer Hotspot: sudo SSID=meinrover PASS=geheim123 bash pi/setup.sh
   sudo reboot
   ```

Das Setup installiert:

- **Node.js** mit dem Steuer-Server (`rover.service`, Port 80)
- **[MediaMTX](https://github.com/bluenviron/mediamtx)** für den Kamera-Stream per WebRTC (`mediamtx.service`, Port 8889)
- **hostapd und dnsmasq** für den eigenen Hotspot (`rover-ap.service`)
- **`rover-wifi-fallback.service`**: Dieser Dienst wartet beim Start 30 s auf ein bekanntes WLAN und startet sonst den Hotspot.

Den Arduino einmalig mit **StandardFirmata** flashen (Arduino IDE: *Datei → Beispiele → Firmata → StandardFirmata*).
Bei einem Nano-Klon das Board *Arduino Nano* mit Prozessor *ATmega328P (Old Bootloader)* wählen.

## Lokal entwickeln

Der Server läuft auch auf dem Mac. Das Video fehlt dann, aber Steuerung und Einstellungen gehen:

```sh
npm install
node server.js            # → http://localhost:8080 (Pfeiltasten/WASD zum Fahren)
DEBUG=1 node server.js    # zeigt jedes Gas- und Lenksignal an
```

Mit dem Handy im selben WLAN öffnet man `http://<IP-des-Macs>:8080`.

## Werkzeuge

| Befehl | Zweck |
|---|---|
| `node tools/test-motors.js` | Kurzer Motortest: lenkt nach links/rechts, fährt 2 s vor und 2 s zurück (**Räder hochbocken!**) |
| `node tools/calibrate-esc.js` | Führt Schritt für Schritt durch die Kalibrierung des Traxxas-Reglers |

Vorher den Rover-Server stoppen (`sudo systemctl stop rover`), weil sonst der Arduino belegt ist.

## Aufbau

```
server.js            Webseite, WebSocket-Steuerung, Arduino (johnny-five), Einstellungen
lib/rawport.js       Serieller Port ohne native serialport-Bindings (Mac + Pi)
public/              Handy-Seite (Video, Joysticks, Einstellungen), ohne externe Abhängigkeiten
pi/                  Setup-Skript, MediaMTX-Konfiguration, Hotspot-Skripte
tools/               Motortest und Regler-Kalibrierung
```

## Fehlerbehebung

- **Räder zucken beim Lenken oder der Rover fährt von selbst an:** Regler neu kalibrieren (`tools/calibrate-esc.js`). Ein Kondensator (470–1000 µF) am Servo-Anschluss hilft gegen Spannungseinbrüche.
- **Der Pi stürzt ab oder ist langsam:** Mit `vcgencmd get_throttled` prüfen. Ist der Wert ungleich `0x0`, bekommt der Pi zu wenig Strom und braucht ein 5V-Netzteil mit mindestens 2,5 A.
- **„Ungültiges Passwort“ beim Hotspot:** Der Hotspot von NetworkManager funktioniert mit dem WLAN-Chip vom Pi 3 nicht, deshalb nutzt das Setup hostapd. Falls ein altes Profil „rover“ auf dem Handy gespeichert ist, dieses löschen.
- **Arduino wird nicht gefunden:** Mit `journalctl -u rover -f` nachsehen. Der Arduino erscheint als `/dev/ttyUSB0` (CH340) oder `/dev/ttyACM0`.
- **Warum nicht das Paket `serialport`?** johnny-five bringt eine alte Version (v8) mit, die sich mit aktuellem Node nicht baut. Deshalb öffnet `lib/rawport.js` den Port direkt, und der Server benutzt `firmata-io` statt `firmata`.
