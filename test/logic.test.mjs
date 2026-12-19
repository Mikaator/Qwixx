import assert from 'node:assert';
import { Room, newRoomState } from '../src/room.js';
import { scoreSheet, pointsFor } from '../public/game.js';

function mk(mode, rolls) {
  let i = 0;
  const rng = () => { const v = rolls[i++ % rolls.length]; return (v - 1) / 6 + 0.01; };
  const st = newRoomState('ABCD'); st.mode = mode;
  const r = new Room(st, rng);
  return r;
}
// --- dice mode basic ---
{
  const r = mk('dice', [1]); // rng -> always die 1 & activeIdx 0
  const a = r.join('Anna'), b = r.join('Ben');
  r.setConnected(a.pid, true); r.setConnected(b.pid, true);
  assert.equal(r.handle(b.pid, {t:'start'}).error, 'Nur der Host kann starten.');
  r.handle(a.pid, {t:'start'});
  assert.equal(r.s.phase, 'roll'); assert.equal(r.active().id, a.pid);
  r.handle(a.pid, {t:'roll'});
  // all dice 1 -> white sum 2
  assert.equal(r.s.phase, 'white');
  assert.ok(r.handle(a.pid, {t:'mark', color:'red', idx:1}).error); // value 3 != 2
  assert.deepEqual(r.handle(a.pid, {t:'mark', color:'red', idx:0}), {});
  r.handle(b.pid, {t:'pass'});
  assert.equal(r.s.phase, 'color');
  // color: white 1 + red 1 = 2 -> red idx0 already marked; yellow 2 idx0 ok
  assert.ok(r.handle(a.pid, {t:'mark', color:'red', idx:0}).error);
  assert.deepEqual(r.handle(a.pid, {t:'mark', color:'yellow', idx:0}), {});
  assert.equal(r.s.phase, 'roll'); assert.equal(r.active().id, b.pid);
  assert.equal(r.player(a.pid).sheet.penalties, 0);
  // Ben rolls, passes white and color -> penalty
  r.handle(b.pid, {t:'roll'});
  r.handle(a.pid, {t:'pass'}); r.handle(b.pid, {t:'pass'});
  assert.equal(r.s.phase, 'color');
  r.handle(b.pid, {t:'pass'});
  assert.equal(r.player(b.pid).sheet.penalties, 1);
  console.log('dice basic ok');
}
// --- lock + simultaneous lock + end by 2 locks ---
{
  const r = mk('dice', [6]); // all sixes: white 12
  const a = r.join('A'), b = r.join('B');
  r.setConnected(a.pid,true); r.setConnected(b.pid,true);
  r.handle(a.pid,{t:'start'});
  for (const p of [a,b]) { const sh=r.player(p.pid).sheet; for (let i=0;i<5;i++) sh.rows.red[i]=true; for (let i=0;i<5;i++) sh.rows.yellow[i]=true; }
  r.handle(r.active().id,{t:'roll'});
  assert.deepEqual(r.handle(a.pid,{t:'mark',color:'red',idx:10}),{});
  assert.equal(r.s.locked.red,false); // pending
  assert.deepEqual(r.handle(b.pid,{t:'mark',color:'red',idx:10}),{}); // simultaneous allowed
  assert.equal(r.s.locked.red,true);
  assert.equal(r.s.dice.red,null);
  assert.equal(scoreSheet(r.player(a.pid).sheet).rows.red.crosses, 7);
  // active (a, idx0) color phase: 6+6=12 yellow idx10 -> lock -> 2 locks -> end
  assert.equal(r.s.phase,'color');
  assert.deepEqual(r.handle(r.active().id,{t:'mark',color:'yellow',idx:10}),{});
  assert.equal(r.s.phase,'ended');
  assert.equal(r.s.results[0].rank,1);
  console.log('locks ok', r.s.endReason, r.s.results.map(x=>x.name+':'+x.score.total).join(' '));
}
// --- lock needs 5 ---
{
  const r = mk('dice',[6]); const a=r.join('A'); r.setConnected(a.pid,true); r.handle(a.pid,{t:'start'});
  r.handle(a.pid,{t:'roll'});
  assert.ok(r.handle(a.pid,{t:'mark',color:'red',idx:10}).error);
  console.log('lock-needs-5 ok');
}
// --- 4 penalties end ---
{
  const r = mk('dice',[3]); const a=r.join('Solo'); r.setConnected(a.pid,true); r.handle(a.pid,{t:'start'});
  for (let k=0;k<4;k++){ r.handle(a.pid,{t:'roll'}); if(r.s.phase==='white') r.handle(a.pid,{t:'pass'}); if(r.s.phase==='color') r.handle(a.pid,{t:'pass'}); }
  assert.equal(r.s.phase,'ended'); assert.equal(r.s.results[0].score.total,-20);
  console.log('penalties end ok');
}
// --- disconnect auto-pass in white ---
{
  const r = mk('dice',[2]); const a=r.join('A'), b=r.join('B');
  r.setConnected(a.pid,true); r.setConnected(b.pid,true); r.handle(a.pid,{t:'start'});
  r.handle(a.pid,{t:'roll'}); r.handle(a.pid,{t:'pass'});
  assert.equal(r.s.phase,'white'); r.setConnected(b.pid,false); assert.equal(r.s.phase,'color');
  console.log('disconnect ok');
}
// --- card mode ---
{
  const r = mk('card',[1]); const a=r.join('A'), b=r.join('B');
  r.setConnected(a.pid,true); r.setConnected(b.pid,true); r.handle(a.pid,{t:'start'});
  assert.equal(r.s.phase,'play');
  assert.deepEqual(r.handle(a.pid,{t:'cmark',color:'green',idx:3}),{});
  assert.ok(r.handle(a.pid,{t:'cmark',color:'green',idx:2}).error);
  r.handle(a.pid,{t:'cundo'}); assert.equal(r.player(a.pid).sheet.rows.green[3],false);
  for (const p of [a,b]) { const sh=r.player(p.pid).sheet; for (let i=0;i<5;i++) sh.rows.blue[i]=true; }
  r.handle(a.pid,{t:'cmark',color:'blue',idx:10}); assert.equal(r.s.locked.blue,true);
  assert.deepEqual(r.handle(b.pid,{t:'cmark',color:'blue',idx:10}),{}); // grace
  assert.ok(r.handle(b.pid,{t:'cmark',color:'blue',idx:9}).error);
  r.handle(a.pid,{t:'cundo'}); assert.equal(r.s.locked.blue,true); // b still has lock
  r.handle(b.pid,{t:'cundo'}); assert.equal(r.s.locked.blue,false);
  for (let k=0;k<4;k++) r.handle(b.pid,{t:'cpenalty'});
  assert.equal(r.s.endReady,true);
  assert.ok(r.handle(b.pid,{t:'finish'}).error);
  r.handle(a.pid,{t:'finish'}); assert.equal(r.s.phase,'ended');
  r.handle(a.pid,{t:'restart'}); assert.equal(r.s.phase,'lobby'); assert.equal(r.s.players.length,2);
  console.log('card mode ok');
}
assert.equal(pointsFor(12),78);
console.log('ALL OK');
// --- Host bleibt Host bei kurzer Abwesenheit, offline-Zug wird übersprungen ---
{
  const { HOST_GRACE_MS, SKIP_MS } = await import('../src/room.js');
  const r = mk('dice', [1]); const a = r.join('A'), b = r.join('B'), c = r.join('C');
  [a, b, c].forEach((p) => r.setConnected(p.pid, true));
  const t0 = Date.now();
  r.setConnected(a.pid, false, t0);
  r.tick(t0 + 30000); assert.equal(r.s.hostId, a.pid);           // kurz weg: bleibt Host
  r.setConnected(a.pid, true, t0 + 40000); r.tick(t0 + HOST_GRACE_MS + 50000); assert.equal(r.s.hostId, a.pid);
  r.setConnected(a.pid, false, t0 + 50000);
  r.tick(t0 + 50000 + HOST_GRACE_MS + 1); assert.equal(r.s.hostId, b.pid); // lange weg: Host wechselt
  // Spiel: A offline und dran -> nach SKIP_MS übersprungen, ohne Fehlwurf
  r.handle(b.pid, { t: 'start' });
  r.s.activeIdx = 0; r.s.phaseSince = Date.now(); r.player(a.pid).offSince = Date.now();
  const tA = Date.now();
  r.tick(tA + 1000); assert.equal(r.active().id, a.pid);
  r.tick(tA + SKIP_MS + 10); assert.equal(r.active().id, b.pid);
  assert.equal(r.player(a.pid).sheet.penalties, 0);
  // A kommt zurück und spielt weiter
  r.setConnected(a.pid, true);
  r.handle(b.pid, { t: 'roll' });
  assert.equal(r.player(a.pid).whiteDone, false);
  // nach Spielende zurück in die Lobby: niemand fliegt raus, auch offline nicht
  r.setConnected(c.pid, false);
  r.endGame('locks'); r.handle(b.pid, { t: 'restart' });
  assert.equal(r.s.players.length, 3);
  console.log('offline/host ok');
}
// --- Auswertung abbrechen (Karten-Lobby) ---
{
  const r = mk('card', [1]); const a = r.join('A'), b = r.join('B');
  r.setConnected(a.pid, true); r.setConnected(b.pid, true); r.handle(a.pid, { t: 'start' });
  r.handle(a.pid, { t: 'cmark', color: 'red', idx: 2 });
  r.handle(a.pid, { t: 'finish' }); assert.equal(r.s.phase, 'ended');
  assert.ok(r.handle(b.pid, { t: 'unfinish' }).error);
  assert.deepEqual(r.handle(a.pid, { t: 'unfinish' }), {});
  assert.equal(r.s.phase, 'play'); assert.equal(r.s.results, null);
  assert.equal(r.player(a.pid).sheet.rows.red[2], true);
  assert.deepEqual(r.handle(b.pid, { t: 'cmark', color: 'red', idx: 3 }), {});
  console.log('unfinish ok');
}
