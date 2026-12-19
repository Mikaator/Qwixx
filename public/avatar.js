// Avatare: Anfangsbuchstabe, Emoji oder eigenes Foto (wird im Browser auf 160×160 verkleinert)
export var AV_COLORS = ['#d42a3c', '#c99500', '#1e9a4c', '#283f8f', '#1f2026', '#8b4fb0', '#1f8a8a', '#e0702a'];
export var EMOJIS = ['🦊', '🐸', '🐼', '🐨', '🐯', '🦁', '🐵', '🐙', '🦄', '🐝', '🐢', '🐧', '🦉', '🐳', '🐶', '🐱', '🐰', '🦖',
  '😎', '🤠', '🥳', '🤓', '😈', '👻', '🤖', '👽', '🍕', '🍩', '🌵', '🍀', '⭐', '🔥', '🚀', '🎸', '👑', '🎲'];

var KEY = 'qwixx:avatar';
var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

export function loadMyAvatar() {
  try {
    var a = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (a && a.k) return a;
  } catch (e) {}
  return { k: 'letter', c: Math.floor(Math.random() * AV_COLORS.length) };
}
export function saveMyAvatar(a) {
  try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) {}
}

// av = { k, c, e }, img = Foto-URL oder leer
export function avatarHTML(av, name, img, cls) {
  av = av || { k: 'letter', c: 0 };
  var bg = AV_COLORS[(av.c | 0) % AV_COLORS.length];
  var inner;
  if (av.k === 'photo' && img) inner = '<img src="' + img + '" alt="">';
  else if (av.k === 'emoji' && av.e) inner = '<span class="emo">' + esc(av.e) + '</span>';
  else inner = esc(String(name || '?').charAt(0).toUpperCase());
  return '<span class="avt ' + (cls || '') + (av.k === 'photo' && img ? ' photo' : '') + '" style="background:' + bg + '">' + inner + '</span>';
}

