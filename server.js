// Rover-Server: liefert die Handy-Seite, empfängt Steuerbefehle per WebSocket
// und steuert den Traxxas über Arduino/Firmata. Läuft auf dem Pi (und zum Testen auf dem Mac).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { WebSocketServer } = require('ws');
const five = require('johnny-five');
const { SerialPort } = require('serialport');

const PORT = Number(process.env.PORT) || (process.platform === 'linux' ? 80 : 8080);
const CONFIG_FILE = path.join(__dirname, 'config.json');
const IS_PI = process.platform === 'linux' && fs.existsSync('/usr/bin/nmcli');

// ---------- Einstellungen ----------
const DEFAULTS = {
  maxSpeed: 25,          // % des Gaswegs (0–100)
  steeringTrim: 0,       // Grad, -20 … 20
  steeringRange: 45,     // max. Lenkausschlag in Grad
  invertSteering: false,
  invertThrottle: false,
  video: { width: 1280, height: 720, fps: 30, rotate180: false },
  hotspot: { ssid: 'rover', password: 'goodrobot' },
};
let config = structuredClone(DEFAULTS);
try { config = deepMerge(config, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))); } catch {}
const saveConfig = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));

function deepMerge(a, b) {
  for (const k of Object.keys(b || {})) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) a[k] = deepMerge(a[k] || {}, b[k]);
    else a[k] = b[k];
  }
  return a;
}

// ---------- Hardware (Pins aus rover-client/robots/Traxxas.js) ----------
const PIN_STEERING = 2, PIN_ESC = 3, NEUTRAL = 1500;
let steer = null, esc = null, boardReady = false;
let lastSentUs = NEUTRAL, lastDir = 0, reverseArmed = false, reverseTimer = null;

async function connectBoard() {
  let portPath = process.env.ARDUINO_PORT;
  if (!portPath) {
    const ports = await SerialPort.list();
    const p = ports.find(p => /usbmodem|usbserial|wchusb|ttyACM|ttyUSB/i.test(p.path));
    if (!p) { console.log('Kein Arduino gefunden, neuer Versuch in 3 s'); return setTimeout(connectBoard, 3000); }
    portPath = p.path.replace('/dev/tty.', '/dev/cu.');
  }
  console.log('Arduino an', portPath);
  // Auf dem Mac empfängt serialport unter Node 26 nichts → eigener Port
  // eigener Port statt serialport: johnny-five lädt sonst seine alte, ungebaute serialport@8
  const port = require('./rawport')(portPath);
  // firmata-io direkt: das Paket "firmata" würde die alte serialport@8 laden
  const Firmata = require('firmata-io')(null);
  const board = new five.Board({ io: new Firmata(port), repl: false, debug: false, timeout: 15000 });
  board.on('ready', () => {
    steer = new five.Servo({ pin: PIN_STEERING, pwmRange: [1000, 2000] });
    esc = new five.Servo({ pin: PIN_ESC, pwmRange: [1000, 2000] });
    boardReady = true;
    neutral();
    console.log('Firmata bereit ✔');
    broadcastStatus();
  });
  board.on('error', e => { console.error('Board-Fehler:', e.message); boardReady = false; broadcastStatus(); });
  board.on('exit', () => { boardReady = false; });
}

