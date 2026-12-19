// Lokaler Testserver ohne Abhängigkeiten: liefert /public aus und bildet den Durable Object nach.
// Start: node test/devserver.mjs  →  http://localhost:8787
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Room, newRoomState } from '../src/room.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const rooms = {}; // code -> { room, socks: Set }

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

function frame(str) {
  const b = Buffer.from(str);
  let h;
  if (b.length < 126) h = Buffer.from([0x81, b.length]);
  else if (b.length < 65536) { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 126; h.writeUInt16BE(b.length, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(b.length), 2); }
  return Buffer.concat([h, b]);
}

server.on('upgrade', (req, sock) => {
  const url = new URL(req.url, 'http://x');
  const m = url.pathname.match(/^\/ws\/([A-Za-z]{4})$/);
  if (!m) return sock.destroy();
  const key = req.headers['sec-websocket-key'];
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  const code = m[1].toUpperCase();
  const create = url.searchParams.get('create');
  const ws = { pid: null, send: (s) => { try { sock.write(frame(s)); } catch (e) {} }, close: () => { try { sock.write(Buffer.from([0x88, 0])); sock.end(); } catch (e) {} } };

  if (create && rooms[code] && rooms[code].room.s.players.length) { ws.send('{"t":"taken"}'); return ws.close(); }
  if (!rooms[code]) {
    if (!create) { ws.send(JSON.stringify({ t: 'fatal', error: 'Diese Lobby gibt es nicht (mehr). Prüfe den Code.' })); return ws.close(); }
    const st = newRoomState(code); st.mode = create === 'card' ? 'card' : 'dice';
    rooms[code] = { room: new Room(st), socks: new Set() };
  }
  const R = rooms[code];
  if (!R.timer) R.timer = setInterval(() => { if (R.room.tick(Date.now())) { const pl = JSON.stringify({ t: 'state', state: R.room.publicState() }); for (const s of R.socks) if (s.pid) s.send(pl); } }, 1000);
  R.socks.add(ws);
  const sendPhoto = (pid) => { const o = {}; o[pid] = R.room.photos[pid] || null; const pl = JSON.stringify({ t: 'photos', photos: o }); for (const s of R.socks) if (s.pid) s.send(pl); };
  const broadcast = () => { const pl = JSON.stringify({ t: 'state', state: R.room.publicState() }); for (const s of R.socks) if (s.pid) s.send(pl); };

  let buf = Buffer.alloc(0);
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f; let len = buf[1] & 0x7f; let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + 4 + len) return;
      const mask = buf.slice(off, off + 4); const data = buf.slice(off + 4, off + 4 + len);
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
      buf = buf.slice(off + 4 + len);
      if (op === 8) { sock.end(); return; }
      if (op !== 1) continue;
      let msg; try { msg = JSON.parse(data.toString()); } catch (e) { continue; }
      if (msg.t === 'join') {
        const r = R.room.join(msg.name, msg.token, msg.avatar);
        if (r.error) { ws.send(JSON.stringify({ t: 'fatal', error: r.error })); ws.close(); continue; }
        for (const s of R.socks) if (s !== ws && s.pid === r.pid) { s.pid = null; s.close(); }
        ws.pid = r.pid; R.room.setConnected(r.pid, true);
        ws.send(JSON.stringify({ t: 'welcome', pid: r.pid, token: r.token }));
        ws.send(JSON.stringify({ t: 'photos', photos: R.room.photos, full: true }));
        if (r.photoChanged) sendPhoto(r.pid);
        broadcast(); continue;
      }
      if (!ws.pid) continue;
      if (msg.t === 'ping') { ws.send('{"t":"pong"}'); continue; }
      const res = R.room.handle(ws.pid, msg);
      if (res.error) { ws.send(JSON.stringify({ t: 'error', error: res.error })); continue; }
      if (res.photoChanged) sendPhoto(res.pid);
      if (res.left) { ws.pid = null; ws.send('{"t":"left"}'); }
      if (res.kicked) for (const s of R.socks) if (s.pid === res.kicked) { s.pid = null; s.send(JSON.stringify({ t: 'fatal', error: 'Du wurdest aus der Lobby entfernt.' })); s.close(); }
      broadcast();
    }
  });
  const drop = () => {
    if (!R.socks.has(ws)) return; R.socks.delete(ws);
    if (ws.pid && ![...R.socks].some((s) => s.pid === ws.pid)) { R.room.setConnected(ws.pid, false); broadcast(); }
  };
  sock.on('close', drop); sock.on('error', drop);
});

const PORT = +process.env.PORT || 8787;
server.listen(PORT, () => console.log('Qwixx dev server http://localhost:' + PORT));
