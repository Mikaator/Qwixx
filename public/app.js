import {
  COLORS, COLOR_NAMES, ROW_NUMBERS, LAST_INDEX, MAX_PENALTIES,
  whiteOptions, colorOptions, lastMarkedIndex, scoreSheet, pointsFor, crossCount
} from './game.js';
import { sfx, unlockAudio, confetti, toggleMute, isMuted } from './fx.js';
import { qrSVG } from './qr.js';
import { avatarHTML, loadMyAvatar, saveMyAvatar, openAvatarEditor } from './avatar.js';

// ---------------- Zustand ----------------
const app = document.getElementById('app');
const bar = document.getElementById('actionbar');
let ws = null, me = null, st = null, code = null;
let selected = null;            // {color, idx}
let prevMarks = null;           // Set der bereits gezeichneten Kreuze
let lastLogSeq = 0, lastRollSeq = 0, lastActive = null, lastPhase = null;
let rollingUntil = 0, rollTimer = null;
let evalShownFor = -1;          // gameNo, für das die Auswertung schon lief
let evalRunning = false;
let intentionalClose = false, retry = 0, pingTimer = null;
let pendingCreate = null;
let viewingPid = null;
let logOpen = false;
let autoRejoin = false, pongTimer = null, lastMsgAt = 0;
let photos = {};              // pid -> Foto (kommt getrennt vom Spielstand)

const AVA = ['#d42a3c', '#c99500', '#1e9a4c', '#283f8f', '#1f2026', '#8b4fb0'];
const DIE_ORDER = ['w1', 'w2', 'red', 'yellow', 'green', 'blue'];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

document.addEventListener('pointerdown', unlockAudio, { passive: true });
document.addEventListener('touchstart', unlockAudio, { passive: true });

// ---------------- Toasts ----------------
function toast(text, kind) {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + (kind ? 't-' + kind : '');
  el.textContent = text;
  // keine doppelten / nicht mehr als 3 gleichzeitig
  for (const c of Array.prototype.slice.call(box.children)) if (c.textContent === text) c.remove();
  box.appendChild(el);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => el.remove(), 3300);
}

// ---------------- Verbindung ----------------
function randomCode() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += L[Math.floor(Math.random() * L.length)];
  return s;
}

function connect(c, createMode) {
  code = c.toUpperCase();
  pendingCreate = createMode || null;
  intentionalClose = false;
  if (ws) { try { ws.onclose = null; ws.close(); } catch (e) {} }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = proto + '://' + location.host + '/ws/' + code + (createMode ? '?create=' + createMode : '');
  if (!st) renderConnecting();
  ws = new WebSocket(url);
  ws.onopen = () => {
    retry = 0;
    ws.send(JSON.stringify({ t: 'join', name: ls.get('qwixx:name') || '', token: ls.get('qwixx:tok:' + code) || '', avatar: loadMyAvatar() }));
    clearInterval(pingTimer);
    pingTimer = setInterval(() => { if (ws && ws.readyState === 1) ws.send('{"t":"ping"}'); }, 25000);
  };
  ws.onmessage = (ev) => {
    lastMsgAt = Date.now();
    clearTimeout(pongTimer);
    netBar(false);
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'welcome') {
      me = m.pid;
      autoRejoin = false;
      ls.set('qwixx:tok:' + code, m.token);
      ls.set('qwixx:last', JSON.stringify({ code: code, t: Date.now() }));
      netBar(false);
      pendingCreate = null;
      history.replaceState(null, '', '?code=' + code);
    } else if (m.t === 'pong') {
      clearTimeout(pongTimer);
    } else if (m.t === 'photos') {
      if (m.full) photos = {};
      for (const k in m.photos) { if (m.photos[k]) photos[k] = m.photos[k]; else delete photos[k]; }
      if (st) render();
    } else if (m.t === 'state') {
      onState(m.state);
    } else if (m.t === 'error') {
      toast(m.error, 'err');
      if (selected) { selected = null; render(); }
    } else if (m.t === 'taken') {
      intentionalClose = true;
      connect(randomCode(), pendingCreate);
    } else if (m.t === 'fatal') {
      intentionalClose = true;
      ls.del('qwixx:tok:' + code);
      ls.del('qwixx:last');
      leaveToHome(autoRejoin ? null : m.error);
      autoRejoin = false;
    } else if (m.t === 'left') {
      intentionalClose = true;
      ls.del('qwixx:tok:' + code);
      ls.del('qwixx:last');
      leaveToHome();
    }
  };
  ws.onclose = () => {
    clearInterval(pingTimer);
    if (intentionalClose) return;
    retry++;
    const delay = Math.min(6000, 400 * Math.pow(1.6, retry));
    if (st) netBar(true);
    setTimeout(() => { if (!intentionalClose && (!ws || ws.readyState > 1)) connect(code, pendingCreate); }, delay);
  };
}

// Rote Leiste nur, wenn die Verbindung wirklich länger weg ist (nicht bei kurzen Aussetzern)
let netBarTimer = null;
function netBar(on) {
  if (on) {
    if (!netBarTimer) netBarTimer = setTimeout(() => { netBarTimer = null; setNetBar(true); }, 2500);
    return;
  }
  clearTimeout(netBarTimer); netBarTimer = null;
  setNetBar(false);
}
function setNetBar(on) {
  let el = document.getElementById('netbar');
  if (!el && !on) return;
  if (!el) { el = document.createElement('div'); el.id = 'netbar'; el.textContent = 'Verbindung weg – verbinde neu …'; document.body.appendChild(el); }
  // nur anzeigen, wenn wirklich keine offene Verbindung da ist
  el.classList.toggle('show', !!on && !(ws && ws.readyState === 1 && Date.now() - lastMsgAt < 30000));
}

// Handy war gesperrt / App im Hintergrund: sofort prüfen, ob die Verbindung noch lebt
function ensureConnected() {
  if (!code || intentionalClose) return;
  if (!ws || ws.readyState > 1) { retry = 0; connect(code, pendingCreate); return; }
  if (ws.readyState === 1) {
    try { ws.send('{"t":"ping"}'); } catch (e) {}
    clearTimeout(pongTimer);
    pongTimer = setTimeout(() => {
      if (Date.now() - lastMsgAt < 6000) return;   // es kam inzwischen etwas an – alles gut
      try { ws.onclose = null; ws.close(); } catch (e) {}
      retry = 0; netBar(true); connect(code, pendingCreate);
    }, 6000);
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ensureConnected(); });
window.addEventListener('pageshow', ensureConnected);
window.addEventListener('online', ensureConnected);

function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  else { toast('Keine Verbindung – verbinde neu …', 'err'); ensureConnected(); }
}

function leaveToHome(err) {
  intentionalClose = true;
  try { if (ws) ws.close(); } catch (e) {}
  ws = null; st = null; me = null; prevMarks = null; selected = null; code = null;
  netBar(false);
  history.replaceState(null, '', location.pathname);
  bar.innerHTML = '';
  bar.classList.add('hidden');
  renderHome(err);
}

