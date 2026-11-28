// Motortest für den Traxxas-Rover (Arduino + StandardFirmata)
// Pins aus rover-client/robots/Traxxas.js: Lenkservo D2 (braun), ESC D3 (blau)
// RÄDER VORHER HOCHBOCKEN! Rover-Server vorher stoppen.   Start: node tools/test-motors.js [port]
const { SerialPort } = require('serialport');
const five = require('johnny-five');

const PIN_STEERING = 2;
const PIN_ESC = 3;
const NEUTRAL = 1500;     // µs
const FWD = 1620;         // vorwärts
const REV = 1380;         // rückwärts

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function findPort() {
  if (process.argv[2]) return process.argv[2];
  const ports = await SerialPort.list();
  const p = ports.find(p => /usbmodem|usbserial|wchusb|ttyACM|ttyUSB/i.test(p.path));
  if (!p) { console.error('Kein Arduino gefunden. Ports:', ports.map(p => p.path)); process.exit(1); }
  return p.path.replace('/dev/tty.', '/dev/cu.'); // auf dem Mac cu.* statt tty.*
}

(async () => {
  const path = await findPort();
  console.log('Verbinde mit', path);
  const port = require('../lib/rawport')(path); // serialport empfängt unter Node 26 (Mac) nichts
  const Firmata = require('firmata-io')(null);  // "firmata" würde die alte serialport@8 laden
  const board = new five.Board({ io: new Firmata(port), repl: false, timeout: 15000 });

  board.on('ready', async () => {
    console.log('Firmata läuft ✔');
    const steer = new five.Servo({ pin: PIN_STEERING, pwmRange: [1000, 2000], center: true });
    const esc = new five.Servo({ pin: PIN_ESC, pwmRange: [1000, 2000] });
    const us = v => esc.to(Math.round((v - 1000) / 1000 * 180)); // µs → Grad
    const stop = () => { us(NEUTRAL); steer.center(); };
    process.on('SIGINT', () => { stop(); setTimeout(() => process.exit(), 300); });

    console.log('ESC scharf schalten (Neutral, 3 s)…'); us(NEUTRAL); await sleep(3000);

    console.log('Lenkung: links → rechts → mitte');
    steer.to(45); await sleep(1000);
    steer.to(135); await sleep(1000);
    steer.center(); await sleep(1000);

    console.log('Vorwärts (2 s)'); us(FWD); await sleep(2000);
    console.log('Neutral'); us(NEUTRAL); await sleep(1500);

    // Traxxas-ESC: erstes Rückwärts = Bremse, nach Neutral nochmal = rückwärts
    console.log('Rückwärts (2 s)');
    us(REV); await sleep(300); us(NEUTRAL); await sleep(300); us(REV); await sleep(2000);

    console.log('Stopp. Fertig ✔'); stop();
    setTimeout(() => process.exit(0), 500);
  });

  board.on('error', e => { console.error('Fehler:', e.message || e); process.exit(1); });
})();
