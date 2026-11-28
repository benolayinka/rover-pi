// Ersatz für serialport: Port per stty konfigurieren, dann als Datei lesen/schreiben
const fs = require('fs'), { execSync } = require('child_process'), { Duplex } = require('stream');
module.exports = function rawPort(path, baud = 57600) {
  const fd = fs.openSync(path, fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK);
  execSync(`stty ${process.platform === "darwin" ? "-f" : "-F"} ${path} ${baud} raw -echo clocal -crtscts`);
  const s = new Duplex({
    read() {},
    write(chunk, enc, cb) { try { fs.writeSync(fd, chunk); cb(); } catch (e) { cb(e); } },
  });
  const buf = Buffer.alloc(256);
  const timer = setInterval(() => {
    try { const n = fs.readSync(fd, buf, 0, 256, null); if (n > 0) s.push(Buffer.from(buf.subarray(0, n))); }
    catch (e) { if (e.code !== 'EAGAIN') s.destroy(e); }
  }, 5);
  s.close = () => { clearInterval(timer); fs.closeSync(fd); };
  s.isOpen = true;
  setImmediate(() => s.emit('open'));
  return s;
};
