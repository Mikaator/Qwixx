// Reine Spiellogik eines Raums (Lobby + Partie). Keine Cloudflare-APIs hier drin,
// damit sie sich auch lokal testen lässt. Der Durable Object in worker.js ist nur ein Wrapper.
import {
  COLORS, COLOR_NAMES, ROW_NUMBERS, LAST_INDEX, MAX_PENALTIES, LOCKS_TO_END,
  emptySheet, canMark, whiteOptions, colorOptions, applyMark, scoreSheet, lockedCount
} from '../public/game.js';

export var MAX_PLAYERS = 6;
export var LOCK_GRACE_MS = 20000;
export var HOST_GRACE_MS = 120000;   // so lange bleibt ein Host Host, auch wenn er offline ist
export var SKIP_MS = 25000;          // so lange wartet die Spiel-Lobby auf einen offline-Spieler, der dran ist

function rid(n) {
  var s = '';
  var chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  for (var i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function noLocks() {
  return { red: false, yellow: false, green: false, blue: false };
}

export function newRoomState(code) {
  return {
    code: code,
    createdAt: Date.now(),
    hostId: null,
    phase: 'lobby', // lobby | roll | white | color | ended
    players: [],
    activeIdx: 0,
    dice: null,
    rollSeq: 0,
    locked: noLocks(),
    pendingLocks: noLocks(),
    turn: 0,
    log: [],
    logSeq: 0,
    endReason: null,
    results: null,
    gameNo: 0,
    mode: 'dice', // dice = Spiel-Lobby mit Online-Würfeln, card = nur Karten (echte Würfel am Tisch)
    lockInfo: {}, // color -> { by, t }
    endReady: false
  };
}

export var AVATAR_COLORS = 8;
var PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/;
export var MAX_PHOTO_CHARS = 70000;

export class Room {
  constructor(state, rng, photos) {
    this.s = state;
    this.rng = rng || Math.random;
    this.connected = {}; // pid -> true (nicht gespeichert, wird vom Wrapper gepflegt)
    this.photos = photos || {}; // pid -> Daten-URL (wird getrennt gespeichert, damit der Spielstand klein bleibt)
  }

  // Avatar setzen: { k: 'letter' | 'emoji' | 'photo', c: Farbindex, e: Emoji, img: Daten-URL }
  // gibt true zurück, wenn sich das Foto geändert hat
  setAvatar(p, a) {
    a = a || {};
    var k = a.k === 'emoji' || a.k === 'photo' ? a.k : 'letter';
    var c = Math.max(0, Math.min(AVATAR_COLORS - 1, a.c | 0));
    var e = typeof a.e === 'string' ? a.e.replace(/[<>&"'\u0000-\u001f]/g, '').slice(0, 8) : '';
    if (k === 'emoji' && !e) k = 'letter';
    var hadPhoto = !!this.photos[p.id];
    if (k === 'photo') {
      if (typeof a.img === 'string' && a.img.length <= MAX_PHOTO_CHARS && PHOTO_RE.test(a.img)) this.photos[p.id] = a.img;
      else if (!hadPhoto) k = 'letter';
    } else {
      delete this.photos[p.id];
    }
    p.avatar = { k: k, c: c, e: k === 'emoji' ? e : '' };
    p.avatarV = (p.avatarV || 0) + 1;
    return k === 'photo' || hadPhoto;
  }

  // ---------- Hilfen ----------
  player(pid) {
    for (var i = 0; i < this.s.players.length; i++) if (this.s.players[i].id === pid) return this.s.players[i];
    return null;
  }
  active() {
    return this.s.players[this.s.activeIdx] || null;
  }
  log(kind, text, extra) {
    this.s.logSeq++;
    var e = { seq: this.s.logSeq, kind: kind, text: text, t: Date.now() };
    if (extra) for (var k in extra) e[k] = extra[k];
    this.s.log.push(e);
    if (this.s.log.length > 40) this.s.log.shift();
  }
  die() {
    return 1 + Math.floor(this.rng() * 6);
  }

  // ---------- Verbindung ----------
  join(name, token, avatar) {
    var s = this.s;
    if (token) {
      for (var i = 0; i < s.players.length; i++) {
        if (s.players[i].token === token) {
          if (name && s.phase === 'lobby') s.players[i].name = cleanName(name);
          var ch = avatar ? this.setAvatar(s.players[i], avatar) : false;
          return { pid: s.players[i].id, token: token, photoChanged: ch };
        }
      }
    }
    if (s.phase !== 'lobby') return { error: 'Das Spiel in dieser Lobby läuft schon.' };
    if (s.players.length >= MAX_PLAYERS) return { error: 'Die Lobby ist voll (max. ' + MAX_PLAYERS + ').' };
    var nm = cleanName(name);
    if (!nm) return { error: 'Bitte gib einen Namen ein.' };
    var p = { id: rid(8), token: rid(24), name: nm, sheet: emptySheet(), whiteDone: false, markedThisTurn: false, undo: [] };
    if (!avatar) avatar = { k: 'letter', c: s.players.length % AVATAR_COLORS };
    var changed = this.setAvatar(p, avatar);
    s.players.push(p);
    if (!s.hostId) s.hostId = p.id;
    return { pid: p.id, token: p.token, photoChanged: changed };
  }

  setConnected(pid, on, now) {
    now = now || Date.now();
    var p = this.player(pid);
    if (on) { this.connected[pid] = true; if (p) p.offSince = 0; }
    else { delete this.connected[pid]; if (p) p.offSince = now; }
    if (!on && this.s.phase === 'white') {
      if (p && !p.whiteDone) {
        p.whiteDone = true;
        this.maybeResolveWhite();
      }
    }
  }

  anyoneOnline() {
    for (var k in this.connected) if (this.connected[k]) return true;
    return false;
  }

  // Host wechselt nur, wenn er länger als HOST_GRACE_MS weg ist und jemand anderes online ist
  ensureHost(now) {
    var s = this.s;
    now = now || Date.now();
    var h = this.player(s.hostId);
    if (h && (this.connected[h.id] || now - (h.offSince || 0) < HOST_GRACE_MS)) return false;
    for (var i = 0; i < s.players.length; i++) {
      if (this.connected[s.players[i].id] && s.players[i].id !== s.hostId) {
        s.hostId = s.players[i].id;
        this.log('info', s.players[i].name + ' ist jetzt Host.');
        return true;
      }
    }
    if (!h) { s.hostId = s.players.length ? s.players[0].id : null; return true; }
    return false;
  }

  // Zeitgesteuerte Dinge: Host-Wechsel, Zug eines offline-Spielers überspringen. true = Zustand geändert
  tick(now) {
    var s = this.s;
    now = now || Date.now();
    var changed = this.ensureHost(now);
    var guard = 0;
    while ((s.phase === 'roll' || s.phase === 'color') && guard++ < 10 && this.anyoneOnline()) {
      var act = this.active();
      if (!act || this.connected[act.id]) break;
      var since = Math.max(act.offSince || 0, s.phaseSince || 0);
      if (now - since < SKIP_MS) break;
      this.log('info', act.name + ' ist offline – Zug übersprungen.');
      this.finishTurn(true);
      s.phaseSince = now;
      changed = true;
    }
    return changed;
  }

  // Wann muss tick() spätestens wieder laufen?
  nextDeadline() {
    var s = this.s, t = Infinity;
    var h = this.player(s.hostId);
    if (h && !this.connected[h.id] && this.anyoneOnline()) t = Math.min(t, (h.offSince || 0) + HOST_GRACE_MS);
    if ((s.phase === 'roll' || s.phase === 'color') && this.anyoneOnline()) {
      var act = this.active();
      if (act && !this.connected[act.id]) t = Math.min(t, Math.max(act.offSince || 0, s.phaseSince || 0) + SKIP_MS);
    }
    return t === Infinity ? null : t;
  }

  // ---------- Nachrichten ----------
  handle(pid, msg) {
    var s = this.s;
    var me = this.player(pid);
    if (!me) return { error: 'Unbekannter Spieler.' };
    var t = msg && msg.t;
    var isHost = s.hostId === pid;
    var act = this.active();
    var isActive = act && act.id === pid;

    switch (t) {
      case 'start':
        if (!isHost) return { error: 'Nur der Host kann starten.' };
        if (s.phase !== 'lobby') return { error: 'Spiel läuft bereits.' };
        if (s.players.length < 1) return { error: 'Keine Spieler.' };
        this.startGame();
        return {};

      case 'leave':
        if (s.phase !== 'lobby') return { error: 'Während des Spiels kannst du nicht austreten.' };
        this.removePlayer(pid);
        return { left: true };

      case 'kick':
        if (!isHost) return { error: 'Nur der Host darf Spieler entfernen.' };
        if (s.phase !== 'lobby') return { error: 'Nur in der Lobby möglich.' };
        if (msg.pid === pid) return { error: 'Du kannst dich nicht selbst entfernen.' };
        this.removePlayer(msg.pid);
        return { kicked: msg.pid };

      case 'roll':
        if (s.phase !== 'roll') return { error: 'Gerade nicht würfeln.' };
        if (!isActive) return { error: 'Du bist nicht dran.' };
        this.roll();
        return {};

      case 'mark':
        return this.mark(me, isActive, msg.color, msg.idx | 0);

      case 'pass':
        if (s.phase === 'white') {
          if (me.whiteDone) return { error: 'Du hast schon entschieden.' };
          me.whiteDone = true;
          this.maybeResolveWhite();
          return {};
        }
        if (s.phase === 'color') {
          if (!isActive) return { error: 'Du bist nicht dran.' };
          this.finishTurn(false);
          return {};
        }
        return { error: 'Gerade nicht möglich.' };

      case 'skip':
        // Host überspringt einen Spieler, der die Verbindung verloren hat
        if (!isHost) return { error: 'Nur der Host darf überspringen.' };
        if (!act || this.connected[act.id]) return { error: 'Der Spieler ist noch verbunden.' };
        if (s.phase === 'roll' || s.phase === 'color') {
          this.log('info', act.name + ' wurde übersprungen (offline).');
          this.finishTurn(true);
          return {};
        }
        return { error: 'Gerade nicht möglich.' };

      case 'restart':
        if (!isHost) return { error: 'Nur der Host kann neu starten.' };
        if (s.phase !== 'ended') return { error: 'Das Spiel läuft noch.' };
        this.toLobby();
        return {};

      case 'mode':
        if (!isHost) return { error: 'Nur der Host kann den Modus ändern.' };
        if (s.phase !== 'lobby') return { error: 'Nur in der Lobby möglich.' };
        s.mode = msg.mode === 'card' ? 'card' : 'dice';
        return {};

      // ----- Karten-Modus -----
      case 'cmark':
        return this.cardMark(me, msg.color, msg.idx | 0);
      case 'cpenalty':
        if (s.phase !== 'play') return { error: 'Gerade nicht möglich.' };
        if (me.sheet.penalties >= MAX_PENALTIES) return { error: 'Mehr Fehlwürfe gibt es nicht.' };
        me.sheet.penalties++;
        me.undo.push({ type: 'penalty' });
        this.log('penalty', me.name + ' kreuzt einen Fehlwurf an (' + me.sheet.penalties + '/' + MAX_PENALTIES + ').', { pid: me.id });
        this.checkEndReady();
        return {};
      case 'cundo':
        return this.cardUndo(me);
      case 'unfinish':
        // Host bricht die Auswertung ab (nur Karten-Lobby, dort wird von Hand ausgewertet)
        if (!isHost) return { error: 'Nur der Host kann die Auswertung abbrechen.' };
        if (s.phase !== 'ended' || s.mode !== 'card') return { error: 'Gerade nicht möglich.' };
        s.phase = 'play';
        s.results = null;
        s.endReason = null;
        this.log('info', me.name + ' hat die Auswertung abgebrochen – weiter geht\'s!');
        this.checkEndReady();
        return {};

      case 'finish':
        if (!isHost) return { error: 'Nur der Host kann die Auswertung starten.' };
        if (s.phase !== 'play' && s.phase !== 'roll' && s.phase !== 'white' && s.phase !== 'color') return { error: 'Gerade nicht möglich.' };
        this.endGame(s.endReady ? 'ready' : 'manual');
        return {};

      case 'avatar':
        return { photoChanged: this.setAvatar(me, msg.avatar), pid: pid };

      case 'ping':
        return {};

      default:
        return { error: 'Unbekannte Aktion.' };
    }
  }

  removePlayer(pid) {
    var s = this.s;
    s.players = s.players.filter(function (p) { return p.id !== pid; });
    delete this.connected[pid];
    delete this.photos[pid];
    if (s.hostId === pid) { s.hostId = null; this.ensureHost(Date.now()); }
  }

  startGame() {
    var s = this.s;
    s.gameNo++;
    for (var i = 0; i < s.players.length; i++) {
      s.players[i].sheet = emptySheet();
      s.players[i].whiteDone = false;
      s.players[i].markedThisTurn = false;
    }
    s.locked = noLocks();
    s.pendingLocks = noLocks();
    s.dice = null;
    s.turn = 1;
    s.log = [];
    s.results = null;
    s.endReason = null;
    s.lockInfo = {};
    s.endReady = false;
    for (var k = 0; k < s.players.length; k++) s.players[k].undo = [];
    s.activeIdx = Math.floor(this.rng() * s.players.length);
    if (s.mode === 'card') {
      s.phase = 'play';
      this.log('info', 'Los geht\'s! Würfelt am Tisch – kreuzt hier an. ' + this.active().name + ' fängt an.');
    } else {
      s.phase = 'roll';
      s.phaseSince = Date.now();
      this.log('info', 'Das Spiel beginnt! ' + this.active().name + ' würfelt zuerst.');
    }
  }

  toLobby() {
    var s = this.s;
    s.phase = 'lobby';
    s.dice = null;
    s.results = null;
    s.endReason = null;
    s.locked = noLocks();
    s.lockInfo = {};
    s.endReady = false;
    for (var i = 0; i < s.players.length; i++) { s.players[i].sheet = emptySheet(); s.players[i].undo = []; }
    // Wer gerade offline ist, bleibt dabei und kann jederzeit zurückkommen
    for (var pid in this.photos) if (!this.player(pid)) delete this.photos[pid];
  }

  roll() {
    var s = this.s;
    var d = { w1: this.die(), w2: this.die() };
    for (var i = 0; i < COLORS.length; i++) d[COLORS[i]] = s.locked[COLORS[i]] ? null : this.die();
    s.dice = d;
    s.rollSeq++;
    s.pendingLocks = noLocks();
    s.phase = 'white';
    for (var j = 0; j < s.players.length; j++) {
      var p = s.players[j];
      p.markedThisTurn = false;
      p.whiteDone = false;
      // Wer nicht verbunden ist oder keine Möglichkeit hat, passt automatisch
      if (!this.connected[p.id] || whiteOptions(p.sheet, d, s.locked).length === 0) p.whiteDone = true;
    }
    this.log('roll', this.active().name + ' würfelt – weiße Summe ' + (d.w1 + d.w2) + '.');
    this.maybeResolveWhite();
  }

  mark(me, isActive, color, idx) {
    var s = this.s;
    if (COLORS.indexOf(color) < 0) return { error: 'Ungültige Farbe.' };
    var value = ROW_NUMBERS[color][idx];
    if (value == null) return { error: 'Ungültiges Feld.' };

    if (s.phase === 'white') {
      if (me.whiteDone) return { error: 'Du hast schon entschieden.' };
      if (value !== s.dice.w1 + s.dice.w2) return { error: 'Das ist nicht die weiße Summe.' };
      // gegen den Stand VOR dieser Aktion prüfen (gleichzeitiges Abschließen erlaubt)
      if (!canMark(me.sheet, color, idx, s.locked)) return { error: 'Dieses Feld darfst du nicht ankreuzen.' };
      var locked = applyMark(me.sheet, color, idx);
      me.markedThisTurn = true;
      me.whiteDone = true;
      if (locked) {
        s.pendingLocks[color] = true;
        this.log('lock', me.name + ' schließt ' + COLOR_NAMES[color] + ' ab! 🔒', { color: color });
      }
      this.maybeResolveWhite();
      return {};
    }

    if (s.phase === 'color') {
      if (!isActive) return { error: 'Nur der aktive Spieler darf jetzt ankreuzen.' };
      var opts = colorOptions(me.sheet, s.dice, s.locked);
      var ok = false;
      for (var i = 0; i < opts.length; i++) if (opts[i].color === color && opts[i].idx === idx) ok = true;
      if (!ok) return { error: 'Diese Kombination ist nicht möglich.' };
      var lockedNow = applyMark(me.sheet, color, idx);
      me.markedThisTurn = true;
      if (lockedNow) {
        s.locked[color] = true;
        this.log('lock', me.name + ' schließt ' + COLOR_NAMES[color] + ' ab! 🔒', { color: color });
      }
      this.finishTurn(false);
      return {};
    }
    return { error: 'Gerade kannst du nichts ankreuzen.' };
  }

  // ---------- Karten-Modus ----------
  cardMark(me, color, idx) {
    var s = this.s;
    if (s.phase !== 'play') return { error: 'Gerade nicht möglich.' };
    if (COLORS.indexOf(color) < 0 || ROW_NUMBERS[color][idx] == null) return { error: 'Ungültiges Feld.' };
    var lockedView = s.locked;
    // Gleichzeitiges Abschließen: kurz nachdem jemand abgeschlossen hat, darf man das letzte Feld noch nehmen
    var li = s.lockInfo[color];
    if (s.locked[color] && idx === LAST_INDEX && li && li.by !== me.id && Date.now() - li.t < LOCK_GRACE_MS) {
      lockedView = {};
      for (var c in s.locked) lockedView[c] = s.locked[c];
      lockedView[color] = false;
    }
    if (!canMark(me.sheet, color, idx, lockedView)) {
      if (s.locked[color]) return { error: 'Die Reihe ' + COLOR_NAMES[color] + ' ist abgeschlossen.' };
      if (idx === LAST_INDEX) return { error: 'Zum Abschließen brauchst du vorher mindestens 5 Kreuze.' };
      return { error: 'Du kannst nur rechts von deinem letzten Kreuz weitermachen.' };
    }
    var locked = applyMark(me.sheet, color, idx);
    me.undo.push({ type: 'mark', color: color, idx: idx });
    if (locked) {
      if (!s.locked[color]) s.lockInfo[color] = { by: me.id, t: Date.now() };
      s.locked[color] = true;
      this.log('lock', me.name + ' schließt ' + COLOR_NAMES[color] + ' ab! 🔒', { color: color });
    }
    this.checkEndReady();
    return {};
  }

  cardUndo(me) {
    var s = this.s;
    if (s.phase !== 'play') return { error: 'Gerade nicht möglich.' };
    var u = me.undo.pop();
    if (!u) return { error: 'Nichts zum Rückgängigmachen.' };
    if (u.type === 'penalty') {
      me.sheet.penalties = Math.max(0, me.sheet.penalties - 1);
      this.log('info', me.name + ' nimmt einen Fehlwurf zurück.');
    } else {
      me.sheet.rows[u.color][u.idx] = false;
      if (u.idx === LAST_INDEX) {
        me.sheet.locks[u.color] = false;
        var still = false;
        for (var i = 0; i < s.players.length; i++) if (s.players[i].sheet.locks[u.color]) still = true;
        s.locked[u.color] = still;
        if (!still) delete s.lockInfo[u.color];
        this.log('info', me.name + ' nimmt das Abschließen von ' + COLOR_NAMES[u.color] + ' zurück.');
      }
    }
    this.checkEndReady();
    return {};
  }

  checkEndReady() {
    var s = this.s;
    var ready = lockedCount(s.locked) >= LOCKS_TO_END;
    for (var i = 0; i < s.players.length; i++) if (s.players[i].sheet.penalties >= MAX_PENALTIES) ready = true;
    if (ready && !s.endReady) this.log('end', 'Spielende erreicht! Der Host kann die Auswertung starten.');
    s.endReady = ready;
  }

  maybeResolveWhite() {
    var s = this.s;
    if (s.phase !== 'white') return;
    for (var i = 0; i < s.players.length; i++) if (!s.players[i].whiteDone) return;
    // Abschlüsse aus Aktion 1 gelten jetzt für alle
    for (var c = 0; c < COLORS.length; c++) {
      if (s.pendingLocks[COLORS[c]]) {
        s.locked[COLORS[c]] = true;
        s.dice[COLORS[c]] = null; // Würfel kommt aus dem Spiel
      }
    }
    s.pendingLocks = noLocks();
    if (lockedCount(s.locked) >= LOCKS_TO_END) return this.endGame('locks');

    s.phase = 'color';
    s.phaseSince = Date.now();
    var act = this.active();
    if (!this.connected[act.id]) return; // Host kann überspringen
    if (colorOptions(act.sheet, s.dice, s.locked).length === 0) {
      this.finishTurn(false);
    }
  }

  finishTurn(skipped) {
    var s = this.s;
    var act = this.active();
    if (!skipped && s.phase !== 'roll' && act && !act.markedThisTurn) {
      act.sheet.penalties++;
      this.log('penalty', act.name + ' kassiert einen Fehlwurf (' + act.sheet.penalties + '/' + MAX_PENALTIES + ').', { pid: act.id });
    }
    if (lockedCount(s.locked) >= LOCKS_TO_END) return this.endGame('locks');
    if (act && act.sheet.penalties >= MAX_PENALTIES) return this.endGame('penalties', act);
    s.activeIdx = (s.activeIdx + 1) % s.players.length;
    s.turn++;
    s.phase = 'roll';
    s.phaseSince = Date.now();
  }

  endGame(reason, who) {
    var s = this.s;
    s.phase = 'ended';
    if (reason === 'locks') s.endReason = 'Zwei Reihen sind abgeschlossen.';
    else if (reason === 'penalties') s.endReason = who.name + ' hat den 4. Fehlwurf.';
    else if (reason === 'ready') s.endReason = lockedCount(s.locked) >= LOCKS_TO_END ? 'Zwei Reihen sind abgeschlossen.' : 'Jemand hat den 4. Fehlwurf.';
    else s.endReason = 'Der Host hat das Spiel beendet.';
    this.log('end', 'Spielende: ' + s.endReason);
    var res = s.players.map(function (p) {
      var sc = scoreSheet(p.sheet);
      return { id: p.id, name: p.name, score: sc };
    });
    var sorted = res.slice().sort(function (a, b) { return b.score.total - a.score.total; });
    var rank = 0;
    var prev = null;
    for (var i = 0; i < sorted.length; i++) {
      if (prev === null || sorted[i].score.total !== prev) rank = i + 1;
      sorted[i].rank = rank;
      prev = sorted[i].score.total;
    }
    s.results = sorted;
  }

  // ---------- Öffentlicher Zustand (ohne Tokens) ----------
  publicState() {
    var s = this.s;
    var self = this;
    return {
      code: s.code,
      phase: s.phase,
      hostId: s.hostId,
      activeId: s.phase === 'lobby' ? null : (this.active() ? this.active().id : null),
      dice: s.dice,
      rollSeq: s.rollSeq,
      locked: s.locked,
      turn: s.turn,
      log: s.log.slice(-15),
      endReason: s.endReason,
      results: s.results,
      phaseSince: s.phaseSince || 0,
      now: Date.now(),
      gameNo: s.gameNo,
      mode: s.mode,
      endReady: s.endReady,
      lockInfo: s.lockInfo,
      players: s.players.map(function (p) {
        return {
          id: p.id,
          name: p.name,
          avatar: p.avatar || { k: 'letter', c: 0, e: '' },
          avatarV: p.avatarV || 0,
          connected: !!self.connected[p.id],
          offSince: self.connected[p.id] ? 0 : (p.offSince || 0),
          sheet: p.sheet,
          whiteDone: p.whiteDone,
          markedThisTurn: p.markedThisTurn,
          canUndo: !!(p.undo && p.undo.length)
        };
      })
    };
  }
}

function cleanName(n) {
  return String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
}
