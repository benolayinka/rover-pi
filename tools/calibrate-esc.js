// Kalibrierung für Traxxas-Regler (XL-5 / VXL), geführt mit Enter-Taste.
// Bringt dem Regler Neutral, Vollgas und Rückwärts neu bei.
// RÄDER HOCHBOCKEN!   Der Rover-Server muss vorher gestoppt sein.   Start: node tools/calibrate-esc.js
const readline = require('readline');
const five = require('johnny-five');
const { SerialPort } = require('serialport');

const PIN_ESC = 3;
const ask = q => new Promise(r => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, a => { rl.close(); r(a); }); });

(async () => {
  let path = process.argv[2];
  if (!path) {
    const p = (await SerialPort.list()).find(p => /usbmodem|usbserial|wchusb|ttyACM|ttyUSB/i.test(p.path));
    if (!p) { console.error('Kein Arduino gefunden'); process.exit(1); }
    path = p.path.replace('/dev/tty.', '/dev/cu.');
  }
  const port = require('../lib/rawport')(path);
  // firmata-io direkt: das Paket "firmata" würde die alte serialport@8 laden
  const Firmata = require('firmata-io')(null);
  const board = new five.Board({ io: new Firmata(port), repl: false, debug: false, timeout: 15000 });

  board.on('ready', async () => {
    const esc = new five.Servo({ pin: PIN_ESC, pwmRange: [1000, 2000] });
    const us = v => esc.to(Math.round((v - 1000) / 1000 * 180));
    process.on('SIGINT', () => { us(1500); setTimeout(() => process.exit(), 300); });

    us(1500);
    console.log('\nSignal steht auf NEUTRAL (1500 µs).\n');
    await ask('1) Regler AUS. Räder hochgebockt? Dann Enter… ');
    console.log('\n2) Halte den EZ-Set-Knopf am Regler gedrückt und schalte ihn dabei EIN.');
    console.log('   Die LED wird grün, dann rot. Wenn sie ROT ist: Knopf loslassen.');
    await ask('   Losgelassen? Enter… ');

    us(2000);
    console.log('\n3) Jetzt VOLLGAS (2000 µs). Warte, bis die LED einmal ROT blinkt.');
    await ask('   Geblinkt? Enter… ');

    us(1000);
    console.log('\n4) Jetzt VOLL RÜCKWÄRTS (1000 µs). Warte, bis die LED zweimal ROT blinkt.');
    await ask('   Geblinkt? Enter… ');

    us(1500);
    console.log('\n5) Zurück auf NEUTRAL. Die LED sollte jetzt dauerhaft GRÜN leuchten = fertig ✔');
    await ask('   Enter zum Beenden… ');
    setTimeout(() => process.exit(0), 300);
  });
  board.on('error', e => { console.error('Fehler:', e.message || e); process.exit(1); });
})();
