// Rover-Server: liefert die Handy-Seite, empfängt Steuerbefehle per WebSocket
// und steuert den Traxxas direkt über die Hardware-PWM vom Pi. Läuft auf dem Pi (und zum Testen auf dem Mac).
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { WebSocketServer } = require('ws');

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
  video: { width: 640, height: 480, fps: 30, rotate180: false },
  hotspot: { ssid: 'goodrobot.live', password: 'goodrobot.live' },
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

// ---------- Hardware: Hardware-PWM vom Pi (lib/pwm.js) ----------
const pwm = require('./lib/pwm');
const NEUTRAL = pwm.NEUTRAL;
let boardReady = false;
let lastSentUs = NEUTRAL, lastDir = 0, reverseArmed = false, reverseTimer = null;

function initPwm() {
  try { boardReady = pwm.init(); } catch (e) { console.error('PWM-Fehler:', e.message); }
  console.log(boardReady ? 'Hardware-PWM bereit ✔ ' + pwm.chip : 'Keine Hardware-PWM gefunden (Mac oder dtoverlay fehlt) – Steuerung nur simuliert');
}

const escUs = us => { if (process.env.DEBUG && us !== lastSentUs) console.log(new Date().toISOString().slice(11,23), "ESC", Math.round(us)); lastSentUs = us; pwm.us(pwm.ESC, us); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function setSteering(x) { // x: -1 … 1
  if (process.env.DEBUG && Math.abs(x - (setSteering.last ?? 0)) > 0.2) { console.log(new Date().toISOString().slice(11,23), "LENK", x.toFixed(2)); setSteering.last = x; }
  if (config.invertSteering) x = -x;
  const deg = clamp(90 + config.steeringTrim + x * config.steeringRange, 0, 180);
  pwm.us(pwm.STEERING, 1000 + deg / 180 * 1000);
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

// ---------- Video (MediaMTX + ffmpeg, nur auf dem Pi) ----------
// USB-Webcam (MJPEG) → H.264 im Hardware-Encoder, Webcam-Mikro → Opus. Drehen macht der Browser (CSS), das kostet nichts.
function webcamDevice() {
  try {
    const dir = '/dev/v4l/by-id';
    const f = fs.readdirSync(dir).find(n => n.endsWith('-video-index0'));
    if (f) return path.join(dir, f);
  } catch {}
  return '/dev/video1';
}
const AUDIO_DEV = 'plughw:CARD=Pro,DEV=0'; // EMEET SmartCam: Mikro und Lautsprecher

function applyVideo() {
  if (!IS_PI) return;
  const v = config.video;
  const kbps = v.width >= 1920 ? 4000 : v.width >= 1280 ? 2500 : 1200;
  const cmd = [
    // Kleine Puffer überall = geringe Verzögerung (gemessen: 640×480 ≈ 280 ms, 1280×720 ≈ 350 ms vom Objektiv bis zum Bildschirm)
    'ffmpeg -hide_banner -loglevel warning -fflags nobuffer -flags low_delay -probesize 32 -analyzeduration 0',
    `-f v4l2 -thread_queue_size 4 -input_format mjpeg -video_size ${v.width}x${v.height} -framerate 30 -i ${webcamDevice()}`,
    `-f alsa -thread_queue_size 4 -ac 1 -i ${AUDIO_DEV}`,
    `-r ${Math.min(v.fps, 30)} -c:v h264_v4l2m2m -num_output_buffers 4 -b:v ${kbps}k -g ${Math.min(v.fps, 30)} -pix_fmt yuv420p -bsf:v dump_extra=freq=keyframe`,
    '-c:a libopus -b:a 48k -ar 48000 -application lowdelay -frame_duration 10',
    '-muxdelay 0 -flush_packets 1 -f rtsp -rtsp_transport tcp rtsp://127.0.0.1:8554/cam',
  ].join(' ');
  const req = http.request({ host: '127.0.0.1', port: 9997, path: '/v3/config/paths/patch/cam', method: 'PATCH',
    headers: { 'Content-Type': 'application/json' } }, res => res.resume());
  req.on('error', e => console.error('MediaMTX nicht erreichbar:', e.message));
  req.end(JSON.stringify({ runOnInit: cmd, runOnInitRestart: true }));
}

// WHEP/WHIP-Signalisierung zu MediaMTX durchreichen (/mtx/... → 127.0.0.1:8889/...).
// So läuft alles über eine Adresse – auch über HTTPS, ohne zweites Zertifikat. Bild und Ton gehen danach direkt per UDP.
function proxyMediaMTX(req, res, pathname) {
  const up = http.request({ host: '127.0.0.1', port: 8889, path: pathname.slice(4) || '/', method: req.method,
    headers: { 'Content-Type': req.headers['content-type'] || 'application/sdp' } }, r => {
    const h = { 'Content-Type': r.headers['content-type'] || 'text/plain' };
    if (r.headers.location) h.Location = '/mtx' + r.headers.location;
    res.writeHead(r.statusCode, h);
    r.pipe(res);
  });
  up.on('error', () => { res.writeHead(502); res.end('MediaMTX nicht erreichbar'); });
  req.pipe(up);
}

// ---------- Hotspot (NetworkManager, nur auf dem Pi) ----------
function applyHotspot() {
  if (!IS_PI) return;
  const { ssid, password } = config.hotspot;
  execFile('/usr/local/bin/rover-write-ap-conf', [ssid, password], err => {
    if (err) return console.error('Hotspot-Konfig:', err.message);
    // läuft der Hotspot gerade, neu starten (kurz verzögert, damit die Antwort noch ankommt)
    setTimeout(() => execFile('systemctl', ['try-restart', 'rover-ap'], () => {}), 1000);
  });
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/mtx/')) return proxyMediaMTX(req, res, url.pathname);
  if (url.pathname === '/api/config' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ...config, isPi: IS_PI, httpsHost }));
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
}