// ---------------- Eingehender Zustand ----------------
function onState(ns) {
  const first = !st;
  const old = st;
  st = ns;
  const mine = myPlayer();

  // neue Logeinträge als Toasts
  const maxSeq = st.log.length ? st.log[st.log.length - 1].seq : 0;
  if (first || (old && old.gameNo !== st.gameNo && maxSeq < lastLogSeq)) lastLogSeq = first ? maxSeq : 0;
  for (const e of st.log) {
    if (e.seq <= lastLogSeq) continue;
    if (e.kind === 'lock') { toast(e.text, 'lock'); sfx.lock(); }
    else if (e.kind === 'penalty') {
      // im Karten-Modus nur eigene Fehlwürfe melden, sonst wird's zu viel
      if (st.mode === 'dice' || e.pid === me) { toast(e.text, 'penalty'); sfx.penalty(); }
    }
    else if (e.kind === 'end') { toast(e.text, 'end'); }
    else if (e.kind === 'info' && !first) toast(e.text);
  }
  lastLogSeq = Math.max(lastLogSeq, maxSeq);

  // Würfelanimation
  if (st.rollSeq !== lastRollSeq) {
    if (!first && st.dice) {
      rollingUntil = Date.now() + 750;
      sfx.roll();
      startScramble();
      clearTimeout(rollTimer);
      rollTimer = setTimeout(render, 780);
    }
    lastRollSeq = st.rollSeq;
    selected = null;
  }

  // Du bist dran
  if (st.phase === 'roll' && st.activeId === me && (lastActive !== me || lastPhase !== 'roll') && !first) {
    sfx.turn(); toast('Du bist dran – würfle!');
    if (navigator.vibrate) navigator.vibrate(60);
  }
  lastActive = st.activeId; lastPhase = st.phase;

  if (st.phase !== 'white' && st.phase !== 'color') selected = null;
  if (st.phase === 'white' && mine && mine.whiteDone) selected = null;
  if (st.phase === 'lobby') { prevMarks = null; }

  render();

  if (st.phase === 'ended' && evalShownFor !== st.gameNo && !evalRunning) {
    evalShownFor = st.gameNo;
    setTimeout(() => runEval(), first ? 200 : 1300);
  }
  if (st.phase !== 'ended') {
    if (document.getElementById('eval') || evalRunning) abortEval();
    if (old && old.phase === 'ended' && old.gameNo === st.gameNo) evalShownFor = -1; // bei erneutem Auswerten wieder abspielen
  }
}

function myPlayer() {
  if (!st) return null;
  for (const p of st.players) if (p.id === me) return p;
  return null;
}
function playerById(id) {
  for (const p of st.players) if (p.id === id) return p;
  return null;
}
function pAv(p, cls) {
  return avatarHTML(p.avatar, p.name, photos[p.id], cls);
}
function editMyAvatar() {
  const cur = loadMyAvatar();
  openAvatarEditor(cur, ls.get('qwixx:name') || '?', (a) => {
    saveMyAvatar(a);
    if (st) send({ t: 'avatar', avatar: a });
    else renderHome();
  });
}

// ---------------- Render-Router ----------------
function render() {
  if (!st) return;
  if (st.phase === 'lobby') renderLobby();
  else renderGame();
}

function renderConnecting() {
  bar.classList.add('hidden');
  app.innerHTML = '<div class="spinner">Verbinde mit Lobby ' + esc(code || '') + ' …</div>';
}

// ---------------- Startseite ----------------
function logoHTML(sub, small) {
  const marks = { red: [0, 2, 3], yellow: [1, 4], green: [0, 1, 5], blue: [2] };
  let rows = '';
  COLORS.forEach((c, ci) => {
    let cells = '';
    ROW_NUMBERS[c].forEach((n, i) => {
      cells += '<i>' + n + (marks[c].indexOf(i) >= 0 ? crossSVG(ci * 5 + i, false) : '') + '</i>';
    });
    rows += '<div class="bk-row ' + c + '">' + cells + '<b></b></div>';
  });
  return '<div class="logo' + (small ? ' small' : '') + '">' +
    (small ? '' : '<div class="block"><div class="bk-page">' + rows + '</div></div>') +
    '<h1>Qwixx</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div>';
}

function rulesHTML() {
  return `<details class="paper rules tilt-r"><summary>So geht's</summary><ol>
  <li>Wer dran ist, würfelt mit allen sechs Würfeln.</li>
  <li><b>Aktion 1 – alle:</b> Die Summe der beiden weißen Würfel darf jeder in einer beliebigen Farbreihe ankreuzen.</li>
  <li><b>Aktion 2 – nur der Würfler:</b> Er darf zusätzlich einen weißen und einen farbigen Würfel addieren und in der Reihe dieser Farbe ankreuzen.</li>
  <li>Immer von links nach rechts. Übersprungene Felder sind verloren.</li>
  <li>Kreuzt der Würfler in seinem Zug gar nichts an, gibt's einen <b>Fehlwurf</b> (−5 Punkte).</li>
  <li><b>Abschließen:</b> Das Feld ganz rechts (Rot/Gelb 12, Grün/Blau 2) geht nur mit mindestens 5 Kreuzen in der Reihe. Dann gibt's das Schloss als Bonus-Kreuz, und die Reihe ist für alle zu.</li>
  <li><b>Ende:</b> sobald zwei Reihen abgeschlossen sind oder jemand den 4. Fehlwurf hat.</li>
  <li><b>Wertung:</b> pro Reihe zählen die Kreuze: 1 → 1, 2 → 3, 3 → 6 … 12 → 78 Punkte. Minus 5 je Fehlwurf.</li>
  </ol></details>`;
}

