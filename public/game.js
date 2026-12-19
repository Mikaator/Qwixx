// Gemeinsame Qwixx-Regeln – wird vom Server (Worker) UND vom Browser benutzt.
// Bewusst ohne neuere JS-Syntax geschrieben, damit auch ältere iPads/iPhones laufen.

export var COLORS = ['red', 'yellow', 'green', 'blue'];

export var COLOR_NAMES = { red: 'Rot', yellow: 'Gelb', green: 'Grün', blue: 'Blau' };

// Zahlen pro Reihe von links nach rechts
export var ROW_NUMBERS = {
  red: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  yellow: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  green: [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
  blue: [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]
};

export var LAST_INDEX = 10;
export var MIN_CROSSES_TO_LOCK = 5;
export var MAX_PENALTIES = 4;
export var PENALTY_POINTS = 5;
export var LOCKS_TO_END = 2;

// 1 Kreuz = 1, 2 = 3, 3 = 6 ... 12 = 78 (Dreieckszahlen)
export function pointsFor(crosses) {
  return (crosses * (crosses + 1)) / 2;
}

export function emptySheet() {
  var rows = {};
  var locks = {};
  for (var i = 0; i < COLORS.length; i++) {
    rows[COLORS[i]] = [false, false, false, false, false, false, false, false, false, false, false];
    locks[COLORS[i]] = false;
  }
  return { rows: rows, locks: locks, penalties: 0 };
}

export function crossCount(sheet, color) {
  var n = 0;
  var row = sheet.rows[color];
  for (var i = 0; i < row.length; i++) if (row[i]) n++;
  if (sheet.locks[color]) n++; // das Schloss zählt als zusätzliches Kreuz
  return n;
}

export function lastMarkedIndex(sheet, color) {
  var row = sheet.rows[color];
  for (var i = row.length - 1; i >= 0; i--) if (row[i]) return i;
  return -1;
}

// Darf dieser Spieler auf seiner Karte in `color` an Position `idx` ankreuzen?
// lockedRows = global abgeschlossene Reihen (Würfel aus dem Spiel)
export function canMark(sheet, color, idx, lockedRows) {
  if (COLORS.indexOf(color) < 0) return false;
  if (idx < 0 || idx > LAST_INDEX) return false;
  if (lockedRows[color]) return false;
  if (idx <= lastMarkedIndex(sheet, color)) return false; // nur rechts weiter
  if (idx === LAST_INDEX && crossCount(sheet, color) < MIN_CROSSES_TO_LOCK) return false;
  return true;
}

export function indexOfValue(color, value) {
  return ROW_NUMBERS[color].indexOf(value);
}

// Alle Felder, die mit der weißen Summe angekreuzt werden dürfen
export function whiteOptions(sheet, dice, lockedRows) {
  var sum = dice.w1 + dice.w2;
  var out = [];
  for (var i = 0; i < COLORS.length; i++) {
    var c = COLORS[i];
    var idx = indexOfValue(c, sum);
    if (idx >= 0 && canMark(sheet, c, idx, lockedRows)) out.push({ color: c, idx: idx, value: sum });
  }
  return out;
}

// Alle Felder für Aktion 2 (weiß + farbig), nur aktiver Spieler
export function colorOptions(sheet, dice, lockedRows) {
  var out = [];
  var seen = {};
  for (var i = 0; i < COLORS.length; i++) {
    var c = COLORS[i];
    if (lockedRows[c] || dice[c] == null) continue;
    var whites = [dice.w1, dice.w2];
    for (var j = 0; j < 2; j++) {
      var v = whites[j] + dice[c];
      var idx = indexOfValue(c, v);
      var key = c + ':' + idx;
      if (idx >= 0 && !seen[key] && canMark(sheet, c, idx, lockedRows)) {
        seen[key] = true;
        out.push({ color: c, idx: idx, value: v, white: j === 0 ? 'w1' : 'w2' });
      }
    }
  }
  return out;
}

// Kreuz setzen; gibt true zurück, wenn dadurch das Schloss angekreuzt wurde
export function applyMark(sheet, color, idx) {
  sheet.rows[color][idx] = true;
  if (idx === LAST_INDEX) {
    sheet.locks[color] = true;
    return true;
  }
  return false;
}

export function scoreSheet(sheet) {
  var rows = {};
  var total = 0;
  for (var i = 0; i < COLORS.length; i++) {
    var c = COLORS[i];
    var n = crossCount(sheet, c);
    var p = pointsFor(n);
    rows[c] = { crosses: n, points: p };
    total += p;
  }
  var minus = sheet.penalties * PENALTY_POINTS;
  return { rows: rows, penalties: sheet.penalties, minus: minus, total: total - minus };
}

export function lockedCount(lockedRows) {
  var n = 0;
  for (var i = 0; i < COLORS.length; i++) if (lockedRows[COLORS[i]]) n++;
  return n;
}
