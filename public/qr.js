// Kleiner QR-Code-Generator ohne Abhängigkeiten (Byte-Modus, Fehlerkorrektur M, Version 1–10).
// Reicht für Links bis ca. 200 Zeichen. Nach dem Verfahren von Project Nayuki (MIT) nachgebaut.

var ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
var NUM_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

function rawModules(ver) {
  var r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    var na = Math.floor(ver / 7) + 2;
    r -= (25 * na - 10) * na - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}
function dataCodewords(ver) {
  return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver] * NUM_BLOCKS[ver];
}

function gfMul(x, y) {
  var z = 0;
  for (var i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}
function rsDivisor(deg) {
  var res = [];
  for (var i = 0; i < deg - 1; i++) res.push(0);
  res.push(1);
  var root = 1;
  for (var k = 0; k < deg; k++) {
    for (var j = 0; j < res.length; j++) {
      res[j] = gfMul(res[j], root);
      if (j + 1 < res.length) res[j] ^= res[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return res;
}
function rsRemainder(data, div) {
  var res = div.map(function () { return 0; });
  for (var i = 0; i < data.length; i++) {
    var f = data[i] ^ res.shift();
    res.push(0);
    for (var j = 0; j < div.length; j++) res[j] ^= gfMul(div[j], f);
  }
  return res;
}

function utf8(s) {
  var e = unescape(encodeURIComponent(s));
  var out = [];
  for (var i = 0; i < e.length; i++) out.push(e.charCodeAt(i));
  return out;
}

export function qrMatrix(text) {
  var bytes = utf8(text);
  var ver = 0;
  for (var v = 1; v <= 10; v++) {
    var cc = v < 10 ? 8 : 16;
    if (4 + cc + bytes.length * 8 <= dataCodewords(v) * 8) { ver = v; break; }
  }
  if (!ver) throw new Error('Text zu lang für QR');

  // --- Bitstrom ---
  var bits = [];
  function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
  put(4, 4);
  put(bytes.length, ver < 10 ? 8 : 16);
  bytes.forEach(function (b) { put(b, 8); });
  var cap = dataCodewords(ver) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (var pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  var data = [];
  for (var bi = 0; bi < bits.length; bi += 8) {
    var byte = 0;
    for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[bi + k];
    data.push(byte);
  }

  // --- Blöcke + Fehlerkorrektur, verschränkt ---
  var nb = NUM_BLOCKS[ver], ecl = ECC_PER_BLOCK[ver];
  var raw = Math.floor(rawModules(ver) / 8);
  var numShort = nb - (raw % nb);
  var shortLen = Math.floor(raw / nb);
  var div = rsDivisor(ecl);
  var blocks = [];
  for (var b = 0, pos = 0; b < nb; b++) {
    var dat = data.slice(pos, pos + shortLen - ecl + (b < numShort ? 0 : 1));
    pos += dat.length;
    var ecc = rsRemainder(dat, div);
    if (b < numShort) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  var cw = [];
  for (var i = 0; i < blocks[0].length; i++) {
    for (var j = 0; j < blocks.length; j++) {
      if (i !== shortLen - ecl || j >= numShort) cw.push(blocks[j][i]);
    }
  }

  // --- Matrix ---
  var size = ver * 4 + 17;
  var mod = [], fn = [];
  for (var y = 0; y < size; y++) { mod.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
  function setF(x, y, d) { mod[y][x] = d; fn[y][x] = true; }

  for (var t = 0; t < size; t++) { setF(6, t, t % 2 === 0); setF(t, 6, t % 2 === 0); }
  function finder(cx, cy) {
    for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
      var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = cx + dx, yy = cy + dy;
      if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, d !== 2 && d !== 4);
    }
  }
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  if (ver >= 2) {
    var na = Math.floor(ver / 7) + 2;
    var step = Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2;
    var al = [6];
    for (var p = size - 7; al.length < na; p -= step) al.splice(1, 0, p);
    for (var a = 0; a < na; a++) for (var c = 0; c < na; c++) {
      if ((a === 0 && c === 0) || (a === 0 && c === na - 1) || (a === na - 1 && c === 0)) continue;
      for (var dy2 = -2; dy2 <= 2; dy2++) for (var dx2 = -2; dx2 <= 2; dx2++)
        setF(al[a] + dx2, al[c] + dy2, Math.max(Math.abs(dx2), Math.abs(dy2)) !== 1);
    }
  }
  function formatBits(mask) {
    var d = (0 << 3) | mask; // Fehlerkorrektur M = 00
    var rem = d;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    var bitsF = ((d << 10) | rem) ^ 0x5412;
    var g = function (i) { return ((bitsF >>> i) & 1) !== 0; };
    for (var i2 = 0; i2 <= 5; i2++) setF(8, i2, g(i2));
    setF(8, 7, g(6)); setF(8, 8, g(7)); setF(7, 8, g(8));
    for (var i3 = 9; i3 < 15; i3++) setF(14 - i3, 8, g(i3));
    for (var i4 = 0; i4 < 8; i4++) setF(size - 1 - i4, 8, g(i4));
    for (var i5 = 8; i5 < 15; i5++) setF(8, size - 15 + i5, g(i5));
    setF(8, size - 8, true);
  }
  formatBits(0);
  if (ver >= 7) {
    var rv = ver;
    for (var q = 0; q < 12; q++) rv = (rv << 1) ^ ((rv >>> 11) * 0x1f25);
    var vb = (ver << 12) | rv;
    for (var q2 = 0; q2 < 18; q2++) {
      var bit = ((vb >>> q2) & 1) !== 0, aa = size - 11 + (q2 % 3), bb = Math.floor(q2 / 3);
      setF(aa, bb, bit); setF(bb, aa, bit);
    }
  }

  // Datenbits im Zickzack
  var idx = 0;
  for (var right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (var vert = 0; vert < size; vert++) {
      for (var jj = 0; jj < 2; jj++) {
        var x = right - jj;
        var up = ((right + 1) & 2) === 0;
        var yy2 = up ? size - 1 - vert : vert;
        if (!fn[yy2][x] && idx < cw.length * 8) {
          mod[yy2][x] = ((cw[idx >>> 3] >>> (7 - (idx & 7))) & 1) !== 0;
          idx++;
        }
      }
    }
  }

  function applyMask(m) {
    for (var y3 = 0; y3 < size; y3++) for (var x3 = 0; x3 < size; x3++) {
      if (fn[y3][x3]) continue;
      var inv;
      switch (m) {
        case 0: inv = (x3 + y3) % 2 === 0; break;
        case 1: inv = y3 % 2 === 0; break;
        case 2: inv = x3 % 3 === 0; break;
        case 3: inv = (x3 + y3) % 3 === 0; break;
        case 4: inv = (Math.floor(x3 / 3) + Math.floor(y3 / 2)) % 2 === 0; break;
        case 5: inv = (x3 * y3) % 2 + (x3 * y3) % 3 === 0; break;
        case 6: inv = ((x3 * y3) % 2 + (x3 * y3) % 3) % 2 === 0; break;
        default: inv = ((x3 + y3) % 2 + (x3 * y3) % 3) % 2 === 0;
      }
      if (inv) mod[y3][x3] = !mod[y3][x3];
    }
  }
  function penalty() {
    var s = 0, dark = 0;
    for (var y4 = 0; y4 < size; y4++) {
      var runR = 1, runC = 1;
      for (var x4 = 0; x4 < size; x4++) {
        if (mod[y4][x4]) dark++;
        if (x4 > 0) {
          if (mod[y4][x4] === mod[y4][x4 - 1]) { runR++; if (runR === 5) s += 3; else if (runR > 5) s++; } else runR = 1;
          if (mod[x4][y4] === mod[x4 - 1][y4]) { runC++; if (runC === 5) s += 3; else if (runC > 5) s++; } else runC = 1;
        }
        if (x4 > 0 && y4 > 0) {
          var cc2 = mod[y4][x4];
          if (cc2 === mod[y4][x4 - 1] && cc2 === mod[y4 - 1][x4] && cc2 === mod[y4 - 1][x4 - 1]) s += 3;
        }
      }
    }
    var total = size * size;
    s += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
    return s;
  }
  var best = 0, bestP = Infinity;
  for (var m = 0; m < 8; m++) {
    applyMask(m); formatBits(m);
    var pen = penalty();
    if (pen < bestP) { bestP = pen; best = m; }
    applyMask(m); // zurücknehmen (XOR)
  }
  applyMask(best); formatBits(best);
  return mod;
}

// SVG mit Ruhezone
export function qrSVG(text, color) {
  var m = qrMatrix(text);
  var n = m.length, q = 3, d = '';
  for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (m[y][x]) d += 'M' + (x + q) + ' ' + (y + q) + 'h1v1h-1z';
  return '<svg viewBox="0 0 ' + (n + 2 * q) + ' ' + (n + 2 * q) + '" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" aria-label="QR-Code zum Beitreten">' +
    '<rect width="100%" height="100%" fill="#fff"/><path fill="' + (color || '#1f2026') + '" d="' + d + '"/></svg>';
}