function renderHome(err) {
  bar.classList.add('hidden');
  const params = new URLSearchParams(location.search);
  const qcode = (params.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const myAv = loadMyAvatar();
  app.innerHTML = logoHTML('online – jeder mit seinem eigenen Block') + `
  <div class="two-col"><div>
  <div class="paper tilt-l">
    <div class="name-row">
      <button class="av-btn" id="myav" aria-label="Avatar gestalten">${avatarHTML(myAv, ls.get('qwixx:name') || '?', myAv.img, 'lg')}<span class="pen">✎</span></button>
      <div class="field"><label for="name">Dein Name</label><input id="name" maxlength="16" autocomplete="off" placeholder="z. B. Amelie" value="${esc(ls.get('qwixx:name') || '')}"></div>
    </div>
    ${qcode ? `
      <div class="field"><label for="code">Lobby-Code</label><input id="code" class="code-input" maxlength="4" value="${esc(qcode)}"></div>
      <button class="btn green wide" id="join">Lobby ${esc(qcode)} beitreten</button>
      <div class="or">oder neue Lobby …</div>` : ''}
    <div class="modes">
      <button class="mode-btn mode-dice" data-create="dice"><span class="ico">🎲</span><b>Spiel-Lobby</b><span>Alles online – inkl. Würfeln</span></button>
      <button class="mode-btn mode-card" data-create="card"><span class="ico">📝</span><b>Karten-Lobby</b><span>Ihr würfelt echt am Tisch – nur die Karten sind online</span></button>
    </div>
    ${qcode ? '' : `
      <div class="or">oder einer Lobby beitreten</div>
      <div class="join-row">
        <div class="field" style="margin:0"><label for="code">Lobby-Code</label><input id="code" class="code-input" maxlength="4" placeholder="ABCD"></div>
        <button class="btn" id="join">Los</button>
      </div>`}
  </div>
  </div><div>
  <div class="gap16"></div>
  ${rulesHTML()}</div></div>
  <div class="footer-note">Fan-Umsetzung für private Spieleabende</div>`;

  if (err) toast(err, 'err');
  const nameEl = document.getElementById('name');
  document.getElementById('myav').onclick = () => { ls.set('qwixx:name', nameEl.value.trim()); editMyAvatar(); };
  nameEl.addEventListener('input', () => {
    if (myAv.k === 'letter') { const el = document.querySelector('#myav .avt'); if (el) el.textContent = (nameEl.value.trim() || '?').charAt(0).toUpperCase(); }
  });
  const codeEl = document.getElementById('code');
  const need = () => {
    const n = nameEl.value.trim();
    if (!n) { toast('Bitte gib zuerst deinen Namen ein.', 'err'); nameEl.focus(); return null; }
    ls.set('qwixx:name', n);
    return n;
  };
  app.querySelectorAll('[data-create]').forEach((b) => b.onclick = () => {
    if (!need()) return;
    sfx.click();
    connect(randomCode(), b.getAttribute('data-create'));
  });
  document.getElementById('join').onclick = () => {
    if (!need()) return;
    const c = codeEl.value.toUpperCase().replace(/[^A-Z]/g, '');
    if (c.length !== 4) { toast('Der Code hat 4 Buchstaben.', 'err'); return; }
    sfx.click();
    connect(c, null);
  };
  codeEl.addEventListener('input', () => { codeEl.value = codeEl.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('join').click(); });
}

// ---------------- Lobby ----------------
function renderLobby() {
  bar.classList.add('hidden');
  const isHost = st.hostId === me;
  const modeDesc = st.mode === 'card'
    ? 'Ihr würfelt mit echten Würfeln am Tisch. Jeder kreuzt auf seiner Karte an. Abschlüsse werden für alle synchronisiert.'
    : 'Komplett online: Wer dran ist, würfelt hier. Die Regeln werden automatisch geprüft.';
  app.innerHTML = logoHTML('', true) + `
  <div class="two-col">
  <div class="paper lobby-code tilt-l">
    <div class="lbl">Lobby-Code</div>
    <div class="code">${esc(st.code)}</div>
    <button class="qr" id="qr" aria-label="QR-Code groß anzeigen">${qrHTML()}</button>
    <div class="qr-hint">Mit der Handykamera scannen und direkt beitreten</div>
    <button class="btn small" id="share">🔗 Einladungslink teilen</button>
    ${isHost ? `<div class="mode-switch"><button data-mode="dice" class="${st.mode === 'dice' ? 'on' : ''}">🎲 Spiel-Lobby</button><button data-mode="card" class="${st.mode === 'card' ? 'on' : ''}">📝 Karten-Lobby</button></div>`
      : `<div style="margin-top:12px"><span class="mode-pill pill-${st.mode}">${st.mode === 'card' ? '📝 Karten-Lobby' : '🎲 Spiel-Lobby'}</span></div>`}
    <p class="mode-desc">${modeDesc}</p>
  </div>
  <div class="stack"><div class="paper tilt-r">
    <div class="panel-title">Spieler (${st.players.length}/6)</div>
    <ul class="plist">${st.players.map((p) => `
      <li>${p.id === me ? `<button class="av-btn small" id="lobby-av" aria-label="Avatar ändern">${pAv(p, 'md')}<span class="pen">✎</span></button>` : pAv(p, 'md')}
      <div><span class="pname">${esc(p.name)}</span>${p.id === st.hostId ? '<span class="tag">Host</span>' : ''}${p.id === me ? '<span class="tag me">Du</span>' : ''}${p.connected ? '' : '<span class="tag off">offline</span>'}</div>
      <div>${isHost && p.id !== me ? `<button class="kick" data-kick="${p.id}" title="Entfernen">✕</button>` : ''}</div></li>`).join('')}
    </ul>
  </div>
  ${isHost ? `<button class="btn green wide" id="start">Spiel starten</button>${st.players.length < 2 ? '<div class="wait-note">Teile den Code – oder spiel solo.</div>' : ''}`
    : '<div class="wait-note">Warte, bis der Host startet …</div>'}
  <button class="btn light wide" id="leave">Lobby verlassen</button>
  </div></div>
  <div class="gap16"></div>${rulesHTML()}`;

  document.getElementById('share').onclick = shareLink;
  document.getElementById('lobby-av').onclick = editMyAvatar;
  document.getElementById('qr').onclick = () => openModal(`<div class="qr-big">${qrHTML()}</div><div class="qr-big-code">${esc(st.code)}</div><p class="qr-hint">Kamera drauf halten, Link öffnen, Namen eingeben – fertig.</p>`, 'Zum Beitreten scannen');
  document.getElementById('leave').onclick = () => { send({ t: 'leave' }); };
  const sb = document.getElementById('start');
  if (sb) sb.onclick = () => { sfx.click(); send({ t: 'start' }); };
  app.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => send({ t: 'mode', mode: b.getAttribute('data-mode') }));
  app.querySelectorAll('[data-kick]').forEach((b) => b.onclick = () => send({ t: 'kick', pid: b.getAttribute('data-kick') }));
}

function joinURL() {
  return location.origin + location.pathname + '?code=' + st.code;
}
function qrHTML() {
  try { return qrSVG(joinURL(), '#1f2026'); } catch (e) { return ''; }
}

function shareLink() {
  const url = joinURL();
  if (navigator.share) {
    navigator.share({ title: 'Qwixx online', text: 'Komm in meine Qwixx-Lobby ' + st.code + '!', url: url }).catch(() => {});
  } else if (navigator.clipboard) {
    navigator.clipboard.writeText(url).then(() => toast('Link kopiert!'));
  } else {
    prompt('Link kopieren:', url);
  }
}

// ---------------- Spielkarte ----------------
function crossSVG(seed, anim) {
  const j = (n) => ((seed * 7919 + n * 104729) % 9) - 4;
  return `<svg class="xs${anim ? ' anim' : ''}" viewBox="0 0 100 100"><path d="M${18 + j(1)} ${20 + j(2)} Q${50 + j(3)} ${50 + j(4)} ${84 + j(5)} ${82 + j(6)}"/><path d="M${82 + j(7)} ${18 + j(8)} Q${50 + j(2)} ${52 + j(5)} ${18 + j(4)} ${84 + j(1)}"/></svg>`;
}

function sheetHTML(p, opts) {
  opts = opts || {};
  const sh = p.sheet;
  const legal = opts.legal || {};
  let rows = '';
  COLORS.forEach((c, ci) => {
    const last = lastMarkedIndex(sh, c);
    const closed = st.locked[c];
    let cells = '';
    ROW_NUMBERS[c].forEach((n, i) => {
      const key = c + ':' + i;
      const x = sh.rows[c][i];
      const mk = p.id + ':' + key;
      const anim = x && opts.newMarks && opts.newMarks[mk];
      let cls = 'cell';
      if (!x && (i < last || closed)) cls += ' dead';
      if (legal[key]) cls += ' legal';
      if (opts.sel && opts.sel.color === c && opts.sel.idx === i) cls += ' sel';
      cells += `<button class="${cls}" data-c="${c}" data-i="${i}" ${opts.interactive ? '' : 'tabindex="-1"'}>${n}${x ? crossSVG(ci * 11 + i, anim) : ''}</button>`;
    });
    const lk = sh.locks[c];
    const lkAnim = lk && opts.newMarks && opts.newMarks[p.id + ':' + c + ':lock'];
    rows += `<div class="srow ${c}${closed ? ' closed' : ''}">${cells}<div class="lock${lk && lkAnim ? ' on' : ''}"><span class="ic">${closed ? '🔒' : '🔓'}</span>${lk ? crossSVG(ci + 99, lkAnim) : ''}</div></div>`;
  });

  let pt = '<div class="ptable"><div class="h">Kreuze<br>Punkte</div>';
  for (let k = 1; k <= 12; k++) pt += `<div class="pc"><span>${k}x</span><span>${pointsFor(k)}</span></div>`;
  pt += '</div>';
  let pb = '<div class="pens"><div class="h">Fehlwurf: −5</div><div class="boxes">';
  for (let k = 0; k < MAX_PENALTIES; k++) {
    const on = k < sh.penalties;
    const tap = opts.penaltyTap && k === sh.penalties;
    pb += `<button class="pbox${tap ? ' tap' : ''}" ${tap ? 'data-pen="1"' : 'tabindex="-1"'}>${on ? crossSVG(k + 200, opts.newMarks && opts.newMarks[p.id + ':pen:' + k]) : ''}</button>`;
  }
  pb += '</div></div>';

  let tot = '';
  const sc = opts.showScore ? scoreSheet(sh) : null;
  const v = (x) => (sc ? x : '');
  tot = `<div class="stotal"><span>Punkte</span>
    <div class="b r">${v(sc && sc.rows.red.points)}</div><span>+</span><div class="b y">${v(sc && sc.rows.yellow.points)}</div><span>+</span>
    <div class="b g">${v(sc && sc.rows.green.points)}</div><span>+</span><div class="b bl">${v(sc && sc.rows.blue.points)}</div><span>−</span>
    <div class="b p">${v(sc && sc.minus)}</div><span>=</span><div class="b t">${v(sc && sc.total)}</div></div>`;

  return `<div class="sheet-wrap">${opts.owner ? '<div class="owner">' + esc(opts.owner) + '</div>' : ''}<div class="sheet" ${opts.id ? 'id="' + opts.id + '"' : ''}>${rows}<div class="sfoot">${pt}${pb}</div>${tot}</div></div>`;
}