const escUs = us => { if (process.env.DEBUG && us !== lastSentUs) console.log(new Date().toISOString().slice(11,23), "ESC", Math.round(us)); lastSentUs = us; if (esc) esc.to(Math.round((us - 1000) / 1000 * 180)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function setSteering(x) { // x: -1 … 1
  if (!steer) return;
  if (process.env.DEBUG && Math.abs(x - (setSteering.last ?? 0)) > 0.2) { console.log(new Date().toISOString().slice(11,23), "LENK", x.toFixed(2)); setSteering.last = x; }
  if (config.invertSteering) x = -x;
  steer.to(clamp(90 + config.steeringTrim + x * config.steeringRange, 0, 180));
}

// y: -1 … 1. Traxxas-ESC: nach Vorwärts ist das erste Rückwärts nur Bremse.
// Darum: einmal kurz zurück, kurz neutral, dann echtes Rückwärts.
function setThrottle(y) {
  if (config.invertThrottle) y = -y;
  const span = 500 * clamp(config.maxSpeed, 0, 100) / 100;
  if (Math.abs(y) < 0.05) { escUs(NEUTRAL); if (lastDir > 0) reverseArmed = false; return; }
  if (y > 0) { clearTimeout(reverseTimer); reverseTimer = null; reverseArmed = false; lastDir = 1; return escUs(NEUTRAL + 30 + y * span); }
  // rückwärts
  if (lastDir > 0 && !reverseArmed && !reverseTimer) {
    escUs(NEUTRAL - 150);
    reverseTimer = setTimeout(() => { escUs(NEUTRAL); reverseTimer = setTimeout(() => { reverseArmed = true; reverseTimer = null; }, 150); }, 150);
    return;
  }
  if (reverseTimer) return;
  lastDir = -1; reverseArmed = true;
  escUs(NEUTRAL - 30 + y * span);
}

function neutral() { escUs(NEUTRAL); setSteering(0); }

// ---------- Video (MediaMTX, nur auf dem Pi) ----------
function applyVideo() {
  if (!IS_PI) return;
  const v = config.video;
  const body = JSON.stringify({
    source: 'rpiCamera',
    rpiCameraWidth: v.width, rpiCameraHeight: v.height, rpiCameraFPS: v.fps,
    rpiCameraHFlip: v.rotate180, rpiCameraVFlip: v.rotate180,
  });
  const req = http.request({ host: '127.0.0.1', port: 9997, path: '/v3/config/paths/patch/cam', method: 'PATCH',
    headers: { 'Content-Type': 'application/json' } }, res => res.resume());
  req.on('error', e => console.error('MediaMTX nicht erreichbar:', e.message));
  req.end(body);
}

// ---------- Hotspot (NetworkManager, nur auf dem Pi) ----------
function applyHotspot(cb) {
  if (!IS_PI) return cb && cb();
  const { ssid, password } = config.hotspot;
  // kurz verzögert, damit die Antwort noch beim Handy ankommt
  setTimeout(() => execFile('nmcli', ['con', 'modify', 'rover-hotspot',
    '802-11-wireless.ssid', ssid, 'wifi-sec.psk', password], err => {
    if (err) return console.error('nmcli:', err.message);
    execFile('nmcli', ['con', 'up', 'rover-hotspot'], () => {});
  }), 1000);
  cb && cb();
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/config' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ...config, isPi: IS_PI }));
  }
  if (url.pathname === '/api/config' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let patch;
      try { patch = JSON.parse(body); } catch { res.writeHead(400); return res.end('bad json'); }
      if (patch.hotspot) {
        const p = patch.hotspot.password;
        if (p !== undefined && (p.length < 8 || p.length > 63)) { res.writeHead(400); return res.end('Passwort: 8–63 Zeichen'); }
        if (patch.hotspot.ssid !== undefined && !/^.{1,32}$/.test(patch.hotspot.ssid)) { res.writeHead(400); return res.end('Name: 1–32 Zeichen'); }
      }
      const hotspotChanged = patch.hotspot && JSON.stringify({ ...config.hotspot, ...patch.hotspot }) !== JSON.stringify(config.hotspot);
      const videoChanged = !!patch.video;
      config = deepMerge(config, patch);
      saveConfig();
      if (videoChanged) applyVideo();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, hotspotChanged }));
      if (hotspotChanged) applyHotspot();
    });
    return;
  }
  // Statische Dateien; alles Unbekannte → index.html (auch für Captive-Portal-Checks)
  let file = path.normalize(path.join(__dirname, 'public', url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    file = path.join(__dirname, 'public', 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

// ---------- WebSocket: Steuerung mit Totmannschalter ----------
// Nur ein Fahrer gleichzeitig; kommt 400 ms nichts, wird gestoppt.
const wss = new WebSocketServer({ server, path: '/ws' });
let driver = null, deadman = null;

function broadcastStatus() {
  const msg = JSON.stringify({ type: 'status', board: boardReady, clients: wss.clients.size });
  for (const c of wss.clients) {
    if (c.readyState !== 1) continue;
    c.send(msg);
    c.send(JSON.stringify({ type: 'driver', you: c === driver, taken: !!driver && c !== driver }));
  }
}

wss.on('connection', ws => {
  if (!driver) driver = ws;
  broadcastStatus();
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'take') { driver = ws; neutral(); return broadcastStatus(); }
    if (m.type !== 'drive' || ws !== driver) return;
    setSteering(clamp(Number(m.x) || 0, -1, 1));
    setThrottle(clamp(Number(m.y) || 0, -1, 1));
    clearTimeout(deadman);
    deadman = setTimeout(neutral, 400);
  });
  ws.on('close', () => {
    if (ws === driver) { neutral(); driver = [...wss.clients].find(c => c.readyState === 1) || null; }
    broadcastStatus();
  });
});

server.listen(PORT, () => {
  console.log(`Rover-Seite: http://localhost:${PORT}`);
  connectBoard().catch(e => { console.error('Arduino-Fehler:', e.message); setTimeout(connectBoard, 3000); });
  setTimeout(applyVideo, 3000);
});
process.on('SIGINT', () => { neutral(); setTimeout(() => process.exit(0), 200); });
process.on('SIGTERM', () => { neutral(); setTimeout(() => process.exit(0), 200); });
