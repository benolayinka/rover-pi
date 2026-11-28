// Hardware-PWM vom Pi über sysfs, für Servo und Regler (50 Hz, Pulse in µs).
// Braucht in /boot/firmware/config.txt:  dtoverlay=pwm-2chan,pin=18,func=2,pin2=19,func2=2
// Kanal 0 = GPIO18 (Pin 12) = Lenkservo, Kanal 1 = GPIO19 (Pin 35) = Regler (ESC)
const fs = require('fs');
const path = require('path');

const STEERING = 0, ESC = 1, NEUTRAL = 1500;
const BASE = '/sys/class/pwm';
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

let chip = null;

// Gibt true zurück, wenn die Hardware-PWM da ist (auf dem Mac: false).
function init() {
  try {
    chip = fs.readdirSync(BASE).map(c => path.join(BASE, c))
      .find(c => Number(fs.readFileSync(path.join(c, 'npwm'), 'utf8')) >= 2) || null;
  } catch { chip = null; }
  if (!chip) return false;
  for (const ch of [STEERING, ESC]) {
    const dir = path.join(chip, 'pwm' + ch);
    if (!fs.existsSync(dir)) fs.writeFileSync(path.join(chip, 'export'), String(ch));
    for (let i = 0; i < 50 && !fs.existsSync(path.join(dir, 'period')); i++) sleepSync(20);
    fs.writeFileSync(path.join(dir, 'period'), '20000000');
    fs.writeFileSync(path.join(dir, 'duty_cycle'), String(NEUTRAL * 1000));
    fs.writeFileSync(path.join(dir, 'enable'), '1');
  }
  return true;
}

// Puls in µs setzen (wird auf 1000–2000 begrenzt).
function us(ch, value) {
  if (!chip) return;
  const v = Math.round(Math.max(1000, Math.min(2000, value)));
  try { fs.writeFileSync(path.join(chip, 'pwm' + ch, 'duty_cycle'), String(v * 1000)); }
  catch (e) { console.error('PWM-Fehler:', e.message); }
}

module.exports = { init, us, STEERING, ESC, NEUTRAL, get chip() { return chip; } };