function miniHTML(p) {
  let rows = '';
  COLORS.forEach((c) => {
    let cells = '';
    for (let i = 0; i <= LAST_INDEX; i++) cells += `<i class="${p.sheet.rows[c][i] ? 'x' : ''}"></i>`;
    cells += `<i class="lk ${p.sheet.locks[c] ? 'x' : ''}"></i>`;
    rows += `<div class="mrow ${c}">${cells}</div>`;
  });
  const pens = p.sheet.penalties ? '✕'.repeat(p.sheet.penalties) + ' Fehlwurf' + (p.sheet.penalties > 1 ? 'e' : '') : '';
  return `<div class="mini${st.activeId === p.id && st.mode === 'dice' ? ' active' : ''}" data-view="${p.id}">
    <div class="top">${pAv(p, 'xs')}<div class="nm">${esc(p.name)}</div></div>
    ${rows}<div class="pen">${pens || '&nbsp;'}</div></div>`;
}

function statusOf(p) {
  if (!p.connected) {
    if (st.mode === 'dice' && st.activeId === p.id && (st.phase === 'roll' || st.phase === 'color')) return ['offline – Zug wird übersprungen', 'off'];
    return ['offline', 'off'];
  }
  if (st.mode === 'card' || st.phase === 'ended') return null;
  if (st.phase === 'roll') return st.activeId === p.id ? ['würfelt', 'act'] : null;
  if (st.phase === 'white') return p.whiteDone ? [p.markedThisTurn ? 'hat gekreuzt' : 'passt', 'ok'] : ['überlegt', 'wait'];
  if (st.phase === 'color') return st.activeId === p.id ? ['Weiß + Farbe', 'act'] : null;
  return null;
}

// ---------------- Würfel ----------------
function diceHTML() {
  const d = st.dice;
  const rolling = Date.now() < rollingUntil;
  const elapsed = rolling ? 750 - (rollingUntil - Date.now()) : 0;
  let hlDice = {};
  if (selected && st.phase === 'color' && st.activeId === me) {
    const opts = colorOptions(myPlayer().sheet, d, st.locked);
    for (const o of opts) if (o.color === selected.color && o.idx === selected.idx) { hlDice[o.white] = true; hlDice[o.color] = true; break; }
  } else if (selected && st.phase === 'white') { hlDice.w1 = hlDice.w2 = true; }
  let html = '';
  DIE_ORDER.forEach((k, n) => {
    const colorKey = k === 'w1' || k === 'w2' ? 'white' : k;
    const gone = colorKey !== 'white' && st.locked[k];
    const val = d ? d[k] : null;
    let cls = 'die ' + colorKey;
    if (gone) cls += ' gone';
    if (!val) cls += ' empty';
    else cls += ' f' + (rolling ? 1 + Math.floor(Math.random() * 6) : val);
    if (rolling && val) cls += ' rolling';
    if (hlDice[k] && !rolling) cls += ' hl';
    const style = rolling && val ? `style="animation-delay:${-elapsed + n * 25}ms"` : '';
    html += `<div class="${cls}" data-die="${k}" ${style}>${'<i></i>'.repeat(9)}</div>`;
  });
  return html;
}

let scrambleIv = null;
function startScramble() {
  clearInterval(scrambleIv);
  scrambleIv = setInterval(() => {
    if (Date.now() >= rollingUntil) { clearInterval(scrambleIv); return; }
    document.querySelectorAll('.die.rolling').forEach((el) => {
      el.className = el.className.replace(/\bf\d\b/, 'f' + (1 + Math.floor(Math.random() * 6)));
    });
  }, 80);
}

// ---------------- Spielansicht ----------------
function computeLegal() {
  const mine = myPlayer();
  const out = {};
  if (!mine || !st.dice || Date.now() < rollingUntil) return out;
  let opts = [];
  if (st.phase === 'white' && !mine.whiteDone) opts = whiteOptions(mine.sheet, st.dice, st.locked);
  else if (st.phase === 'color' && st.activeId === me) opts = colorOptions(mine.sheet, st.dice, st.locked);
  for (const o of opts) out[o.color + ':' + o.idx] = o;
  return out;
}

function trackMarks() {
  const cur = {};
  const fresh = {};
  for (const p of st.players) {
    COLORS.forEach((c) => {
      for (let i = 0; i <= LAST_INDEX; i++) if (p.sheet.rows[c][i]) cur[p.id + ':' + c + ':' + i] = 1;
      if (p.sheet.locks[c]) cur[p.id + ':' + c + ':lock'] = 1;
    });
    for (let k = 0; k < p.sheet.penalties; k++) cur[p.id + ':pen:' + k] = 1;
  }
  let mineNew = false;
  if (prevMarks) {
    for (const k in cur) if (!prevMarks[k]) { fresh[k] = 1; if (k.indexOf(me + ':') === 0) mineNew = true; }
  }
  prevMarks = cur;
  if (mineNew) sfx.pen();
  return fresh;
}

function turnInfo() {
  const act = playerById(st.activeId);
  const an = act ? esc(act.name) : '';
  if (st.phase === 'ended') return 'Spielende';
  if (st.mode === 'card') return 'Würfelt am Tisch, kreuzt hier an';
  const mineTurn = st.activeId === me;
  if (st.phase === 'roll') return mineTurn ? 'Du würfelst' : an + ' würfelt';
  if (st.phase === 'white') return 'Weiße Summe für alle';
  if (st.phase === 'color') return mineTurn ? 'Weiß + Farbe für dich' : 'Weiß + Farbe für ' + an;
  return '';
}

// Sitzreihe: wer sitzt am Tisch, wer ist dran, wer überlegt noch
function seatsHTML() {
  return '<div class="seats">' + st.players.map((p) => {
    const s = statusOf(p);
    const on = st.mode === 'dice' && st.activeId === p.id && st.phase !== 'ended';
    return `<div class="seat${on ? ' on' : ''}${p.id === me ? ' me' : ''}${p.connected ? '' : ' off'}">
      <span class="av">${pAv(p, 'sm')}${on ? '<em>🎲</em>' : ''}</span>
      <span class="sx"><span class="sn">${esc(p.name)}${p.id === me ? ' (du)' : ''}</span><span class="ss ${s ? s[1] : ''}">${s ? s[0] : '&nbsp;'}</span></span></div>`;
  }).join('') + '</div>';
}

