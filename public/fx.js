// Geräusche (per WebAudio erzeugt, keine Dateien nötig) und Konfetti
var ctx = null;
var muted = false;
try { muted = localStorage.getItem('qwixx:mute') === '1'; } catch (e) {}

export function unlockAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
}
export function isMuted() { return muted; }
export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('qwixx:mute', muted ? '1' : '0'); } catch (e) {}
  return muted;
}

function tone(freq, dur, type, vol, when, slideTo) {
  if (!ctx || muted) return;
  var t = ctx.currentTime + (when || 0);
  var o = ctx.createOscillator();
  var g = ctx.createGain();
  o.type = type || 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(ctx.destination);
  o.start(t); o.stop(t + dur + 0.05);
}

function noise(dur, vol, when, filterFreq, q) {
  if (!ctx || muted) return;
  var t = ctx.currentTime + (when || 0);
  var len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  var buf = ctx.createBuffer(1, len, ctx.sampleRate);
  var d = buf.getChannelData(0);
  for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  var src = ctx.createBufferSource();
  src.buffer = buf;
  var f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = filterFreq || 2000; f.Q.value = q || 1;
  var g = ctx.createGain(); g.gain.value = vol || 0.3;
  src.connect(f); f.connect(g); g.connect(ctx.destination);
  src.start(t);
}

export var sfx = {
  click: function () { tone(900, 0.05, 'triangle', 0.08); },
  roll: function () { for (var i = 0; i < 9; i++) noise(0.05, 0.35, i * 0.06 + Math.random() * 0.03, 1800 + Math.random() * 2500, 3); },
  pen: function () { noise(0.12, 0.18, 0, 5000, 2); noise(0.12, 0.18, 0.2, 4200, 2); },
  lock: function () { tone(220, 0.15, 'square', 0.12); tone(660, 0.25, 'triangle', 0.15, 0.08); tone(990, 0.3, 'triangle', 0.12, 0.16); },
  penalty: function () { tone(180, 0.35, 'sawtooth', 0.12, 0, 90); },
  tick: function (i) { tone(500 + (i || 0) * 40, 0.05, 'square', 0.05); },
  stage: function () { tone(392, 0.12, 'triangle', 0.15); tone(523, 0.18, 'triangle', 0.15, 0.1); },
  turn: function () { tone(660, 0.1, 'sine', 0.12); tone(880, 0.15, 'sine', 0.12, 0.1); },
  drumroll: function (sec) { var n = Math.floor(sec / 0.045); for (var i = 0; i < n; i++) noise(0.05, 0.12 + 0.25 * (i / n), i * 0.045, 900, 0.7); },
  heart: function () { tone(70, 0.14, 'sine', 0.55); tone(58, 0.16, 'sine', 0.45, 0.2); },
  hop: function (i) { tone(700 + (i % 5) * 60, 0.04, 'triangle', 0.07); },
  cymbal: function () { noise(1.4, 0.35, 0, 7000, 0.5); tone(110, 0.4, 'sine', 0.3); },
  fanfare: function () {
    var notes = [523, 659, 784, 1047, 784, 1047];
    var times = [0, 0.13, 0.26, 0.42, 0.62, 0.75];
    for (var i = 0; i < notes.length; i++) { tone(notes[i], i === 5 ? 0.9 : 0.18, 'sawtooth', 0.07, times[i]); tone(notes[i] / 2, i === 5 ? 0.9 : 0.18, 'triangle', 0.08, times[i]); }
  }
};

// ---------- Konfetti ----------
var COLORS = ['#d42a3c', '#f3c22b', '#1e9a4c', '#283f8f', '#f5c542', '#ffffff'];
export function confetti(canvas, seconds) {
  var c = canvas.getContext('2d');
  var dpr = window.devicePixelRatio || 1;
  function size() { canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr; }
  size();
  var parts = [];
  function burst(x, n) {
    for (var i = 0; i < n; i++) {
      parts.push({
        x: x * canvas.width, y: canvas.height * 0.35, vx: (Math.random() - 0.5) * 16 * dpr, vy: (-Math.random() * 16 - 6) * dpr,
        w: (6 + Math.random() * 8) * dpr, h: (4 + Math.random() * 6) * dpr, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        col: COLORS[Math.floor(Math.random() * COLORS.length)], life: 0
      });
    }
  }
  burst(0.2, 90); burst(0.5, 120); burst(0.8, 90);
  var start = performance.now();
  var lastBurst = start;
  function frame(now) {
    if (now - lastBurst > 700 && now - start < seconds * 1000 - 1500) { burst(Math.random(), 40); lastBurst = now; }
    c.clearRect(0, 0, canvas.width, canvas.height);
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      p.vy += 0.35 * dpr; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life++;
      if (p.y > canvas.height + 40) { parts.splice(i, 1); continue; }
      c.save(); c.translate(p.x, p.y); c.rotate(p.r); c.scale(1, Math.cos(p.life * 0.15));
      c.fillStyle = p.col; c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); c.restore();
    }
    if (now - start < seconds * 1000 || parts.length) requestAnimationFrame(frame);
    else c.clearRect(0, 0, canvas.width, canvas.height);
  }
  requestAnimationFrame(frame);
}
