// Kreuzfeste – Karteneditor: Gelände malen, Palmen setzen, Burgplätze festlegen, speichern und spielen.
// Uses the game's globals (N, NN, NH, SAND … PITCH, genTerrain, setMapSize, rleEnc/rleDec, CFG, MAPS, savedMaps).
(() => {
  const E = { n: 160, T: null, H: null, trees: null, keeps: [null, null, null, null], tool: 'grass', size: 5, zoom: 4, ox: 0, oy: 0, name: 'Meine Karte', dirty: false, undo: [], mts: [], herds: [] };
  const COLS = { [SAND]: [217, 182, 121], [GRASS]: [111, 154, 60], [WATER]: [58, 134, 168], [STONE]: [176, 164, 140], [IRON]: [150, 80, 52], [ROCK]: [104, 86, 66], [PITCH]: [34, 28, 24] };
  const TOOLS = [
    ['Gelände', [['sand', 'Sand', SAND], ['grass', 'Oase (grün)', GRASS], ['water', 'Wasser', WATER], ['stone', 'Steinfeld', STONE], ['iron', 'Eisenerz', IRON], ['pitch', 'Pechfeld', PITCH], ['rock', 'Felsen (unpassierbar)', ROCK]]],
    ['Natur', [['tree', 'Palmen setzen'], ['notree', 'Palmen entfernen'], ['mount', 'Felsmassiv (Gebirge)'], ['herd', 'Gazellenherde']]],
    ['Höhe', [['up', 'Hügel'], ['down', 'Senke'], ['flat', 'Glätten']]],
    ['Burgplätze', [['k0', 'Burg 1'], ['k1', 'Burg 2'], ['k2', 'Burg 3'], ['k3', 'Burg 4']]],
  ];
  const KCOL = ['#d9483b', '#3b7bd9', '#e0b02f', '#3fae5a'];
  const $e = s => document.querySelector(s);
  const ONECLICK = t => t[0] === 'k' || t === 'mount' || t === 'herd';   // placed per click, not painted
  function nearest(list, x, y, r) { let best = -1, bd = r; for (let i = 0; i + 1 < list.length; i += 2) { const d = Math.hypot(list[i] - x, list[i + 1] - y); if (d <= bd) { bd = d; best = i; } } return best; }
  function putMassif(x, y, erase) {   // a mountain: impassable rock under a big cliff sprite
    if (erase) { const i = nearest(E.mts, x, y, 4); if (i < 0) return; const [mx, my] = [E.mts[i], E.mts[i + 1]]; E.mts.splice(i, 2); foot(mx, my, k => { if (E.T[k] === ROCK) E.T[k] = SAND; }); return; }
    if (x < 4 || y < 4 || x > N - 5 || y > N - 5 || nearest(E.mts, x, y, 3) >= 0) return;
    if (E.keeps.some(k => k && Math.max(Math.abs(k[0] - x), Math.abs(k[1] - y)) < 15)) return flash('Zu nah an einem Burgplatz.');
    E.mts.push(x, y);
    foot(x, y, k => { E.T[k] = ROCK; E.trees[k] = 0; });   // the ground stays as it is, the cliff sprite covers it
  }
  function foot(x, y, f) { for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { if (Math.abs(i) + Math.abs(j) > 3) continue; const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= N || Y >= N) continue; f(Y * N + X, [[X, Y], [X + 1, Y], [X, Y + 1], [X + 1, Y + 1]]); } }   // rounded 5×5, as wide as the cliff picture
  function putHerd(x, y, erase) {
    if (erase) { const i = nearest(E.herds, x, y, 5); if (i >= 0) E.herds.splice(i, 2); return; }
    const t = E.T[y * N + x]; if (t === WATER || t === ROCK || t === STONE || t === IRON) return flash('Gazellen brauchen offenes Land.');
    if (E.herds.length >= 40) return flash('Höchstens 20 Herden.');
    if (nearest(E.herds, x, y, 4) < 0) E.herds.push(x, y);
  }
  let cv, g, img, imgData, painting = false, panning = null, hover = null;

  function blank(n) {
    E.n = n; setMapSize(n);
    E.T = new Uint8Array(N * N); E.H = new Float32Array(NH * NH); E.trees = new Uint8Array(N * N);
    E.mts = []; E.herds = [];
    E.keeps = [[Math.round(n * .2), Math.round(n * .8)], [Math.round(n * .8), Math.round(n * .2)], null, null];
    for (const k of E.keeps) if (k) clearKeep(k);
  }
  function fromTemplate(id, n) {   // start from a generated landscape and edit it further
    const keepMap = CFG.map, keepCustom = CFG.custom; CFG.map = id; CFG.custom = null;
    E.n = n; setMapSize(n);
    const r = genTerrain(id, 1 + Math.floor(Math.random() * 99999));
    E.T = Uint8Array.from(r.T); E.H = Float32Array.from(r.H); E.trees = new Uint8Array(N * N); for (const [x, y] of r.trees) E.trees[y * N + x] = 1;
    E.keeps = [0, 1, 2, 3].map(s => (MAPS[id].slots.includes(s) ? [SLOT_KEEP[s][0] + 2, SLOT_KEEP[s][1] + 2] : null)); E.mts = []; E.herds = [];
    CFG.map = keepMap; CFG.custom = keepCustom;
  }
  function fromData(m) {
    E.n = m.n; E.name = m.name; setMapSize(m.n);
    E.T = Uint8Array.from(rleDec(m.T, NN)); E.H = Float32Array.from(rleDec(m.H, NH * NH), v => v / 10); E.trees = new Uint8Array(NN);
    const tr = m.trees || []; for (let i = 0; i + 1 < tr.length; i += 2) E.trees[tr[i + 1] * N + tr[i]] = 1;
    E.keeps = [0, 1, 2, 3].map(i => (m.keeps && m.keeps[i]) || null);
    E.mts = (m.mts || []).slice(); E.herds = (m.herds || []).slice();
  }
  function toData() {
    const trees = []; for (let i = 0; i < NN; i++) if (E.trees[i]) trees.push(i % N, (i / N) | 0);
    return { name: E.name.trim() || 'Meine Karte', n: E.n, T: rleEnc(Array.from(E.T)), H: rleEnc(Array.from(E.H, v => Math.round(v * 10))), trees, keeps: E.keeps.map(k => k ? [k[0], k[1]] : null), mts: E.mts.slice(), herds: E.herds.slice(), saved: Date.now() };
  }
  function clearKeep(k) {   // a castle site needs firm, flat ground and no palms
    const [cx, cy] = k, base = .12, inK = (l, i) => Math.max(Math.abs(l[i] - cx), Math.abs(l[i + 1] - cy)) <= 13;
    for (const l of [E.mts || [], E.herds || []]) for (let i = l.length - 2; i >= 0; i -= 2) if (inK(l, i)) l.splice(i, 2);
    for (let y = cy - 13; y <= cy + 13; y++) for (let x = cx - 13; x <= cx + 13; x++) {
      if (x < 0 || y < 0 || x >= N || y >= N) continue; const i = y * N + x;
      if (Math.abs(x - cx) <= 11 && Math.abs(y - cy) <= 11) { if (E.T[i] !== GRASS) E.T[i] = SAND; E.trees[i] = 0; }
    }
    for (let y = cy - 14; y <= cy + 15; y++) for (let x = cx - 14; x <= cx + 15; x++) if (x >= 0 && y >= 0 && x <= N && y <= N) { const d = Math.max(Math.abs(x - cx), Math.abs(y - cy)), w = d < 11 ? 1 : d < 15 ? 1 - (d - 11) / 4 : 0; E.H[y * NH + x] = E.H[y * NH + x] * (1 - w) + base * w; }
  }
  function validate() {
    const ks = E.keeps.map((k, i) => k && [i, k]).filter(Boolean);
    if (ks.length < 2) return 'Mindestens 2 Burgplätze setzen.';
    for (let a = 0; a < ks.length; a++) for (let b = a + 1; b < ks.length; b++) if (Math.hypot(ks[a][1][0] - ks[b][1][0], ks[a][1][1] - ks[b][1][1]) < 34) return 'Burg ' + (ks[a][0] + 1) + ' und Burg ' + (ks[b][0] + 1) + ' liegen zu nah beieinander (mind. 34 Felder).';
    return null;
  }

  let warnKey = '', warnTxt = '';
  function warnings() {   // hints, not errors: the map stays playable, but maybe not much fun
    const key = E.keeps.join('|') + ':' + E.undo.length + ':' + (E.dirty ? 1 : 0); if (key === warnKey) return warnTxt; warnKey = key;
    const w = [], ks = E.keeps.filter(Boolean);
    if (ks.some(([cx, cy]) => { let n = 0; for (let y = cy - 30; y <= cy + 30; y++) for (let x = cx - 30; x <= cx + 30; x++) if (x >= 0 && y >= 0 && x < N && y < N && E.trees[y * N + x]) n++; return n < 8; })) w.push('wenig Palmen (Holz) bei einer Burg');
    if (!E.T.includes(STONE)) w.push('kein Steinfeld'); if (!E.T.includes(IRON)) w.push('kein Eisenerz'); if (!E.T.includes(GRASS)) w.push('kein grünes Land für Farmen');
    if (ks.length >= 2) {   // can the castles reach each other over land?
      const seen = new Uint8Array(NN), q = [ks[0][1] * N + ks[0][0]]; seen[q[0]] = 1;
      while (q.length) { const i = q.pop(), x = i % N, y = (i / N) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, j = ny * N + nx; if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen[j]) continue; const t = E.T[j]; if (t === WATER || t === ROCK || t === STONE || t === IRON) continue; seen[j] = 1; q.push(j); } }
      if (ks.some(([x, y]) => !seen[y * N + x])) w.push('Burgen sind über Land nicht verbunden (Furt oder Pass lassen)');
    }
    return warnTxt = w.length ? ' · Hinweis: ' + w.join(', ') : '';
  }
  // ------------------------------------------------------------ drawing
  function redrawTerrain() {
    if (!img || img.width !== N) { img = document.createElement('canvas'); img.width = N; img.height = N; imgData = img.getContext('2d').createImageData(N, N); }
    const d = imgData.data, H = (x, y) => E.H[y * NH + x];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, c = E.trees[i] ? [62, 104, 40] : COLS[E.T[i]] || COLS[SAND];
      const l = 1 + clamp(-((H(x + 1, y) + H(x + 1, y + 1) - H(x, y) - H(x, y + 1)) / 2) * 1.1 - ((H(x, y + 1) + H(x + 1, y + 1) - H(x, y) - H(x + 1, y)) / 2) * .4 + (H(x, y) - 1) * .04, -.5, .45), j = i * 4;
      d[j] = clamp(c[0] * l, 0, 255); d[j + 1] = clamp(c[1] * l, 0, 255); d[j + 2] = clamp(c[2] * l, 0, 255); d[j + 3] = 255;
    }
    img.getContext('2d').putImageData(imgData, 0, 0);
  }
  function draw() {
    if (!cv) return;
    const w = cv.width, h = cv.height, z = E.zoom;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#1b130b'; g.fillRect(0, 0, w, h);
    g.imageSmoothingEnabled = false; g.drawImage(img, E.ox, E.oy, N * z, N * z);
    g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 2; g.strokeRect(E.ox, E.oy, N * z, N * z);
    for (let i = 0; i + 1 < E.mts.length; i += 2) { const px = E.ox + (E.mts[i] + .5) * z, py = E.oy + (E.mts[i + 1] + .5) * z, r = Math.max(5, 2.6 * z); g.fillStyle = '#5a4630'; g.strokeStyle = '#1a0f06'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px - r, py + r * .7); g.lineTo(px - r * .2, py - r); g.lineTo(px + r * .25, py - r * .3); g.lineTo(px + r * .5, py - r * .7); g.lineTo(px + r, py + r * .7); g.closePath(); g.fill(); g.stroke(); }
    for (let i = 0; i + 1 < E.herds.length; i += 2) { const px = E.ox + (E.herds[i] + .5) * z, py = E.oy + (E.herds[i + 1] + .5) * z, r = Math.max(2, .7 * z); g.fillStyle = '#e8c27a'; g.strokeStyle = '#3a2410'; g.lineWidth = 1; for (const [a, b] of [[-1.2, 0], [1, -.8], [.6, 1.1]]) { g.beginPath(); g.arc(px + a * r * 1.3, py + b * r * 1.3, r, 0, 7); g.fill(); g.stroke(); } }
    E.keeps.forEach((k, i) => {
      if (!k) return; const px = E.ox + k[0] * z, py = E.oy + k[1] * z;
      g.strokeStyle = KCOL[i]; g.setLineDash([6, 4]); g.lineWidth = 2; g.strokeRect(px - 12 * z, py - 12 * z, 24 * z, 24 * z); g.setLineDash([]);
      g.fillStyle = KCOL[i]; g.fillRect(px - 2 * z, py - 2 * z, 4 * z, 4 * z); g.strokeStyle = '#1a0f06'; g.strokeRect(px - 2 * z, py - 2 * z, 4 * z, 4 * z);
      g.fillStyle = '#fff'; g.font = '800 ' + Math.max(12, z * 3) + 'px Cinzel,serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(i + 1, px, py + 1);
    });
    if (hover) { const r = E.tool[0] === 'k' ? 2 : E.tool === 'mount' ? 2.5 : E.tool === 'herd' ? 1.5 : E.size / 2; g.strokeStyle = 'rgba(255,240,200,.9)'; g.lineWidth = 1.5; g.strokeRect(E.ox + (hover.x + .5 - r) * z, E.oy + (hover.y + .5 - r) * z, r * 2 * z, r * 2 * z); }
    const v = validate(); $e('#edStatus').textContent = (v ? '⚠ ' + v : '✓ Spielbar') + (v ? '' : warnings()) + ' · ' + N + '×' + N + ' Felder' + (hover ? ' · Feld ' + hover.x + ', ' + hover.y : '');
    $e('#edStatus').style.color = v ? '#ffb4a0' : '#c8f0a8';
  }
  function fit() { const w = cv.width, h = cv.height; E.zoom = Math.max(1, Math.floor(Math.min(w, h) / N * 10) / 10 * .95); E.ox = (w - N * E.zoom) / 2; E.oy = (h - N * E.zoom) / 2; }
  function resize() { if (!cv) return; const r = cv.parentElement.getBoundingClientRect(); cv.width = Math.max(200, r.width); cv.height = Math.max(200, r.height); }

  // ------------------------------------------------------------ painting
  function tileAt(e) { const r = cv.getBoundingClientRect(), x = Math.floor((e.clientX - r.left - E.ox) / E.zoom), y = Math.floor((e.clientY - r.top - E.oy) / E.zoom); return x >= 0 && y >= 0 && x < N && y < N ? { x, y } : null; }
  function pushUndo() { E.undo.push({ T: E.T.slice(), H: E.H.slice(), trees: E.trees.slice(), keeps: E.keeps.map(k => k && k.slice()), mts: E.mts.slice(), herds: E.herds.slice() }); if (E.undo.length > 30) E.undo.shift(); }
  function paint(p, erase) {
    const t = E.tool;
    if (t === 'mount') return putMassif(p.x, p.y, erase);
    if (t === 'herd') return putHerd(p.x, p.y, erase);
    if (t[0] === 'k') { const i = +t[1]; if (erase) E.keeps[i] = null; else { E.keeps[i] = [clamp(p.x, 14, N - 15), clamp(p.y, 14, N - 15)]; clearKeep(E.keeps[i]); } return; }
    const r = E.size / 2, terr = TOOLS[0][1].find(q => q[0] === t);
    for (let y = Math.floor(p.y + .5 - r); y < p.y + .5 + r; y++) for (let x = Math.floor(p.x + .5 - r); x < p.x + .5 + r; x++) {
      if (x < 0 || y < 0 || x >= N || y >= N) continue;
      const dd = Math.hypot(x - p.x, y - p.y); if (dd > r) continue; const i = y * N + x;
      if (terr) { E.T[i] = erase ? SAND : terr[2]; if (terr[2] === WATER || terr[2] === ROCK) E.trees[i] = 0;
        const hc = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
        if (!erase && terr[2] === WATER) for (const [a, b] of hc) E.H[b * NH + a] = Math.min(E.H[b * NH + a], .05);
        if (!erase && terr[2] === ROCK) for (const [a, b] of hc) E.H[b * NH + a] = Math.max(E.H[b * NH + a], 2.6 + ((a * 7 + b * 13) % 5) * .15); }
      else if (t === 'tree') { if (E.T[i] !== WATER && E.T[i] !== ROCK && Math.random() < (E.size > 2 ? .3 : 1)) E.trees[i] = erase ? 0 : 1; }
      else if (t === 'notree') E.trees[i] = 0;
    }
    if (t === 'up' || t === 'down' || t === 'flat') {
      let avg = 0, cnt = 0; for (let y = Math.floor(p.y - r); y <= p.y + r + 1; y++) for (let x = Math.floor(p.x - r); x <= p.x + r + 1; x++) if (x >= 0 && y >= 0 && x <= N && y <= N) { avg += E.H[y * NH + x]; cnt++; }
      avg /= cnt || 1;
      for (let y = Math.floor(p.y - r); y <= p.y + r + 1; y++) for (let x = Math.floor(p.x - r); x <= p.x + r + 1; x++) {
        if (x < 0 || y < 0 || x > N || y > N) continue; const d = Math.hypot(x - p.x - .5, y - p.y - .5); if (d > r + .5) continue;
        const w = 1 - d / (r + .5), k = y * NH + x;
        if (t === 'flat') E.H[k] += (avg - E.H[k]) * w * .5;
        else E.H[k] = clamp(E.H[k] + (t === 'up' ^ erase ? .18 : -.18) * w, 0, HMAX - .2);
      }
    }
  }

  // ------------------------------------------------------------ UI
  function toolbar() {
    $e('#edTools').innerHTML = TOOLS.map(([h, list]) => `<h4>${h}</h4><div class="edgrid">${list.map(([id, lab, tt]) => `<button class="btn ${E.tool === id ? 'on' : ''}" data-t="${id}" style="${tt != null ? `border-left:10px solid rgb(${COLS[tt].join(',')})` : id[0] === 'k' ? `border-left:10px solid ${KCOL[+id[1]]}` : ''}">${lab}</button>`).join('')}</div>`).join('')
      + `<h4>Pinselgröße</h4><div class="seg">${[1, 3, 5, 9, 15, 25].map(s => `<button class="${E.size === s ? 'on' : ''}" data-s="${s}">${s}</button>`).join('')}</div>
      <p class="m">Linksklick malt · Rechtsklick radiert (Sand / Burgplatz, Felsmassiv oder Herde entfernen) · Mausrad zoomt · Leertaste + Ziehen oder mittlere Maustaste verschiebt · Strg+Z rückgängig</p>`;
    $e('#edTools').querySelectorAll('[data-t]').forEach(b => b.onclick = () => { E.tool = b.dataset.t; toolbar(); });
    $e('#edTools').querySelectorAll('[data-s]').forEach(b => b.onclick = () => { E.size = +b.dataset.s; toolbar(); });
  }
  function savedList() {
    const own = savedMaps(), names = Object.keys(own).sort();
    $e('#edLoad').innerHTML = '<option value="">Gespeicherte Karte laden …</option>' + names.map(n => `<option>${escH(n)}</option>`).join('');
  }
  function save(quiet) {
    const v = validate(); if (v && !quiet) { alert(v); return null; }
    const d = toData(), all = savedMaps(); all[d.name] = d;
    try { localStorage.setItem('kf_maps', JSON.stringify(all)); } catch (e) { alert('Speichern fehlgeschlagen: zu wenig Speicherplatz im Browser.'); return null; }
    E.dirty = false; savedList(); if (!quiet) flash('Gespeichert: ' + d.name); return d;
  }
  function flash(t) { if (document.body.classList.contains('editing') && typeof msg === 'function') return msg(t, 1); const s = $e('#edStatus'); s.textContent = t; s.style.color = '#ffe08a'; }
  function open() {
    $e('#editor').classList.remove('hidden'); $e('#start').classList.add('hidden');
    cv = $e('#edCanvas'); g = cv.getContext('2d');
    if (!E.T) blank(160);
    $e('#edName').value = E.name; $e('#edSize').value = E.n;
    toolbar(); savedList(); resize(); redrawTerrain(); fit(); draw();
  }
  function close() { $e('#editor').classList.add('hidden'); $e('#start').classList.remove('hidden'); setMapSize(isCustom() ? CFG.custom.n : (CFG.size || 160)); if (typeof mapGridKey !== 'undefined') mapGridKey = ''; if (typeof renderMaps === 'function') renderMaps(); }
  function play() {
    const d = save(); if (!d) return;
    CFG.map = 'custom'; CFG.custom = d; CFG.size = d.n; setMapSize(d.n);
    close(); if (typeof lobbyChanged === 'function') lobbyChanged();
    if (typeof msg === 'function') try { msg('Karte „' + d.name + '“ ausgewählt – jetzt „Spiel beginnen“.'); } catch (e) { }
  }

  function bind() {
    const ed = $e('#editor'); if (!ed) return;
    $e('#editBtn').onclick = open;
    $e('#edBack').onclick = () => { if (E.dirty && !confirm('Ungespeicherte Änderungen verwerfen?')) return; close(); };
    $e('#edSave').onclick = () => save();
    $e('#edPlay').onclick = play;
    $e('#edIso').onclick = () => isoEnter();
    $e('#edName').oninput = e => { E.name = e.target.value.slice(0, 30); E.dirty = true; };
    $e('#edNew').onclick = () => {
      const tpl = $e('#edTpl').value, n = +$e('#edSize').value;
      if (E.dirty && !confirm('Neue Karte beginnen? Ungespeichertes geht verloren.')) return;
      pushUndo(); if (tpl) fromTemplate(tpl, n); else blank(n); E.name = tpl ? MAPS[tpl].name + ' (eigene)' : 'Meine Karte'; $e('#edName').value = E.name;
      E.dirty = true; redrawTerrain(); fit(); draw();
    };
    const reIso = () => { if (document.body.classList.contains('editing')) isoEnter(); };   // a new or loaded map while in the game view: rebuild it
    { const f = $e('#edNew').onclick; $e('#edNew').onclick = ev => { f(ev); reIso(); }; }
    $e('#edTpl').innerHTML = '<option value="">Leere Wüste</option>' + Object.entries(MAPS).filter(([id]) => id !== 'custom').map(([id, M]) => `<option value="${id}">Vorlage: ${M.name}</option>`).join('');
    $e('#edSize').innerHTML = Object.entries(MAP_SIZES).map(([v, n]) => `<option value="${v}">${n}</option>`).join(''); $e('#edSize').value = 160;
    $e('#edLoad').onchange = e => { const m = savedMaps()[e.target.value]; if (!m) return; fromData(m); $e('#edName').value = E.name; $e('#edSize').value = E.n; E.dirty = false; redrawTerrain(); fit(); draw(); e.target.value = ''; reIso(); };
    $e('#edDel').onclick = () => { const all = savedMaps(); if (!all[E.name]) return flash('Diese Karte ist noch nicht gespeichert.'); if (!confirm('Karte „' + E.name + '“ löschen?')) return; delete all[E.name]; localStorage.setItem('kf_maps', JSON.stringify(all)); savedList(); flash('Gelöscht.'); };
    $e('#edExport').onclick = () => { const d = toData(), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type: 'application/json' })); a.download = d.name.replace(/[^\wäöüÄÖÜß -]/g, '') + '.kfmap.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
    $e('#edImport').onclick = () => $e('#edFile').click();
    $e('#edFile').onchange = e => { const f = e.target.files[0]; if (!f) return; f.text().then(t => { try { const m = JSON.parse(t); if (!m || !MAP_SIZES[m.n] || typeof m.T !== 'string') throw 0; fromData(m); $e('#edName').value = E.name; $e('#edSize').value = E.n; E.dirty = true; redrawTerrain(); fit(); draw(); flash('Importiert: ' + E.name); } catch (er) { alert('Das ist keine gültige Kreuzfeste-Karte.'); } }); e.target.value = ''; };
    const cvs = $e('#edCanvas');
    cvs.oncontextmenu = e => e.preventDefault();
    cvs.onmousedown = e => {
      if (e.button === 1 || (e.button === 0 && E.space)) { panning = { x: e.clientX - E.ox, y: e.clientY - E.oy }; return; }
      const p = tileAt(e); if (!p) return; pushUndo(); painting = e.button === 2 ? 'erase' : 'paint'; paint(p, painting === 'erase'); E.last = p; E.dirty = true; redrawTerrain(); draw();
    };
    addEventListener('mousemove', e => {
      if (!cv || ed.classList.contains('hidden')) return;
      if (panning) { E.ox = e.clientX - panning.x; E.oy = e.clientY - panning.y; draw(); return; }
      if (e.target !== cv && !painting) { if (hover) { hover = null; draw(); } return; }
      const p = tileAt(e); hover = p;
      if (painting && p && !ONECLICK(E.tool)) {   // fill the stroke between two mouse positions, so fast moves leave no gaps
        const a = E.last || p, steps = Math.max(1, Math.ceil(Math.hypot(p.x - a.x, p.y - a.y) / Math.max(1, E.size / 3)));
        for (let i = 1; i <= steps; i++) paint({ x: Math.round(a.x + (p.x - a.x) * i / steps), y: Math.round(a.y + (p.y - a.y) * i / steps) }, painting === 'erase');
        E.last = p; redrawTerrain(); }
      draw();
    });
    addEventListener('mouseup', () => { painting = false; panning = null; E.last = null; });
    cvs.addEventListener('wheel', e => { e.preventDefault(); const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, z0 = E.zoom, z1 = clamp(z0 * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 40); E.ox = mx - (mx - E.ox) * z1 / z0; E.oy = my - (my - E.oy) * z1 / z0; E.zoom = z1; draw(); }, { passive: false });
    addEventListener('keydown', e => {
      if (ed.classList.contains('hidden') || e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') { E.space = true; e.preventDefault(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { const u = E.undo.pop(); if (u && u.T.length === E.T.length) { E.T.set(u.T); E.H.set(u.H); E.trees.set(u.trees); E.keeps = u.keeps; E.mts = u.mts || []; E.herds = u.herds || []; redrawTerrain(); draw(); } e.preventDefault(); }
    }, true);
    addEventListener('keyup', e => { if (e.code === 'Space') E.space = false; });
    addEventListener('resize', () => { if (!ed.classList.contains('hidden')) { resize(); draw(); } });
  }

  // ================================================================ map editor in game view
  // The world is shown with the real renderer; E.T and E.H are the very arrays the game draws, palms are mirrored into G.trees.
  const ISO = { tab: 0, start: null, down: false, last: null };
  const ISO_TAB_IMG = ['ed_terrain', 'ed_palm', 'ed_hill', 'ed_keep', 'ed_copy'];   // painted icons for the five tabs
  const ISO_TABS = [['Gelände', '⛰', TOOLS[0][1].map(q => q[0])], ['Natur', '🌴', ['tree', 'notree', 'mount', 'herd', 'clear']], ['Höhe', '◭', ['up', 'down', 'flat']], ['Burgplätze', '🏰', ['k0', 'k1', 'k2', 'k3']], ['Kopieren', '⧉', ['copy', 'paste']]];
  const TOOL_NAME = Object.fromEntries([...TOOLS.flatMap(g => g[1].map(q => [q[0], q[1]])), ['clear', 'Fläche räumen (Rahmen ziehen)'], ['copy', 'Bereich kopieren (Rahmen ziehen)'], ['paste', 'Einfügen (klicken, R dreht)'], ['mount', 'Felsmassiv'], ['herd', 'Gazellenherde']]);
  function syncHerds() {   // the editor shows the placed herds as grazing gazelles
    G.animals = []; let id = 1;
    for (let i = 0; i + 1 < E.herds.length; i += 2) { const n = 3 + (i / 2 % 3); for (let k = 0; k < n; k++) { const a = hs(i * 7 + k, k * 13 + i), b = hs(k * 5 + i, i * 3 + k); G.animals.push({ id: id++, x: E.herds[i] + .5 + (a - .5) * 3, y: E.herds[i + 1] + .5 + (b - .5) * 3, st: 'graze', face: a < .5 ? 1 : -1, herd: i }); } }
  }
  function syncTrees(x0, y0, x1, y1) {
    for (let y = Math.max(0, y0); y <= Math.min(N - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(N - 1, x1); x++) {
      const i = y * N + x, o = G.occ[i];
      if (E.trees[i] && !o) addTree(x, y); else if (!E.trees[i] && o && o.kind === 'tree') removeTree(o);
    }
  }
  function refresh(x0, y0, x1, y1) { if (x0 != null && typeof dirtyTerrain === 'function') dirtyTerrain(x0, y0, x1, y1); else if (typeof staleTerrain === 'function') staleTerrain(); else resetTerrain(); G.miniBg = null; G.waterList = null; }
  async function isoEnter() {
    if (typeof loadImages === 'function') { $e('#edStatus').textContent = 'Lade Spielansicht …'; await loadImages(); }
    setMapSize(E.n);
    G = { t: 0, speed: 0, over: false, bver: 0, tver: 0, T: E.T, H: E.H, occ: new Array(NN).fill(null), buildings: [], units: [], trees: [], oxen: [], animals: [], wear: new Float32Array(NN), proj: [], fx: [], fires: [], clouds: [], ladders: [], delayed: [], tunnels: [], teams: [], selUnits: [], selB: null, build: null, tab: 0, groups: {}, edit: true };
    ME = 0; const tm = newTeam(0, true, 0, 'Editor'); tm.color = 0; G.teams[0] = tm;
    for (let i = 0; i < NN; i++) if (E.trees[i]) addTree(i % N, (i / N) | 0);
    syncHerds(); refresh(); input.mode = null;
    $e('#editor').classList.add('hidden'); $e('#start').classList.add('hidden'); document.body.classList.add('editing');
    const top = $e('#edTop'); document.body.appendChild(top); top.classList.add('isoTop');   // the editor's own top bar stays visible above the game view
    $e('#edIso').innerHTML = '🗺 Draufsicht'; $e('#edIso').title = 'Zurück zur Draufsicht (Landkarte)'; $e('#edIso').onclick = () => isoLeave('top');
    buildCats(); refreshInfo(); const k = E.keeps.find(Boolean); centerOn(k ? k[0] : N / 2, k ? k[1] : N / 2);
    if (!window.__loop) { window.__loop = 1; requestAnimationFrame(frame); }
  }
  function isoLeave(to) {   // to: 'top' (back to the top view) or 'start'
    if (!G || !G.edit) return;
    G.speed = 0; document.body.classList.remove('editing');
    { const top = $e('#edTop'); top.classList.remove('isoTop'); $e('#editor').insertBefore(top, $e('#editor').firstChild); $e('#edIso').innerHTML = '🏰 Spielansicht'; $e('#edIso').title = 'In der Spielansicht weiterbauen – wie beim Spielen, mit Werkzeugleiste unten'; $e('#edIso').onclick = () => isoEnter(); }
    if (to === 'top') { $e('#editor').classList.remove('hidden'); resize(); redrawTerrain(); fit(); draw(); }
    else close();
  }
  function isoCats() {
    const c = $e('#cats'); c.innerHTML = '';
    ISO_TABS.forEach(([name, ic], i) => { const b = document.createElement('div'); b.className = 'cat' + (i === ISO.tab ? ' on' : ''); b.innerHTML = `<img src="assets/ui/${ISO_TAB_IMG[i]}.png" alt="" onerror="this.outerHTML='<span style=&quot;font-size:22px;line-height:28px&quot;>${ic}</span>'"><span>${name}</span>`; b.title = name; b.onclick = () => { ISO.tab = i; click(440); isoCats(); }; c.appendChild(b); });
    const tools = document.createElement('div'); tools.id = 'tools';
    tools.innerHTML = `<div class="tool tex-wood" id="isoTop" data-tip="Zur Draufsicht (Landkarte) wechseln">🗺 Karte</div>`;
    c.appendChild(tools);
    $e('#isoTop').onclick = () => isoLeave('top');
    const box = $e('#btns'); box.innerHTML = '';
    for (const id of ISO_TABS[ISO.tab][2]) {
      const terr = TOOLS[0][1].find(q => q[0] === id), col = terr ? `rgb(${COLS[terr[2]].join(',')})` : id[0] === 'k' ? KCOL[+id[1]] : id === 'tree' ? '#3e6828' : id === 'notree' ? '#8a6a3a' : id === 'clear' ? '#c9a46a' : id === 'up' ? '#b89060' : id === 'down' ? '#6a5236' : '#a08a64';
      const ic = { mount: '⛰', herd: '🦌', tree: '🌴', notree: '🪓', clear: '⬚', up: '▲', down: '▼', flat: '▬', copy: '⧉', paste: '⎘' }[id] || (id[0] === 'k' ? '🏰' : '');
      const el = document.createElement('div'); el.className = 'bb' + (E.tool === id ? ' sel' : '');
      const icf = { mount: 'ed_mount', herd: 'ed_herd', tree: 'ed_palm', notree: 'ed_axe', clear: 'ed_clear', up: 'ed_hill', down: 'ed_valley', flat: 'ed_flat', copy: 'ed_copy', paste: 'ed_paste', k0: 'ed_keep', k1: 'ed_keep', k2: 'ed_keep', k3: 'ed_keep' }[id];
      el.innerHTML = icf ? `<div style="position:relative;width:44px;height:40px;margin:0 auto"><img src="assets/ui/${icf}.png" alt="" style="width:40px;height:40px" onerror="this.outerHTML='<span style=&quot;font-size:22px&quot;>${ic}</span>'">${id[0] === 'k' ? `<b style="position:absolute;right:0;bottom:0;color:#fff;background:${KCOL[+id[1]]};border-radius:50%;width:16px;height:16px;font-size:11px;line-height:16px;text-align:center">${+id[1] + 1}</b>` : ''}</div><b>${TOOL_NAME[id]}</b>`
        : `<div style="width:44px;height:30px;margin:2px auto;border-radius:4px;border:1px solid #1a0f06;background:${col};display:flex;align-items:center;justify-content:center;font-size:18px;color:#fff;text-shadow:0 1px 2px #000">${ic}</div><b>${TOOL_NAME[id]}</b>`;
      el.onclick = () => { E.tool = id; click(600); isoCats(); refreshInfo(); };
      box.appendChild(el);
    }
  }
  let isoKey = '';
  function isoInfo() {
    const v = validate(), key = [E.tool, E.size, v, warnings(), E.name, E.dirty].join('|'); if (key === isoKey) return; isoKey = key;
    $e('#info').innerHTML = `<div class="seg" style="margin:3px 0">${[1, 3, 5, 9, 15, 25].map(sz => `<button class="${E.size === sz ? 'on' : ''}" data-sz="${sz}" title="Pinselgröße">${sz}</button>`).join('')}</div>
      <div class="m">Werkzeug: <b>${TOOL_NAME[E.tool] || '–'}</b> · Pinsel ${E.size}<br>Linksklick/Ziehen malt · <b>Shift</b> + Klick radiert/entfernt · Rechts ziehen verschiebt · Mausrad zoomt · Strg+Z zurück</div>
      <div class="m" style="color:${v ? '#a02010' : '#2a6a1a'}">${v ? '⚠ ' + v : '✓ Spielbar'}${v ? '' : warnings()}</div>
      <div class="row" style="flex-wrap:wrap;gap:4px">
        <button class="btn" id="isoSave">Speichern</button><button class="btn" id="isoPlay">▶ Spielen</button>
        <select id="isoTpl">${Object.entries(MAPS).filter(([id]) => id !== 'custom').map(([id, M]) => `<option value="${id}">${M.name}</option>`).join('')}</select><button class="btn" id="isoAuto" title="Neue Landschaft aus diesem Kartentyp erzeugen (Burgplätze bleiben)">⚄ Automatisch</button>
        <button class="btn" id="isoExit">Beenden</button></div>`;
    $e('#info').querySelectorAll('[data-sz]').forEach(b => b.onclick = () => { E.size = +b.dataset.sz; click(); isoKey = ''; refreshInfo(); });
    $e('#isoSave').onclick = () => { if (save()) { isoKey = ''; msg('Karte gespeichert: ' + E.name); } };
    $e('#isoPlay').onclick = () => { const d = save(); if (!d) return; document.body.classList.remove('editing'); CFG.map = 'custom'; CFG.custom = d; CFG.size = d.n; setMapSize(d.n); close(); lobbyChanged(); };
    $e('#isoExit').onclick = () => { if (E.dirty && !confirm('Ungespeicherte Änderungen verwerfen?')) return; isoLeave('start'); };
    $e('#isoAuto').onclick = () => { const keeps = E.keeps.map(k => k && k.slice()); pushUndo(); fromTemplate($e('#isoTpl').value, E.n); if (keeps.some(Boolean)) { E.keeps = keeps; for (const k of keeps) if (k) clearKeep(k); } E.dirty = true; isoEnter(); };
  }
  function isoDown(e) {
    const p = input.hover; if (!p || p.x < 0 || p.y < 0 || p.x >= N || p.y >= N) return;
    pushUndo(); E.dirty = true;
    if (E.tool === 'clear' || E.tool === 'copy') { ISO.start = { ...p }; return; }
    if (E.tool === 'paste') { pasteAt(p); return; }
    ISO.down = e.shiftKey ? 'erase' : 'paint'; ISO.last = p; isoPaint(p);
  }
  function isoPaint(p) {
    const a = ISO.last || p, steps = Math.max(1, Math.ceil(Math.hypot(p.x - a.x, p.y - a.y) / Math.max(1, E.size / 3)));
    for (let i = 1; i <= steps || i === 1; i++) { const q = { x: Math.round(a.x + (p.x - a.x) * i / steps), y: Math.round(a.y + (p.y - a.y) * i / steps) }; paint(q, ISO.down === 'erase'); if (steps === 0) break; }
    if (E.tool === 'herd') syncHerds();
    const r = Math.ceil(E.tool[0] === 'k' || E.tool === 'mount' ? 15 : E.size / 2 + 2);
    syncTrees(Math.min(a.x, p.x) - r, Math.min(a.y, p.y) - r, Math.max(a.x, p.x) + r, Math.max(a.y, p.y) + r);
    ISO.last = p; refresh(Math.min(a.x, p.x) - r, Math.min(a.y, p.y) - r, Math.max(a.x, p.x) + r, Math.max(a.y, p.y) + r); isoKey = ''; refreshInfo();
  }
  function isoMove() { if (ISO.down && !ONECLICK(E.tool) && E.tool !== 'clear' && input.hover) { const p = input.hover; if (!ISO.last || p.x !== ISO.last.x || p.y !== ISO.last.y) isoPaint(p); } }
  function copyArea(a, h) {   // terrain, heights and palms of a box go to the clipboard
    const x0 = Math.max(0, Math.min(a.x, h.x)), x1 = Math.min(N - 1, Math.max(a.x, h.x)), y0 = Math.max(0, Math.min(a.y, h.y)), y1 = Math.min(N - 1, Math.max(a.y, h.y)), w = x1 - x0 + 1, hh = y1 - y0 + 1;
    const T = new Uint8Array(w * hh), tr = new Uint8Array(w * hh), H = new Float32Array((w + 1) * (hh + 1));
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) { T[y * w + x] = E.T[(y0 + y) * N + x0 + x]; tr[y * w + x] = E.trees[(y0 + y) * N + x0 + x]; }
    for (let y = 0; y <= hh; y++) for (let x = 0; x <= w; x++) H[y * (w + 1) + x] = E.H[(y0 + y) * NH + x0 + x];
    E.clip = { w, h: hh, T, tr, H, rot: 0 }; E.tool = 'paste'; isoCats(); msg('Kopiert: ' + w + ' × ' + hh + ' Felder – jetzt klicken zum Einfügen (R dreht).');
  }
  function clipAt(c, x, y) {   // read the clipboard turned by c.rot quarter turns
    const r = c.rot & 3, W = r & 1 ? c.h : c.w, Hh = r & 1 ? c.w : c.h;
    const [sx, sy] = r === 0 ? [x, y] : r === 1 ? [y, c.h - 1 - x] : r === 2 ? [c.w - 1 - x, c.h - 1 - y] : [c.w - 1 - y, x];
    return { W, Hh, i: sy * c.w + sx, sx, sy };
  }
  function pasteAt(p) {
    const c = E.clip; if (!c) return msg('Erst einen Bereich kopieren.', 1);
    const W = c.rot & 1 ? c.h : c.w, Hh = c.rot & 1 ? c.w : c.h, x0 = p.x - (W >> 1), y0 = p.y - (Hh >> 1);
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { const X = x0 + x, Y = y0 + y; if (X < 0 || Y < 0 || X >= N || Y >= N) continue; const q = clipAt(c, x, y); E.T[Y * N + X] = c.T[q.i]; E.trees[Y * N + X] = c.tr[q.i]; }
    for (let y = 0; y <= Hh; y++) for (let x = 0; x <= W; x++) { const X = x0 + x, Y = y0 + y; if (X < 0 || Y < 0 || X > N || Y > N) continue; const q = clipAt({ ...c, w: c.w + 1, h: c.h + 1 }, x, y); E.H[Y * NH + X] = c.H[q.i]; }
    syncTrees(x0 - 1, y0 - 1, x0 + W + 1, y0 + Hh + 1); refresh(); isoKey = ''; refreshInfo();
  }
  function isoUp() {
    if (ISO.start && input.hover && E.tool === 'copy') { copyArea(ISO.start, input.hover); ISO.start = null; return; }
    if (ISO.start && input.hover) {   // clear a whole area at once: sand, no palms, gentle ground
      const a = ISO.start, h = input.hover, x0 = Math.max(0, Math.min(a.x, h.x)), x1 = Math.min(N - 1, Math.max(a.x, h.x)), y0 = Math.max(0, Math.min(a.y, h.y)), y1 = Math.min(N - 1, Math.max(a.y, h.y));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { E.T[y * N + x] = SAND; E.trees[y * N + x] = 0; }
      for (let y = y0; y <= y1 + 1; y++) for (let x = x0; x <= x1 + 1; x++) E.H[y * NH + x] = Math.min(E.H[y * NH + x], 1.2);
      syncTrees(x0, y0, x1, y1); refresh(); isoKey = ''; refreshInfo(); msg((x1 - x0 + 1) * (y1 - y0 + 1) + ' Felder geräumt.');
    }
    ISO.start = null; ISO.down = false; ISO.last = null;
  }
  function isoDraw() {
    const h = input.hover;
    E.keeps.forEach((k, i) => { if (!k) return; drawBuilding({ kind: 'b', type: 'keep', x: k[0] - 2, y: k[1] - 2, s: 4, team: 0, built: 1, hp: 1, maxhp: 1, workers: [] }, true, .55); const p = toScreen(k[0], k[1]); label(p.x, p.y - 90 * cam.z, 'Burgplatz ' + (i + 1), KCOL[i]); });
    if (!h) return;
    if (ISO.start) { const a = ISO.start, x0 = Math.min(a.x, h.x), y0 = Math.min(a.y, h.y); tileDiamond(x0, y0, 1, 'rgba(0,0,0,0)', '#fff'); ctx.save(); ctx.setLineDash([6, 4]); tileRect(x0, y0, Math.abs(h.x - a.x) + 1, Math.abs(h.y - a.y) + 1, '#ffe08a'); ctx.restore(); return; }
    if (E.tool === 'mount') { tileDiamond(h.x - 2, h.y - 2, 5, 'rgba(120,90,60,.3)', '#e0c090'); return; }
    if (E.tool === 'herd') { tileDiamond(h.x - 1, h.y - 1, 3, 'rgba(232,194,122,.3)', '#e8c27a'); return; }
    if (E.tool[0] === 'k') { tileDiamond(h.x - 2, h.y - 2, 4, 'rgba(255,240,180,.25)', KCOL[+E.tool[1]]); return; }
    if (E.tool === 'paste' && E.clip) { const c = E.clip, W = c.rot & 1 ? c.h : c.w, Hh = c.rot & 1 ? c.w : c.h; ctx.save(); ctx.setLineDash([6, 4]); tileRect(h.x - (W >> 1), h.y - (Hh >> 1), W, Hh, '#9fe0ff'); ctx.restore(); return; }
    const r = E.size / 2;
    for (let y = Math.floor(h.y + .5 - r); y < h.y + .5 + r; y++) for (let x = Math.floor(h.x + .5 - r); x < h.x + .5 + r; x++) if (x >= 0 && y >= 0 && x < N && y < N && Math.hypot(x - h.x, y - h.y) <= r) tileDiamond(x, y, 1, 'rgba(255,240,200,.18)', null);
  }
  function isoKeyFn(k) { if (k === 'r') { if (E.clip) { E.clip.rot = (E.clip.rot + 1) & 3; } return; } isoKeyFn0(k); }
  function isoKeyFn0(k) { if (k === 'undo') { const u = E.undo.pop(); if (u) { E.T.set(u.T); E.H.set(u.H); E.trees.set(u.trees); E.keeps = u.keeps; E.mts = u.mts || []; E.herds = u.herds || []; syncHerds(); syncTrees(0, 0, N - 1, N - 1); refresh(); isoKey = ''; refreshInfo(); } } else if (k === 'Escape') { ISO.start = null; ISO.down = false; } }

  window.KFEditor = { E, blank, fromTemplate, fromData, toData, validate, paint, open, isoEnter, isoLeave, isoCats, isoInfo, isoDown, isoMove, isoUp, isoDraw, isoKey: isoKeyFn };
  bind();
})();