function trayHint(legal) {
  const mine = myPlayer();
  if (!st.dice) return 'Noch nicht gewürfelt.';
  if (Date.now() < rollingUntil) return '🎲 …';
  if (st.phase === 'white') {
    if (mine.whiteDone) return 'Warte auf die anderen …';
    return Object.keys(legal).length ? 'Kreuze die weiße Summe in einer Reihe an – oder passe.' : 'Du kannst die Summe nirgends eintragen.';
  }
  if (st.phase === 'color') {
    if (st.activeId !== me) return playerById(st.activeId).name + ' kombiniert Weiß + Farbe …';
    return Object.keys(legal).length ? 'Weiß + Farbe: Kreuze in der Reihe der Würfelfarbe an.' : 'Keine Kombination möglich.';
  }
  if (st.phase === 'roll') return st.activeId === me ? 'Du bist dran – würfle!' : 'Gleich wird gewürfelt …';
  return '';
}

function renderGame() {
  const mine = myPlayer();
  if (!mine) return;
  const newMarks = trackMarks();
  const legal = st.mode === 'dice' ? computeLegal() : {};
  if (selected && !legal[selected.color + ':' + selected.idx]) selected = null;
  const ended = st.phase === 'ended';
  const isHost = st.hostId === me;
  const sum = st.dice && Date.now() >= rollingUntil ? st.dice.w1 + st.dice.w2 : '–';

  let html = `<div class="topbar"><span class="code-chip" title="Lobby-Code">${esc(st.code)}</span><div class="turninfo">${turnInfo()}</div>
    <div class="row-btns"><button class="icon-btn" id="mute" aria-label="Ton an/aus">${isMuted() ? '🔇' : '🔊'}</button><button class="icon-btn" id="help" aria-label="Regeln">?</button></div></div>
    ${seatsHTML()}`;

  html += `<div class="game-grid gm-${st.mode}">`;
  if (st.mode === 'dice') {
    html += `<div class="side"><div class="tray"><div class="dice">${diceHTML()}</div>
      <div class="tray-info"><div class="sum"><span>Weiß</span><b>${sum}</b></div>
        <div class="steps"><span class="step${st.phase === 'white' ? ' on' : ''}${st.phase === 'color' ? ' done' : ''}">1 Weiß für alle</span><span class="step${st.phase === 'color' ? ' on' : ''}">2 Weiß + Farbe</span></div></div>
      <div class="tray-hint">${esc(trayHint(legal))}</div></div></div>`;
  }
  if (st.mode === 'card' && st.endReady && !ended) {
    html += `<div class="endready span">🏁 Spielende erreicht! ${isHost ? 'Starte die Auswertung unten.' : 'Der Host startet gleich die Auswertung.'}</div>`;
  }

  html += `<div class="main"><div class="big-sheet-wrap">${sheetHTML(mine, {
    id: 'mysheet', interactive: !ended, legal: legal, sel: selected, owner: mine.name + ' (du)', newMarks: newMarks,
    penaltyTap: st.mode === 'card' && st.phase === 'play' && mine.sheet.penalties < MAX_PENALTIES, showScore: ended
  })}</div></div></div>`;

  const others = st.players.filter((p) => p.id !== me);
  if (others.length) html += `<div class="section-h">Karten der anderen</div><div class="others">${others.map(miniHTML).join('')}</div>`;

  const lastLog = st.log.length ? st.log[st.log.length - 1].text : '–';
  html += `<details class="paper logbox"${logOpen ? ' open' : ''}><summary><span>Verlauf</span><span class="last">${esc(lastLog)}</span></summary><ul class="log">${st.log.slice().reverse().map((e) => `<li class="k-${e.kind}">${esc(e.text)}</li>`).join('')}</ul></details>`;
  app.innerHTML = html;

  // Events
  const lb = app.querySelector('.logbox');
  if (lb) lb.addEventListener('toggle', () => { logOpen = lb.open; });
  document.getElementById('mute').onclick = () => { toggleMute(); render(); };
  document.getElementById('help').onclick = () => openModal(rulesHTML().replace('<details', '<details open'));
  const sheetEl = document.getElementById('mysheet');
  sheetEl.addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (cell && !ended) return onCellTap(cell.getAttribute('data-c'), +cell.getAttribute('data-i'), legal);
    const pen = e.target.closest('[data-pen]');
    if (pen) { send({ t: 'cpenalty' }); }
  });
  app.querySelectorAll('[data-view]').forEach((el) => el.onclick = () => openSheetView(el.getAttribute('data-view')));
  refreshSheetView(newMarks);

  renderBar(mine, legal);
}

function onCellTap(color, idx, legal) {
  const mine = myPlayer();
  if (st.mode === 'card') {
    if (st.phase !== 'play') return;
    if (mine.sheet.rows[color][idx]) { toast('Schon angekreuzt – nutze ↶ zum Rückgängigmachen.'); return; }
    send({ t: 'cmark', color: color, idx: idx });
    return;
  }
  const key = color + ':' + idx;
  if (!legal[key]) {
    if (st.phase === 'white' && !mine.whiteDone) toast('Hier geht die weiße Summe ' + (st.dice.w1 + st.dice.w2) + ' nicht.');
    else if (st.phase === 'color' && st.activeId === me) toast('Diese Kombination ist nicht möglich.');
    return;
  }
  if (selected && selected.color === color && selected.idx === idx) { confirmMark(); return; }
  selected = { color: color, idx: idx };
  sfx.click();
  render();
}

function confirmMark() {
  if (!selected) return;
  send({ t: 'mark', color: selected.color, idx: selected.idx });
  selected = null;
}

