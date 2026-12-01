# rover-pi 👾

Ein Traxxas-RC-Auto mit Raspberry Pi, das man im Handy-Browser fährt:
Der Pi macht sein eigenes WLAN auf, zeigt das Kamerabild live und nimmt die Steuerbefehle entgegen.
Es braucht weder Internet noch eine App oder einen Server in der Cloud.

Das ist der Nachfolger von [rover-client](https://github.com/benolayinka/rover-client),
[rover-server](https://github.com/benolayinka/rover-server) und
[robot-static](https://github.com/benolayinka/robot-static), die über einen Remote-Server mit Janus liefen.

```
Handy (Browser)  ──WLAN──▶  Raspberry Pi 3  ──Hardware-PWM (GPIO18/19)──▶  Lenkservo + Regler (ESC)
   ▲                         │
   └──── Video (WebRTC) ◀────┘ USB-Webcam (Bild + Ton) → ffmpeg → MediaMTX
```

## Hardware

| Teil | Details |
|---|---|
| Auto | Traxxas mit XL-5-Regler und Lenkservo |
| Raspberry Pi | Pi 3 / 3B+ mit Raspberry Pi OS Lite 64-bit (Trixie) |
| Kamera | USB-Webcam mit Mikro und Lautsprecher (getestet: EMEET SmartCam C980 Pro) |

### Verkabelung

| Kabel | Ziel | Pi-Pin | GPIO |
|---|---|---|---|
| braun | Signal Lenkservo | Pin 12 | GPIO18 (PWM-Kanal 0) |
| schwarz | GND Lenkservo | Pin 14 | GND |
| blau | Signal Regler (ESC) | Pin 35 | GPIO19 (PWM-Kanal 1) |
| schwarz | GND Regler | Pin 34 | GND |

Der Lenkservo bekommt seinen Strom (rot) vom Spannungsregler im Regler (BEC). **Kein rotes Kabel an den Pi!**
Die Signale kommen von der Hardware-PWM des Pi, deshalb schwanken sie nicht, auch wenn der Pi gerade Video streamt.
Dafür braucht es diese Zeile in `/boot/firmware/config.txt` (trägt `setup.sh` ein):

```
dtoverlay=pwm-2chan,pin=18,func=2,pin2=19,func2=2
```

<img src="docs/verkabelung.jpg" width="420" alt="Verkabelung am Raspberry Pi 3: blau + schwarz = Regler (Pin 35/34), braun + schwarz = Lenkservo (Pin 12/14)">

*Pi 3 auf dem Chassis. Blau = Regler-Signal (Pin 35), braun = Lenkservo-Signal (Pin 12), schwarz = GND.*

Bis November 2026 lief die Steuerung über einen Arduino Nano mit Firmata. Den braucht es nicht mehr.

## Bedienung

1. Rover einschalten. Nach etwa 1½ Minuten:
   - Ist ein bekanntes WLAN in der Nähe (z. B. der Handy-Hotspot), verbindet sich der Pi damit → **http://rover.local**
   - Sonst macht er seinen eigenen Hotspot auf: WLAN **goodrobot.live**, Passwort **goodrobot.live** → **https://goodrobot.live** (echtes Zertifikat, keine Warnung)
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
| `sudo node tools/test-motors.js` | Kurzer Motortest: lenkt nach links/rechts, fährt 2 s vor und 2 s zurück (**Räder hochbocken!**) |
| `sudo node tools/calibrate-esc.js` | Führt Schritt für Schritt durch die Kalibrierung des Traxxas-Reglers |

Vorher den Rover-Server stoppen (`sudo systemctl stop rover`), weil er sonst gleichzeitig Signale schickt.

## Aufbau

```
server.js            Webseite, WebSocket-Steuerung, Einstellungen
lib/pwm.js           Hardware-PWM vom Pi (sysfs) für Lenkservo und Regler
public/              Handy-Seite (Video, Joysticks, Einstellungen), ohne externe Abhängigkeiten
pi/                  Setup-Skript, MediaMTX-Konfiguration, Hotspot-Skripte
tools/               Motortest und Regler-Kalibrierung
```

## Fehlerbehebung

- **Räder zucken beim Lenken oder der Rover fährt von selbst an:** Regler neu kalibrieren (`tools/calibrate-esc.js`). Ein Kondensator (470–1000 µF) am Servo-Anschluss hilft gegen Spannungseinbrüche.
- **Der Pi stürzt ab oder ist langsam:** Mit `vcgencmd get_throttled` prüfen. Ist der Wert ungleich `0x0`, bekommt der Pi zu wenig Strom und braucht ein 5V-Netzteil mit mindestens 2,5 A.
- **„Ungültiges Passwort“ beim Hotspot:** Der Hotspot von NetworkManager funktioniert mit dem WLAN-Chip vom Pi 3 nicht, deshalb nutzt das Setup hostapd. Falls ein altes Profil „rover“ auf dem Handy gespeichert ist, dieses löschen.
- **„Motoren“ bleibt in der App grau:** Die Hardware-PWM fehlt. Mit `ls /sys/class/pwm` prüfen. Ist dort nichts, fehlt die `dtoverlay`-Zeile in `/boot/firmware/config.txt` oder der Neustart danach.

## Ton und Gegensprechen

- 🔈 **Ton an/aus:** Damit hörst du das Mikro der Webcam. Browser spielen Ton erst nach einem Tippen ab, darum startet die Seite stumm.
- 🎙 **Gegensprechen:** Antippen, dann geht dein Handy-Mikro auf den Lautsprecher der Webcam. Nochmal antippen schaltet es aus. Solange du sprichst, ist der Rover-Ton stumm, sonst gibt es eine Rückkopplung.
- Das Handy-Mikro gibt der Browser nur über **https** frei. Im Hotspot: **https://goodrobot.live**.
  Der Hotspot löst goodrobot.live selbst auf 10.42.0.1 auf (im öffentlichen DNS steht dasselbe, falls das Handy über Mobilfunk fragt).

### Echtes Zertifikat (Let's Encrypt über Cloudflare-DNS)

```
# Token mit „Edit zone DNS“ für die Domain:
echo 'dns_cloudflare_api_token = <TOKEN>' | sudo tee /etc/rover/cloudflare.ini && sudo chmod 600 /etc/rover/cloudflare.ini
sudo DOMAIN=goodrobot.live bash pi/get-cert.sh
```
Es gilt 90 Tage und erneuert sich von selbst, wenn der Pi ab und zu Internet hat. Ohne echtes Zertifikat nimmt der Server
ein selbst signiertes aus `setup.sh`. Das funktioniert auch, aber dann zeigt der Browser beim ersten Mal eine Warnung.
- Über http geht alles andere wie bisher.
