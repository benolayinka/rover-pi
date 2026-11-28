// Motortest für den Traxxas-Rover (Hardware-PWM vom Pi)
// Lenkservo an GPIO18 (Pin 12, braun), Regler an GPIO19 (Pin 35, blau)
// RÄDER VORHER HOCHBOCKEN! Rover-Server vorher stoppen.   Start: sudo node tools/test-motors.js
const pwm = require('../lib/pwm');

const NEUTRAL = pwm.NEUTRAL; // µs
const FWD = 1620;            // vorwärts
const REV = 1380;            // rückwärts

const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = v => pwm.us(pwm.ESC, v);
const steer = v => pwm.us(pwm.STEERING, v);
const stop = () => { esc(NEUTRAL); steer(NEUTRAL); };

(async () => {
  if (!pwm.init()) { console.error('Keine Hardware-PWM gefunden – dtoverlay in /boot/firmware/config.txt eingetragen und neu gestartet?'); process.exit(1); }
  process.on('SIGINT', () => { stop(); process.exit(); });

  console.log('Regler einschalten, scharf schalten (Neutral, 3 s)…'); stop(); await sleep(3000);

  console.log('Lenkung: links → rechts → mitte');
  steer(1250); await sleep(1000);
  steer(1750); await sleep(1000);
  steer(NEUTRAL); await sleep(1000);

  console.log('Vorwärts (2 s)'); esc(FWD); await sleep(2000);
  console.log('Neutral'); esc(NEUTRAL); await sleep(1500);

  // Traxxas-ESC: erstes Rückwärts = Bremse, nach Neutral nochmal = rückwärts
  console.log('Rückwärts (2 s)');
  esc(REV); await sleep(300); esc(NEUTRAL); await sleep(300); esc(REV); await sleep(2000);

  console.log('Stopp. Fertig ✔'); stop();
})();