function renderBar(mine, legal) {
  bar.classList.remove('hidden');
  const isHost = st.hostId === me;
  const act = playerById(st.activeId);
  let h = '';
  const msg = (t) => `<div class="msg">${t}</div>`;
  if (st.phase === 'ended') {
    h = `<button class="btn gold" id="b-eval">🏆 Auswertung</button>` + (isHost && st.mode === 'card' ? `<button class="btn light" id="b-unfinish">↩ Weiter</button>` : '') + (isHost ? `<button class="btn green" id="b-restart">Nochmal</button>` : '');
  } else if (st.mode === 'card') {
    h = `<button class="btn light" id="b-undo" title="Rückgängig" ${mine.canUndo ? '' : 'disabled'}>↶</button><button class="btn red" id="b-pen" ${mine.sheet.penalties >= MAX_PENALTIES ? 'disabled' : ''}>+ Fehlwurf</button>` +
      (isHost ? `<button class="btn ${st.endReady ? 'gold' : ''}" id="b-finish">🏁 Ende</button>` : '');
    bar.dataset.layout = 'card';
  } else if (st.phase === 'roll') {
    if (st.activeId === me) h = `<button class="btn green" id="b-roll">🎲 Würfeln</button>`;
    else if (isHost && act && !act.connected) h = msg(esc(act.name) + ' ist offline') + `<button class="btn" id="b-skip">Überspringen</button>`;
    else h = msg('Warte auf ' + esc(act ? act.name : '') + ' …');
  } else if (st.phase === 'white') {
    if (Date.now() < rollingUntil) h = msg('🎲 🎲 🎲');
    else if (!mine.whiteDone) {
      if (selected) h = `<button class="btn light" id="b-cancel">✕</button><button class="btn ${selected.color === 'yellow' ? 'gold' : selected.color}" id="b-ok" style="grid-column: span 2">✓ ${COLOR_NAMES[selected.color]} ${ROW_NUMBERS[selected.color][selected.idx]} ankreuzen</button>`;
      else h = msg(Object.keys(legal).length ? 'Tippe ein leuchtendes Feld' : 'Nichts möglich') + `<button class="btn light" id="b-pass">${st.activeId === me ? 'Weiter' : 'Passen'}</button>`;
    } else {
      const waiting = st.players.filter((p) => !p.whiteDone).map((p) => p.name);
      h = msg('Warte auf ' + esc(waiting.join(', ')) + ' …');
    }
  } else if (st.phase === 'color') {
    if (st.activeId === me) {
      const willPen = !mine.markedThisTurn;
      if (selected) h = `<button class="btn light" id="b-cancel">✕</button><button class="btn ${selected.color === 'yellow' ? 'gold' : selected.color}" id="b-ok" style="grid-column: span 2">✓ ${COLOR_NAMES[selected.color]} ${ROW_NUMBERS[selected.color][selected.idx]} ankreuzen</button>`;
      else h = msg(Object.keys(legal).length ? 'Weiß + Farbe wählen' : '–') + `<button class="btn ${willPen ? 'red' : 'light'}" id="b-pass">${willPen ? 'Passen (Fehlwurf!)' : 'Zug beenden'}</button>`;
    } else if (isHost && act && !act.connected) h = msg(esc(act.name) + ' ist offline') + `<button class="btn" id="b-skip">Überspringen</button>`;
    else h = msg(esc(act ? act.name : '') + ' wählt Weiß + Farbe …');
  }
  if (!(st.mode === 'card' && st.phase !== 'ended')) bar.dataset.layout = '';
  bar.innerHTML = '<div class="inner">' + h + '</div>';
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('b-roll', () => send({ t: 'roll' }));
  on('b-skip', () => send({ t: 'skip' }));
  on('b-pass', () => { sfx.click(); send({ t: 'pass' }); });
  on('b-ok', confirmMark);
  on('b-cancel', () => { selected = null; render(); });
  on('b-undo', () => send({ t: 'cundo' }));
  on('b-pen', () => send({ t: 'cpenalty' }));
  on('b-finish', () => {
    if (st.endReady) confirmBox('Jetzt auswerten?', 'Danach kann niemand mehr ankreuzen. Die Abrechnung startet für alle.', '🏁 Ja, auswerten', () => send({ t: 'finish' }));
    else confirmBox('Wirklich schon auswerten?', '<b>Das Spielende ist noch nicht erreicht</b> (noch keine zwei Reihen abgeschlossen und niemand hat 4 Fehlwürfe). Danach kann niemand mehr ankreuzen.', 'Trotzdem auswerten', () => send({ t: 'finish' }));
  });
  on('b-eval', () => runEval());
  on('b-unfinish', askUnfinish);
  on('b-restart', () => send({ t: 'restart' }));
}

function openModal(inner, title, onClose) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="paper">${title ? `<div class="panel-title hand modal-title">${title}</div>` : ''}<div class="modal-body" style="padding:18px 4px 4px">${inner}</div><button class="btn wide modal-close" style="margin-top:16px">Schließen</button></div>`;
  const close = () => { bg.remove(); if (onClose) onClose(); };
  bg.onclick = (e) => { if (e.target === bg || e.target.classList.contains('modal-close')) close(); };
  document.body.appendChild(bg);
  return bg;
}

// Rückfrage im Stil der Seite (statt des grauen Browser-Dialogs)
function confirmBox(title, text, yesLabel, onYes) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="paper confirm"><div class="panel-title">${title}</div><p>${text}</p>
    <div class="row-btns"><button class="btn light" data-no>Abbrechen</button><button class="btn green" data-yes>${yesLabel}</button></div></div>`;
  bg.onclick = (e) => {
    if (e.target === bg || e.target.hasAttribute('data-no')) bg.remove();
    else if (e.target.hasAttribute('data-yes')) { bg.remove(); onYes(); }
  };
  document.body.appendChild(bg);
}

// Vergrößerte Karte eines Mitspielers – wird bei jedem neuen Spielstand mit aktualisiert
let viewModal = null;
function openSheetView(pid) {
  viewingPid = pid;
  const p = playerById(pid);
  if (!p) return;
  viewModal = openModal(viewSheetHTML(p, null), viewTitle(p), () => { viewingPid = null; viewModal = null; });
}
function viewTitle(p) {
  return pAv(p, 'sm') + ' ' + esc(p.name) + (p.connected ? '' : ' <span class="tag off">offline</span>') + '<span class="live">● live</span>';
}
function viewSheetHTML(p, fresh) {
  return sheetHTML(p, { owner: '', showScore: st.phase === 'ended', newMarks: fresh });
}
function refreshSheetView(fresh) {
  if (!viewModal || !viewingPid) return;
  const p = playerById(viewingPid);
  if (!p || !document.body.contains(viewModal)) { viewingPid = null; viewModal = null; return; }
  const body = viewModal.querySelector('.modal-body');
  const keepScroll = viewModal.querySelector('.paper').scrollTop;
  body.innerHTML = viewSheetHTML(p, fresh);
  viewModal.querySelector('.modal-title').innerHTML = viewTitle(p);
  viewModal.querySelector('.paper').scrollTop = keepScroll;
}

// ---------------- Die Abrechnung ----------------
let skipEval = false;
let evalGen = 0, beatTimer = null;