// HTTP (Port 80) für alles; HTTPS (443) zusätzlich, weil der Browser das Handy-Mikro (Gegensprechen) nur über HTTPS freigibt.
// Das Zertifikat ist selbst signiert (pi/setup.sh legt es an) – beim ersten Mal muss man die Warnung im Browser bestätigen.
const server = http.createServer(handle);
const CERT_DIR = '/etc/rover';
// Mit echtem Let's-Encrypt-Zertifikat (pi/get-cert.sh) heißt die https-Adresse wie die Domain, z. B. goodrobot.live
let secure = null, httpsHost = null;
try {
  const cert = fs.readFileSync(path.join(CERT_DIR, 'cert.pem'));
  secure = https.createServer({ key: fs.readFileSync(path.join(CERT_DIR, 'key.pem')), cert }, handle);
  const x = new (require('crypto').X509Certificate)(cert);
  if (x.issuer !== x.subject) httpsHost = (x.subjectAltName || '').match(/DNS:([^,\s]+)/)?.[1] || null;
} catch {}

// ---------- WebSocket: Steuerung mit Totmannschalter ----------
// Nur ein Fahrer gleichzeitig; kommt 400 ms nichts, wird gestoppt.
const wss = new WebSocketServer({ noServer: true });
for (const srv of [server, secure].filter(Boolean))
  srv.on('upgrade', (req, sock, head) => {
    if (new URL(req.url, 'http://x').pathname !== '/ws') return sock.destroy();
    wss.handleUpgrade(req, sock, head, ws => wss.emit('connection', ws, req));
  });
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

if (secure) secure.listen(Number(process.env.HTTPS_PORT) || 443, () => console.log('HTTPS (für Gegensprechen) bereit'));
server.listen(PORT, () => {
  console.log(`Rover-Seite: http://localhost:${PORT}`);
  initPwm();
  neutral();
  setTimeout(applyVideo, 3000);
});
process.on('SIGINT', () => { neutral(); setTimeout(() => process.exit(0), 200); });
process.on('SIGTERM', () => { neutral(); setTimeout(() => process.exit(0), 200); });