// ---------- Editor ----------
export function openAvatarEditor(current, name, onSave) {
  var a = { k: current.k || 'letter', c: current.c | 0, e: current.e || EMOJIS[0], img: current.img || '' };
  var tab = a.k;
  var crop = null; // { image, zoom, ox, oy }

  var bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = '<div class="paper av-editor"><div class="panel-title">Dein Avatar</div>' +
    '<div class="av-preview" id="av-prev"></div>' +
    '<div class="mode-switch av-tabs"><button data-tab="letter">Aa</button><button data-tab="emoji">Emoji</button><button data-tab="photo">Foto</button></div>' +
    '<div id="av-body"></div>' +
    '<div class="av-colors" id="av-colors"></div>' +
    '<div class="row-btns" style="margin-top:14px"><button class="btn light" id="av-cancel">Abbrechen</button><button class="btn green" id="av-save">Speichern</button></div></div>';
  document.body.appendChild(bg);
  var prev = bg.querySelector('#av-prev');
  var body = bg.querySelector('#av-body');
  var colors = bg.querySelector('#av-colors');

  function drawPreview() {
    if (tab === 'photo' && crop) {
      prev.innerHTML = '';
      return;
    }
    prev.innerHTML = avatarHTML({ k: tab, c: a.c, e: a.e }, name, a.img, 'xl');
  }
  function renderColors() {
    if (tab === 'photo') { colors.innerHTML = ''; return; }
    colors.innerHTML = AV_COLORS.map(function (c, i) {
      return '<button class="sw' + (i === a.c ? ' on' : '') + '" data-c="' + i + '" style="background:' + c + '" aria-label="Farbe ' + (i + 1) + '"></button>';
    }).join('');
    colors.querySelectorAll('[data-c]').forEach(function (b) {
      b.onclick = function () { a.c = +b.getAttribute('data-c'); renderColors(); drawPreview(); };
    });
  }
  function renderBody() {
    bg.querySelectorAll('[data-tab]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === tab); });
    if (tab === 'letter') {
      body.innerHTML = '<p class="av-note">Dein Anfangsbuchstabe auf einer Farbe deiner Wahl.</p>';
    } else if (tab === 'emoji') {
      body.innerHTML = '<div class="emo-grid">' + EMOJIS.map(function (e) {
        return '<button class="' + (e === a.e ? 'on' : '') + '" data-e="' + e + '">' + e + '</button>';
      }).join('') + '</div>';
      body.querySelectorAll('[data-e]').forEach(function (b) {
        b.onclick = function () { a.e = b.getAttribute('data-e'); renderBody(); drawPreview(); };
      });
    } else {
      body.innerHTML =
        '<div class="crop-wrap' + (crop ? '' : ' hidden') + '"><canvas id="crop" width="480" height="480"></canvas><div class="crop-ring"></div></div>' +
        '<div class="' + (crop ? '' : 'hidden') + '"><input type="range" id="zoom" min="1" max="3" step="0.01" value="' + (crop ? crop.zoom : 1) + '" aria-label="Zoom"><p class="av-note">Ziehen zum Verschieben, Regler zum Zoomen.</p></div>' +
        (!crop && a.img ? '<p class="av-note">Dein aktuelles Foto.</p>' : '') +
        '<label class="btn blue wide file-btn">📷 ' + (crop || a.img ? 'Anderes Foto wählen' : 'Foto wählen') + '<input type="file" accept="image/*" id="file"></label>';
      body.querySelector('#file').onchange = function (ev) {
        var f = ev.target.files && ev.target.files[0];
        if (!f) return;
        var url = URL.createObjectURL(f);
        var im = new Image();
        im.onload = function () { crop = { image: im, zoom: 1, ox: 0, oy: 0 }; renderBody(); drawPreview(); };
        im.onerror = function () { alert('Dieses Bild kann ich nicht öffnen. Versuch ein JPG oder PNG.'); };
        im.src = url;
      };
      if (crop) setupCrop();
    }
    renderColors();
    drawPreview();
  }

  function cropDraw(ctx, S) {
    var im = crop.image;
    var base = Math.max(S / im.width, S / im.height) * crop.zoom;
    var w = im.width * base, h = im.height * base;
    // so begrenzen, dass das Bild den Kreis immer füllt
    var maxX = (w - S) / 2, maxY = (h - S) / 2;
    crop.ox = Math.max(-maxX / S, Math.min(maxX / S, crop.ox));
    crop.oy = Math.max(-maxY / S, Math.min(maxY / S, crop.oy));
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, S, S);
    ctx.drawImage(im, (S - w) / 2 + crop.ox * S, (S - h) / 2 + crop.oy * S, w, h);
  }
  function setupCrop() {
    var cv = body.querySelector('#crop');
    var ctx = cv.getContext('2d');
    var redraw = function () { cropDraw(ctx, cv.width); };
    redraw();
    body.querySelector('#zoom').oninput = function (e) { crop.zoom = +e.target.value; redraw(); };
    var drag = null;
    cv.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY, ox: crop.ox, oy: crop.oy }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var r = cv.getBoundingClientRect();
      crop.ox = drag.ox + (e.clientX - drag.x) / r.width;
      crop.oy = drag.oy + (e.clientY - drag.y) / r.height;
      redraw();
    });
    var end = function () { drag = null; };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }
  function exportPhoto() {
    var c = document.createElement('canvas');
    c.width = c.height = 160;
    cropDraw(c.getContext('2d'), 160);
    var q = 0.82, url = c.toDataURL('image/jpeg', q);
    while (url.length > 60000 && q > 0.3) { q -= 0.15; url = c.toDataURL('image/jpeg', q); }
    return url;
  }

  bg.querySelectorAll('[data-tab]').forEach(function (b) {
    b.onclick = function () { tab = b.getAttribute('data-tab'); renderBody(); };
  });
  bg.querySelector('#av-cancel').onclick = function () { bg.remove(); };
  bg.onclick = function (e) { if (e.target === bg) bg.remove(); };
  bg.querySelector('#av-save').onclick = function () {
    var out = { k: tab, c: a.c };
    if (tab === 'emoji') out.e = a.e;
    if (tab === 'photo') {
      if (crop) out.img = exportPhoto();
      else if (a.img) out.img = a.img;
      else { alert('Wähl zuerst ein Foto aus.'); return; }
    }
    bg.remove();
    onSave(out);
  };
  renderBody();
}