function abortEval() {
  evalGen++;
  clearInterval(beatTimer);
  const ev = document.getElementById('eval');
  if (ev) ev.remove();
  evalRunning = false;
}
function askUnfinish() {
  confirmBox('Auswertung abbrechen?', 'Alle kommen zurück zu ihren Karten und können weiter ankreuzen. Die Kreuze bleiben erhalten.', '↩ Ja, weiterspielen', () => send({ t: 'unfinish' }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, skipEval ? 0 : ms));

function countUp(el, from, to, ms) {
  return new Promise((res) => {
    if (skipEval || ms <= 0) { el.textContent = to; return res(); }
    const t0 = performance.now();
    let lastTick = -1;
    function f(now) {
      const k = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      const v = Math.round(from + (to - from) * e);
      el.textContent = v;
      if (v !== lastTick && Math.abs(v) % 3 === 0) { lastTick = v; }
      if (k < 1 && !skipEval) requestAnimationFrame(f); else { el.textContent = to; res(); }
    }
    requestAnimationFrame(f);
  });
}

async function runEval() {
  if (!st || !st.results || evalRunning) return;
  evalRunning = true;
  skipEval = false;
  const gen = ++evalGen;
  const alive = () => gen === evalGen;
  // nach einem Abbruch bleibt die Animation einfach stehen
  const wait = (ms) => alive() ? new Promise((r) => setTimeout(r, skipEval ? 0 : ms)) : new Promise(() => {});
  const res = st.results;                       // nach Punkten sortiert (bester zuerst)
  const byId = {};
  res.forEach((r) => byId[r.id] = r);
  const order = st.players.filter((p) => byId[p.id]);   // Startreihenfolge = Sitzreihenfolge

  const ov = document.createElement('div');
  ov.id = 'eval';
  ov.innerHTML = `<canvas></canvas><button class="btn small light skip" id="ev-skip">Überspringen ⏭</button>${st.hostId === me && st.mode === 'card' ? '<button class="btn small ev-abort" id="ev-abort">✕ Auswertung abbrechen</button>' : ''}<div class="inner">
    <div class="ev-title">Die Abrechnung</div><div class="ev-sub">${esc(st.endReason || '')}</div>
    <div class="ev-stage" id="ev-stage"></div><div class="ev-note" id="ev-note"></div>
    <div class="lanes" id="lanes">${order.map((p) => `
      <div class="lane" data-id="${p.id}"><div class="rk"></div><div class="lav">${pAv(p, 'md')}</div>
        <div class="who"><div class="n">${esc(p.name)}${p.id === me ? ' <span class="du">(du)</span>' : ''}</div>
          <div class="bar"><div class="fill"></div></div></div>
        <div class="tot q">?</div></div>`).join('')}</div>
    <div id="ev-final"></div></div>`;
  const old = document.getElementById('eval');
  if (old) old.remove();
  document.body.appendChild(ov);
  const canvas = ov.querySelector('canvas');
  document.getElementById('ev-skip').onclick = () => { skipEval = true; };
  const ab = document.getElementById('ev-abort');
  if (ab) ab.onclick = askUnfinish;
  const stage = document.getElementById('ev-stage');
  const note = (html) => { const n = document.getElementById('ev-note'); if (!n) return; n.innerHTML = html || ''; n.classList.remove('in'); void n.offsetWidth; if (html) n.classList.add('in'); };
  const lanes = {};
  ov.querySelectorAll('.lane').forEach((el) => lanes[el.getAttribute('data-id')] = el);
  const laneH = () => lanes[order[0].id].offsetHeight + 10;
  const setStage = (html, bg, fg) => {
    stage.innerHTML = bg ? `<span class="chip" style="background:${bg};color:${fg || '#fff'}">${html}</span>` : `<div class="drum">${html}</div>`;
    if (bg && !skipEval) sfx.stage();
  };
  const pop = (lane, txt, color) => {
    if (skipEval) return;
    const el = document.createElement('div');
    el.className = 'pop'; el.style.color = color; el.textContent = txt;
    lane.appendChild(el); setTimeout(() => el.remove(), 1400);
  };
  const fill = (id, pct, bgc) => { const f = lanes[id].querySelector('.fill'); f.style.background = bgc; f.style.width = pct + '%'; };

  await wait(900);

  // 1) Reihe für Reihe – nur die Punkte dieser Reihe, der Gesamtstand bleibt verdeckt
  const colBg = { red: '#d42a3c', yellow: '#f3c22b', green: '#1e9a4c', blue: '#3f63d6' };
  for (const c of COLORS) {
    setStage(COLOR_NAMES[c], colBg[c], c === 'yellow' ? '#3a2c00' : '#fff');
    order.forEach((p) => fill(p.id, 0, colBg[c]));
    note('');
    await wait(900);
    let max = 1, best = [];
    res.forEach((r) => { const v = r.score.rows[c].points; if (v > max) { max = v; best = [r.id]; } else if (v === max) best.push(r.id); });
    order.forEach((p) => {
      const r = byId[p.id].score.rows[c];
      fill(p.id, r.points / max * 100, colBg[c]);
      pop(lanes[p.id], r.points ? '+' + r.points : '0', r.points ? colBg[c] : '#8a7a6a');
      lanes[p.id].classList.toggle('rowbest', r.points > 0 && best.indexOf(p.id) >= 0);
    });
    if (!skipEval) for (let i = 0; i < 8; i++) setTimeout(() => sfx.tick(i), i * 150);
    await wait(1500);
    if (max > 1 || res.some((r) => r.score.rows[c].points > 0)) {
      const names = best.map((id) => esc(byId[id].name)).join(' & ');
      note(`★ ${COLOR_NAMES[c]} geht an <b>${names}</b> (${max} Punkte)`);
    } else note(`In ${COLOR_NAMES[c]} hat niemand gepunktet.`);
    await wait(1700);
    order.forEach((p) => lanes[p.id].classList.remove('rowbest'));
  }

  // 2) Fehlwürfe
  const maxMinus = Math.max.apply(null, res.map((r) => r.score.minus));
  if (maxMinus > 0) {
    setStage('Fehlwürfe', '#3a3a3a');
    order.forEach((p) => fill(p.id, 0, 'repeating-linear-gradient(45deg,#7a1220 0 6px,#a81b2c 6px 12px)'));
    await wait(500);
    order.forEach((p) => {
      const sc = byId[p.id].score;
      if (!sc.minus) { pop(lanes[p.id], 'sauber ✓', '#8be0aa'); return; }
      fill(p.id, sc.minus / maxMinus * 100, 'repeating-linear-gradient(45deg,#7a1220 0 6px,#a81b2c 6px 12px)');
      const lane = lanes[p.id];
      lane.classList.remove('shake'); void lane.offsetWidth; lane.classList.add('shake');
      pop(lane, '−' + sc.minus, '#ff5c6c');
    });
    if (!skipEval) sfx.penalty();
    await wait(1400);
    const pech = res.filter((r) => r.score.minus === maxMinus).map((r) => esc(r.name)).join(' & ');
    note(`Die meisten Fehlwürfe: <b>${pech}</b> (−${maxMinus})`);
    await wait(1800);
  }
  note('');

  // 3) Gesamtwertung – von hinten aufdecken
  order.forEach((p) => fill(p.id, 0, 'transparent'));
  ov.classList.add('reveal');
  setStage('Und jetzt die Gesamtwertung …');
  note('Alle Punkte zusammen. Wer liegt vorne?');
  if (!skipEval) sfx.drumroll(2.6);
  await wait(3000);
  note('');

  const revealed = [];
  const layout = () => {
    const hidden = order.filter((p) => revealed.indexOf(p.id) < 0).map((p) => p.id);
    const rev = revealed.slice().sort((x, y) => res.findIndex((r) => r.id === x) - res.findIndex((r) => r.id === y));
    const target = hidden.concat(rev);
    const h = laneH();
    order.forEach((p, i) => { lanes[p.id].style.transform = 'translateY(' + (target.indexOf(p.id) - i) * h + 'px)'; });
  };
  const medal = (rk) => (rk === 1 ? '🥇' : rk === 2 ? '🥈' : rk === 3 ? '🥉' : rk + '.');
  const showRank = (r) => { const el = lanes[r.id].querySelector('.rk'); el.textContent = medal(r.rank); el.classList.add('show'); };

  const finalists = res.filter((r, i) => i < 2 || r.rank === 1 || (res[1] && r.rank === res[1].rank && r.rank <= 2));
  const others = res.filter((r) => finalists.indexOf(r) < 0);
  // Lichtkegel springt zwischen den noch verdeckten Spielern hin und her und bleibt langsam stehen
  const spin = async (targetId) => {
    const pool = order.map((p) => p.id).filter((id) => revealed.indexOf(id) < 0);
    if (skipEval || pool.length < 2) return;
    let idx = Math.floor(Math.random() * pool.length);
    const hops = 12 + pool.length * 2 + ((pool.indexOf(targetId) - idx - (12 + pool.length * 2)) % pool.length + pool.length) % pool.length;
    for (let h = 0; h <= hops && !skipEval; h++) {
      pool.forEach((id) => lanes[id].classList.remove('spot'));
      const id = pool[(idx + h) % pool.length];
      lanes[id].classList.add('spot');
      sfx.hop(h);
      await wait(70 + Math.pow(h / hops, 3) * 520);
    }
    pool.forEach((id) => lanes[id].classList.remove('spot'));
    lanes[targetId].classList.add('spot');
    await wait(500);
  };

  for (let i = others.length - 1; i >= 0; i--) {
    const r = others[i];
    setStage('Platz ' + r.rank + ' geht an …');
    await wait(700);
    await spin(r.id);
    lanes[r.id].classList.remove('spot');
    const lane = lanes[r.id];
    const tot = lane.querySelector('.tot');
    tot.classList.remove('q');
    await countUp(tot, 0, r.score.total, 700);
    if (!alive()) return;
    showRank(r);
    lane.classList.add('out');
    revealed.push(r.id);
    if (!skipEval) sfx.tick(3);
    layout();
    await wait(1400);
  }

  // 4) Das Finale: die letzten beiden zählen gleichzeitig hoch – wer zuerst stehen bleibt, hat verloren
  const winners = res.filter((r) => r.rank === 1);
  if (finalists.length >= 2) {
    setStage('Das Finale!', '#f5c542', '#1f2026');
    finalists.forEach((r) => { lanes[r.id].classList.add('final'); });
    note(finalists.map((r) => '<b>' + esc(r.name) + '</b>').join(' gegen ') + '. Beide zählen gleichzeitig hoch. Wer zuerst stehen bleibt, ist Zweiter.');
    let beat = null;
    if (!skipEval) { sfx.heart(); beat = setInterval(sfx.heart, 800); beatTimer = beat; }
    await wait(3200);
    finalists.forEach((r) => lanes[r.id].querySelector('.tot').classList.remove('q'));
    const W = Math.max.apply(null, finalists.map((r) => r.score.total));
    const start = Math.min(0, Math.min.apply(null, finalists.map((r) => r.score.total)));
    const dur = Math.min(8000, Math.max(4500, (W - start) * 120));
    const stopped = {};
    await new Promise((done) => {
      const t0 = performance.now();
      let lastV = null;
      function frame(now) {
        if (!alive()) return;
        const k = skipEval ? 1 : Math.min(1, (now - t0) / dur);
        const f = 1 - Math.pow(1 - k, 3);           // wird zum Ende hin deutlich langsamer
        const v = Math.round(start + (W - start) * f);
        finalists.forEach((r) => {
          const tot = lanes[r.id].querySelector('.tot');
          const shown = Math.min(v, r.score.total);
          tot.textContent = shown;
          if (shown === r.score.total && !stopped[r.id] && (r.score.total < W || k >= 1)) {
            stopped[r.id] = true;
            if (r.score.total < W) {
              lanes[r.id].classList.add('stopped');
              showRank(r);
              if (!skipEval) sfx.penalty();
              pop(lanes[r.id], 'Ende bei ' + r.score.total, '#e8c99a');
            }
          }
        });
        if (v !== lastV && !skipEval) { sfx.tick(Math.min(12, Math.floor(f * 12))); lastV = v; }
        if (k < 1) requestAnimationFrame(frame); else done();
      }
      requestAnimationFrame(frame);
    });
    clearInterval(beat);
    note('');
    await wait(skipEval ? 0 : 900);
    finalists.forEach((r) => { lanes[r.id].classList.remove('final'); if (r.rank !== 1) { lanes[r.id].classList.add('out'); revealed.push(r.id); } });
  } else {
    const r = res[0];
    const tot = lanes[r.id].querySelector('.tot');
    tot.classList.remove('q');
    await countUp(tot, 0, r.score.total, 1200);
    if (!alive()) return;
  }
  winners.forEach((w) => { showRank(w); if (revealed.indexOf(w.id) < 0) revealed.push(w.id); });
  layout();

  // 5) Sieger
  winners.forEach((w) => { lanes[w.id].classList.add('win'); const cr = document.createElement('div'); cr.className = 'crown'; cr.textContent = '👑'; lanes[w.id].appendChild(cr); });
  stage.innerHTML = '';
  if (!alive()) return;
  sfx.cymbal(); setTimeout(sfx.fanfare, 150);
  confetti(canvas, 6);
  const fin = document.getElementById('ev-final');
  const youWon = winners.some((w) => w.id === me);
  const second = res.find((r) => r.rank !== 1);
  const margin = second ? winners[0].score.total - second.score.total : null;
  const wp = winners.map((w) => playerById(w.id)).filter(Boolean);
  fin.innerHTML = `<div class="winner"><div class="w-av">${wp.map((p) => pAv(p, 'xl')).join('')}</div>
    <div class="w1">${winners.length > 1 ? 'Unentschieden!' : (youWon ? 'Du hast gewonnen!' : 'Gewonnen hat')}</div>
    <div class="w2">${winners.map((w) => esc(w.name)).join(' & ')}</div><div class="w3">${winners[0].score.total} Punkte${margin !== null && margin > 0 && margin <= 5 ? ` – nur ${margin} ${margin === 1 ? 'Punkt' : 'Punkte'} Vorsprung!` : ''}</div></div>
    <div class="awards">${awardsHTML()}</div>
    <div class="ev-btns">
      <button class="btn light wide" id="ev-cards">📝 Alle Karten ansehen</button>
      ${st.hostId === me ? '<button class="btn green wide" id="ev-again">🔁 Nochmal spielen</button>' : '<div class="wait-note" style="margin:4px 0">Der Host kann eine neue Runde starten.</div>'}
      <button class="btn ghost wide" style="color:#fff3df;box-shadow:inset 0 0 0 2px #fff3df" id="ev-replay">Abrechnung wiederholen</button>
    </div>`;
  const sk = document.getElementById('ev-skip');
  if (sk) sk.remove();
  document.getElementById('ev-cards').onclick = () => {
    ov.remove(); evalRunning = false;
    let all = '';
    res.forEach((r) => { const p = playerById(r.id); if (p) all += `<div style="margin:30px 0 10px">${sheetHTML(p, { owner: medal(r.rank) + ' ' + p.name, showScore: true })}</div>`; });
    openModal(all, 'Alle Karten');
  };
  const again = document.getElementById('ev-again');
  if (again) again.onclick = () => send({ t: 'restart' });
  document.getElementById('ev-replay').onclick = () => { ov.remove(); evalRunning = false; runEval(); };
  evalRunning = false;
}

function awardsHTML() {
  const out = [];
  const colTxt = { red: 'Rot', yellow: 'Gelb', green: 'Grün', blue: 'Blau' };
  // Beste Reihe
  let best = null;
  for (const r of st.results) for (const c of COLORS) {
    const x = r.score.rows[c];
    if (!best || x.points > best.points) best = { name: r.name, c: c, points: x.points, crosses: x.crosses };
  }
  if (best && best.points > 0) out.push(['Beste Reihe', best.name, colTxt[best.c] + ': ' + best.crosses + ' Kreuze = ' + best.points + ' Punkte']);
  // Schlossknacker
  const lockers = [];
  for (const p of st.players) for (const c of COLORS) if (p.sheet.locks[c]) lockers.push(p.name + ' (' + colTxt[c] + ')');
  if (lockers.length) out.push(['Schlossknacker 🔒', lockers.join(', '), 'hat eine Reihe abgeschlossen']);
  // Fleißigster
  let most = null;
  for (const p of st.players) {
    let n = 0;
    for (const c of COLORS) n += crossCount(p.sheet, c);
    if (!most || n > most.n) most = { name: p.name, n: n };
  }
  if (most) out.push(['Kreuz-König', most.name, most.n + ' Kreuze insgesamt']);
  // Pechvogel
  let pech = null;
  for (const r of st.results) if (r.score.penalties && (!pech || r.score.penalties > pech.n)) pech = { name: r.name, n: r.score.penalties };
  if (pech) out.push(['Pechvogel 🐦', pech.name, pech.n + ' Fehlwurf' + (pech.n > 1 ? 'e' : '') + ' (−' + pech.n * 5 + ')']);
  return out.map((a, i) => `<div class="award" style="animation-delay:${0.3 + i * 0.25}s"><div class="t">${a[0]}</div><div class="v">${esc(a[1])}</div><div class="d">${esc(a[2])}</div></div>`).join('');
}

// ---------------- Start ----------------
(function boot() {
  const params = new URLSearchParams(location.search);
  const qcode = (params.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '');
  let last = null;
  try { last = JSON.parse(ls.get('qwixx:last') || 'null'); } catch (e) {}
  if (qcode.length === 4 && ls.get('qwixx:tok:' + qcode)) connect(qcode, null);
  else if (!qcode && last && last.code && ls.get('qwixx:tok:' + last.code) && Date.now() - last.t < 12 * 3600 * 1000) {
    autoRejoin = true;   // Seite neu geöffnet: einfach wieder rein
    connect(last.code, null);
  } else renderHome();
})();
