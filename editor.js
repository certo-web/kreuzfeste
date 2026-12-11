// Kreuzfeste – Karteneditor: Gelände malen, Palmen setzen, Burgplätze festlegen, speichern und spielen.
// Uses the game's globals (N, NN, NH, SAND … PITCH, genTerrain, setMapSize, rleEnc/rleDec, CFG, MAPS, savedMaps).
(() => {
  const E = { n: 160, T: null, H: null, trees: null, keeps: [null, null, null, null], tool: 'grass', size: 5, zoom: 4, ox: 0, oy: 0, name: 'Meine Karte', dirty: false, undo: [] };
  const COLS = { [SAND]: [217, 182, 121], [GRASS]: [111, 154, 60], [WATER]: [58, 134, 168], [STONE]: [176, 164, 140], [IRON]: [150, 80, 52], [ROCK]: [104, 86, 66], [PITCH]: [34, 28, 24] };
  const TOOLS = [
    ['Gelände', [['sand', 'Sand', SAND], ['grass', 'Oase (grün)', GRASS], ['water', 'Wasser', WATER], ['stone', 'Steinfeld', STONE], ['iron', 'Eisenerz', IRON], ['pitch', 'Pechfeld', PITCH], ['rock', 'Felsen (unpassierbar)', ROCK]]],
    ['Natur', [['tree', 'Palmen setzen'], ['notree', 'Palmen entfernen']]],
    ['Höhe', [['up', 'Hügel'], ['down', 'Senke'], ['flat', 'Glätten']]],
    ['Burgplätze', [['k0', 'Burg 1'], ['k1', 'Burg 2'], ['k2', 'Burg 3'], ['k3', 'Burg 4']]],
  ];
  const KCOL = ['#d9483b', '#3b7bd9', '#e0b02f', '#3fae5a'];
  const $e = s => document.querySelector(s);
  let cv, g, img, imgData, painting = false, panning = null, hover = null;

  function blank(n) {
    E.n = n; setMapSize(n);
    E.T = new Uint8Array(N * N); E.H = new Float32Array(NH * NH); E.trees = new Uint8Array(N * N);
    E.keeps = [[Math.round(n * .2), Math.round(n * .8)], [Math.round(n * .8), Math.round(n * .2)], null, null];
    for (const k of E.keeps) if (k) clearKeep(k);
  }
  function fromTemplate(id, n) {   // start from a generated landscape and edit it further
    const keepMap = CFG.map, keepCustom = CFG.custom; CFG.map = id; CFG.custom = null;
    E.n = n; setMapSize(n);
    const r = genTerrain(id, 1 + Math.floor(Math.random() * 99999));
    E.T = Uint8Array.from(r.T); E.H = Float32Array.from(r.H); E.trees = new Uint8Array(N * N); for (const [x, y] of r.trees) E.trees[y * N + x] = 1;
    E.keeps = [0, 1, 2, 3].map(s => (MAPS[id].slots.includes(s) ? [SLOT_KEEP[s][0] + 2, SLOT_KEEP[s][1] + 2] : null));
    CFG.map = keepMap; CFG.custom = keepCustom;
  }
  function fromData(m) {
    E.n = m.n; E.name = m.name; setMapSize(m.n);
    E.T = Uint8Array.from(rleDec(m.T, NN)); E.H = Float32Array.from(rleDec(m.H, NH * NH), v => v / 10); E.trees = new Uint8Array(NN);
    const tr = m.trees || []; for (let i = 0; i + 1 < tr.length; i += 2) E.trees[tr[i + 1] * N + tr[i]] = 1;
    E.keeps = [0, 1, 2, 3].map(i => (m.keeps && m.keeps[i]) || null);
  }
  function toData() {
    const trees = []; for (let i = 0; i < NN; i++) if (E.trees[i]) trees.push(i % N, (i / N) | 0);
    return { name: E.name.trim() || 'Meine Karte', n: E.n, T: rleEnc(Array.from(E.T)), H: rleEnc(Array.from(E.H, v => Math.round(v * 10))), trees, keeps: E.keeps.map(k => k ? [k[0], k[1]] : null), saved: Date.now() };
  }
  function clearKeep(k) {   // a castle site needs firm, flat ground and no palms
    const [cx, cy] = k, base = .12;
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
    E.keeps.forEach((k, i) => {
      if (!k) return; const px = E.ox + k[0] * z, py = E.oy + k[1] * z;
      g.strokeStyle = KCOL[i]; g.setLineDash([6, 4]); g.lineWidth = 2; g.strokeRect(px - 12 * z, py - 12 * z, 24 * z, 24 * z); g.setLineDash([]);
      g.fillStyle = KCOL[i]; g.fillRect(px - 2 * z, py - 2 * z, 4 * z, 4 * z); g.strokeStyle = '#1a0f06'; g.strokeRect(px - 2 * z, py - 2 * z, 4 * z, 4 * z);
      g.fillStyle = '#fff'; g.font = '800 ' + Math.max(12, z * 3) + 'px Cinzel,serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(i + 1, px, py + 1);
    });
    if (hover) { const r = E.tool[0] === 'k' ? 2 : E.size / 2; g.strokeStyle = 'rgba(255,240,200,.9)'; g.lineWidth = 1.5; g.strokeRect(E.ox + (hover.x + .5 - r) * z, E.oy + (hover.y + .5 - r) * z, r * 2 * z, r * 2 * z); }
    const v = validate(); $e('#edStatus').textContent = (v ? '⚠ ' + v : '✓ Spielbar') + (v ? '' : warnings()) + ' · ' + N + '×' + N + ' Felder' + (hover ? ' · Feld ' + hover.x + ', ' + hover.y : '');
    $e('#edStatus').style.color = v ? '#ffb4a0' : '#c8f0a8';
  }
  function fit() { const w = cv.width, h = cv.height; E.zoom = Math.max(1, Math.floor(Math.min(w, h) / N * 10) / 10 * .95); E.ox = (w - N * E.zoom) / 2; E.oy = (h - N * E.zoom) / 2; }
  function resize() { if (!cv) return; const r = cv.parentElement.getBoundingClientRect(); cv.width = Math.max(200, r.width); cv.height = Math.max(200, r.height); }

  // ------------------------------------------------------------ painting
  function tileAt(e) { const r = cv.getBoundingClientRect(), x = Math.floor((e.clientX - r.left - E.ox) / E.zoom), y = Math.floor((e.clientY - r.top - E.oy) / E.zoom); return x >= 0 && y >= 0 && x < N && y < N ? { x, y } : null; }
  function pushUndo() { E.undo.push({ T: E.T.slice(), H: E.H.slice(), trees: E.trees.slice(), keeps: E.keeps.map(k => k && k.slice()) }); if (E.undo.length > 30) E.undo.shift(); }
  function paint(p, erase) {
    const t = E.tool;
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
      <p class="m">Linksklick malt · Rechtsklick radiert (Sand / Burgplatz entfernen) · Mausrad zoomt · Leertaste + Ziehen oder mittlere Maustaste verschiebt · Strg+Z rückgängig</p>`;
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
  function flash(t) { const s = $e('#edStatus'); s.textContent = t; s.style.color = '#ffe08a'; }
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
    $e('#edName').oninput = e => { E.name = e.target.value.slice(0, 30); E.dirty = true; };
    $e('#edNew').onclick = () => {
      const tpl = $e('#edTpl').value, n = +$e('#edSize').value;
      if (E.dirty && !confirm('Neue Karte beginnen? Ungespeichertes geht verloren.')) return;
      pushUndo(); if (tpl) fromTemplate(tpl, n); else blank(n); E.name = tpl ? MAPS[tpl].name + ' (eigene)' : 'Meine Karte'; $e('#edName').value = E.name;
      E.dirty = true; redrawTerrain(); fit(); draw();
    };
    $e('#edTpl').innerHTML = '<option value="">Leere Wüste</option>' + Object.entries(MAPS).filter(([id]) => id !== 'custom').map(([id, M]) => `<option value="${id}">Vorlage: ${M.name}</option>`).join('');
    $e('#edSize').innerHTML = Object.entries(MAP_SIZES).map(([v, n]) => `<option value="${v}">${n}</option>`).join(''); $e('#edSize').value = 160;
    $e('#edLoad').onchange = e => { const m = savedMaps()[e.target.value]; if (!m) return; fromData(m); $e('#edName').value = E.name; $e('#edSize').value = E.n; E.dirty = false; redrawTerrain(); fit(); draw(); e.target.value = ''; };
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
      if (painting && p && E.tool[0] !== 'k') {   // fill the stroke between two mouse positions, so fast moves leave no gaps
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { const u = E.undo.pop(); if (u) { Object.assign(E, u); redrawTerrain(); draw(); } e.preventDefault(); }
    }, true);
    addEventListener('keyup', e => { if (e.code === 'Space') E.space = false; });
    addEventListener('resize', () => { if (!ed.classList.contains('hidden')) { resize(); draw(); } });
  }
  window.KFEditor = { E, blank, fromTemplate, fromData, toData, validate, paint, open };
  bind();
})();
