// Cloudflare Worker: liefert die Seite aus /public aus (Static Assets)
// und leitet /ws/<CODE> an einen Durable Object pro Lobby weiter.
import { DurableObject } from 'cloudflare:workers';
import { Room, newRoomState } from './room.js';

var CODE_RE = /^[A-Z]{4}$/;
var IDLE_MS = 1000 * 60 * 60 * 12; // Lobbys ohne Aktivität nach 12 h löschen

export default {
  async fetch(request, env) {
    var url = new URL(request.url);
    var m = url.pathname.match(/^\/ws\/([A-Za-z]{4})$/);
    if (m) {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket erwartet', { status: 426 });
      var code = m[1].toUpperCase();
      var stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      return stub.fetch(request);
    }
    // Alles andere übernimmt das Static-Assets-System (index.html, app.js, ...)
    return env.ASSETS.fetch(request);
  }
};

export class QwixxRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    var self = this;
    ctx.blockConcurrencyWhile(async function () {
      var st = await ctx.storage.get('state');
      if (st) self.room = new Room(st, null, (await ctx.storage.get('photos')) || {});
      if (self.room) self.rebuildConnected();
    });
  }

  rebuildConnected() {
    var socks = this.ctx.getWebSockets();
    for (var i = 0; i < socks.length; i++) {
      var a = socks[i].deserializeAttachment();
      if (a && a.pid) this.room.connected[a.pid] = true;
    }
  }

  async fetch(request) {
    var url = new URL(request.url);
    var code = url.pathname.split('/').pop().toUpperCase();
    if (!CODE_RE.test(code)) return new Response('Ungültiger Code', { status: 400 });
    var pair = new WebSocketPair();
    var client = pair[0];
    var server = pair[1];
    this.ctx.acceptWebSocket(server);

    var create = url.searchParams.get('create');
    if (create && this.room && this.room.s.players.length) {
      server.send(JSON.stringify({ t: 'taken' }));
      server.close(4009, 'taken');
      return new Response(null, { status: 101, webSocket: client });
    }
    if (!this.room) {
      if (!create) {
        server.send(JSON.stringify({ t: 'fatal', error: 'Diese Lobby gibt es nicht (mehr). Prüfe den Code.' }));
        server.close(4004, 'not found');
        return new Response(null, { status: 101, webSocket: client });
      }
      var st = newRoomState(code);
      st.mode = create === 'card' ? 'card' : 'dice';
      this.room = new Room(st, null, {});
    }
    server.serializeAttachment({ pid: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (!this.room) return;
    var msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    var att = ws.deserializeAttachment() || {};

    if (msg.t === 'join') {
      var r = this.room.join(msg.name, msg.token, msg.avatar);
      if (r.error) {
        ws.send(JSON.stringify({ t: 'fatal', error: r.error }));
        ws.close(4000, 'join failed');
        return;
      }
      // alte Verbindung desselben Spielers schließen
      var socks = this.ctx.getWebSockets();
      for (var i = 0; i < socks.length; i++) {
        var a = socks[i].deserializeAttachment();
        if (socks[i] !== ws && a && a.pid === r.pid) {
          socks[i].serializeAttachment({ pid: null });
          try { socks[i].close(4001, 'replaced'); } catch (e) {}
        }
      }
      ws.serializeAttachment({ pid: r.pid });
      this.room.setConnected(r.pid, true);
      this.room.tick(Date.now());
      ws.send(JSON.stringify({ t: 'welcome', pid: r.pid, token: r.token }));
      ws.send(JSON.stringify({ t: 'photos', photos: this.room.photos, full: true }));
      if (r.photoChanged) this.sendPhoto(r.pid);
      await this.commit(r.photoChanged);
      return;
    }

    if (!att.pid) return;
    if (msg.t === 'ping') { ws.send('{"t":"pong"}'); return; }
    this.room.tick(Date.now());
    var res = this.room.handle(att.pid, msg);
    if (res.error) {
      ws.send(JSON.stringify({ t: 'error', error: res.error }));
      return;
    }
    if (res.photoChanged) this.sendPhoto(res.pid);
    if (res.left) {
      ws.serializeAttachment({ pid: null });
      ws.send(JSON.stringify({ t: 'left' }));
    }
    if (res.kicked) {
      var all = this.ctx.getWebSockets();
      for (var j = 0; j < all.length; j++) {
        var b = all[j].deserializeAttachment();
        if (b && b.pid === res.kicked) {
          all[j].serializeAttachment({ pid: null });
          all[j].send(JSON.stringify({ t: 'fatal', error: 'Du wurdest aus der Lobby entfernt.' }));
          try { all[j].close(4003, 'kicked'); } catch (e) {}
        }
      }
    }
    await this.commit(res.photoChanged || res.left || res.kicked || msg.t === 'restart');
  }

  sendPhoto(pid) {
    var one = {};
    one[pid] = this.room.photos[pid] || null;
    var payload = JSON.stringify({ t: 'photos', photos: one });
    var socks = this.ctx.getWebSockets();
    for (var i = 0; i < socks.length; i++) {
      var a = socks[i].deserializeAttachment();
      if (a && a.pid) { try { socks[i].send(payload); } catch (e) {} }
    }
  }

  async webSocketClose(ws) { await this.dropSocket(ws); }
  async webSocketError(ws) { await this.dropSocket(ws); }

  async dropSocket(ws) {
    if (!this.room) return;
    var att = ws.deserializeAttachment();
    if (!att || !att.pid) return;
    // noch eine andere offene Verbindung desselben Spielers?
    var socks = this.ctx.getWebSockets();
    for (var i = 0; i < socks.length; i++) {
      var a = socks[i].deserializeAttachment();
      if (socks[i] !== ws && a && a.pid === att.pid) return;
    }
    this.room.setConnected(att.pid, false);
    await this.commit();
  }

  async commit(photosChanged) {
    var now = Date.now();
    this.room.s.lastActivity = now;
    await this.ctx.storage.put('state', this.room.s);
    if (photosChanged) await this.ctx.storage.put('photos', this.room.photos);
    await this.schedule(now);
    var payload = JSON.stringify({ t: 'state', state: this.room.publicState() });
    var socks = this.ctx.getWebSockets();
    for (var i = 0; i < socks.length; i++) {
      var a = socks[i].deserializeAttachment();
      if (a && a.pid) { try { socks[i].send(payload); } catch (e) {} }
    }
  }

  async schedule(now) {
    var t = now + IDLE_MS;
    var d = this.room ? this.room.nextDeadline() : null;
    if (d) t = Math.min(t, Math.max(d + 200, now + 500));
    await this.ctx.storage.setAlarm(t);
  }

  async alarm() {
    if (!this.room) return;
    var now = Date.now();
    if (now - (this.room.s.lastActivity || 0) < IDLE_MS) {
      // Zeitgesteuerte Spielregeln (Host-Wechsel, offline-Zug überspringen)
      if (this.room.tick(now)) await this.commit(false);
      else await this.schedule(now);
      return;
    }
    var socks = this.ctx.getWebSockets();
    for (var i = 0; i < socks.length; i++) { try { socks[i].close(4010, 'expired'); } catch (e) {} }
    this.room = null;
    await this.ctx.storage.deleteAll();
  }
}
