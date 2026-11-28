// Kalibrierung für Traxxas-Regler (XL-5 / VXL), geführt mit Enter-Taste.
// Bringt dem Regler Neutral, Vollgas und Rückwärts neu bei.
// RÄDER HOCHBOCKEN!   Der Rover-Server muss vorher gestoppt sein.   Start: sudo node tools/calibrate-esc.js
const readline = require('readline');
const pwm = require('../lib/pwm');

const ask = q => new Promise(r => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, a => { rl.close(); r(a); }); });
const us = v => pwm.us(pwm.ESC, v);

(async () => {
  if (!pwm.init()) { console.error('Keine Hardware-PWM gefunden – dtoverlay in /boot/firmware/config.txt eingetragen und neu gestartet?'); process.exit(1); }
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
  process.exit(0);
})();
