'use strict';
/* Kreuzfeste – an original crusader-era castle-building strategy game (single player + peer-to-peer multiplayer). */

// ================================================================ constants
const TW = 64, TH = 32, MONTH = 24;
let N = 160, NN = N * N;   // map size: set per game (128 small, 160 medium, 200 large)
const SAND = 0, GRASS = 1, WATER = 2, STONE = 3, IRON = 4, ROCK = 5, PITCH = 6;
const AI_TEAM = 4;
const TEAMC = [
  { col: '#2f63c4', suf: '_b', name: 'Blau' }, { col: '#2f8f3a', suf: '_g', name: 'Grün' },
  { col: '#d19a12', suf: '_y', name: 'Gold' }, { col: '#8a3cc0', suf: '_p', name: 'Violett' },
  { col: '#b8262e', suf: '', name: 'Emir' },
];
const SLOT_KEEP = [[20, 136], [20, 20], [136, 136], [136, 20]];
const SLOT_SIGN = [[1, -1], [1, 1], [-1, -1], [-1, 1]];
const SLOT_ARRIVE = [[1.5, N - 1.5], [1.5, 1.5], [N - 1.5, N - 1.5], [N - 1.5, 1.5]];
const MAP_SIZES = { 128: 'Klein (128)', 160: 'Mittel (160)', 200: 'Groß (200)' };
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const dist = (ax, ay, bx, by) => { const dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); };   // not Math.hypot: called millions of times, sqrt is several times faster
const hs = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s); };
const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// ---- terrain heights: (N+1)² corner heights in units of TH; beyond the map edge they fade out
let NH = N + 1; const HMAX = 4.6;
function setMapSize(n) {   // everything sized by the map is rebuilt here: castles keep 20 tiles from the edge, so bigger maps put rivals further apart
  n = MAP_SIZES[n] ? +n : 160; N = n; NN = n * n; NH = n + 1;
  const m = Math.round(20 * n / 128), f = n - m - 4;
  SLOT_KEEP[0] = [m, f]; SLOT_KEEP[1] = [m, m]; SLOT_KEEP[2] = [f, f]; SLOT_KEEP[3] = [f, m];
  SLOT_ARRIVE[0] = [1.5, n - 1.5]; SLOT_ARRIVE[2] = [n - 1.5, n - 1.5]; SLOT_ARRIVE[3] = [n - 1.5, 1.5];
  if (typeof PF !== 'undefined') { PF.g = new Float32Array(NN * 2); PF.from = new Int32Array(NN * 2); PF.stamp = new Uint32Array(NN * 2); PF.closed = new Uint32Array(NN * 2); PF.cur = 0; }
  if (typeof TCACHE !== 'undefined') { TCACHE = new Map(); LOCACHE = new Map(); }
  if (typeof CFG !== 'undefined' && isCustom() && CFG.custom.n === n) applyCustomSlots(CFG.custom);
}
// ---- custom maps: run-length strings keep them small enough for the lobby message and the browser storage
function rleEnc(a) { const out = []; let i = 0; while (i < a.length) { const v = a[i]; let j = i + 1; while (j < a.length && a[j] === v) j++; out.push(j - i > 1 ? v + '*' + (j - i) : '' + v); i = j; } return out.join(','); }
function rleDec(s, len) { const out = new Array(len).fill(0); let i = 0; for (const p of String(s || '').split(',')) { if (!p) continue; const [v, c] = p.split('*'); const n = c ? +c : 1, val = +v; for (let k = 0; k < n && i < len; k++) out[i++] = val; } return out; }
const isCustom = () => CFG.map === 'custom' && CFG.custom && CFG.custom.n;
function applyCustomSlots(c) {   // castle sites of an own map replace the four standard slots
  const n = c.n, act = [];
  for (let i = 0; i < 4; i++) {
    const k = c.keeps && c.keeps[i]; if (!k) continue;
    const cx = clamp(k[0], 14, n - 15), cy = clamp(k[1], 14, n - 15);
    SLOT_KEEP[i] = [cx - 2, cy - 2]; SLOT_SIGN[i] = [cx < n / 2 ? 1 : -1, cy < n / 2 ? 1 : -1];
    SLOT_ARRIVE[i] = [cx < n / 2 ? 1.5 : n - 1.5, cy < n / 2 ? 1.5 : n - 1.5]; act.push(i);
  }
  MAPS.custom = { name: c.name || 'Eigene Karte', slots: act, custom: 1, desc: 'Eigene Karte aus dem Karteneditor – ' + act.length + ' Burgplätze, ' + n + '×' + n + ' Felder.' };
}
function massifFoot(x, y, f) { for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { if (Math.abs(i) + Math.abs(j) > 3) continue; const X = x + i, Y = y + j; if (X >= 0 && Y >= 0 && X < N && Y < N) f(Y * N + X, X, Y); } }   // rounded 5×5 – as wide as the cliff picture
function mapMts() { return G && G.edit && window.KFEditor ? KFEditor.E.mts : isCustom() ? CFG.custom.mts : null; }   // big rock massifs placed in the editor: [x, y, x, y, …]
function customTerrain(c) {
  const T = Uint8Array.from(rleDec(c.T, NN)), H = Float32Array.from(rleDec(c.H, NH * NH), v => v / 10), trees = [];
  const m = c.mts || []; for (let i = 0; i + 1 < m.length; i += 2) massifFoot(m[i], m[i + 1], k => { if (T[k] !== WATER) T[k] = ROCK; });   // the whole picture of a massif blocks, also on maps saved before
  const tr = c.trees || []; for (let i = 0; i + 1 < tr.length; i += 2) { const x = tr[i], y = tr[i + 1]; if (x >= 0 && y >= 0 && x < N && y < N && T[y * N + x] !== WATER && T[y * N + x] !== ROCK) trees.push([x, y]); }
  return { T, H, trees };
}
function seeded(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function hC(x, y) {
  const HH = G && G.H; if (!HH) return 0;
  const cx = x < 0 ? 0 : x > N ? N : x, cy = y < 0 ? 0 : y > N ? N : y, h = HH[cy * NH + cx], d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
  return d ? ringH(x, y, d, h) : h;
}
// Mountain ring around the finite map: a short sandy apron, then cliffs and ridges that frame the land like a valley.
function ringH(x, y, d, edge) {
  const n = vnoise(x / 7 + 13, y / 7 - 41) * .6 + vnoise(x / 2.6 - 7, y / 2.6 + 3) * .4;
  const ridge = 1 - Math.abs(2 * vnoise(x / 2.2 + 91, y / 2.2 - 33) - 1), crag = 1 - Math.abs(2 * vnoise(x / 1.1 - 5, y / 1.1 + 70) - 1);
  const rise = Math.max(0, Math.min(1, (d - 1.2 - n * 1.6) / 2.4));
  const peak = 1.6 + n * 1.6 + ridge * 1.3 + crag * .45;
  const m = rise * rise * (3 - 2 * rise) * Math.min(HMAX - .1, peak);
  const apron = edge * Math.max(0, 1 - d / 2);
  return Math.max(apron, m);
}
function hAt(x, y) {
  if (!G || !G.H) return 0;
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const a = hC(xi, yi), b = hC(xi + 1, yi), c = hC(xi, yi + 1), d = hC(xi + 1, yi + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}
const MAPS = {
  oase:    { name: 'Oase von Al-Rimal', slots: [0, 1, 2, 3], desc: 'Eine große Oase in der Mitte, sanfte Dünen und Rohstoffe für alle. Der Klassiker für bis zu 4 Burgen.' },
  strom:   { name: 'Der Grüne Strom', slots: [0, 1, 2, 3], desc: 'Ein breiter Fluss teilt die Karte in Nord und Süd. Fruchtbare Ufer – aber nur drei Furten führen hinüber.' },
  pass:    { name: 'Felsenpass', slots: [0, 1, 2, 3], desc: 'Ein gewaltiger Gebirgszug trennt Ost und West. Zwei enge Pässe entscheiden jede Schlacht.' },
  plateau: { name: 'Hochebene von Kerak', slots: [0, 1, 2, 3], desc: 'Jede Burg thront auf einem Hochplateau mit Felsklippen. Nur eine Rampe führt hinauf ins Tal.' },
  kueste:  { name: 'Küste von Akkar', slots: [0, 1, 2, 3], desc: 'Das Meer im Norden, Strände, Palmenhaine und Klippen an der Küste.' },
  duenen:  { name: 'Das Dünenmeer', slots: [0, 1, 2, 3], desc: 'Hohe Dünenwellen und wenig Grün. Wasser und Erz sind knapp – jede Oase zählt.' },
  tal:     { name: 'Tal der Wesire', slots: [0, 3], desc: 'Duell für 2 Burgen: ein langes Tal zwischen gewaltigen Felsmassiven.' },
};

// ================================================================ data
const RES = ['gold', 'wood', 'stone', 'iron', 'wheat', 'flour', 'hops', 'ale', 'horses', 'apples', 'meat', 'cheese', 'bread', 'cows', 'bows', 'crossbows', 'spears', 'pikes', 'swords', 'maces', 'leather', 'armor', 'pitch'];
const FOODS = ['apples', 'meat', 'cheese', 'bread'];
const WEAPONS = ['bows', 'crossbows', 'spears', 'pikes', 'swords', 'maces', 'leather', 'armor'];
const RES_NAMES = { pitch: 'Pech', gold: 'Gold', wood: 'Holz', stone: 'Stein', iron: 'Eisen', apples: 'Äpfel', meat: 'Fleisch', cheese: 'Käse', horses: 'Pferde', bread: 'Brot', wheat: 'Weizen', flour: 'Mehl', hops: 'Hopfen', ale: 'Bier', crossbows: 'Armbrüste', pikes: 'Piken', maces: 'Streitkolben', cows: 'Kühe', bows: 'Bögen', spears: 'Speere', swords: 'Schwerter', leather: 'Lederrüstungen', armor: 'Metallrüstungen' };
const STORE_OF = { pitch: 'stockpile', wood: 'stockpile', stone: 'stockpile', iron: 'stockpile', apples: 'granary', meat: 'granary', cheese: 'granary', horses: 'stable', bread: 'granary', wheat: 'stockpile', flour: 'stockpile', hops: 'stockpile', ale: 'stockpile', crossbows: 'armory', pikes: 'armory', maces: 'armory', bows: 'armory', spears: 'armory', swords: 'armory', leather: 'armory', armor: 'armory' };
const icon = r => `assets/ui/icon_${r}.png`;

const B = {
  keep:       { name: 'Bergfried', s: 4, hp: 1e9, cost: {}, k: 0.98, desc: 'Sitz des Burgherrn. Hier stellst du Rationen und Steuern ein.' },
  stockpile:  { name: 'Lager', s: 3, hp: 250, cost: {}, desc: 'Lagert Holz, Stein und Eisen.', k: 1.0, wood: 1 },
  granary:    { name: 'Kornspeicher', s: 3, hp: 250, cost: { wood: 5 }, desc: 'Lagert Äpfel, Fleisch, Käse und Brot – sichtbar gestapelt. Weitere Kornspeicher direkt daneben bauen.', k: 1.0, wood: 1 },
  armory:     { name: 'Waffenkammer', s: 3, hp: 300, cost: { wood: 10 }, desc: 'Lagert Bögen, Speere und Schwerter.', k: 1.0 },
  hovel:      { name: 'Lehmhütte', s: 2, hp: 150, cost: { wood: 6 }, housing: 8, desc: '+8 Wohnraum für Bauern.', k: 0.92, wood: 1 },
  woodcutter: { name: 'Holzfäller', s: 2, hp: 150, cost: { wood: 3 }, workers: 1, desc: 'Fällt Palmen in der Nähe und bringt Holz ins Lager.', k: 0.88, wood: 1 },
  quarry:     { name: 'Steinbruch', s: 3, hp: 250, cost: { wood: 20 }, workers: 2, desc: 'Auf oder direkt neben hellen Felsen bauen. Liefert Stein.', k: 1.0 },
  ironmine:   { name: 'Eisenmine', s: 2, hp: 250, cost: { wood: 20 }, workers: 2, desc: 'Auf oder neben rotbraunem Erz bauen. Liefert Eisen.', k: 1.05 },
  orchard:    { name: 'Apfelhain', s: 3, hp: 150, cost: { wood: 5 }, workers: 1, desc: 'Auf grünem Oasenboden (mind. halb). Liefert Äpfel.', k: 1.0, wood: 1 },
  hunter:     { name: 'Jägerzelt', s: 2, hp: 120, cost: { wood: 5 }, workers: 1, desc: 'Jagt Gazellen in der Umgebung. Liefert Fleisch.', k: 0.82, wood: 1 },
  dairy:      { name: 'Rinderfarm', s: 3, hp: 200, cost: { wood: 10 }, workers: 1, desc: 'Hält Kühe. Liefert Käse – und Kühe als Katapult-Munition (Seuche).', k: 0.95, wood: 1 },
  market:     { name: 'Markt', s: 2, hp: 200, cost: { wood: 10 }, desc: 'Kaufen und Verkaufen von Waren.', k: 1.0, wood: 1 },
  fletcher:   { name: 'Bogenmacher', s: 2, hp: 150, cost: { wood: 20, gold: 100 }, workers: 1, desc: '2 Holz → 1 Bogen.', k: 0.88, wood: 1 },
  poleturner: { name: 'Speermacher', s: 2, hp: 150, cost: { wood: 10, gold: 100 }, workers: 1, desc: '1 Holz → 1 Speer.', k: 0.88, wood: 1 },
  tanner:     { name: 'Gerber', s: 2, hp: 150, cost: { wood: 10, gold: 100 }, workers: 1, desc: 'Holt eine Kuh von der Rinderfarm und gerbt daraus 3 Lederrüstungen (für Streitkolbenkämpfer und Armbrustschützen).', k: 0.9, wood: 1 },
  armourer:   { name: 'Rüstungsschmied', s: 2, hp: 200, cost: { wood: 20, gold: 100 }, workers: 1, desc: '1 Eisen → 1 Metallrüstung (für Pikeniere, Schwertkämpfer und Ritter).', k: 0.92 },
  blacksmith: { name: 'Schmiede', s: 2, hp: 200, cost: { wood: 20, gold: 100 }, workers: 1, desc: '1 Eisen → 1 Schwert.', k: 0.92 },
  church:     { name: 'Kapelle', s: 3, hp: 400, cost: { stone: 10, gold: 250 }, desc: 'Segnet bis zu 20 Bauern (Religion → Beliebtheit). Bildet Kampfmönche aus. Erste Stufe – danach Kirche und Kathedrale.', k: 0.92 },
  well:       { name: 'Brunnen', s: 1, hp: 200, cost: { wood: 10 }, workers: 1, desc: 'Ein Wasserträger eilt mit Eimern zu jedem Brand im Umkreis von 16 Feldern und löscht ihn.', k: 0.62 },
  barracks:   { name: 'Kaserne', s: 3, hp: 500, cost: { stone: 15 }, desc: 'Rekrutiert Soldaten aus freien Bauern und Waffen. Rechtsklick (Kaserne gewählt) setzt den Sammelpunkt.', k: 1.0 },
  siege:      { name: 'Ingenieursgilde', s: 3, hp: 400, cost: { wood: 10, gold: 100 }, desc: 'Bildet Ingenieure aus (30 Gold + 1 Bauer). Ingenieure errichten Belagerungszelte im Feld, bauen darin Katapulte, Triboke, Rammböcke, Belagerungstürme und Schutzschilde – und bemannen sie.', k: 0.84, wood: 1 },
  tunguild:   { name: 'Tunnelgräbergilde', s: 3, hp: 300, cost: { wood: 10, gold: 100 }, desc: 'Bildet Tunnelgräber aus (30 Gold + 1 Bauer). Tunnelgräber wählen, „Graben“ drücken und den Startpunkt anklicken – unter der Erde suchen sie selbst die nächste feindliche Mauer, das Torhaus oder einen kleinen Turm. Nicht unter Wasser, Burggraben oder große Türme.', k: 0.95, wood: 1 },
  tunnelpit:  { name: 'Tunneleingang', s: 1, hp: 90, cost: {}, flat: 'tunnel', desc: 'Hier gräbt sich ein Tunnelgräber unter die Erde. Wird der Eingang zerstört, ist der Tunnelgräber verloren.', k: 1 },
  siegetent:  { name: 'Belagerungszelt', s: 2, hp: 160, cost: {}, desc: 'Hier bauen Ingenieure ein Belagerungsgerät zusammen.', k: 1.05, wood: 1, nomenu: 1 },
  oilpot:     { name: 'Ölkessel', s: 1, hp: 250, cost: { iron: 5, gold: 60 }, desc: 'Gießt brennendes Öl auf Feinde, die sich auf 3 Felder nähern. Neben Mauern setzen.', k: 0.66 },
  wall:       { name: 'Mauer', s: 1, hp: 800, cost: { stone: 1 }, desc: 'Ziehen für eine Linie, mit Shift als Rechteck. Soldaten können darauf stehen.', k: 1.25 },
  stairs:     { name: 'Treppe', s: 1, hp: 500, cost: { stone: 2 }, desc: 'An eine Mauer setzen – so gelangen Soldaten auf den Wehrgang.', k: 1.25 },
  tower:      { name: 'Turm', s: 2, hp: 1600, cost: { stone: 12 }, desc: 'Über Mauer und Treppe begehbar. Bogenschützen oben: +3 Reichweite, halber Schaden.', k: 0.95 },
  gate:       { name: 'Torhaus', s: 2, hp: 1800, cost: { stone: 20 }, desc: 'Eigene Leute passieren, Feinde nicht. Mit Treppe zum Wehrgang.', k: 1.05 },
  wheatfarm:  { name: 'Weizenfarm', s: 3, hp: 150, cost: { wood: 15 }, workers: 1, desc: 'Baut Weizen an (auf grünem Boden). Weizen → Mühle → Bäckerei.', k: 1.0, wood: 1 },
  mill:       { name: 'Mühle', s: 2, hp: 200, cost: { wood: 20 }, workers: 1, desc: '2 Weizen → 4 Mehl.', k: 0.95, wood: 1 },
  bakery:     { name: 'Bäckerei', s: 2, hp: 150, cost: { wood: 10 }, workers: 1, desc: '1 Mehl → 3 Brot. Brot ist die ergiebigste Nahrung.', k: 0.86, wood: 1 },
  hopfarm:    { name: 'Hopfenfarm', s: 3, hp: 150, cost: { wood: 15 }, workers: 1, desc: 'Baut Hopfen an (auf grünem Boden). Hopfen → Brauerei → Schenke.', k: 1.0, wood: 1 },
  brewery:    { name: 'Brauerei', s: 2, hp: 150, cost: { wood: 10 }, workers: 1, desc: '2 Hopfen → 2 Bier.', k: 0.9, wood: 1 },
  inn:        { name: 'Schenke', s: 3, hp: 250, cost: { wood: 20, gold: 100 }, workers: 1, desc: 'Schenkt Bier aus: bis zu +8 Beliebtheit, je nachdem wie viele Bauern versorgt sind.', k: 0.95, wood: 1 },
  garden:     { name: 'Garten', s: 2, hp: 120, cost: { gold: 40 }, good: 1, desc: 'Gutes Ding: +Beliebtheit, Truppen kämpfen besser – aber die Arbeit geht langsamer.', k: 1.0, wood: 1 },
  stocks:     { name: 'Pranger', s: 1, hp: 120, cost: { gold: 50 }, bad: 1, desc: 'Böses Ding: Furcht treibt zur Arbeit an – aber −Beliebtheit und schwächere Truppen.', k: 0.62 },
  stable:     { name: 'Stall', s: 3, hp: 250, cost: { wood: 20 }, workers: 1, desc: 'Züchtet Pferde für Ritter (bis zu 4 je Stall).', k: 0.95, wood: 1 },
  mercpost:   { name: 'Söldnerposten', s: 3, hp: 300, cost: { wood: 10 }, desc: 'Das dunkle Lederzelt der arabischen Söldner. Heuert sofort Kämpfer an – für Gold und einen freien Bauern, ohne Waffen aus der Waffenkammer.', k: 0.88, wood: 1 },
  moat:       { name: 'Burggraben', s: 1, hp: 300, cost: { gold: 4 }, flat: 'moat', desc: 'Wird nur abgesteckt (ziehen). Dann Truppen wählen und mit der Schaufel auf den Graben klicken – sie heben ihn aus. Feinde müssen ihn erst zuschütten.', k: 1 },
  pitch:      { name: 'Pechgraben', s: 1, hp: 100, cost: { pitch: 1 }, flat: 'pitch', walk: 1, desc: 'Pech (ziehen) – 1 Pech reicht für 2 Felder. Betreten Feinde ihn und steht ein eigener Schütze in der Nähe, geht er in Flammen auf.', k: 1 },
  pit:        { name: 'Fallgrube', s: 1, hp: 100, cost: { wood: 6 }, flat: 'pit', walk: 1, hidden: 1, desc: 'Für Feinde unsichtbar. Der erste Feind, der hineintritt, wird schwer verletzt.', k: 1 },
  biggate:    { name: 'Großes Torhaus', s: 3, hp: 3000, cost: { stone: 40 }, desc: 'Breites, starkes Tor mit Wehrgang. Eigene Leute passieren, Feinde nicht. Anklicken: Tor öffnen oder verriegeln.', k: 1.0 },
  drawbridge: { name: 'Zugbrücke', s: 1, hp: 300, cost: { wood: 10 }, flat: 'bridge', desc: 'Auf den eigenen Burggraben vor ein Tor setzen (ziehen). Anklicken: hochziehen oder herablassen – heruntergelassen kann auch der Feind sie benutzen.', k: 1 },
  lowwall:    { name: 'Zinnenmauer', s: 1, hp: 500, cost: { stone: 1 }, desc: 'Niedrige Brustwehr mit Zinnen (ziehen) – vor oder neben die hohe Mauer setzen. Über Mauer oder Treppe begehbar; Schützen darauf erhalten Deckung.', k: 0.9 },
  lookout:    { name: 'Wachturm', s: 2, hp: 1200, cost: { stone: 20 }, desc: 'Sehr hoch: Bogenschützen oben schießen 5 Felder weiter. Über die Mauer erreichbar.', k: 0.93 },
  greattower: { name: 'Großer Turm', s: 3, hp: 2600, cost: { stone: 35 }, desc: 'Breite Turmplattform. Trägt eine Ballista oder ein Mangonel (Turm anklicken), bemannt von einem Ingenieur.', k: 1.06 },
  brazier:    { name: 'Feuerbecken', s: 1, hp: 120, cost: { gold: 40 }, desc: 'Auf Mauer, Turm oder Boden setzen. Bogenschützen im Umkreis von 5 Feldern schießen Brandpfeile – sie entzünden Pechgräben und Gebäude.', k: 0.45 },
  apothecary: { name: 'Apotheke', s: 3, hp: 250, cost: { wood: 20, gold: 150 }, workers: 1, desc: 'Der Heiler geht zu kranken Bauern und heilt sie. Mildert Seuchen und Krankheiten (Beliebtheit).', k: 0.9, wood: 1 },
  church2:    { name: 'Kirche', s: 4, hp: 800, cost: { stone: 40, gold: 500 }, req: 'church', desc: 'Zweite Stufe (braucht eine Kapelle). Segnet bis zu 50 Bauern, +1 Beliebtheit zusätzlich.', k: 0.95 },
  cathedral:  { name: 'Kathedrale', s: 5, hp: 1500, cost: { stone: 120, gold: 1000 }, req: 'church2', desc: 'Höchste Stufe (braucht eine Kirche). Segnet bis zu 120 Bauern, +2 Beliebtheit zusätzlich – Euer Volk ist tief religiös.', k: 1.0 },
  pitchrig:   { name: 'Pechsieder', s: 2, hp: 200, cost: { wood: 20 }, workers: 1, desc: 'Auf oder neben einem schwarzen Pechfeld bauen. Schöpft Pech und bringt es ins Lager – daraus werden Pechgräben.', k: 0.95, wood: 1 },
  kennel:     { name: 'Kriegshunde-Käfig', s: 1, hp: 300, cost: { wood: 10, iron: 5, gold: 100 }, wood: 1, desc: 'Eisenbeschlagener Käfig mit 4 Kampfhunden. Kommt ein Feind auf 12 Felder heran, springt das Gitter auf und die Hunde jagen ihn – eigene Leute lassen sie in Ruhe. Danach kehren sie zurück, verlorene Hunde wachsen nach (alle 40 s).', k: 0.95 },
  maypole:    { name: 'Maibaum', s: 3, hp: 150, cost: { gold: 25 }, good: 1, fun: 1, show: [12, 35, 75, 5, 12], watch: 0, wood: 1, desc: 'Kinder tanzen ab und zu mit den Bändern um den Mast. Hebt die Stimmung (Furcht-Faktor +).', k: 0.95 },
  bearpit:    { name: 'Tanzbär', s: 2, hp: 120, cost: { gold: 20 }, good: 1, fun: 1, show: [9, 45, 90, 8, 18], watch: 2, wood: 1, desc: 'Ein Musikant trommelt, der Bär richtet sich auf und tanzt. Hebt die Stimmung (Furcht-Faktor +).', k: 0.9 },
  stage:      { name: 'Gauklerbühne', s: 3, hp: 200, cost: { gold: 45 }, good: 2, fun: 1, show: [15, 55, 110, 10, 20], watch: 4, wood: 1, desc: 'Ein fahrender Gaukler tritt auf und jongliert. Hebt die Stimmung deutlich (Furcht-Faktor ++).', k: 0.98 },
  tilt:       { name: 'Turnierplatz', s: 4, ext: 4, hp: 400, cost: { gold: 150 }, good: 3, fun: 1, show: [12, 90, 180, 15, 30], watch: 6, wood: 1, desc: '8 × 4 Felder, mit R drehen. Ab und zu reiten zwei Ritter gegeneinander an – Hornruf, Hufschlag, Jubel. Hebt die Stimmung stark (Furcht-Faktor +++).', k: 1 },
  outpost:    { name: 'Außenposten', s: 3, hp: 1500, cost: {}, nomenu: 1, wood: 1, desc: 'Feindliches Heerlager (Extreme): schickt in Abständen Truppen los, mit der Zeit immer mehr. Zerstören stoppt den Nachschub.', k: 0.88 },
  oxtether:   { name: 'Ochsengespann', s: 1, hp: 120, cost: { wood: 5 }, desc: 'Ein kleiner Unterstand zum Anbinden mit Heu und Tränke. Der Ochse holt Stein vom Steinbruch und Erz von der Mine – 12 Stein oder 6 Eisen je Fahrt. Ist sein Haufen voll, tragen die Arbeiter selbst.', k: 1.15, wood: 1 },
};
const BTYPES = Object.keys(B);
const STORE_VOICE = { stockpile: 'adv_full_stockpile', granary: 'adv_full_granary', armory: 'adv_full_armory' };
const WALK_Z = { keep: 5.2, wall: 2.0, stairs: 1.1, tower: 5.3, gate: 2.85, biggate: 3.2, lowwall: 1.15, lookout: 7.4, greattower: 5.0 };
const LINK = { keep: 1, stairs: 1 };   // only stairs (and the own keep) lead from the ground onto the wall walk
const GATES = ['gate', 'biggate'], TOWER_RANGE = { keep: 3, tower: 3, lookout: 5, greattower: 3, biggate: 2.5, gate: 2.5 };
const BRAZIER_ON = ['wall', 'tower', 'lookout', 'greattower', 'gate', 'biggate', 'lowwall'];
const CATS = [
  ['Burg', 'tower', ['wall', 'lowwall', 'stairs', 'tower', 'lookout', 'greattower', 'gate', 'biggate', 'moat', 'drawbridge', 'pitch', 'pit', 'oilpot', 'brazier', 'kennel']],
  ['Militär', 'barracks', ['barracks', 'mercpost', 'stable', 'siege', 'tunguild', 'armory']],
  ['Wirtschaft', 'woodcutter', ['woodcutter', 'quarry', 'oxtether', 'ironmine', 'pitchrig', 'stockpile', 'market']],
  ['Nahrung', 'orchard', ['orchard', 'hunter', 'dairy', 'wheatfarm', 'mill', 'bakery', 'granary']],
  ['Waffen', 'blacksmith', ['fletcher', 'poleturner', 'blacksmith', 'tanner', 'armourer', 'armory']],
  ['Stadt', 'hovel', ['hovel', 'church', 'church2', 'cathedral', 'apothecary', 'well', 'hopfarm', 'brewery', 'inn', 'garden', 'stocks']],
  ['Unterhaltung', 'maypole', ['maypole', 'bearpit', 'stage', 'tilt']],
];
const LINE_TYPES = ['wall', 'lowwall', 'stairs', 'moat', 'pitch', 'drawbridge'];
const FARMS = { wheatfarm: 1, hopfarm: 1, orchard: 1 };
const JOBS = {
  woodcutter: { t: 5, out: 'wood', n: 4, mode: 'tree' },
  quarry: { t: 14, out: 'stone', n: 3 },
  ironmine: { t: 18, out: 'iron', n: 2 },
  orchard: { t: 10, out: 'apples', n: 8 },
  hunter: { t: 7, out: 'meat', n: 5, mode: 'hunt' },
  dairy: { t: 12, out: 'cheese', n: 6, extra: 'cows' },
  fletcher: { t: 9, out: 'bows', n: 1, in: 'wood', inN: 2 },
  poleturner: { t: 6, out: 'spears', n: 1, in: 'wood', inN: 1 },
  blacksmith: { t: 10, out: 'swords', n: 1, in: 'iron', inN: 1 },
  tanner: { t: 12, out: 'leather', n: 3, in: 'cows', inN: 1 },
  armourer: { t: 12, out: 'armor', n: 1, in: 'iron', inN: 1 },
  wheatfarm: { t: 12, out: 'wheat', n: 4 },
  mill: { t: 8, out: 'flour', n: 4, in: 'wheat', inN: 2 },
  bakery: { t: 6, out: 'bread', n: 3, in: 'flour', inN: 1 },
  hopfarm: { t: 12, out: 'hops', n: 4 },
  brewery: { t: 9, out: 'ale', n: 2, in: 'hops', inN: 2 },
  inn: { t: 8, in: 'ale', inN: 1, serve: true },
  stable: { t: 22, out: 'horses', n: 1, cap: 4 },
  well: { t: 1, mode: 'water' }, apothecary: { t: 4, mode: 'heal' }, pitchrig: { t: 10, out: 'pitch', n: 2 },
};
const PRODUCTS = {
  fletcher: { bows: { out: 'bows', n: 1, in: 'wood', inN: 2, t: 9 }, crossbows: { out: 'crossbows', n: 1, in: 'wood', inN: 3, t: 12 } },
  poleturner: { spears: { out: 'spears', n: 1, in: 'wood', inN: 1, t: 6 }, pikes: { out: 'pikes', n: 1, in: 'wood', inN: 2, t: 9 } },
  blacksmith: { swords: { out: 'swords', n: 1, in: 'iron', inN: 1, t: 10 }, maces: { out: 'maces', n: 1, in: 'iron', inN: 1, t: 9 } },
};
const CAP = { stockpile: 600, granary: 400, armory: 200, stable: 4 };
function storeCap(team, type) { let n = 0; for (const b of G.buildings) if (b.team === team && b.type === type && b.built >= 1) n++; return n * CAP[type]; }
function storeUsed(team, type) { const res = G.teams[team].res; let u = 0; for (const r in STORE_OF) if (STORE_OF[r] === type) u += res[r] || 0; return u; }
function fullText(team, tp) { const n = G.buildings.filter(b => b.team === team && b.type === tp && b.built >= 1).length; return (n > 1 ? 'Alle ' + n + ' ' + STORE_PL[tp] + ' zusammen sind voll' : B[tp].name + ' ist voll') + ' (' + Math.floor(storeUsed(team, tp)) + ' / ' + storeCap(team, tp) + ') – baut ein weiteres direkt daneben.'; }
const STORE_PL = { stockpile: 'Lager', granary: 'Kornspeicher', armory: 'Waffenkammern', stable: 'Ställe' };
function voiceStillTrue(id) {   // a queued warning that is no longer true is dropped (e.g. a new store was finished meanwhile)
  const m = /^adv_full_(\w+)$/.exec(id); if (!m || !CAP[m[1]] || typeof G === 'undefined' || !G.teams || !G.teams[ME]) return true;
  return storeCap(ME, m[1]) - storeUsed(ME, m[1]) < 1;
}
function storeFree(team, r) { const t = STORE_OF[r]; if (!t || !CAP[t]) return 1e9; return Math.max(0, storeCap(team, t) - storeUsed(team, t)); }
function jobOf(b) { const P = PRODUCTS[b.type]; return (P && b.product && P[b.product]) || JOBS[b.type]; }
const U = {
  peasant:   { name: 'Bauer', hp: 40, dmg: 2, range: 1.2, speed: 1.7, cd: 1.2, bld: 1, sight: 0, h: 40 },
  archer:    { name: 'Bogenschütze', hp: 60, dmg: 9, range: 7, speed: 1.6, cd: 1.5, bld: 1, sight: 8, cost: { bows: 1, gold: 12 }, h: 43, ranged: 1 },
  spearman:  { name: 'Lanzenträger', hp: 95, dmg: 14, range: 1.25, speed: 1.9, cd: 1.0, bld: 7, sight: 6, cost: { spears: 1, gold: 8 }, h: 50 },
  swordsman: { name: 'Schwertkämpfer', hp: 230, dmg: 26, range: 1.25, speed: 1.05, cd: 1.25, bld: 16, sight: 6, cost: { swords: 1, armor: 1, gold: 40 }, h: 47, armor: 'heavy' },
  lord:      { name: 'Burgherr', hp: 1500, dmg: 32, range: 1.3, speed: 1.15, cd: 1.0, bld: 10, sight: 6, h: 50, armor: 'heavy' },
  crossbowman: { name: 'Armbrustschütze', hp: 75, dmg: 20, range: 6, speed: 1.3, cd: 2.6, bld: 1, sight: 7, cost: { crossbows: 1, leather: 1, gold: 20 }, h: 44, ranged: 1, armor: 'medium' },
  pikeman:   { name: 'Pikenier', hp: 270, dmg: 12, range: 1.3, speed: 1.0, cd: 1.2, bld: 6, sight: 6, cost: { pikes: 1, armor: 1, gold: 20 }, h: 54, armor: 'heavy' },
  maceman:   { name: 'Streitkolbenkämpfer', hp: 150, dmg: 22, range: 1.25, speed: 1.75, cd: 1.0, bld: 12, sight: 6, cost: { maces: 1, leather: 1, gold: 20 }, h: 46, armor: 'medium' },
  ladderman: { name: 'Leiterträger', hp: 40, dmg: 1, range: 1.3, speed: 2.0, cd: 1.5, bld: 1, sight: 0, cost: { gold: 10 }, h: 46, ladder: 1 },
  desertwarrior: { name: 'Wüstenkrieger', hp: 140, dmg: 18, range: 1.25, speed: 2.05, cd: .9, bld: 8, sight: 7, cost: { gold: 60 }, h: 46, merc: 1 },
  firestarter: { name: 'Sklave', hp: 30, dmg: 3, range: 1.3, speed: 2.1, cd: 1.6, bld: 2, sight: 9, cost: { gold: 5 }, h: 42, merc: 1, arson: 1 },
  assassin:  { name: 'Meuchelmörder', hp: 100, dmg: 34, range: 1.25, speed: 1.85, cd: 1.1, bld: 4, sight: 7, cost: { gold: 60 }, h: 44, merc: 1, climb: 1 },
  knight:    { name: 'Ritter', hp: 330, dmg: 30, range: 1.45, speed: 2.4, cd: 1.1, bld: 10, sight: 8, cost: { swords: 1, armor: 1, horses: 1, gold: 40 }, h: 64, mounted: 1, armor: 'heavy' },
  templar:   { name: 'Ordensritter', hp: 300, dmg: 30, range: 1.25, speed: 1.05, cd: 1.2, bld: 16, sight: 6, cost: { swords: 1, armor: 1, gold: 60 }, h: 48, armor: 'heavy' },
  monk:      { name: 'Kampfmönch', hp: 120, dmg: 16, range: 1.3, speed: 1.65, cd: 1.0, bld: 4, sight: 6, cost: { gold: 30 }, h: 45 },
  arabarcher: { name: 'Arabischer Bogenschütze', hp: 55, dmg: 8, range: 6.5, speed: 1.85, cd: 1.4, bld: 1, sight: 8, cost: { gold: 75 }, h: 43, ranged: 1, merc: 1 },
  slinger:   { name: 'Schleuderer', hp: 45, dmg: 10, range: 4.5, speed: 1.95, cd: 1.6, bld: 1, sight: 6, cost: { gold: 12 }, h: 42, ranged: 1, merc: 1, sling: 1 },
  horsearcher: { name: 'Berittener Bogenschütze', hp: 140, dmg: 9, range: 6.5, speed: 2.6, cd: 1.3, bld: 1, sight: 9, cost: { gold: 80 }, h: 62, ranged: 1, merc: 1, mounted: 1 },
  saracen:   { name: 'Arabischer Schwertkämpfer', hp: 200, dmg: 24, range: 1.25, speed: 1.3, cd: 1.15, bld: 12, sight: 6, cost: { gold: 80 }, h: 48, merc: 1, armor: 'medium' },
  firethrower: { name: 'Feuerwerfer', hp: 50, dmg: 12, range: 4, speed: 1.8, cd: 2.8, bld: 3, sight: 6, cost: { gold: 100 }, h: 44, merc: 1, firepot: 1 },
  ram:       { crew: 4, bt: 30, name: 'Rammbock', hp: 700, dmg: 0, range: 1.35, speed: .7, cd: 2.2, bld: 160, sight: 5, cost: { gold: 150 }, h: 50, ram: 1, w: 120 },
  catapult:  { crew: 2, bt: 25, shots: 20, name: 'Katapult', hp: 320, dmg: 35, range: 14, minRange: 3, speed: .85, cd: 6.5, bld: 110, sight: 14, cost: { gold: 150 }, h: 62, siege: 1, w: 112 },
  trebuchet: { crew: 3, bt: 40, shots: 20, name: 'Tribok', hp: 450, dmg: 55, range: 22, minRange: 7, speed: 0, cd: 9.5, bld: 240, sight: 22, cost: { gold: 150 }, h: 92, siege: 1, fixed: 1, w: 150 },
  siegetower: { crew: 4, bt: 45, name: 'Belagerungsturm', hp: 1400, dmg: 0, range: 1.45, speed: .55, cd: 3, bld: 0, sight: 5, cost: { gold: 150 }, h: 140, tower: 1, w: 136 },
  mantlet:   { crew: 1, bt: 8, name: 'Schutzschild', hp: 500, dmg: 0, range: 0, speed: 1.3, cd: 9, bld: 0, sight: 3, cost: { gold: 5 }, h: 50, shield: 1, w: 70 },
  engineer:  { name: 'Ingenieur', hp: 40, dmg: 2, range: 1.2, speed: 1.65, cd: 1.4, bld: 1, sight: 2, cost: { gold: 30 }, h: 43, eng: 1 },
  tunneler:  { name: 'Tunnelgräber', hp: 70, dmg: 7, range: 1.25, speed: 1.75, cd: 1.2, bld: 1, sight: 5, cost: { gold: 30 }, h: 44, tunnel: 1 },
  mangonel:  { crew: 1, name: 'Mangonel', hp: 300, dmg: 16, range: 10, minRange: 2, speed: 0, cd: 5, bld: 20, sight: 11, cost: { gold: 150 }, h: 46, siege: 1, fixed: 1, tw: 1, w: 58 },
  ballista:  { crew: 1, name: 'Ballista', hp: 300, dmg: 70, range: 16, minRange: 2, speed: 0, cd: 4, bld: 10, sight: 17, cost: { gold: 150 }, h: 46, siege: 1, fixed: 1, tw: 1, antiSiege: 1, w: 58 },
  ox:        { name: 'Ochse', hp: 80, dmg: 0, range: 0, speed: 1.35, cd: 9, bld: 0, sight: 0, h: 40, mounted: 1 },
  dog:       { name: 'Kampfhund', hp: 55, dmg: 10, range: 1.1, speed: 3.1, cd: .8, bld: 0, sight: 9, h: 22, dog: 1 },
};
const TOWER_ENG = ['mangonel', 'ballista'];
const UTYPES = Object.keys(U);
const AMMO = { stone: 'Stein', fire: 'Brandbombe', oil: 'Ölbombe', cow: 'Kuhkadaver' };
const ATK_DUR = 0.55, COMBAT_PACE = 0.5;
const RATIONS = [['Keine', -8, 0], ['Halbe', -4, 0.25], ['Normal', 0, 0.5], ['Extra', 4, 0.75], ['Doppelt', 8, 1]];
const TAXES = [['Große Almosen', 7, -1.0], ['Almosen', 5, -0.8], ['Kleine Almosen', 3, -0.6], ['Keine', 1, 0], ['Niedrig', -2, 0.6], ['Mittel', -4, 0.8], ['Hoch', -6, 1.0], ['Gemein', -8, 1.2], ['Wucher', -12, 1.4], ['Grausam', -16, 1.6], ['Grausamer als grausam', -24, 1.8]];
const TAX_NONE = 3;
const PRICES = { pitch: [20, 9], wood: [4, 2], stone: [7, 3], iron: [22, 11], apples: [6, 3], meat: [6, 3], cheese: [7, 3], horses: [80, 40], bread: [7, 3], wheat: [8, 4], flour: [12, 6], hops: [8, 4], ale: [16, 8], crossbows: [80, 40], pikes: [70, 35], maces: [80, 40], cows: [40, 15], bows: [55, 25], spears: [32, 15], swords: [95, 45], leather: [25, 12], armor: [58, 29] };

const CFG_DEF = [
  ['gold', 'Gold', 0, 50000, 250], ['wood', 'Holz', 0, 2000, 10], ['stone', 'Stein', 0, 2000, 10],
  ['iron', 'Eisen', 0, 500, 5], ['food', 'Nahrung', 0, 2000, 10], ['weapons', 'Waffen je Sorte', 0, 200, 1],
  ['peasants', 'Bauern', 4, 60, 1], ['troops', 'Starttruppen', 0, 40, 1], ['popularity', 'Beliebtheit', 50, 100, 1],
  ['peace', 'Friedenszeit (Min.)', 0, 60, 1], ['ecoGoal', 'Wirtschaftsziel (nur Wirtschaftssieg)', 5000, 500000, 5000], ['firstWave', 'Erster Angriff (Min.)', 1, 30, 0.5], ['waveEvery', 'Angriffsabstand (Min.)', 1, 10, 0.5],
  ['aiPower', 'Stärke des Emirs (×)', 0.25, 5, 0.25],
];
const PRESETS = {
  classic: { gold: 2000, wood: 150, stone: 80, iron: 0, food: 80, weapons: 0, peasants: 10, troops: 6, popularity: 65, firstWave: 6, waveEvery: 3, aiPower: 1, extreme: false },
  rich: { gold: 20000, wood: 800, stone: 500, iron: 100, food: 600, weapons: 20, peasants: 30, troops: 12, popularity: 80, firstWave: 10, waveEvery: 4, aiPower: 1, extreme: false },
  war: { gold: 8000, wood: 400, stone: 300, iron: 50, food: 300, weapons: 40, peasants: 40, troops: 20, popularity: 75, firstWave: 3, waveEvery: 2, aiPower: 2, extreme: false },
  extreme: { gold: 30000, wood: 1500, stone: 1500, iron: 300, food: 1000, weapons: 80, peasants: 60, troops: 30, popularity: 90, firstWave: 4, waveEvery: 2, aiPower: 3, extreme: true },
};
const START_MIX = ['archer', 'spearman', 'archer', 'spearman', 'maceman', 'arabarcher', 'crossbowman', 'desertwarrior', 'pikeman', 'swordsman', 'slinger', 'archer'];
const inPeace = () => !!(G && CFG.peace > 0 && G.t < CFG.peace * 60);
const pactOf = (a, b) => G && G.pacts && G.pacts.find(p => ((p.a === a && p.b === b) || (p.a === b && p.b === a)) && G.t < p.until);
const peaceBetween = (a, b) => inPeace() || !!pactOf(a, b);
const CFG = { ...PRESETS.classic, aiSmart: 3, aiCustom: false, aiP: null, peace: 0, mode: 'conquest', ecoGoal: 25000, ai: true, ally: 'coop', lords: ['kadar'], size: 160 };
const LORDS = {
  kadar: { r: [4, 2, 4, 5, 3], first: [6, 6], name: 'Emir Kadar', voice: 'emir', desc: 'Ausgewogen. Mittlere Steuern, gemischte Heere, gelegentliche Überfälle, später Katapulte, Türme und Leitern.', waves: 3 },
  malik: { r: [4, 5, 4, 3, 4], first: [6, 7], name: 'Wesir Malik', voice: 'malik', desc: 'Gierig und Belagerungsmeister. Hohe Steuern, viel Eisen, früh Katapulte, Rammböcke und Feuer. Greift den Reichsten an.', waves: 2 },
  tarik: { r: [2, 4, 3, 2, 2], first: [3, 4], name: 'Scheich Tarik', voice: 'tarik', desc: 'Volksfreund und Plünderer. Hält sein Volk mit Bier und Brot bei Laune, schickt ständig Plünderer auf deine Höfe. Greift den Schwächsten an.', waves: 2 },
  zahra: { r: [5, 2, 5, 5, 5], first: [8, 8], name: 'Fürstin Zahra', voice: 'zahra', desc: 'Sparsame Festungsherrin. Niedrige Steuern, volle Kornspeicher, schwer bewachte Burg mit Graben, seltene, riesige Angriffe.', waves: 2 },
  tilo: { r: [1, 2, 1, 1, 1], first: [3, 5], name: 'Tilo vom Bruch', voice: 'tilo', desc: 'Ängstlicher Vogt. Zieht früh mit kleinen Trupps aus billigen Lanzenträgern und Bogenschützen los, baut eng und billig – und verliert im langen Spiel den Anschluss.', waves: 2 },
  ragna: { r: [4, 4, 3, 3, 4], first: [5, 7], name: 'Ragna Eisenhof', voice: 'ragna', desc: 'Werkstattherrin. Streitkolben vorn, Armbrüste dahinter – wiederholte wuchtige Vorstöße aus einer kompakten, zähen Burg mit großen Ecktürmen.', waves: 2 },
  farid: { r: [2, 1, 2, 2, 2], first: [7, 10], name: 'Farid vom Brunnenhof', voice: 'farid', desc: 'Poetischer Gartenherr. Runde kleine Burg, eine kleine schwere Garde, kaum Belagerung. Teilt Nahrung mit Verbündeten.', waves: 2 },
  nahla: { r: [3, 5, 3, 3, 3], first: [3, 5], name: 'Nahla vom Kupfermarkt', voice: 'nahla', desc: 'Händlerin mit Feuer. Sehr früher Druck: berittene Schützen und Brandstifter, solange der Markt Geld bringt. Schmale Burg mit hohen Wachtürmen.', waves: 2 },
  samira: { r: [5, 3, 5, 5, 5], first: [6, 9], name: 'Samira von den Sieben Höfen', voice: 'samira', desc: 'Meisterin der Wirtschaft. Runde Doppelburg, vielseitiges arabisches Heer mit Katapulten – hält lange Druck und passt sich an.', waves: 2 },
  bero: { r: [4, 4, 3, 3, 4], first: [5, 7], name: 'Bero vom Roten Kai', voice: 'bero', desc: 'Draufgänger. Schwere Fußtruppen, ständig Rammböcke, Katapulte und Belagerungstürme. Die eigene Burg ist ihm weniger wichtig.', waves: 2 },
  alwin: { r: [3, 2, 3, 5, 4], first: [8, 12], name: 'Alwin vom Maßhof', voice: 'alwin', desc: 'Pedant. Symmetrische Burg mit vier Toren, große geordnete Verbände mit Rittern – kommt spät, aber vollzählig.', waves: 2 },
  jorin: { r: [2, 4, 2, 1, 2], first: [3, 5], name: 'Jorin vom Windhain', voice: 'jorin', desc: 'Ungeduldiger Reiter. Frühe Ritterüberfälle auf Eure Höfe, später nur billiges Fußvolk. Kleine Burg.', waves: 2 },
  vesta: { r: [4, 3, 4, 3, 3], first: [5, 8], name: 'Vesta vom Zolltor', voice: 'vesta', desc: 'Zöllnerin. Prunkvolles großes Tor, Streitkolben, Armbrüste und Meuchelmörder. Die Rückseite ihrer Burg ist schwach.', waves: 2 },
  sorin: { r: [4, 3, 4, 2, 3], first: [5, 8], name: 'Sorin vom Salzsee', voice: 'sorin', desc: 'Schweigsamer Inselherr. Burg ganz von Wasser umgeben, viele Schützen und vor allem Meuchelmörder, die über Mauern klettern.', waves: 2 },
  hilde: { r: [3, 3, 3, 2, 3], first: [4, 7], name: 'Hilde vom Grenzstein', voice: 'hilde', desc: 'Grenzhüterin. Ritter als bewegliche Reserve, kleine befestigte Burg. Schwächelt ohne Eisen – hilft Verbündeten zuverlässig.', waves: 2 },
  enno: { r: [3, 3, 2, 4, 3], first: [6, 9], name: 'Bruder Enno', voice: 'enno', desc: 'Abt. Sammelt lange und kommt mit Massen von Kampfmönchen, begleitet von Katapulten. Teilt Nahrung.', waves: 2 },
};
// ---------------------------------------------------------------- lord personalities (own values)
// rule:  taxes stay between taxMin..taxMax (index into TAXES); below popLow they go down, above popHigh up; below popCrit
//        the lord stops taxing (and pays alms if he can afford it). ration = normal ration index.
// econ:  one resource building per perX peasants up to max; farms are taken in the listed order; keep = stock kept before selling;
//        shop = weight for what the workshops make; build = the lord's own build order after the basics.
// def:   home guard (weighted unit list, base + grow per wave), soldiers per tower, start troops.
// raid:  small plundering parties between the big attacks (every = minutes, 0 = never).
// att:   attack waves (first/every/size multiply the scenario values), troop mix per stage, target choice.
// siege: [from wave, max] per engine; ladders [from wave, share of the wave]; ammo for catapults.
const PERSONA = {
  kadar: {
    trait: 'ausgewogen', wealth: 1, castle: {},
    rule: { taxMin: 4, taxMax: 6, popCrit: 42, popLow: 55, popHigh: 72, ration: 2 },
    econ: { farms: ['orchard', 'dairy', 'wheatfarm', 'orchard', 'hunter'], perFarm: 7, perWood: 7, perQuarry: 16, perIron: 18, max: { woodcutter: 6, quarry: 3, ironmine: 2, farm: 8 }, minFood: 60,
      keep: { wood: 140, stone: 140, iron: 40, food: 150, ale: 30, weapons: 12 }, shop: { bows: 1.2, spears: 1.2, swords: 1, armor: 1, leather: .8, maces: .8, crossbows: .8, pikes: .6 },
      build: [['fletcher', 1], ['poleturner', 1], ['blacksmith', 1], ['armourer', 1], ['tanner', 1], ['hovel', 5], ['poleturner', 2], ['fletcher', 2], ['hovel', 7], ['blacksmith', 2]] },
    def: { units: [['spearman', 2], ['archer', 2], ['swordsman', 1]], base: 5, grow: 1, towers: 2, towerUnits: [['archer', 3], ['crossbowman', 1]], start: [['archer', 3], ['spearman', 3], ['swordsman', 1]] },
    raid: { every: 5, from: 9, size: 3, grow: .5, max: 8, units: ['spearman', 'archer'] },
    att: { first: 1, every: 1, size: 1, target: 'nearest', stages: [['spearman', 'archer'], ['spearman', 'archer', 'spearman', 'swordsman'], ['swordsman', 'archer', 'knight', 'swordsman', 'crossbowman', 'maceman', 'templar']] },
    siege: { catapult: [4, 8], ram: [0, 0], siegetower: [4, 3], tunneler: [3, 8], ladders: [3, .2], ammo: ['stone', 'fire', 'oil', 'cow'] },
  },
  malik: {
    trait: 'gierig, Belagerer', wealth: 1.2, castle: {},
    rule: { taxMin: 5, taxMax: 7, popCrit: 40, popLow: 50, popHigh: 66, ration: 2 },
    econ: { farms: ['orchard', 'dairy', 'hunter', 'orchard'], perFarm: 8, perWood: 6, perQuarry: 12, perIron: 9, max: { woodcutter: 7, quarry: 3, ironmine: 4, farm: 7 }, minFood: 50,
      keep: { wood: 200, stone: 120, iron: 60, food: 120, ale: 20, weapons: 10 }, shop: { crossbows: 1.5, swords: 1.2, armor: 1.3, pikes: 1, spears: .7, bows: .6, leather: 1, maces: .7 },
      build: [['fletcher', 1], ['poleturner', 1], ['blacksmith', 1], ['armourer', 1], ['tanner', 1], ['hovel', 5], ['blacksmith', 2], ['armourer', 2], ['hovel', 7]] },
    def: { units: [['pikeman', 2], ['crossbowman', 2], ['swordsman', 1]], base: 4, grow: 1, towers: 2, towerUnits: [['crossbowman', 2], ['archer', 1]], start: [['crossbowman', 3], ['pikeman', 3]] },
    raid: { every: 0 },
    att: { first: 1.1, every: 1.2, size: .8, target: 'richest', stages: [['spearman', 'crossbowman'], ['swordsman', 'crossbowman', 'pikeman'], ['swordsman', 'crossbowman', 'maceman', 'pikeman', 'firethrower']] },
    siege: { catapult: [1, 8], ram: [2, 4], siegetower: [0, 0], tunneler: [3, 8], ladders: [0, 0], ammo: ['fire', 'oil', 'cow', 'fire'] },
  },
  tarik: {
    trait: 'Volksfreund, Plünderer', wealth: .8, castle: { style: 'camp', merc: 1 },
    rule: { taxMin: 4, taxMax: 7, popCrit: 45, popLow: 58, popHigh: 75, ration: 2 },
    econ: { farms: ['dairy', 'wheatfarm', 'hopfarm', 'orchard', 'hunter', 'wheatfarm'], perFarm: 6, perWood: 8, perQuarry: 20, perIron: 40, max: { woodcutter: 5, quarry: 2, ironmine: 1, farm: 9 }, minFood: 80,
      keep: { wood: 120, stone: 100, iron: 20, food: 200, ale: 60, weapons: 8 }, shop: { bows: 1.5, spears: 1, swords: .5, armor: .3, leather: 1, maces: .6, crossbows: .4, pikes: .3 },
      build: [['hovel', 5], ['inn', 1], ['hovel', 8], ['fletcher', 1], ['hovel', 10]] },
    def: { units: [['desertwarrior', 2], ['slinger', 1]], base: 3, grow: .7, towers: 1, towerUnits: [['arabarcher', 2], ['archer', 1]], start: [['arabarcher', 3], ['desertwarrior', 3]] },
    raid: { every: 1.6, from: 3, size: 3, grow: 1, max: 14, units: ['desertwarrior', 'firestarter', 'horsearcher', 'firestarter'] },
    att: { first: .6, every: .55, size: .6, target: 'weakest', raidWaves: true, stages: [['desertwarrior', 'firestarter', 'arabarcher'], ['horsearcher', 'firestarter', 'arabarcher', 'desertwarrior', 'slinger'], ['horsearcher', 'saracen', 'firestarter', 'assassin', 'firethrower', 'arabarcher']] },
    siege: { catapult: [0, 0], ram: [0, 0], siegetower: [0, 0], tunneler: [0, 0], ladders: [0, 0], ammo: ['fire'] },
  },
  zahra: {
    trait: 'sparsam, Festungsherrin', wealth: 1.3, castle: { style: 'fortress' },
    rule: { taxMin: 3, taxMax: 6, popCrit: 48, popLow: 60, popHigh: 85, ration: 3 },
    econ: { farms: ['wheatfarm', 'dairy', 'orchard', 'wheatfarm', 'orchard'], perFarm: 6, perWood: 7, perQuarry: 10, perIron: 12, max: { woodcutter: 6, quarry: 4, ironmine: 3, farm: 9 }, minFood: 120,
      keep: { wood: 160, stone: 250, iron: 50, food: 260, ale: 30, weapons: 14 }, pious: 1, shop: { pikes: 1.5, crossbows: 1.4, armor: 1.3, maces: 1, spears: .8, swords: .9, bows: .7, leather: 1 },
      build: [['poleturner', 1], ['fletcher', 1], ['armourer', 1], ['tanner', 1], ['armourer', 2], ['poleturner', 2], ['hovel', 6], ['fletcher', 2], ['hovel', 8]] },
    def: { units: [['pikeman', 2], ['crossbowman', 2], ['maceman', 1]], base: 8, grow: 1.5, towers: 4, towerUnits: [['crossbowman', 2], ['archer', 1]], start: [['crossbowman', 4], ['pikeman', 4], ['maceman', 2]] },
    raid: { every: 0 },
    att: { first: 1.3, every: 1.5, size: 1.7, target: 'nearest', stages: [['pikeman', 'crossbowman', 'spearman'], ['pikeman', 'crossbowman', 'maceman', 'swordsman'], ['pikeman', 'crossbowman', 'templar', 'swordsman', 'knight', 'archer']] },
    siege: { catapult: [4, 6], ram: [0, 0], siegetower: [4, 3], tunneler: [0, 0], ladders: [1, .2], ammo: ['stone', 'stone', 'fire', 'cow'] },
  },
};
function mkPersona(k, o) {   // ratings [strength, early, flex, economy, castle] → a full personality; o = the lord's own troops and habits
  const [S, F, X, W, Bq] = LORDS[k].r, f = LORDS[k].first, K = PERSONA.kadar;
  const p = {
    trait: o.trait, wealth: [.75, .9, 1, 1.15, 1.3][W - 1], castle: o.castle || {},
    rule: o.rule || { taxMin: 3 + (W > 3 ? 1 : 0), taxMax: 5 + (W > 2 ? 1 : 0), popCrit: 42, popLow: 55, popHigh: 72, ration: W >= 4 ? 3 : 2 },
    econ: { ...K.econ, farms: o.farms || K.econ.farms, perFarm: [8, 8, 7, 6, 6][W - 1], perWood: 7, perQuarry: [24, 18, 16, 13, 11][Bq - 1], perIron: o.iron || [40, 26, 18, 14, 11][W - 1],
      max: { woodcutter: 4 + W, quarry: 1 + Math.ceil(Bq / 2), ironmine: o.iron ? 3 : Math.max(1, W - 2), farm: 5 + W }, minFood: 40 + W * 25,
      keep: { wood: 100 + Bq * 25, stone: 80 + Bq * 40, iron: 20 + W * 10, food: 60 + W * 45, ale: 20, weapons: 6 + W * 2 }, pious: o.pious || 0, shop: o.shop || K.econ.shop, build: o.build || K.econ.build },
    def: { units: o.def, base: 2 + S, grow: .5 + S * .2, towers: 1 + Math.floor(Bq / 2), towerUnits: o.tower || [['archer', 2], ['crossbowman', 1]], start: o.start },
    raid: o.raid || { every: 0 },
    att: { first: (f[0] + f[1]) / 2 / 6, every: [1.25, 1.1, 1, .9, .8][F - 1], size: [.55, .72, .9, 1.15, 1.4][S - 1], target: o.target || 'nearest', stages: o.stages },
    siege: { catapult: [0, 0], ram: [0, 0], siegetower: [0, 0], tunneler: [0, 0], ladders: [0, 0], ammo: ['stone'], ...(o.siege || {}) },
    ally: o.ally ?? 1,
  };
  if (o.wealth) p.wealth = o.wealth;
  return p;
}
Object.assign(PERSONA, {
  tilo: mkPersona('tilo', { trait: 'ängstlich, früh und klein', castle: { style: 'small', annex: 1 }, farms: ['orchard', 'hunter', 'orchard'], ally: 0,
    def: [['spearman', 2], ['archer', 1]], start: [['spearman', 3], ['archer', 2]], shop: { spears: 2, bows: 1.5, leather: .3 }, build: [['poleturner', 1], ['fletcher', 1], ['hovel', 5], ['hovel', 7]],
    stages: [['spearman', 'spearman', 'archer'], ['spearman', 'archer', 'spearman'], ['spearman', 'archer', 'maceman', 'spearman']], siege: { ladders: [2, .25] } }),
  ragna: mkPersona('ragna', { trait: 'Werkstattherrin, Kolben und Bolzen', castle: { style: 'compact' }, farms: ['dairy', 'orchard', 'hunter', 'dairy'],
    def: [['maceman', 2], ['crossbowman', 2]], start: [['maceman', 3], ['crossbowman', 3]], shop: { maces: 2, crossbows: 1.8, leather: 1.6, armor: .6 }, build: [['tanner', 1], ['blacksmith', 1], ['fletcher', 1], ['tanner', 2], ['hovel', 6], ['blacksmith', 2], ['hovel', 8]],
    stages: [['maceman', 'crossbowman', 'maceman'], ['maceman', 'crossbowman', 'maceman', 'spearman'], ['maceman', 'crossbowman', 'swordsman', 'maceman', 'crossbowman']], siege: { catapult: [3, 4], ram: [3, 2], ammo: ['stone', 'fire'] } }),
  farid: mkPersona('farid', { trait: 'poetisch, Gartenherr', castle: { style: 'round' }, farms: ['orchard', 'dairy', 'wheatfarm', 'orchard'], ally: 1.8,
    def: [['saracen', 1], ['arabarcher', 2]], start: [['saracen', 2], ['arabarcher', 3]], shop: { swords: 1.2, bows: 1, armor: 1 },
    stages: [['saracen', 'arabarcher'], ['saracen', 'arabarcher', 'swordsman'], ['saracen', 'swordsman', 'knight', 'arabarcher']] }),
  nahla: mkPersona('nahla', { trait: 'Händlerin mit Feuer', castle: { style: 'tall' }, target: 'richest',
    def: [['arabarcher', 2], ['desertwarrior', 1]], start: [['arabarcher', 3], ['desertwarrior', 2]], tower: [['arabarcher', 2]],
    raid: { every: 2, from: 3, size: 3, grow: .6, max: 10, units: ['horsearcher', 'firestarter', 'firestarter'] },
    stages: [['horsearcher', 'firestarter', 'arabarcher'], ['horsearcher', 'firethrower', 'arabarcher', 'desertwarrior'], ['horsearcher', 'firethrower', 'saracen', 'arabarcher', 'horsearcher']], siege: { ammo: ['fire'] } }),
  samira: mkPersona('samira', { trait: 'Meisterin der Wirtschaft', castle: { style: 'round', big: 1, moatRing: 1 }, farms: ['wheatfarm', 'dairy', 'orchard', 'hopfarm', 'wheatfarm', 'orchard'], ally: 1.4,
    def: [['saracen', 2], ['arabarcher', 2], ['slinger', 1]], start: [['saracen', 3], ['arabarcher', 4]], tower: [['arabarcher', 2], ['crossbowman', 1]],
    raid: { every: 4, from: 8, size: 3, grow: .5, max: 8, units: ['horsearcher', 'desertwarrior'] },
    stages: [['desertwarrior', 'arabarcher', 'slinger'], ['saracen', 'horsearcher', 'arabarcher', 'desertwarrior'], ['saracen', 'horsearcher', 'firethrower', 'arabarcher', 'assassin', 'saracen']], siege: { catapult: [3, 6], tunneler: [3, 6], ladders: [2, .15], ammo: ['stone', 'fire', 'oil'] } }),
  bero: mkPersona('bero', { trait: 'Draufgänger, Belagerer', castle: { style: 'street' }, iron: 12,
    def: [['swordsman', 1], ['crossbowman', 1]], start: [['swordsman', 3], ['crossbowman', 2]], shop: { swords: 2, armor: 1.8, crossbows: 1, pikes: .8 }, build: [['blacksmith', 1], ['armourer', 1], ['fletcher', 1], ['hovel', 6], ['blacksmith', 2], ['armourer', 2], ['hovel', 8]],
    stages: [['spearman', 'swordsman', 'archer', 'swordsman'], ['swordsman', 'pikeman', 'crossbowman', 'swordsman'], ['swordsman', 'templar', 'knight', 'crossbowman', 'pikeman']], siege: { catapult: [2, 6], ram: [2, 3], siegetower: [3, 2], ammo: ['stone', 'stone', 'fire'] } }),
  alwin: mkPersona('alwin', { trait: 'Pedant, Ordnung und Ritter', castle: { style: 'symmetric' }, iron: 10,
    def: [['pikeman', 2], ['crossbowman', 2], ['knight', 1]], start: [['pikeman', 3], ['crossbowman', 3], ['knight', 1]], shop: { pikes: 1.5, crossbows: 1.5, swords: 1.3, armor: 1.5 },
    stages: [['spearman', 'archer', 'knight', 'spearman'], ['pikeman', 'crossbowman', 'knight', 'swordsman'], ['knight', 'templar', 'crossbowman', 'pikeman', 'swordsman', 'knight']], siege: { catapult: [4, 4], siegetower: [4, 2] } }),
  jorin: mkPersona('jorin', { trait: 'ungeduldiger Reiter', castle: { style: 'small', paddock: 1 }, farms: ['orchard', 'hunter', 'orchard'],
    def: [['spearman', 2], ['archer', 1]], start: [['knight', 2], ['spearman', 2]], shop: { spears: 2, bows: 1.2, swords: .6 },
    raid: { every: 2, from: 2.5, size: 2, grow: .3, max: 4, units: ['knight'] }, wealth: 1,
    stages: [['spearman', 'archer', 'spearman'], ['spearman', 'spearman', 'archer', 'maceman'], ['spearman', 'archer', 'maceman', 'pikeman']], siege: { ladders: [2, .2] } }),
  vesta: mkPersona('vesta', { trait: 'Zöllnerin, großes Tor', castle: { style: 'gate' }, target: 'richest',
    def: [['maceman', 2], ['crossbowman', 2]], start: [['maceman', 3], ['crossbowman', 3]], shop: { maces: 2, crossbows: 1.8, leather: 1.2 },
    stages: [['maceman', 'crossbowman', 'maceman'], ['maceman', 'crossbowman', 'assassin', 'maceman'], ['maceman', 'crossbowman', 'assassin', 'swordsman', 'crossbowman']], siege: { ram: [3, 2] } }),
  sorin: mkPersona('sorin', { trait: 'schweigsam, Meuchelmörder', castle: { style: 'square', moatRing: 1 }, target: 'nearest',
    def: [['archer', 2], ['arabarcher', 1], ['assassin', 1]], start: [['archer', 4], ['assassin', 2]], tower: [['archer', 2], ['arabarcher', 1]],
    stages: [['assassin', 'archer', 'arabarcher'], ['assassin', 'assassin', 'arabarcher', 'crossbowman'], ['assassin', 'assassin', 'crossbowman', 'saracen', 'assassin']] }),
  hilde: mkPersona('hilde', { trait: 'Grenzhüterin, Ritterreserve', castle: { style: 'small', wall: 'wall', border: 1 }, ally: 1.3,
    def: [['knight', 1], ['spearman', 2]], start: [['knight', 2], ['spearman', 3]], shop: { swords: 1.4, spears: 1.2, armor: 1.4 },
    raid: { every: 5, from: 8, size: 2, grow: .3, max: 4, units: ['knight'] },
    stages: [['spearman', 'knight', 'spearman'], ['knight', 'pikeman', 'archer', 'spearman'], ['knight', 'knight', 'swordsman', 'crossbowman', 'pikeman']] }),
  enno: mkPersona('enno', { trait: 'Abt, Massen von Mönchen', castle: { style: 'cloister' }, farms: ['wheatfarm', 'orchard', 'dairy', 'wheatfarm'], pious: 1, ally: 1.5,
    def: [['monk', 2], ['archer', 1]], start: [['monk', 4], ['archer', 2]], shop: { bows: 1, crossbows: 1, pikes: .5 }, build: [['fletcher', 1], ['hovel', 6], ['hovel', 8], ['fletcher', 2], ['hovel', 10]],
    stages: [['monk', 'monk', 'archer'], ['monk', 'monk', 'monk', 'crossbowman'], ['monk', 'monk', 'monk', 'templar', 'crossbowman']], siege: { catapult: [2, 5], tunneler: [4, 4], ammo: ['stone', 'stone', 'cow'] } }),
});
PERSONA.malik.castle = { ...PERSONA.malik.castle, style: 'star' };
PERSONA.kadar.ally = 1.3; PERSONA.tarik.ally = .8; PERSONA.zahra.ally = .7;
// The chosen strength (1–5) and the start conditions work through each lord's own character:
// a higher level sharpens what he is already good at (rushers come earlier, warlords bigger, stewards richer, builders better guarded).
const lordLevel = () => clamp(Math.round(CFG.aiSmart ?? 3), 1, 5);
const lordRich = () => clamp(Math.log2(Math.max(.25, (CFG.gold || 2000) / 2000)), -1, 4);   // classic start 0, rich ≈3.3
function scalePersona(k) {
  const p = JSON.parse(JSON.stringify(PERSONA[k])), [S, F, , W, Bq] = (LORDS[k] || LORDS.kadar).r, d = lordLevel() - 3, rich = lordRich();
  p.att.size *= 1 + d * (.06 + .03 * S);
  p.att.every *= 1 - d * (.03 + .015 * F);
  p.att.first *= 1 - d * (.03 + .02 * F);
  p.wealth *= 1 + d * (.03 + .02 * W);
  p.def.base = Math.max(1, p.def.base + Math.round(d * Bq / 3)); if (d >= 2 && Bq >= 4) p.def.towers++;
  if (p.raid.every) { p.raid.every *= 1 - d * .08; p.raid.max = Math.max(2, Math.round(p.raid.max * (1 + d * .12))); }
  for (const e of ['catapult', 'ram', 'siegetower', 'tunneler']) if (p.siege[e] && p.siege[e][1] > 0) { p.siege[e][0] = Math.max(0, p.siege[e][0] - Math.sign(d)); p.siege[e][1] = Math.max(1, p.siege[e][1] + d); }
  if (rich > .5) {   // a rich start goes where the lord's heart is
    if (F >= 4) { p.att.first *= 1 - .07 * rich; if (p.raid.every) p.raid.from = Math.max(1.5, p.raid.from * (1 - .1 * rich)); }
    if (Bq >= 4) { p.def.base += Math.round(rich * 1.5); p.def.towers++; }
    if (W >= 4) { p.econ.max.farm += Math.round(rich); p.econ.max.woodcutter++; p.econ.max.quarry++; }
    if (S >= 4) p.att.size *= 1 + .06 * rich;
  }
  return p;
}
const PSC = {};
const LORD_TAG = { kadar: 'gemischte Heere, später Belagerung', malik: 'Belagerungsmeister, jagt den Reichsten', tarik: 'Dauerplünderer, jagt den Schwächsten', zahra: 'Festung, seltene Riesenwellen',
  tilo: 'Feigling mit Lanzen, früh und schwach', ragna: 'Kolben und Bolzen', farid: 'Gärtner mit kleiner Garde', nahla: 'Reiter und Feuer, sehr früh',
  samira: 'Wirtschaftsmeisterin, langer Druck', bero: 'Rammbock-Draufgänger', alwin: 'Ritterheer, spät aber vollzählig', jorin: 'frühe Ritterüberfälle',
  vesta: 'Kolben, Bolzen und Meuchler', sorin: 'Inselherr mit Meuchelmördern', hilde: 'Ritterreserve, treue Verbündete', enno: 'Mönchsmassen mit Katapulten' };   // own epithets: the play style at a glance
const PS = tm => { const k = tm && tm.lk && PERSONA[tm.lk] ? tm.lk : 'kadar', key = k + '|' + lordLevel() + '|' + (CFG.gold || 0); return PSC[key] || (PSC[key] = scalePersona(k)); };
const wpick = list => { let tot = 0; for (const [, w] of list) tot += w; let r = Math.random() * tot; for (const [t, w] of list) if ((r -= w) <= 0) return t; return list[0][0]; };
const stageOf = (P, w) => P.att.stages[w < 2 ? 0 : w < 4 ? 1 : 2];
const LORD_LINES = {
  tilo_intro: "Tilo vom Bruch, Vogt am Bruchland. Ich … ich hatte mit einem ruhigeren Frühjahr gerechnet.",
  tilo_hit: "Halt, halt! Das ist mein Hof!",
  tilo_hurt: "Zurück! Alle zurück zu mir!",
  tilo_lose: "Ich wusste, dass es so kommt …",
  tilo_mock: "Na? Habt Ihr Euch erschreckt? Ich auch!",
  tilo_win: "Ha! Ich … ich hab gewonnen? Ich hab gewonnen!",
  tilo_wave1: "Los, Leute, schnell, bevor die da drüben fertig sind!",
  tilo_wave2: "Noch ein Trupp! Lauft einfach!",
  ragna_intro: "Ragna Eisenhof. Meine Werkstätten laufen Tag und Nacht. Eure auch?",
  ragna_hit: "Wer meine Mauern anfasst, bekommt meine Kolben zu spüren.",
  ragna_hurt: "Schließt die Reihen! Kolben nach vorn!",
  ragna_lose: "Der Hof … ist leer.",
  ragna_mock: "Zu weich. Alles an Euch ist zu weich.",
  ragna_win: "Gute Arbeit. Jetzt räumen wir auf.",
  ragna_wave1: "Der Hof ist voll. Jetzt machen wir Platz.",
  ragna_wave2: "Kolben vorn, Bolzen dahinter. Marsch!",
  farid_intro: "Ich bin Farid vom Brunnenhof. Setzt Euch, trinkt – bevor wir streiten.",
  farid_hit: "Ihr trübt mein Wasser. Das verzeihe ich nicht.",
  farid_hurt: "Garde! Zum Brunnen!",
  farid_lose: "Der Brunnen ist versiegt …",
  farid_mock: "Ein voller Brunnen macht noch keinen guten Sommer.",
  farid_win: "Die Gärten blühen wieder.",
  farid_wave1: "Meine Garde reitet. Möge es schnell vorbei sein.",
  farid_wave2: "Noch einmal, meine Freunde. Für den Hof.",
  nahla_intro: "Nahla vom Kupfermarkt. Ich handle schnell – und ich verbrenne, was nicht zahlt.",
  nahla_hit: "Ihr stört mein Geschäft!",
  nahla_hurt: "Reiter zurück! Schützt den Markt!",
  nahla_lose: "Der Markt … ist abgebrannt.",
  nahla_mock: "Der Markt schließt heute früher. Für Euch.",
  nahla_win: "Ausverkauft. Alles.",
  nahla_wave1: "Feuer und Pferde – los, solange die Kasse klingelt!",
  nahla_wave2: "Noch eine Fuhre. Brennt ihre Felder nieder!",
  samira_intro: "Samira von den Sieben Höfen. Ich habe Zeit – und sieben Speicher voll Geduld.",
  samira_hit: "Ein Hof fällt. Sechs bleiben.",
  samira_hurt: "Ordnung halten. Wir weichen nicht.",
  samira_lose: "Sieben Höfe … und keiner hat gereicht.",
  samira_mock: "Ihr kämpft gegen einen Hof. Ich habe sieben.",
  samira_win: "Wie geplant. Wie immer.",
  samira_wave1: "Wir können zwei Höfe verlieren. Den Handel halten wir offen.",
  samira_wave2: "Die nächste Welle steht bereit. Und die übernächste.",
  bero_intro: "Bero vom Roten Kai! Ich bin nicht zum Reden gekommen.",
  bero_hit: "Gut gezielt! Jetzt bin ich dran.",
  bero_hurt: "Nur ein Kratzer! Weiter!",
  bero_lose: "Verdammt … der Kai ist verloren.",
  bero_mock: "Ist das alles? Meine zweite Schicht lacht schon.",
  bero_win: "Ha! Das nenn ich einen Feierabend!",
  bero_wave1: "Die zweite Schicht steht schon am Tor!",
  bero_wave2: "Rammen, stürmen, nachrücken! Keine Pause!",
  alwin_intro: "Alwin vom Maßhof. Alles hat sein Maß – auch Eure Niederlage.",
  alwin_hit: "Das war nicht vorgesehen.",
  alwin_hurt: "Formation halten! Genau nach Plan!",
  alwin_lose: "Die Rechnung … ging nicht auf.",
  alwin_mock: "Eure Burg ist schief. Das sieht man von hier.",
  alwin_win: "Planmäßig erledigt.",
  alwin_wave1: "Die Liste ist vollständig. Öffnet die Tore.",
  alwin_wave2: "Ritter vorn, Schützen zweite Reihe. Exakt so.",
  jorin_intro: "Jorin vom Windhain! Ich bin schon unterwegs – fragt mich später.",
  jorin_hit: "He! Meine Pferde!",
  jorin_hurt: "Zurück in den Stall, schnell!",
  jorin_lose: "Zu früh … viel zu früh.",
  jorin_mock: "Ich bin zurück, bevor der Rat getagt hat.",
  jorin_win: "Schneller als der Wind!",
  jorin_wave1: "Aufsitzen! Wer zuletzt ankommt, zahlt!",
  jorin_wave2: "Alle Mann, zu Fuß jetzt! Hauptsache schnell!",
  vesta_intro: "Vesta vom Zolltor. Wer durch mein Tor will, zahlt.",
  vesta_hit: "Das kommt auf Eure Rechnung.",
  vesta_hurt: "Wachen ans Tor! Sofort!",
  vesta_lose: "Das Tor … steht offen.",
  vesta_mock: "Ich schreibe Euch die Lieferung an.",
  vesta_win: "Abgerechnet.",
  vesta_wave1: "Kolben und Bolzen – kassiert ein!",
  vesta_wave2: "Und die Schatten gehen voraus. Ihr seht sie nicht.",
  sorin_intro: "Sorin vom Salzsee. … Mehr müsst Ihr nicht wissen.",
  sorin_hit: "Ihr habt mich gefunden. Bemerkenswert.",
  sorin_hurt: "Ins Wasser. Verschwindet.",
  sorin_lose: "Der See … wird still.",
  sorin_mock: "Der See war heute Morgen ganz still.",
  sorin_win: "Niemand hat sie kommen sehen.",
  sorin_wave1: "Geht. Leise.",
  sorin_wave2: "Ich weiß, wo Ihr schlaft.",
  hilde_intro: "Hilde vom Grenzstein. Ich halte die Grenze – und meine Leute zusammen.",
  hilde_hit: "Nicht meine Leute!",
  hilde_hurt: "Reiter! Holt die Bauern rein!",
  hilde_lose: "Ich konnte sie nicht alle schützen …",
  hilde_mock: "Lasst die Leute nicht allein draußen. Ihr schon.",
  hilde_win: "Die Grenze hält.",
  hilde_wave1: "Reiter, aufsitzen! Wir reiten gemeinsam.",
  hilde_wave2: "Noch einmal über die Grenze. Bleibt zusammen!",
  enno_intro: "Ich bin Bruder Enno. Jeder bekommt seinen Platz am Tisch. Auch Ihr – am Ende.",
  enno_hit: "Ihr störet den Frieden des Hauses.",
  enno_hurt: "Brüder, zu mir! Betet und kämpft!",
  enno_lose: "Der Herr … hat anders entschieden.",
  enno_mock: "Jeder bekommt seinen Platz am Tisch.",
  enno_win: "Friede sei mit Euch. Endlich.",
  enno_wave1: "Brüder, wir gehen gemeinsam. Niemand bleibt zurück.",
  enno_wave2: "Mehr Brüder, mehr Segen. Vorwärts!",
  emir_hit: 'Ihr wagt es, meine Mauern anzugreifen? Das werdet Ihr bereuen!', emir_hunger: 'Euer Volk hungert, und Ihr baut Mauern? Lächerlich!', emir_hurt: 'Wachen! Zu mir! Schützt Euren Emir!', emir_intro: 'Ich bin Kadar, Emir von Qasr al-Nar. Diese Wüste gehört mir, Fremdling!', emir_lose: 'Nein … meine Burg … das kann nicht sein!', emir_mock: 'Ha! Ist das alles, was Ihr aufbieten könnt?', emir_wave1: 'Meine Krieger kommen! Lauft, solange Ihr noch könnt!', emir_wave2: 'Eure Mauern sind aus Sand gebaut. Sie werden fallen!', emir_wave3: 'Hört Ihr die Trommeln? Das ist Euer Ende!', emir_win: 'Die Wüste verschlingt jeden, der sich mir widersetzt.',
  malik_hit: 'Ihr wagt es, Hand an mein Werk zu legen?', malik_hurt: 'Schützt mich! Haltet sie fern!', malik_intro: 'Ich bin Wesir Malik. Eure Mauern werden unter meinen Steinen zerbrechen.', malik_lose: 'Meine Maschinen … sie schweigen …', malik_mock: 'Wie Sand zerrinnt Euer Heer.', malik_wave1: 'Meine Katapulte sind gespannt. Es gibt keinen Schutz vor mir!', malik_wave2: 'Brennt! Brennt alles nieder!', malik_win: 'Von Eurer Burg ist nur Schutt und Asche geblieben.',
  tarik_hit: 'Ihr seid schneller, als ich dachte.', tarik_hurt: 'Rückzug! Alle zu mir!', tarik_intro: 'Scheich Tarik grüßt Euch. Ihr werdet mich nicht kommen sehen.', tarik_lose: 'Der Wind hat sich gedreht …', tarik_mock: 'Zu langsam, zu schwerfällig!', tarik_wave1: 'Schnell wie der Wüstenwind! Greift an!', tarik_wave2: 'Plündert ihre Felder! Zündet ihre Speicher an!', tarik_win: 'Ich nehme, was ich will. Und ich will alles.',
  zahra_hit: 'Niemand rührt meine Mauern an!', zahra_hurt: 'Bogenschützen! Auf die Mauern!', zahra_intro: 'Ich bin Fürstin Zahra. Meine Mauern hat noch kein Eindringling überwunden.', zahra_lose: 'Meine Mauern … gefallen …', zahra_mock: 'War das etwa Euer bester Angriff?', zahra_wave1: 'Meine Armee marschiert. Ergebt Euch, solange Ihr noch könnt.', zahra_wave2: 'Leitern an die Mauern! Erstürmt ihre Burg!', zahra_win: 'So endet jeder, der mich herausfordert.',
};
const VOICE_LORD = { emir: 'kadar', malik: 'malik', tarik: 'tarik', zahra: 'zahra', tilo: 'tilo', ragna: 'ragna', farid: 'farid', nahla: 'nahla', samira: 'samira', bero: 'bero', alwin: 'alwin', jorin: 'jorin', vesta: 'vesta', sorin: 'sorin', hilde: 'hilde', enno: 'enno' };
const LORD_RX = new RegExp('^(' + Object.keys(VOICE_LORD).join('|') + ')_([a-z0-9]+)(?:@(.*))?$');
const LV_CLIPS = new Set(['kadar', 'malik', 'tarik', 'zahra', 'tilo', 'ragna', 'farid', 'nahla', 'samira', 'bero', 'alwin', 'jorin', 'vesta', 'sorin', 'hilde', 'enno']);   // lords with a speaking video (a missing clip falls back to the attack clip, then to the portrait)
const POR_VAR = line => /hurt|hit/.test(line) ? 'warning' : /lose/.test(line) ? 'defeat' : /win|mock/.test(line) ? 'victory' : /ally|gift|help/.test(line) ? 'alliance' : '';
const personaOf = t => t && (t.ai ? t.lk : t.per);
function showLordMsg(id) {   // a small framed portrait that speaks: video (lips) if there is one, otherwise the still with a gentle motion
  const m = LORD_RX.exec(id); if (!m) return;
  const el = $('#lordMsg'); if (!el) return;
  const lk = VOICE_LORD[m[1]], line = m[2], from = m[3], clip = /lose|hurt/.test(line) ? 'lose' : 'wave1';
  const pv = POR_VAR(line); el.innerHTML = `<div class="lm-face"><img src="assets/ui/por_${lk}${pv ? '_' + pv : ''}.jpg" alt="" onerror="if(!this.dataset.f){this.dataset.f=1;this.src='assets/ui/por_${lk}.jpg'}">${LV_CLIPS.has(lk) ? `<video src="assets/video/lv_${lk}_${clip}.mp4" muted playsinline loop autoplay></video>` : ''}</div><div class="lm-txt"><b>${from ? escH(from) + ' <small>als ' + LORDS[lk].name + '</small>' : LORDS[lk].name}</b><span>„${LORD_LINES[m[1] + '_' + m[2]] || ''}“</span></div>`;
  const v = el.querySelector('video'); if (v) { v.onerror = () => { if (clip !== 'wave1' && !v.dataset.f) { v.dataset.f = 1; v.src = `assets/video/lv_${lk}_wave1.mp4`; v.play && v.play().catch(() => { }); } else v.remove(); }; v.play && v.play().catch(() => { }); }
  el.classList.remove('hidden', 'out'); void el.offsetWidth; el.classList.add('in');
  clearTimeout(showLordMsg.t);
  showLordMsg.t = setTimeout(() => { el.classList.add('out'); setTimeout(() => el.classList.add('hidden'), 400); }, 6000);
}
function hideLordMsgSoon() { clearTimeout(showLordMsg.t); showLordMsg.t = setTimeout(() => { const el = $('#lordMsg'); if (el) { el.classList.add('out'); setTimeout(() => el.classList.add('hidden'), 400); } }, 900); }
function lordVoice(team, key) {
  const t = G.teams[team], L = t && LORDS[personaOf(t)]; if (!L) return null;
  if (key === 'wave') key = 'wave' + (1 + Math.floor(Math.random() * L.waves));
  if (key === 'hunger' && personaOf(t) !== 'kadar') return null;
  return L.voice + '_' + key + (t.ai ? '' : '@' + t.name);   // players speak with their chosen character, under their own name
}
function maxHumans() { return (MAPS[CFG.map] || MAPS.oase).slots.length; }

// ================================================================ images
const SPRITES = ['stable', 'wheatfarm', 'mill', 'bakery', 'hopfarm', 'brewery', 'inn', 'garden', 'stocks', 'mercpost', 'ram', 'keep', 'stockpile', 'granary', 'armory', 'hovel', 'woodcutter', 'quarry', 'ironmine', 'orchard', 'hunter', 'market', 'fletcher', 'poleturner', 'blacksmith', 'church', 'barracks', 'wall', 'stairs', 'tower', 'gate', 'palm', 'rock', 'ironrock', 'shrub', 'dairy', 'siege', 'well', 'oilpot', 'catapult', 'cow', 'tunguild', 'siegetent', 'trebuchet', 'siegetower', 'mantlet', 'tanner', 'armourer', 'wheatfarm_0', 'wheatfarm_1', 'wheatfarm_2', 'hopfarm_0', 'hopfarm_1', 'hopfarm_2', 'orchard_0', 'orchard_1', 'orchard_2', 'gazelle_dead', 'cliff1', 'cliff2', 'cliff3', 'cliff4', 'gate_open', 'biggate', 'biggate_open', 'drawbridge', 'lowwall', 'lookout', 'greattower', 'brazier', 'apothecary', 'church2', 'cathedral', 'oxtether', 'mangonel', 'ballista', 'pitchrig', 'kennel', 'outpost', 'wall_stone', 'wall_top', 'rubble', 'tower_dmg', 'gate_dmg', 'greattower_dmg', 'dog_walk', 'dog_attack', 'kennel_empty', 'biggate_dmg', 'ui/ping_flag', 'ui/noworker', 'ram_up', 'siegetower_up', 'mantlet_up', 'catapult_up', 'maypole', 'bearplace', 'stage', 'tilt', 'wood_planks', 'cage', 'cage_open', 'wardog_run', 'wardog_attack', 'bear_dance', 'juggler_juggle', 'child_run', 'jester_walk', 'jester_trick', 'tunnel_pit', 'tunnel_bump', 'tunnel_closed', ...['catapult', 'ram', 'siegetower', 'mantlet', 'trebuchet', 'ballista'].flatMap(t => [t + '_e', t + '_s', t + '_n']), 'trebuchet_up', 'ballista_up', 'mangonel_se', 'mangonel_e', 'mangonel_s', 'mangonel_n'];
const ENGINES = ['catapult', 'trebuchet', 'ram', 'siegetower', 'mantlet'];
const octOf = (sx, sy) => (Math.round(Math.atan2(sy, sx) / (Math.PI / 4)) + 8) % 8;   // screen direction in eight steps
const ENGINE_UP = u => !!IMG[u.type + '_up'];   // engines with a rear view: driving away from the viewer shows their back
const ANIMS = { engineer: ['walk_se', 'walk_ne', 'work_se'], tunneler: ['walk_se', 'walk_ne', 'work_se'], knight: ['walk_se', 'walk_ne', 'attack_se'], templar: ['walk_se', 'walk_ne', 'attack_se'], monk: ['walk_se', 'walk_ne', 'attack_se'], arabarcher: ['walk_se', 'walk_ne', 'attack_se'], slinger: ['walk_se', 'walk_ne', 'attack_se'], horsearcher: ['walk_se', 'walk_ne', 'attack_se'], saracen: ['walk_se', 'walk_ne', 'attack_se'], firethrower: ['walk_se', 'walk_ne', 'attack_se'], crossbowman: ['walk_se', 'walk_ne', 'attack_se', 'reload_se'], pikeman: ['walk_se', 'walk_ne', 'attack_se'], maceman: ['walk_se', 'walk_ne', 'attack_se'], desertwarrior: ['walk_se', 'walk_ne', 'attack_se'], firestarter: ['walk_se', 'walk_ne', 'attack_se'], assassin: ['walk_se', 'walk_ne', 'attack_se'], ladderman: ['walk_se', 'walk_ne'], peasant: ['walk_se', 'walk_ne', 'work_se'], archer: ['walk_se', 'walk_ne', 'attack_se'], spearman: ['walk_se', 'walk_ne', 'attack_se'], swordsman: ['walk_se', 'walk_ne', 'attack_se'], lord: ['walk_se', 'walk_ne', 'attack_se'] };
const IMG = {}, SHEET = {}, FLATSRC = {};
function flatIcon(kind) {
  const c = document.createElement('canvas'); c.width = 96; c.height = 64; const g = c.getContext('2d');
  const dia = (s, fill, stroke) => { g.beginPath(); g.moveTo(48, 32 - 22 * s); g.lineTo(48 + 44 * s, 32); g.lineTo(48, 32 + 22 * s); g.lineTo(48 - 44 * s, 32); g.closePath(); g.fillStyle = fill; g.fill(); if (stroke) { g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); } };
  dia(1, '#d9b679', '#8a6a44');
  if (kind === 'moat') { dia(.8, '#2e8e9c', '#1d5c66'); g.strokeStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.moveTo(32, 32); g.quadraticCurveTo(48, 26, 64, 32); g.stroke(); }
  if (kind === 'pitch') dia(.8, '#16120e', '#000');
  if (kind === 'pit') { dia(.7, '#5a3a1c', '#2a1608'); g.strokeStyle = '#d8c9a8'; g.lineWidth = 2; for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(48 + i * 9, 36); g.lineTo(48 + i * 9 + 2, 24); g.stroke(); } }
  return c.toDataURL();
}
const imgSrc = t => FLATSRC[t] || `assets/${({ bearpit: 'bearplace', kennel: 'cage' })[t] || t}.png`;
let imagesLoaded = false;
const LOADP = { done: 0, total: 0 };   // loading progress of the pictures, shown on the start button
function loadImg(src) { LOADP.total++; return new Promise(res => { const im = new Image(); let fin = false; const end = v => { if (fin) return; fin = true; LOADP.done++; res(v); }; im.onload = () => end(im); im.onerror = () => end(null); setTimeout(() => end(null), 30000); im.src = src; }); }   // a stuck file cannot block the start for ever
let imgP = null;
function loadImages() { return imgP || (imgP = loadImages0()); }   // one shared load, also when the start page already began it
async function loadImages0() {
  if (imagesLoaded) return;
  const jobs = [];
  for (const n of SPRITES) jobs.push(loadImg('assets/' + n + '.png').then(im => { if (im) IMG[n] = im; }));
  jobs.push(loadImg('assets/fire_sheet.png').then(im => { if (im) IMG.fire_sheet = im; }));
  for (const n of ['cow_walk', 'cow_graze']) jobs.push(loadImg('assets/units/' + n + '.png').then(im => { if (im) IMG[n] = im; }));
  for (const n of ['ox', 'ox_walk_se', 'ox_empty', 'ox_empty_walk']) jobs.push(loadImg('assets/units/' + n + '.png').then(im => { if (im) IMG[n] = im; }));
  for (const n of ['gazelle_walk', 'gazelle_graze']) jobs.push(loadImg('assets/units/' + n + '.png').then(im => { if (im) IMG[n] = im; }));
  for (const t in B) if (B[t].flat) FLATSRC[t] = flatIcon(B[t].flat);
  for (const n of ['sand', 'grass']) jobs.push(loadImg('assets/' + n + '.jpg').then(im => { if (im) IMG[n] = im; }));
  jobs.push(loadImg('assets/rock.jpg').then(im => { if (im) IMG.rocktex = im; }));
  for (const r of RES) jobs.push(loadImg('assets/goods/' + r + '.png').then(im => { if (im) IMG['good_' + r] = im; }));
  for (const r in STACK) jobs.push(loadImg('assets/goods/it_' + r + '.png').then(im => { if (im) IMG['it_' + r] = im; }));
  for (const r of RES) jobs.push(loadImg(icon(r)).then(im => { if (im) IMG['icon_' + r] = im; }));
  for (const t in ANIMS) {
    SHEET[t] = {};
    for (const a of ANIMS[t]) {
      SHEET[t][a] = [];
      for (let team = 0; team <= AI_TEAM; team++) {
        if (t === 'peasant' && team > 0) continue;
        const suf = t === 'peasant' ? '' : TEAMC[team].suf;
        jobs.push(loadImg(`assets/units/${t}_${a}${suf}.png`).then(im => { if (im) SHEET[t][a][team] = im; }));
      }
    }
  }
  await Promise.all(jobs);
  for (const a in SHEET.peasant) for (let k = 1; k <= AI_TEAM; k++) SHEET.peasant[a][k] = SHEET.peasant[a][0];
  imagesLoaded = true;
}

// ================================================================ audio
const AUD = { vol: { music: .45, amb: .35, voice: .9, sfx: .6 }, music: null, musicKind: null, amb: null, amb2: null, voiceQ: [], voicePlaying: null, cd: {}, started: false };
function audioStart() {
  if (!AUD.started) {
    AUD.started = true;
    AUD.amb = new Audio('assets/audio/shisha.mp3'); AUD.amb.loop = true; AUD.amb.volume = AUD.vol.amb;
    AUD.amb2 = new Audio('assets/audio/ambience.mp3'); AUD.amb2.loop = true; AUD.amb2.volume = AUD.vol.amb * .7;
    setMusic('peace');
  }
  for (const a of [AUD.amb, AUD.amb2, AUD.music]) if (a && a.paused) a.play().catch(() => { });
}
function setMusic(kind) {
  if (!AUD.started || AUD.musicKind === kind) return;
  AUD.musicKind = kind;
  const old = AUD.music, nu = new Audio(`assets/audio/music_${kind}.mp3`);
  nu.loop = true; nu.volume = 0; nu.play().catch(() => { });
  AUD.music = nu;
  let t = 0; const iv = setInterval(() => { t += .05; nu.volume = Math.min(AUD.vol.music, t * AUD.vol.music); if (old) old.volume = Math.max(0, AUD.vol.music * (1 - t)); if (t >= 1) { clearInterval(iv); if (old) old.pause(); } }, 60);
}
function applyVolumes() {
  if (AUD.music) AUD.music.volume = AUD.vol.music;
  if (AUD.amb) AUD.amb.volume = AUD.vol.amb;
  if (AUD.amb2) AUD.amb2.volume = AUD.vol.amb * .7;
}
function say(id, cd = 0) {
  if (!id || !AUD.started) return;
  const now = performance.now() / 1000;
  if (cd && AUD.cd[id] && now - AUD.cd[id] < cd) return;
  AUD.cd[id] = now;
  if (id.startsWith('sol_')) { if (!AUD.voicePlaying) playVoice(id); return; }
  if (AUD.voiceQ.length < 3) AUD.voiceQ.push({ id, t: now });
  pumpVoice();
}
function playVoice(id) {
  const file = String(id).split('@')[0];
  if (LORD_LINES[file]) showLordMsg(id);
  const a = new Audio(`assets/audio/${file}.mp3`); a.volume = AUD.vol.voice;
  AUD.voicePlaying = a;
  if (AUD.music) AUD.music.volume = AUD.vol.music * .45;
  const done = () => { if (AUD.voicePlaying !== a) return; AUD.voicePlaying = null; if (LORD_LINES[file]) hideLordMsgSoon(); if (AUD.music) AUD.music.volume = AUD.vol.music; pumpVoice(); };
  a.onended = done; a.onerror = done; a.play().catch(done);
}
function pumpVoice() {
  while (!AUD.voicePlaying && AUD.voiceQ.length) {
    const q = AUD.voiceQ.shift(), id = q.id || q;
    if (q.t && performance.now() / 1000 - q.t > 9 && /^adv_full/.test(id)) continue;   // too late to matter
    if (!voiceStillTrue(id)) continue;
    playVoice(id);
  }
}
let sfxCount = 0;
function sfx(name, x, y, vol = 1) {
  if (!AUD.started || sfxCount > 6) return;
  if (name[0] === '@') { let v = AUD.vol.sfx * vol; if (x != null) { const p = toScreen(x, y); if (p.x < -80 || p.x > W + 80 || p.y < -80 || p.y > H + 80) return; v *= clamp(cam.z, .5, 1.2); } const L = TSND[name.slice(1)]; if (L && L.length) { const f = L[Math.random() * L.length | 0]; return sfx(f, x, y, vol * (TGAIN[f] || 1)); } return procSnd(name.slice(1), v); }   // tunnel sounds: recorded ones if present, else made on the spot; hidden movement stays silent
  let v = AUD.vol.sfx * vol;
  if (x != null) { const p = toScreen(x, y); const off = Math.max(0, Math.hypot(p.x - W / 2, p.y - H / 2) - Math.max(W, H) * .4); v *= Math.max(0, 1 - off / 600) * clamp(cam.z, .5, 1.2); }
  if (v < .03) return;
  if (actx && actx.state === 'running' && typeof fetch === 'function') {
    const b = SFXB[name];
    if (b) {
      if (sfxCount > 10) return;
      try {
        const src = actx.createBufferSource(), g = actx.createGain(), t = actx.currentTime;
        src.buffer = b; src.playbackRate.value = .94 + Math.random() * .12; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(clamp(v, 0, 6), t + .006);
        src.connect(g).connect(sfxOut()); sfxCount++; src.onended = () => sfxCount--; src.start(t); return;
      } catch (e) { }
    } else if (!SFXL[name]) { SFXL[name] = 1; fetch(`assets/audio/${name}.mp3`).then(r => r.arrayBuffer()).then(x => actx.decodeAudioData(x)).then(buf => { SFXB[name] = buf; }).catch(() => { }); }
  }
  const a = new Audio(`assets/audio/${name}.mp3`); a.volume = clamp(v, 0, 1); sfxCount++;
  let done = false; const fin = () => { if (!done) { done = true; sfxCount--; } };
  a.onended = a.onerror = fin; a.play().catch(fin);
}
let actx = null, sfxBus = null;
const TSND = { scrape: ['tun_scrape'], drop: ['tun_drop'], descend: ['tun_descend'], under: ['tun_under'], shift: ['tun_shift'], close: ['tun_close'], crack: ['tun_crack'], debris: ['tun_debris'] };   // tunnel sounds (Higgsfield recordings)
const TGAIN = { tun_scrape: 5, tun_drop: 2.2, tun_descend: 10, tun_under: 3, tun_shift: 6, tun_close: .8, tun_crack: 2.5, tun_debris: 4.5 };   // evens out the recording levels
const SFXB = {}, SFXL = {};
function sfxOut() {   // one soft limiter in front of the speakers
  if (!sfxBus) { const c = actx.createDynamicsCompressor(); c.threshold.value = -12; c.knee.value = 10; c.ratio.value = 12; c.attack.value = .003; c.release.value = .25; c.connect(actx.destination); sfxBus = c; }
  return sfxBus;
}
// ---- UI sounds: real wooden clicks, coins, parchment – decoded once for instant, latency-free playback
const UI_SND = ['ui_click', 'ui_select', 'ui_coins', 'ui_page', 'ui_error', 'ui_place', 'ui_tac_heal', 'ui_tac_gold', 'ui_tac_spears', 'ui_tac_eng', 'ui_tac_maces', 'ui_tac_knights', 'ui_tac_volley', 'ui_tac_rocks'], UIS = {};
let uiLoaded = false, uiLast = 0;
function uiLoad() {
  if (uiLoaded || typeof fetch !== 'function') return; uiLoaded = true;
  try { actx = actx || new AudioContext(); } catch (e) { return; }
  for (const n of UI_SND) fetch('assets/audio/' + n + '.mp3').then(r => r.arrayBuffer()).then(b => actx.decodeAudioData(b)).then(buf => { UIS[n] = buf; }).catch(() => { });
}
function uiSnd(n, rate = 1, vol = 1) {
  try {
    uiLoad(); const b = UIS[n]; if (!b || !actx) return false;
    if (actx.state === 'suspended') actx.resume();
    const src = actx.createBufferSource(), g = actx.createGain();
    src.buffer = b; src.playbackRate.value = rate * (.95 + Math.random() * .1); g.gain.value = .75 * vol * AUD.vol.sfx / .6;
    src.connect(g).connect(sfxOut()); src.start(); uiLast = performance.now(); return true;
  } catch (e) { return false; }
}
if (typeof document !== 'undefined' && document.addEventListener) {
  const pick = el => { const oc = (el.getAttribute && el.getAttribute('onclick')) || ''; return el.dataset && el.dataset.snd ? el.dataset.snd : /tradeUI|recruitUI/.test(oc) ? 'ui_coins' : /openHall/.test(oc) ? 'ui_page' : (el.classList && (el.classList.contains('cat') || el.classList.contains('tool') || el.classList.contains('mapcard'))) ? 'ui_select' : 'ui_click'; };
  document.addEventListener('pointerdown', e => {
    uiLoad();
    const el = e.target && e.target.closest && e.target.closest('button, .bb, .cat, .tool, .uchip, .mapcard, .slot i.col, select');
    if (!el) return;
    if (el.disabled || el.classList.contains('no')) { uiSnd('ui_error', 1, .8); return; }
    uiSnd(pick(el));
  }, true);
}
function click(f = 520) {
  if (performance.now() - uiLast < 120) return;          // the pointer handler already played a sound for this click
  if (uiSnd('ui_click', clamp(f / 520, .75, 1.3), .8)) return;
  try {
    actx = actx || new AudioContext();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = f; o.type = 'triangle'; g.gain.setValueAtTime(.04 * AUD.vol.sfx / .6, actx.currentTime); g.gain.exponentialRampToValueAtTime(.0001, actx.currentTime + .09);
    o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .1);
  } catch (e) { }
}

// ================================================================ state
let G = null;
const NET = { mode: 'single', peer: null, conns: [], host: null, code: '', players: [], me: 0, hostIdx: 0, events: [], snapT: 0, bSnapT: 0, sid: Math.random().toString(36).slice(2, 7) };
let ME = 0;
const cv = $('#view'), MAINCTX = cv.getContext('2d'); let ctx = MAINCTX;   // ctx is pointed elsewhere only while a small picture is prepared (wall cache)
const mini = $('#mini'), mctx = mini.getContext('2d');
let W = 0, H = 0, DPR = 1;
const cam = { x: 0, y: 0, z: 1 };
let terrainCanvas = null;
let nextId = 1;
let PANEL_H = 208; const TOP_H = 40;
const US = 0.66;   // people are small next to walls, towers and houses, as in the classic
let FLK = 0, flkLast = 0;   // 0 = normal, 1 = flat ground plans (render only, never touches the simulation)
function flatStep() { const now = performance.now(), dt = Math.min(.1, (now - flkLast) / 1000 || 0); flkLast = now; const tgt = G && (G.flat || input.keys.v) ? 1 : 0; FLK += (tgt - FLK) * Math.min(1, dt * 11); if (Math.abs(tgt - FLK) < .004) FLK = tgt; }
const FL = () => 1 - .88 * FLK;   // height factor for units standing on walls
const OPT = { edge: false, wheelPan: false, scroll: 1, zoom: 1, eco: false, perf: false, tele: true };
try { Object.assign(OPT, JSON.parse(localStorage.getItem('kf_opt') || '{}')); } catch (e) { }
const saveOpt = () => { try { localStorage.setItem('kf_opt', JSON.stringify(OPT)); } catch (e) { } };
// ---- graphics settings: only how things are drawn, never the simulation
const GFX_PRESETS = {
  eco: { res: .75, auto: false, fps: 30, smooth: 'low', fx: 0, ground: 0, shadows: false, amb: false, vig: false },
  low: { res: .75, auto: true, fps: 60, smooth: 'low', fx: 0, ground: 0, shadows: true, amb: false, vig: false },
  medium: { res: 1, auto: true, fps: 60, smooth: 'medium', fx: 1, ground: 1, shadows: true, amb: true, vig: true },
  high: { res: 1.5, auto: true, fps: 60, smooth: 'medium', fx: 2, ground: 1, shadows: true, amb: true, vig: true },
  ultra: { res: 2, auto: false, fps: 0, smooth: 'medium', fx: 2, ground: 1, shadows: true, amb: true, vig: true },
};
const GFX_KEYS = ['res', 'auto', 'fps', 'smooth', 'fx', 'ground', 'shadows', 'amb', 'vig'];
if (!OPT.gfx || typeof OPT.gfx !== 'object') OPT.gfx = { preset: OPT.eco ? 'eco' : 'high' };   // older settings: the power-saving switch becomes the "eco" preset
{ const base = GFX_PRESETS[OPT.gfx.preset] || GFX_PRESETS.high; for (const k of GFX_KEYS) if (OPT.gfx[k] === undefined) OPT.gfx[k] = base[k]; }
delete OPT.eco;
if (OPT.gfx.engine !== 'webgl') OPT.gfx.engine = 'canvas';   // drawing path: the normal canvas, or WebGL (test)
const GFX = OPT.gfx;
function gfxPreset(p) { const P = GFX_PRESETS[p]; if (P) Object.assign(GFX, P, { preset: p }); }
const DYNR = { s: 1, t: 0, lock: 0, bad: {}, fr: new Float32Array(160), cpu: new Float32Array(160), n: 0, tmp: new Float32Array(160) };   // automatic resolution step
let SELSET = null; const isSel = u => SELSET ? SELSET.has(u) : G.selUnits.includes(u);

function T(t = ME) { return G && G.teams[t]; }
function hostile(a, b) { if (a === b) return false; const A = G.teams[a], Bt = G.teams[b]; return !A || !Bt || A.alliance !== Bt.alliance; }
function colIdx(t) { const tm = G && G.teams[t]; return tm && tm.color != null ? tm.color : AI_TEAM; }
function myTeamCol(t) { return TEAMC[colIdx(t)].col; }

function newTeam(id, human, slot, name) {
  const c = CFG;
  return {
    id, human, ai: !human, slot, name, alive: true, alliance: !human ? (CFG.ally === 'coop' ? 'ai' : 'ai' + id) : (CFG.ally === 'coop' ? 'humans' : 'p' + id),
    stats: { recruited: 0, lost: 0, kills: 0, built: 0, blost: 0 }, charge: 0,
    res: { gold: c.gold, wood: c.wood, stone: c.stone, iron: c.iron, apples: Math.round(c.food * .6), meat: Math.round(c.food * .25), cheese: Math.round(c.food * .15), cows: 0, bread: 0, wheat: 0, flour: 0, hops: 0, ale: 0, horses: Math.round(c.weapons / 4), bows: c.weapons, crossbows: c.weapons, spears: c.weapons, pikes: c.weapons, swords: c.weapons, maces: c.weapons, leather: c.weapons, armor: c.weapons, pitch: Math.round(c.iron / 5) },
    pop: c.popularity, ration: 2, tax: TAX_NONE, monthT: MONTH, month: 1, immT: 3, leaveT: 6, campfire: null, keep: null, lord: null, rally: null, flags: [], rass: [], cd: {},
  };
}
function stashStartGoods(tm) {
  tm.incoming = {};
  for (const r of RES) if (r !== 'gold' && STORE_OF[r] && tm.res[r] > 0) { tm.incoming[r] = tm.res[r]; tm.res[r] = 0; }
}
function newGame(players) {
  B.stockpile.walk = 1; setMapSize(CFG.size || 160);
  G = {
    t: 0, speed: 1, over: false, bver: 0, tver: 0,
    T: new Uint8Array(NN), H: null, occ: new Array(NN).fill(null),
    buildings: [], units: [], trees: [], oxen: [], wear: new Float32Array(NN), proj: [], fx: [], fires: [], clouds: [], ladders: [], delayed: [], tunnels: [],
    teams: [], selUnits: [], selB: null, build: null, tab: 0, groups: {},
  };
  ensureSlots();
  let j = 0; CFG.lords = [];
  for (const o of CFG.slots) {
    if (o.k === 'human' && players[o.p]) { const t = newTeam(o.p, true, o.slot, players[o.p].name); t.color = o.col; t.alliance = 'T' + o.team; t.per = Object.keys(LORDS)[o.p % 4]; G.teams[o.p] = t; }
    else if (o.k === 'ai') {
      const id = AI_TEAM + j, L = LORDS[o.lk] || LORDS.kadar, t = newTeam(id, false, o.slot, L.name);
      t.lk = LORDS[o.lk] ? o.lk : 'kadar'; t.color = o.col; t.alliance = 'T' + o.team;
      const P = PS(t); t.tax = Math.round((P.rule.taxMin + P.rule.taxMax) / 2); t.ration = P.rule.ration; t.res.gold = Math.round(CFG.gold * P.wealth);
      t.aiS = { waveT: CFG.firstWave * 60 * P.att.first + j * 25, wave: 0, guardT: 20, towerT: 15, rebuildT: 6, econT: 6, fail: {}, taunted: {} };
      G.teams[id] = t; CFG.lords.push(t.lk); j++;
    }
  }
  CFG.ai = j > 0;
  genMap();
  resetTerrain();
}

// ================================================================ map generation
function inb(x, y) { return x >= 0 && y >= 0 && x < N && y < N; }
function blob(cx, cy, r, type, cond) {
  const Tt = MT || G.T;
  for (let y = Math.floor(cy - r - 2); y <= cy + r + 2; y++) for (let x = Math.floor(cx - r - 2); x <= cx + r + 2; x++) {
    if (!inb(x, y)) continue;
    const a = Math.atan2(y - cy, x - cx);
    const rr = r * (1 + 0.22 * Math.sin(a * 3 + cx) + 0.12 * Math.sin(a * 5 + cy));
    if (dist(x, y, cx, cy) <= rr && (!cond || cond(Tt[y * N + x]))) Tt[y * N + x] = type;
  }
}
function slotCenter(s) { const [kx, ky] = SLOT_KEEP[s]; return { x: kx + 2, y: ky + 2 }; }
function slotDir(s) { const k = slotCenter(s), dx = N / 2 - k.x, dy = N / 2 - k.y, l = Math.hypot(dx, dy); const d = { x: dx / l, y: dy / l }; return { k, d, p: { x: -d.y, y: d.x } }; }
let MT = null;
function genTerrain(mapId, seed) {
  if (mapId === 'custom' && isCustom()) return customTerrain(CFG.custom);
  const M = MAPS[mapId] || MAPS.oase, act = M.slots, R = seeded((seed | 0) * 7919 + 13), oldR = Math.random;
  const Tt = new Uint8Array(NN), Hh = new Float32Array(NH * NH), rk = new Float32Array(NN), pl = new Float32Array(NN), trees = [];
  MT = Tt; Math.random = R;
  try {
    const F = N / 128, C = { x: N / 2, y: N / 2 }, sc = N / 80, ox = R() * 900, oy = R() * 900, nz = (x, y, f) => vnoise(x / f + ox, y / f + oy);
    const nearBase = (x, y, r) => act.some(s => { const k = slotCenter(s); return dist(x, y, k.x, k.y) < r; });
    const ridge = (ax, ay, bx, by, r, hg) => { const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const t = clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1), d = dist(x, y, ax + dx * t, ay + dy * t), rr = r * (.7 + nz(x, y, 4) * .6); if (d < rr) rk[y * N + x] = Math.max(rk[y * N + x], hg * (1 - (d / rr) ** 1.6)); } };
    const pass = (cx, cy, r) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const d = dist(x, y, cx, cy); if (d < r) rk[y * N + x] *= (d / r) ** 3 * .5; } };
    const river = (pts, w) => { for (let i = 0; i < pts.length - 1; i++) { const [ax, ay] = pts[i], [bx, by] = pts[i + 1], n = Math.ceil(dist(ax, ay, bx, by) * 2); for (let k = 0; k <= n; k++) { const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n; blob(x, y, w + 3.2, GRASS, v => v !== WATER); } }
      for (let i = 0; i < pts.length - 1; i++) { const [ax, ay] = pts[i], [bx, by] = pts[i + 1], n = Math.ceil(dist(ax, ay, bx, by) * 2); for (let k = 0; k <= n; k++) blob(ax + (bx - ax) * k / n, ay + (by - ay) * k / n, w, WATER); } };
    const oases = (n, avoid) => { for (let i = 0, c = 0; i < 500 && c < n; i++) { const x = rnd(6, N - 6), y = rnd(6, N - 6); if (nearBase(x, y, avoid) || rk[Math.floor(y) * N + Math.floor(x)] > .3) continue; c++; blob(x, y, rnd(3, 5.5), GRASS); if (Math.random() < .7) blob(x, y, rnd(1, 2), WATER); } };
    let dune = .55, resMul = 1;
    if (mapId === 'oase') {
      blob(C.x, C.y, 9, GRASS); blob(C.x, C.y, 3, WATER);
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + .4, r = 22 * sc * (i % 2 ? 1 : .8); const x = C.x + Math.cos(a) * r, y = C.y + Math.sin(a) * r; blob(x, y, 4.5, GRASS); blob(x, y, 1.6, WATER); }
      oases(14, 20);
      for (let i = 0; i < 5; i++) { const a = i / 5 * 6.283 + .9; ridge(C.x + Math.cos(a) * 40 * F, C.y + Math.sin(a) * 40 * F, C.x + Math.cos(a) * 46 * F, C.y + Math.sin(a) * 46 * F, 3.5, 2.2); }
    } else if (mapId === 'strom') {
      const ph = R() * 6, ry = x => N / 2 + Math.sin(x / 17 + ph) * 7 + Math.sin(x / 7 + ph * 2) * 2, pts = [];
      for (let x = -4; x <= N + 4; x += 4) pts.push([x, ry(x)]);
      river(pts, 2.6);
      for (const fx of [30, 64, 98].map(v => Math.round(v * F))) for (let y = -6; y <= 6; y++) for (let x = -2; x <= 2; x++) { const X = fx + x, Y = Math.round(ry(fx)) + y; if (inb(X, Y) && Tt[Y * N + X] === WATER) Tt[Y * N + X] = SAND; }
      oases(8, 20); dune = .45;
    } else if (mapId === 'pass') {
      ridge(64 * F, -6, 64 * F, N + 6, 8, 4.2); pass(64 * F, 38 * F, 8); pass(64 * F, 90 * F, 8);
      ridge(30 * F, 58 * F, 34 * F, 70 * F, 4, 2.6); ridge(98 * F, 58 * F, 94 * F, 70 * F, 4, 2.6);
      blob(52 * F, 64 * F, 5, GRASS); blob(52 * F, 64 * F, 1.8, WATER); blob(76 * F, 64 * F, 5, GRASS); blob(76 * F, 64 * F, 1.8, WATER);
      oases(10, 20);
    } else if (mapId === 'plateau') {
      for (const s of act) { const { k, d } = slotDir(s);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
          const dx = x - k.x, dy = y - k.y, r = Math.hypot(dx, dy), cosA = r ? (dx * d.x + dy * d.y) / r : 1, ramp = cosA > .9;
          if (r < 15) pl[y * N + x] = Math.max(pl[y * N + x], 2.1);
          else if (ramp && r < 27) pl[y * N + x] = Math.max(pl[y * N + x], 2.1 * (1 - (r - 15) / 12));
          else if (r < 18.5 + nz(x, y, 3) * 2) { pl[y * N + x] = Math.max(pl[y * N + x], 2.1 * (1 - (r - 15) / 6)); if (!ramp && r >= 15) rk[y * N + x] = Math.max(rk[y * N + x], 2.8); }
        } }
      blob(C.x, C.y, 12, GRASS); blob(C.x, C.y, 4.5, WATER); oases(6, 26);
    } else if (mapId === 'kueste') {
      for (let x = 0; x < N; x++) { const sea = 8 + nz(x, 0, 10) * 9; for (let y = 0; y < N; y++) { if (y < sea) Tt[y * N + x] = WATER; else if (y < sea + 6 + nz(x, y, 4) * 4 && hs(x, y) < .7) Tt[y * N + x] = GRASS; } }
      ridge(64 * F, 10, 64 * F, 26, 6, 3); ridge(10, 40 * F, 20, 48 * F, 4, 2.4); ridge(N - 10, 40 * F, N - 20, 48 * F, 4, 2.4);
      oases(10, 20);
    } else if (mapId === 'duenen') {
      dune = 1.45; resMul = .7; oases(6, 22);
      for (let i = 0; i < 6; i++) { const x = rnd(20, N - 20), y = rnd(20, N - 20); if (!nearBase(x, y, 24)) ridge(x, y, x + rnd(-6, 6), y + rnd(-6, 6), 3.2, 2.4); }
    } else if (mapId === 'tal') {
      ridge(4, 4, 30 * F, 4, 46 * F, 4.4); ridge(4, 4, 4, 30 * F, 46 * F, 4.4); ridge(N - 4, N - 4, N - 30 * F, N - 4, 46 * F, 4.4); ridge(N - 4, N - 4, N - 4, N - 30 * F, 46 * F, 4.4);
      for (let i = 0; i < 6; i++) { const t = (i + .5) / 6, x = 22 * F + (106 - 22) * F * t, y = 106 * F + (22 - 106) * F * t; blob(x + rnd(-4, 4), y + rnd(-4, 4), rnd(3, 4.5), GRASS); if (i % 2) blob(x, y, 1.6, WATER); }
      ridge(60 * F, 60 * F, 68 * F, 68 * F, 4, 2.2);
    }
    // home oasis, stone and iron for every castle
    for (const s of act) {
      const { k, d, p } = slotDir(s);
      blob(k.x + d.x * 16, k.y + d.y * 16, 6.5, GRASS, v => v !== WATER); blob(k.x + d.x * 16, k.y + d.y * 16, 2, WATER);
      blob(k.x - p.x * 9 + d.x * 3, k.y - p.y * 9 + d.y * 3, 3.8, GRASS, v => v !== WATER);
    }
    for (const s of act) { const k = slotCenter(s); for (let y = k.y - 12; y <= k.y + 12; y++) for (let x = k.x - 12; x <= k.x + 12; x++) if (inb(x, y) && dist(x, y, k.x, k.y) < 11 && Tt[y * N + x] === WATER) Tt[y * N + x] = SAND; }
    for (const s of act) { const k = slotCenter(s); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dd = dist(x, y, k.x, k.y); if (dd < 15) rk[y * N + x] *= dd < 12 ? 0 : (dd - 12) / 3; } }
    for (const s of act) {
      const { k, d, p } = slotDir(s);
      blob(k.x + d.x * 10 + p.x * 7.5, k.y + d.y * 10 + p.y * 7.5, 2.4, STONE, v => v !== WATER);
      blob(k.x + d.x * 10 - p.x * 8.5, k.y + d.y * 10 - p.y * 8.5, 2.1, IRON, v => v !== WATER);
    }
    for (const s of act) { const { k, d, p } = slotDir(s); blob(k.x + d.x * 19 - p.x * 15, k.y + d.y * 19 - p.y * 15, 1.6, PITCH, v => v === SAND); }
    for (let i = 0, n = 0; i < 200 && n < Math.round(4 * resMul * F); i++) { const x = rnd(8, N - 8), y = rnd(8, N - 8); if (nearBase(x, y, 22)) continue; n++; blob(x, y, rnd(1.3, 2.2), PITCH, v => v === SAND); }
    for (let i = 0; i < Math.round(10 * resMul); i++) { const a = i / 10 * Math.PI * 2 + 1.1, r = 33 * sc * (i % 3 ? 1 : .7); blob(C.x + Math.cos(a) * r, C.y + Math.sin(a) * r, 2, i % 2 ? STONE : IRON, v => v === SAND); }
    for (let i = 0, n = 0; i < 300 && n < Math.round(10 * resMul); i++) { const x = rnd(5, N - 5), y = rnd(5, N - 5); if (nearBase(x, y, 18)) continue; n++; blob(x, y, rnd(1.4, 2.4), Math.random() < .55 ? STONE : IRON, v => v === SAND); }
    for (const s of act) { const k = slotCenter(s), [kx, ky] = SLOT_KEEP[s];
      for (let y = k.y - 9; y <= k.y + 9; y++) for (let x = k.x - 9; x <= k.x + 9; x++) if (inb(x, y) && dist(x, y, k.x, k.y) < 8.3 && Tt[y * N + x] !== GRASS) Tt[y * N + x] = SAND;
      for (let y = ky - 8; y <= ky + 11; y++) for (let x = kx - 8; x <= kx + 11; x++) if (inb(x, y) && Tt[y * N + x] !== GRASS) Tt[y * N + x] = SAND; }
    // mountains become impassable rock where they are steep
    for (let i = 0; i < NN; i++) if (rk[i] > 1.05 && Tt[i] !== WATER) Tt[i] = ROCK;
    // water distance (for river banks and lake shores)
    const wd = new Float32Array(NN).fill(9), q = [];
    for (let i = 0; i < NN; i++) if (Tt[i] === WATER) { wd[i] = 0; q.push(i); }
    for (let qi = 0; qi < q.length; qi++) { const i = q[qi], x = i % N, y = (i / N) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (!inb(X, Y)) continue; const j = Y * N + X; if (wd[j] > wd[i] + 1) { wd[j] = wd[i] + 1; if (wd[j] < 9) q.push(j); } } }
    // corner heights: dunes + mountains + plateaus, flattened at the castles, sunk towards water
    const tileAvg = (arr, x, y) => { let s = 0, n = 0; for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) { const X = x + dx, Y = y + dy; if (inb(X, Y)) { s += arr[Y * N + X]; n++; } } return n ? s / n : 0; };
    const tileMin = (arr, x, y) => { let m = 99; for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) { const X = x + dx, Y = y + dy; if (inb(X, Y)) m = Math.min(m, arr[Y * N + X]); } return m; };
    for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) {
      let h = dune * Math.max(0, nz(x, y, 13) * .75 + nz(x, y, 4.5) * .35 - .32) + tileAvg(rk, x, y) * (.85 + nz(x, y, 2) * .3) + tileAvg(pl, x, y);
      for (const s of act) { const k = slotCenter(s), dd = dist(x, y, k.x, k.y); if (dd < 18) { const base = mapId === 'plateau' ? 2.1 : .12, w = dd < 13 ? 1 : 1 - (dd - 13) / 5; h = h * (1 - w) + base * w; } }
      { const ra = tileAvg(rk, x, y); if (ra > .6) h += (hs(x * 1.7, y * 2.3) - .45) * .7 * Math.min(1, ra / 2); }
      const wdist = tileMin(wd, x, y); if (wdist < 4.5) h *= Math.max(0, wdist - .5) / 4;
      Hh[y * NH + x] = Math.min(HMAX - .2, h);
    }
    // trees: palms on green land, more near water, none on castle grounds
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const t = Tt[y * N + x]; if (t === ROCK || t === WATER) continue;
      if (nearBase(x, y, 8.5) || act.some(s => { const k = slotCenter(s); return Math.abs(x - k.x) < 12 && Math.abs(y - k.y) < 12; })) continue;
      let p = t === GRASS ? (wd[y * N + x] <= 2 ? .26 : .14) : t === SAND ? .006 : 0;
      if (Math.random() < p) trees.push([x, y]);
    }
  } finally { Math.random = oldR; MT = null; }
  return { T: Tt, H: Hh, trees };
}
function genMap() {
  const r = genTerrain(CFG.map || 'oase', CFG.seed || 1);
  G.T = r.T; G.H = r.H; G.miniBg = null; G.waterList = null;
  for (const [x, y] of r.trees) addTree(x, y);
  G.treeSpots = G.trees.map(t => t.y * N + t.x);   // where palms may grow back later
  for (const tm of G.teams) if (tm) { if (tm.human) setupHumanBase(tm); else setupEmir(tm); }
  if (outpostsOn()) for (const tm of G.teams) if (tm && tm.ai && tm.keep) setupOutpost(tm);
}
function setupHumanBase(tm) {
  const [kx, ky] = SLOT_KEEP[tm.slot], [sx, sy] = SLOT_SIGN[tm.slot];
  const bx = (a, s) => sx > 0 ? kx + a : kx + 4 - a - s, by = (a, s) => sy > 0 ? ky + a : ky + 4 - a - s;
  const px = a => sx > 0 ? kx + a : kx + 4 - a, py = a => sy > 0 ? ky + a : ky + 4 - a;
  tm.keep = place('keep', kx, ky, tm.id, true);
  const sp0 = place('stockpile', bx(6, 3), by(0, 3), tm.id, true);
  const extra = (type, first, need) => { let last = first; for (let n = 1; n < need; n++) { let done = false; for (const [dx, dy] of [[3, 0], [0, 3], [-3, 0], [0, -3]]) { const nx = last.x + dx, ny = last.y + dy; if (!canPlace(type, nx, ny, tm.id)) { last = place(type, nx, ny, tm.id, true); done = true; break; } } if (!done) break; } };
  const rawSum = ['wood', 'stone', 'iron'].reduce((a, r) => a + tm.res[r], 0), foodSum = FOODS.reduce((a, r) => a + tm.res[r], 0), wSum = WEAPONS.reduce((a, r) => a + tm.res[r], 0);
  setTimeout(() => {}, 0);
  tm._needs = { sp0, raw: Math.ceil(rawSum / CAP.stockpile), food: Math.ceil(foodSum / CAP.granary), weap: Math.ceil(wSum / CAP.armory), extra };
  const gr0 = place('granary', bx(0, 3), by(6, 3), tm.id, true);
  { const nd = tm._needs; nd.extra('stockpile', nd.sp0, nd.raw); nd.extra('granary', gr0, nd.food); if (nd.weap > 0) { let a = null; for (let r = 7; r < 13 && !a; r++) for (let j = -r; j <= r && !a; j++) for (let i = -r; i <= r && !a; i++) if (!canPlace('armory', kx + i, ky + j, tm.id)) a = place('armory', kx + i, ky + j, tm.id, true); if (a) nd.extra('armory', a, nd.weap); } delete tm._needs; }
  tm.campfire = { x: px(6.5), y: py(6.5) };
  { const { k, d } = slotDir(tm.slot); tm.arrive = freeNear(clamp(k.x - d.x * 13, 1, N - 2), clamp(k.y - d.y * 13, 1, N - 2), tm.id); }
  tm.lord = guard(spawnUnit('lord', tm.id, px(4.6), py(4.6)));
  { const n = CFG.troops ?? 6;   // a small guard stands ready in front of the keep from the start
    for (let i = 0; i < n; i++) { const f = freeNear(px(2.5 + (i % 6) * .9), py(8.5 + Math.floor(i / 6) * .9), tm.id); guard(spawnUnit(START_MIX[i % START_MIX.length], tm.id, f.x + rnd(-.2, .2), f.y + rnd(-.2, .2))); } }
  for (let i = 0; i < CFG.peasants; i++) spawnUnit('peasant', tm.id, tm.campfire.x + rnd(-1.5, 1.5), tm.campfire.y + rnd(-1.5, 1.5));
  stashStartGoods(tm);
}
const showRnd = (b, k) => hs(b.id * 1.37 + (b.showEv || 0) * 7.1, k * 3.3);
function showAlarm(b) { const [bw, bh] = bWH(b), cx = b.x + bw / 2, cy = b.y + bh / 2; return unitsNear(cx, cy, 16, u => hostile(u.team, b.team) && !u.dead && u.type !== 'peasant' && dist(u.x, u.y, cx, cy) < 16); }
function showTick() {
  for (const b of G.buildings) {
    const d = B[b.type]; if (!d.show || b.built < 1) continue;
    const [dur, p0, p1, f0, f1] = d.show;
    if (b.showN == null) { b.showN = G.t + f0 + showRnd(b, 1) * (f1 - f0); b.showS = -1; }
    if (b.showS >= 0) {
      if (G.t >= b.showS + dur || showAlarm(b)) { const cut = G.t < b.showS + dur; b.showS = -1; b.showEv = (b.showEv || 0) + 1; b.showN = G.t + (cut ? 10 + showRnd(b, 2) * 15 : p0 + showRnd(b, 3) * (p1 - p0)); G.bver++; }
      continue;
    }
    if (G.t < b.showN) continue;
    if (showAlarm(b)) { b.showN = G.t + 10 + showRnd(b, 4) * 15; continue; }
    b.showS = G.t; b.showV = showRnd(b, 5) < .5 ? 0 : 1; G.bver++;
    const [bw, bh] = bWH(b), c = { x: b.x + bw / 2, y: b.y + bh / 2 };
    if (b.type === 'tilt' && (G.hornT ?? -99) < G.t - 8) { G.hornT = G.t; fxAdd({ type: 'snd', name: 'horn', x: c.x, y: c.y, v: .35 }); }
    if (b.type === 'bearpit') fxAdd({ type: 'snd', name: 'drums', x: c.x, y: c.y, v: .3 });
    callWatchers(b, d.watch, dur);
  }
}
function callWatchers(b, n, dur) {   // idle townsfolk nearby walk over and watch from the edge; whoever would come too late stays put
  if (!n) return;
  const [bw, bh] = bWH(b), ring = [];
  for (let y = b.y - 1; y <= b.y + bh; y++) for (let x = b.x - 1; x <= b.x + bw; x++) if ((x < b.x || x >= b.x + bw || y < b.y || y >= b.y + bh) && walkCost(x, y, 0, b.team, false) > 0 && !(y === b.y - 1 && x === b.x - 1)) ring.push([x, y]);
  const cands = G.units.filter(u => u.team === b.team && u.type === 'peasant' && !u.job && !u.dead && !u.watch && dist(u.x, u.y, b.x + bw / 2, b.y + bh / 2) < 1.7 * (dur - 1)).sort((p, q) => dist(p.x, p.y, b.x, b.y) - dist(q.x, q.y, b.x, b.y));
  for (const u of cands.slice(0, n)) {
    const spot = ring.splice(Math.floor(showRnd(b, u.id) * ring.length), 1)[0]; if (!spot) break;
    if (pathTo(u, goalTile(spot[0], spot[1], 0), spot[0] + .5, spot[1] + .5) && !u.path.partial) { u.watch = b.id; u.watchT = G.t + dur + 2 + showRnd(b, u.id + 9) * 3; u.watchAt = { x: b.x + bw / 2, y: b.y + bh / 2 }; }
  }
}
function jesterTick(dt) {
  G.jesters = G.jesters || [];
  for (const tm of G.teams) if (tm && tm.alive && tm.keep && G.t > 30 && !G.jesters.some(j => j.team === tm.id)) { const d = freeNear(tm.keep.x + 2, tm.keep.y + 4.6, tm.id); G.jesters.push({ id: nextId++, team: tm.id, x: d.x, y: d.y, face: 1, st: 'idle', t: 4 + rnd(0, 6), path: null, pi: 0 }); }
  for (const j of G.jesters.slice()) {
    const tm = G.teams[j.team]; if (!tm || !tm.alive || !tm.keep) { G.jesters.splice(G.jesters.indexOf(j), 1); continue; }
    const danger = unitsNear(j.x, j.y, 14, u => hostile(u.team, j.team) && !u.dead && u.type !== 'peasant' && dist(u.x, u.y, j.x, j.y) < 14);
    if (danger && j.st !== 'flee') { const h = freeNear(tm.keep.x + 2, tm.keep.y + 4.6, tm.id); j.st = 'flee'; j.path = findPath(j.x, j.y, 0, goalNear(h.x, h.y, 1, 0), h.x, h.y, j.team, { ground: true, max: 6000 }); j.pi = 0; }
    if (j.path && j.pi < j.path.length) {   // walk along the path
      const [px, py] = j.path[j.pi], tx = px + .5, ty = py + .5, dx = tx - j.x, dy = ty - j.y, l = Math.hypot(dx, dy), sp = (j.st === 'flee' ? 2.6 : 1.5) * dt;
      if (l <= sp) { j.x = tx; j.y = ty; j.pi++; } else { j.x += dx / l * sp; j.y += dy / l * sp; }
      if (Math.abs(dx - dy) > .01) j.face = (dx - dy) > 0 ? 1 : -1; j.moving = true; continue;
    }
    j.moving = false; j.t -= dt;
    if (j.st === 'flee') { if (!danger) { j.st = 'idle'; j.t = rnd(5, 10); } continue; }
    if (j.st === 'go') { j.st = 'trick'; j.t = rnd(3, 6); continue; }
    if (j.t > 0) continue;
    if (j.st === 'trick') { j.st = 'idle'; j.t = rnd(20, 45); continue; }
    const spots = [tm.campfire, ...G.buildings.filter(b => b.team === j.team && b.built >= 1 && (b.type === 'market' || b.type === 'well' || B[b.type].fun)).map(b => { const [bw, bh] = bWH(b); return { x: b.x + bw + .5, y: b.y + bh / 2 }; })].filter(Boolean);
    const s = spots[Math.floor(Math.random() * spots.length)], g = freeNear(s.x + rnd(-1.5, 1.5), s.y + rnd(-1.5, 1.5), j.team);
    j.path = findPath(j.x, j.y, 0, goalNear(g.x, g.y, 1, 0), g.x, g.y, j.team, { ground: true, max: 6000 }); j.pi = 0; j.st = j.path && !j.path.partial ? 'go' : 'idle'; if (j.st === 'idle') j.t = rnd(8, 15);
  }
}
// ---- revellers: when the inn pours, a few tipsy folk stagger about in front of it for a while (scenery, no workers lost)
function innFront(b) { const [bw, bh] = bWH(b); return { x: b.x + bw / 2, y: b.y + bh + .9 }; }
function spawnZecher(b, team, n) {
  G.drunks = G.drunks || []; const have = G.drunks.filter(z => z.bid === b.id).length;
  for (let i = 0; i < Math.min(n, 3 - have); i++) { const f = innFront(b), p = freeNear(f.x + rnd(-1, 1), f.y + rnd(-.5, .8), team);
    G.drunks.push({ id: nextId++, team, bid: b.id, x: p.x, y: p.y, tx: p.x, ty: p.y, face: Math.random() < .5 ? 1 : -1, anim: Math.random() * 8, life: 35 + rnd(0, 25), moving: false, pause: rnd(0, 2) }); }
}
function zecherTick(dt) {
  if (!G.drunks || !G.drunks.length) return;
  for (let i = G.drunks.length - 1; i >= 0; i--) {
    const z = G.drunks[i], b = G.buildings.find(q => q.id === z.bid);
    z.life -= dt; if (!b || z.life <= 0 || unitsNear(z.x, z.y, 8, u => hostile(u.team, z.team) && !u.dead && u.type !== 'peasant')) { G.drunks.splice(i, 1); continue; }   // home they go – or they sober up fast when soldiers come
    const dx = z.tx - z.x, dy = z.ty - z.y, l = Math.hypot(dx, dy);
    if (l < .1) { z.moving = false; if ((z.pause -= dt) > 0) continue;   // stand and sway, then lurch to a new spot near the door
      const f = innFront(b); for (let k = 0; k < 6; k++) { const tx = f.x + rnd(-2.8, 2.8), ty = f.y + rnd(-.6, 2.6); if (inb(Math.floor(tx), Math.floor(ty)) && walkCost(Math.floor(tx), Math.floor(ty), 0, z.team, false) > 0) { z.tx = tx; z.ty = ty; break; } }
      z.pause = rnd(1.5, 5); if (Math.random() < .35 && G.teams[z.team] && G.teams[z.team].human) fxAdd({ type: 'text', x: z.x, y: z.y, z: 1.2, life: 1.2, txt: ['hicks!', '♪', 'Prost!', '♪♪'][Math.random() * 4 | 0], team: z.team }); continue; }
    const sp = .55 * dt, wob = Math.sin(G.t * 3 + z.id) * .35, nx = dx / l, ny = dy / l;   // zigzag: a sideways wobble on the way
    const mx = (nx - ny * wob) * sp, my = (ny + nx * wob) * sp, X = z.x + mx, Y = z.y + my;
    if (walkCost(Math.floor(X), Math.floor(Y), 0, z.team, false) > 0) { z.x = X; z.y = Y; } else { z.tx = z.x; z.ty = z.y; }
    if (Math.abs(mx - my) > .001) z.face = mx - my > 0 ? 1 : -1; z.anim += dt * 6; z.moving = true;
  }
}
const ZECHER = {};   // drawing stand-ins with the fields drawUnit expects
function drawZecher(z) { const u = ZECHER[z.id] || (ZECHER[z.id] = { kind: 'u', type: 'peasant', L: 0, z: 0, hp: 1, maxhp: 1, drunk: 1 }); Object.assign(u, { id: z.id, team: z.team, x: z.x, y: z.y, face: z.face, anim: z.anim, moving: z.moving }); drawUnit(u); }
function drawJester(j) {
  const z = cam.z * US, p = toScreen(j.x, j.y), trick = j.st === 'trick', im = trick ? IMG.jester_trick : IMG.jester_walk;
  ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 1 * z, 8 * z, 3 * z, 0, 0, 7); ctx.fill();
  if (im) sheetFrame(im, trick ? 12 : 8, trick ? Math.floor(G.t * 8) : j.moving ? Math.floor(G.t * 12 + j.id) : 0, p.x, p.y + 2 * z, 40 * z, j.face < 0);
  else { ctx.fillStyle = '#c0392b'; ctx.fillRect(p.x - 4 * z, p.y - 30 * z, 8 * z, 26 * z); ctx.fillStyle = '#e8b923'; ctx.fillRect(p.x - 4 * z, p.y - 36 * z, 8 * z, 6 * z); }
}
function kennelTick(dt) {
  for (const b of G.buildings) {
    if (b.type !== 'kennel' || b.built < 1) continue;
    b.dogs = b.dogs ?? 4; b.dogT = (b.dogT ?? 40) - dt; if (b.dogT <= 0) { b.dogT = 40; if (b.dogs < 4) b.dogs++; }
    b.scanT = (b.scanT ?? 0) - dt; if (b.scanT > 0 || !b.dogs) continue; b.scanT = .5;
    const c = bCenter(b); let foe = null; unitsNear(c.x, c.y, 12, u => { if (hostile(u.team, b.team) && !u.dead && !u.under && u.L === 0 && !peaceBetween(u.team, b.team) && dist(u.x, u.y, c.x, c.y) < 12) { foe = u; return true; } });
    if (!foe) continue;
    for (; b.dogs > 0; b.dogs--) { const p = spawnPoint(b, b.team), d = spawnUnit('dog', b.team, p.x + rnd(-.3, .3), p.y + rnd(-.3, .3)); d.stance = 'aggr'; d.kennel = b.id; d.life = 45; d.target = foe; guard(d); }
    fxAdd({ type: 'snd', name: 'drums', x: c.x, y: c.y, v: .25 }); notify(b.team, 'Die Kriegshunde stürmen los!', 0, 'adv_dogs', 40, c);
  }
  for (const d of G.units) if (d.type === 'dog' && !d.dead) {   // back into the kennel once the fight is over
    d.life -= dt; const k = bById(d.kennel);
    if (!k) { if (d.life < -30) { d.silent = true; killUnit(d); } continue; }
    if (d.life <= 0 && !d.target) { const c = bCenter(k); if (dist(d.x, d.y, c.x, c.y) < 2.5) { d.silent = true; killUnit(d); k.dogs = Math.min(4, (k.dogs || 0) + 1); } else if (!d.path || d.pi >= d.path.length) { d.home = { x: c.x, y: c.y + 1.5, L: 0 }; pathTo(d, goalNear(c.x, c.y, 2, 0), c.x, c.y); } }
  }
}
function setupOutpost(tm) {   // a war camp out in the open, between the lord's castle and the middle of the map
  const k = bCenter(tm.keep), L = dist(k.x, k.y, N / 2, N / 2) || 1, dx = (N / 2 - k.x) / L, dy = (N / 2 - k.y) / L;
  for (let d = 24; d < 44; d++) for (const o of [0, -3, 3, -6, 6]) {
    const x = Math.round(k.x + dx * d - dy * o - 1.5), y = Math.round(k.y + dy * d + dx * o - 1.5);
    if (canPlace('outpost', x, y, tm.id)) continue;
    const b = place('outpost', x, y, tm.id, true); b.spawnT = 120; b.batch = 2; b.growT = 180; return b;
  }
  return null;
}
function outpostTick(dt) {
  if (!outpostsOn() || inPeace()) return;
  for (const b of G.buildings) {
    if (b.type !== 'outpost' || b.built < 1) continue;
    const tm = G.teams[b.team]; if (!tm || !tm.alive || !tm.keep) continue;
    b.growT = (b.growT ?? 180) - dt; if (b.growT <= 0) { b.growT = 180; b.batch = Math.min(8, (b.batch || 2) + 1); }
    b.spawnT = (b.spawnT ?? 60) - dt; if (b.spawnT > 0) continue; b.spawnT = 60;
    const mine = G.units.filter(u => u.fromPost === b.id).length, target = pickWaveTarget(tm.id);
    if (mine >= 30 || target == null) continue;
    const st = PS(tm).att.stages, pool = st[Math.min(st.length - 1, Math.floor(G.t / 600))].filter(t => U[t] && !U[t].crew && !U[t].siege && !U[t].ladder);
    for (let i = 0; i < Math.min(b.batch || 2, 30 - mine); i++) { const p = spawnPoint(b, tm.id), u = spawnUnit(pool[i % pool.length], tm.id, p.x + rnd(-.4, .4), p.y + rnd(-.4, .4)); u.st = 'wave'; u.goalTeam = target; u.stance = 'aggr'; u.fromPost = b.id; }
    if (!b.warned) { b.warned = 1; for (const h of G.teams) if (h && h.human && hostile(h.id, tm.id)) notify(h.id, '⚑ Der Außenposten von ' + tm.name + ' schickt Truppen los – zerstört ihn, sonst werden es immer mehr!', 1, null, 0, { x: b.x + 1.5, y: b.y + 1.5 }); }
  }
}
// Each lord's own castle plan (Kreuzfeste's own designs), drawn around a keep at (54,12)–(57,15) facing +y;
// setupEmir mirrors it so the main gate looks towards the middle of the map.
function castlePlan(C) {
  const R = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const disc = r => (x, y) => Math.hypot(x + .5 - 56, y + .5 - 14) <= r;
  const or = (...fs) => (x, y) => fs.some(f => f(x, y));
  const cn = (t, x0, y0, x1, y1, s = 2) => [[t, x0, y0], [t, x1 - s + 1, y0], [t, x0, y1 - s + 1], [t, x1 - s + 1, y1 - s + 1]];
  const IN = { barracks: [50, 8], granary: [59, 8], armory: [59, 16], stockpile: [50, 16], hovel: [54, 8], church: [51, 12], siege: [59, 12] };   // the chapel keeps the tile behind the side gate (48,13) free
  const SMALL = { barracks: [51, 10], granary: [58, 10], armory: [58, 15], stockpile: [51, 15] };
  const box = R(48, 6, 63, 21), boxT = [...cn('tower', 48, 6, 63, 21), ['tower', 55, 6]], boxG = [['gate', 54, 20], ['gate', 48, 13]];
  const band = (x0, y0, x1, y1, a, b, open) => (x, y) => { const d = Math.max(x0 - x, x - x1, y0 - y, y - y1); return d >= a && d <= b && !open.some(o => x >= o[0] && x <= o[2] && y >= o[1] && y <= o[3]); };
  switch (C.style) {
    case 'small': return { rings: [{ in: C.annex ? or(R(50, 8, 61, 19), R(61, 11, 65, 16)) : R(50, 8, 61, 19), wall: C.wall || 'lowwall', towers: C.wall === 'wall' ? cn('tower', 50, 8, 61, 19) : [['lookout', 50, 8], ['lookout', 60, 18]], gates: [['gate', 54, 18], ['gate', 50, 13]] },
        ...(C.paddock ? [{ in: R(62, 8, 71, 19), wall: 'lowwall', towers: [['lookout', 70, 8]], gates: [['gate', 66, 18]] }] : [])],
      lines: C.border ? [['wall', 38, 24, 73, 24]] : [], extra: C.border ? [['lookout', 38, 23], ['lookout', 72, 23], ['gate', 55, 23]] : [],
      inner: { ...SMALL, ...(C.annex ? { hovel: [62, 12] } : C.paddock ? { hovel: [64, 10], church: [65, 14] } : { hovel: [64, 4] }), ...(C.paddock ? {} : { church: [43, 9] }), siege: [43, 16] }, spawn: [55, 17] };
    case 'round': {
      if (!C.big) return { rings: [{ in: disc(7.6), wall: 'wall', towers: [['tower', 55, 6], ['tower', 62, 13], ['tower', 60, 7], ['tower', 50, 7], ['tower', 60, 19]], gates: [['gate', 55, 20], ['gate', 48, 13]] }],
        inner: { barracks: [51, 10], granary: [58, 10], armory: [58, 16], stockpile: [51, 16], hovel: [55, 8], church: [44, 18], siege: [65, 3] }, spawn: [56, 18.5] };
      return { rings: [{ in: disc(9.6), wall: 'wall', towers: [['tower', 55, 4], ['tower', 64, 13], ['tower', 62, 6], ['tower', 48, 6], ['tower', 62, 20], ['tower', 48, 20]], gates: [['gate', 55, 22], ['gate', 46, 13]] },
        { in: disc(12.6), wall: 'lowwall', towers: [['lookout', 55, 1], ['lookout', 67, 13], ['lookout', 64, 5], ['lookout', 46, 5], ['lookout', 64, 22], ['lookout', 46, 22]], gates: [['gate', 55, 25], ['gate', 43, 13]] }],
        inner: IN, spawn: [56, 20] };
    }
    case 'star': {
      const tri = (x, y) => (y === 5 && x >= 53 && x <= 58) || (y === 4 && x >= 54 && x <= 57) || (y === 3 && x >= 55 && x <= 56) || (y === 22 && x >= 53 && x <= 58) || (y === 23 && x >= 54 && x <= 57) || (y === 24 && x >= 55 && x <= 56)
        || (x === 47 && y >= 11 && y <= 16) || (x === 46 && y >= 12 && y <= 15) || (x === 45 && y >= 13 && y <= 14) || (x === 64 && y >= 11 && y <= 16) || (x === 65 && y >= 12 && y <= 15) || (x === 66 && y >= 13 && y <= 14);
      return { rings: [{ in: or(box, tri), wall: 'wall', towers: [...cn('greattower', 47, 5, 63, 21, 3), ['lookout', 55, 2], ['lookout', 55, 24], ['lookout', 44, 13], ['lookout', 66, 13]], gates: [['gate', 50, 20], ['gate', 48, 8]] }], inner: IN, spawn: [51.5, 19.5] };
    }
    case 'compact': return { rings: [{ in: R(49, 7, 62, 20), wall: 'wall', thick: 1, towers: [...cn('greattower', 48, 6, 63, 21, 3), ['tower', 55, 7]], gates: [['gate', 54, 19], ['gate', 49, 13]] }],
      inner: { ...SMALL, armory: [58, 16], stockpile: [51, 16], hovel: [44, 9], church: [44, 15], siege: [65, 10] }, spawn: [55, 18] };
    case 'tall': return { rings: [{ in: R(51, 3, 60, 24), wall: 'wall', towers: [['lookout', 51, 3], ['lookout', 59, 3], ['lookout', 51, 23], ['lookout', 59, 23], ['lookout', 51, 9], ['lookout', 59, 9], ['lookout', 59, 16]], gates: [['gate', 55, 23], ['gate', 51, 17]] }],
      inner: { barracks: [52, 5], hovel: [55, 4], granary: [57, 5], church: [56, 8], armory: [52, 19], stockpile: [57, 19], siege: [64, 10] }, spawn: [55.5, 21] };
    case 'symmetric': return { rings: [{ in: R(46, 4, 65, 23), wall: 'wall', towers: [...cn('tower', 46, 4, 65, 23), ['tower', 50, 4], ['tower', 60, 4], ['tower', 50, 22], ['tower', 60, 22], ['tower', 46, 8], ['tower', 46, 18], ['tower', 64, 8], ['tower', 64, 18]], gates: [['gate', 55, 22], ['gate', 46, 13], ['gate', 55, 4], ['gate', 64, 13]] }],
      inner: { barracks: [49, 7], granary: [60, 7], armory: [60, 18], stockpile: [49, 18], church: [49, 12], siege: [60, 12], hovel: [55, 8] }, spawn: [55.5, 20] };
    case 'gate': return { rings: [{ in: box, wall: 'wall', rear: 'lowwall', towers: [['tower', 48, 20], ['tower', 62, 20]], gates: [['biggate', 54, 20], ['gate', 48, 13]] },
        { in: R(51, 21, 59, 27), wall: 'wall', towers: [['tower', 51, 26], ['tower', 58, 26]], gates: [['biggate', 54, 25]] }],
      inner: IN, spawn: [55.5, 18.5] };
    case 'street': return { rings: [], lines: [['wall', 48, 21, 63, 21], ['wall', 48, 6, 48, 21]], extra: [['tower', 48, 20], ['tower', 62, 20], ['tower', 48, 6], ['gate', 54, 20], ['stairs', 51, 20], ['stairs', 60, 20], ['stairs', 49, 10]], inner: IN, spawn: [55, 18] };
    case 'cloister': return { rings: [{ in: box, wall: 'wall', towers: [['lookout', 55, 6]], gates: boxG }, { in: R(44, 2, 67, 25), wall: 'lowwall', towers: cn('lookout', 44, 2, 67, 25), gates: [['gate', 54, 24], ['gate', 44, 13]] }], inner: IN, spawn: [55, 17.5] };
    case 'camp': { const oct = (x, y) => { const dx = Math.abs(x + .5 - 56), dy = Math.abs(y + .5 - 14); return dx <= 9 && dy <= 9 && dx + dy <= 13; };
      return { rings: [{ in: oct, wall: 'lowwall', towers: [['lookout', 49, 7], ['lookout', 61, 7], ['lookout', 48, 19]], gates: [['gate', 55, 21], ['gate', 47, 13]] }],
        inner: { barracks: [51, 9], granary: [58, 9], armory: [58, 16], stockpile: [51, 16], hovel: [55, 8], mercpost: [51, 12], church: [44, 3], siege: [66, 3] }, spawn: [55.5, 19] }; }
    case 'fortress': return { rings: [{ in: box, wall: 'wall', towers: [...cn('greattower', 47, 5, 64, 22, 3), ['tower', 55, 6], ['tower', 62, 13], ['lookout', 51, 6], ['lookout', 59, 6]], gates: boxG }],
      moat: band(48, 6, 63, 21, 2, 3, [[53, 22, 56, 25], [44, 12, 47, 15]]), inner: IN, spawn: [55, 17.5] };
    default: return { rings: [{ in: box, wall: C.wall || 'wall', towers: boxT, gates: boxG }], moat: C.moatRing ? band(48, 6, 63, 21, 2, 4, [[53, 22, 56, 26], [43, 12, 47, 15]]) : null, inner: IN, spawn: [55, 17.5] };
  }
}
function setupEmir(tm) {
  const [kx, ky] = SLOT_KEEP[tm.slot], ox = kx - 54, oy = ky - 12;
  const { d } = slotDir(tm.slot), fx = d.x > 0, fy = d.y < 0;   // main gate (+y) and side gate (−x) turn towards the middle of the map
  const mxs = (x, s) => (fx ? 112 - x - s : x) + ox, mys = (y, s) => (fy ? 28 - y - s : y) + oy, px = x => (fx ? 112 - x : x) + ox, py = y => (fy ? 28 - y : y) + oy;
  tm.layout = [];
  const reserved = new Set(), usedB = [];
  const P = (t, x, y) => { const s = B[t].s, X = mxs(x, s), Y = mys(y, s);
    if (!inb(X, Y) || !inb(X + s - 1, Y + s - 1)) return null;
    if ((WALK_Z[t] != null && t !== 'keep') || t === 'moat') { for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) if (reserved.has((Y + j) * N + X + i)) return null; for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) reserved.add((Y + j) * N + X + i); tm.layout.push([t, X, Y]); return null; }
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { const k = (Y + j) * N + X + i, o = G.occ[k]; if (reserved.has(k) || (o && o.kind === 'b')) return null; }
    const b = place(t, X, Y, tm.id, true); usedB.push(b); return b; };
  tm.keep = P('keep', 54, 12);
  const C = PS(tm).castle || {}, plan = castlePlan(C);
  const nb4 = [[1, 0], [-1, 0], [0, 1], [0, -1]], NB8 = [...nb4, [1, 1], [1, -1], [-1, 1], [-1, -1]], wallCells = [];
  for (const r of plan.rings) {
    for (const g of r.gates) P(...g);
    for (const t of r.towers) P(...t);
    const edge = (x, y) => r.in(x, y) && NB8.some(([dx, dy]) => !r.in(x + dx, y + dy));   // 8 neighbours: round walls stay closed at the diagonals
    for (let y = -4; y <= 32; y++) for (let x = 36; x <= 76; x++) {
      if (!r.in(x, y)) continue;
      const e = edge(x, y), e2 = r.thick && !e && nb4.some(([dx, dy]) => edge(x + dx, y + dy));
      if (e || e2) { P(r.rear && y === 6 ? r.rear : r.wall, x, y); wallCells.push([x, y, r]); }
    }
  }
  for (const e of plan.extra || []) P(...e);
  for (const [t, x0, y0, x1, y1] of plan.lines || []) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) P(t, x, y);
  if (plan.moat) for (let y = -6; y <= 34; y++) for (let x = 34; x <= 78; x++) if (plan.moat(x, y)) P('moat', x, y);
  for (const [t, [x, y]] of Object.entries(plan.inner)) if (!P(t, x, y) && ['granary', 'stockpile', 'barracks', 'armory'].includes(t)) {   // essential: find the nearest free place
    let done = false; for (let r = 1; r < 12 && !done; r++) for (let j = -r; j <= r && !done; j++) for (let i = -r; i <= r && !done; i++) if (Math.max(Math.abs(i), Math.abs(j)) === r) { const X = mxs(x + i, B[t].s), Y = mys(y + j, B[t].s); if (canPlace(t, X, Y, tm.id)) continue; if (P(t, x + i, y + j)) done = true; }
  }
  if (C.merc && !plan.inner.mercpost) P('mercpost', 44, 21);
  // stairs: an inner field next to each ring, towards its four corners, away from the gates
  for (const r of plan.rings) {
    const cand = [];
    for (let y = -4; y <= 32; y++) for (let x = 36; x <= 76; x++) {
      if (!r.in(x, y) || wallCells.some(w => w[0] === x && w[1] === y)) continue;
      if (!nb4.some(([dx, dy]) => wallCells.some(w => w[2] === r && w[0] === x + dx && w[1] === y + dy))) continue;
      if (r.gates.some(([gt, gx, gy]) => x >= gx - 2 && x <= gx + B[gt].s + 1 && y >= gy - 2 && y <= gy + B[gt].s + 1)) continue;
      const X = mxs(x, 1), Y = mys(y, 1); if (!inb(X, Y) || reserved.has(Y * N + X) || G.occ[Y * N + X]) continue;
      cand.push([x, y]);
    }
    for (const [ax, ay] of [[30, -20], [80, -20], [30, 50], [80, 50]]) { let best = null, bd = 1e9; for (const c of cand) { const dd = Math.hypot(c[0] - ax, c[1] - ay); if (dd < bd) { bd = dd; best = c; } } if (best) { P('stairs', best[0], best[1]); cand.splice(cand.indexOf(best), 1); } }
  }
  { const kc = bCenter(tm.keep); let r = 10; for (const [t, x, y] of tm.layout) r = Math.max(r, dist(x + B[t].s / 2, y + B[t].s / 2, kc.x, kc.y)); tm.castR = Math.round(r); }   // the economy is built outside the walls
  const [sx, sy] = plan.spawn;
  tm.lord = guard(spawnUnit('lord', tm.id, px(sx + 1.5), py(sy)));
  tm.spawn = { x: px(sx), y: py(sy) };
  openGates(tm);
  tm.campfire = (() => { for (const [dx, dy] of [[2.5, 1], [-2.5, 1], [2.5, -1], [0, 1.5]]) { const x = px(sx + dx), y = py(sy + dy); if (inb(Math.floor(x), Math.floor(y)) && !G.occ[Math.floor(y) * N + Math.floor(x)] && !reserved.has(Math.floor(y) * N + Math.floor(x))) return { x, y }; } return { x: px(sx), y: py(sy) }; })();
  { const { k, d } = slotDir(tm.slot); tm.arrive = freeNear(clamp(k.x - d.x * 13, 1, N - 2), clamp(k.y - d.y * 13, 1, N - 2), tm.id); }
  for (let i = 0; i < 8; i++) { const p = freeNear(tm.campfire.x + rnd(-1, 1), tm.campfire.y + rnd(-.6, .6), tm.id); spawnUnit('peasant', tm.id, p.x, p.y); }
  const sk = Math.max(1, Math.round((CFG.aiPower || 1) * (CFG.extreme ? 1.5 : 1))); let si = 0;
  for (const [type, c] of PS(tm).def.start) for (let i = 0; i < c * sk; i++, si++) { const p = freeNear(tm.spawn.x - 3 + (si % 7), tm.spawn.y - 1 + Math.floor(si / 7) * .8, tm.id); guard(spawnUnit(type, tm.id, p.x + rnd(-.2, .2), p.y + rnd(-.2, .2))); }
}
// A castle built by plan may face a rock massif or a deposit right outside its gates: then nobody from outside can reach
// the stockpile (the economy stalls, and every vain search for a path costs the host dozens of milliseconds). After the
// layout is known, find the cheapest way from the courtyard into the open; where it must cross rock or a deposit, clear
// a one-tile lane.
function openGates(tm) {
  if (!tm.keep || !tm.spawn) return 0;
  const lay = new Map(), grot = new Map(); for (const [t, x, y] of tm.layout || []) { const s = B[t].s, r = GATES.includes(t) ? layoutRot(tm, x, y, s) : -1; for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { lay.set((y + j) * N + x + i, t); if (r >= 0) grot.set((y + j) * N + x + i, r); } }
  for (const b of G.buildings) if (GATES.includes(b.type) && b.team === tm.id) for (let j = 0; j < b.s; j++) for (let i = 0; i < b.s; i++) grot.set((b.y + j) * N + b.x + i, b.rot ? 1 : 0);
  const axisOk = (k, nk, dx) => { for (const q of [k, nk]) { const r = grot.get(q); if (r != null && (r ? dx === 0 : dx !== 0)) return false; } return true; };   // a gate is crossed along its passage only
  const OPEN = ['gate', 'biggate', 'stairs', 'drawbridge'];
  const cost = k => {
    const t = lay.get(k); if (t && !OPEN.includes(t)) return 0;
    const o = G.occ[k]; if (o && o.kind === 'b' && !B[o.type].walk && !OPEN.includes(o.type)) return 0;
    const T = G.T[k]; if (T === WATER) return 0;
    if (T === ROCK || T === STONE || T === IRON || (o && o.kind === 'tree')) return 9;   // can be cleared, but only where it must
    return 1;
  };
  const kc = bCenter(tm.keep), far = (tm.castR || 12) + 7, s0 = Math.floor(tm.spawn.y) * N + Math.floor(tm.spawn.x);
  const g = new Float32Array(NN).fill(1e9), from = new Int32Array(NN).fill(-1), hk = [s0], hv = [0]; g[s0] = 0;
  const pop = () => { let bi = 0; for (let i = 1; i < hv.length; i++) if (hv[i] < hv[bi]) bi = i; const k = hk[bi], v = hv[bi]; hk[bi] = hk[hk.length - 1]; hv[bi] = hv[hv.length - 1]; hk.pop(); hv.pop(); return [k, v]; };
  let goal = -1, n = 0;
  while (hk.length && n++ < 40000) {
    const [k, v] = pop(); if (v > g[k]) continue;
    const x = k % N, y = (k / N) | 0;
    if (dist(x + .5, y + .5, kc.x, kc.y) > far && cost(k) === 1) { goal = k; break; }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy; if (!inb(nx, ny)) continue; const nk = ny * N + nx, c = cost(nk); if (!c || !axisOk(k, nk, dx)) continue;
      if (v + c < g[nk]) { g[nk] = v + c; from[nk] = k; hk.push(nk); hv.push(v + c); }
    }
  }
  let cleared = 0;
  for (let k = goal; k >= 0 && k !== s0; k = from[k]) {
    if (cost(k) !== 9) continue;
    const o = G.occ[k]; if (o && o.kind === 'tree') { G.trees.splice(G.trees.indexOf(o), 1); G.occ[k] = null; }
    if (G.T[k] === ROCK || G.T[k] === STONE || G.T[k] === IRON) G.T[k] = SAND;
    cleared++;
  }
  if (cleared) { tm.gateLane = cleared; if (typeof staleTerrain === 'function') try { staleTerrain(); } catch (e) { } }
  return cleared;
}
function guard(u) { u.home = { x: u.x, y: u.y, L: u.L }; return u; }
function addTree(x, y) {
  if (G.occ[y * N + x] || G.T[y * N + x] === ROCK || G.T[y * N + x] === WATER) return;
  const t = { kind: 'tree', x, y, wood: 16, id: nextId++ };
  G.trees.push(t); G.occ[y * N + x] = t;
}
const treeVar = t => ({ ox: (hs(t.x, t.y) - .5) * .3, oy: (hs(t.y, t.x) - .5) * .3, sc: (.9 + hs(t.x * 3, t.y) * .25) * (t.grow != null && t.grow < 1 ? .3 + .7 * t.grow : 1) });
const TREE_GROW = 150;   // seconds from sapling to a palm that can be felled
function treeTick(dt) {   // saplings sprout where palms once stood and next to living palms – never on built or busy ground
  if (!G.treeSpots) G.treeSpots = G.trees.map(t => t.y * N + t.x);
  for (const t of G.trees) if (t.grow != null && t.grow < 1) { const g0 = t.grow; t.grow = Math.min(1, t.grow + dt / TREE_GROW); if ((g0 < .5) !== (t.grow < .5) || t.grow >= 1) G.tver++; }
  if ((G.treeT = (G.treeT || 0) - dt) > 0) return; G.treeT = 6;
  const cap = Math.max(40, G.treeSpots.length), n = G.trees.length; if (n >= cap || !G.treeSpots.length) return;
  for (let a = 0; a < 2; a++) {
    let k;
    if (n > 0 && Math.random() < .5) { const t = G.trees[Math.floor(Math.random() * n)]; k = (t.y + Math.round(rnd(-2.4, 2.4))) * N + t.x + Math.round(rnd(-2.4, 2.4)); }
    else k = G.treeSpots[Math.floor(Math.random() * G.treeSpots.length)];
    const x = k % N, y = (k / N) | 0; if (!inb(x, y) || G.occ[k] || (G.T[k] !== GRASS && G.T[k] !== SAND)) continue;
    let busy = false; for (let j = -1; j <= 1 && !busy; j++) for (let i = -1; i <= 1; i++) { const o = inb(x + i, y + j) && G.occ[(y + j) * N + x + i]; if (o && o.kind === 'b') { busy = true; break; } }
    if (busy || G.units.some(u => Math.floor(u.x) === x && Math.floor(u.y) === y)) continue;
    if (Math.random() < .5) { addTree(x, y); const t = G.trees[G.trees.length - 1]; if (t && t.x === x && t.y === y) { t.grow = 0; t.wood = 16; G.tver++; } }
  }
}

// ================================================================ buildings
const bWH = b => { const d = B[b.type]; return d && d.ext ? (b.rot ? [d.s, d.s + d.ext] : [d.s + d.ext, d.s]) : [b.s, b.s]; };
function place(type, x, y, team, instant, rot) {
  const d = B[type];
  const b = { kind: 'b', id: nextId++, type, team, x, y, s: d.s, hp: d.hp, maxhp: d.hp, workers: [], built: instant ? 1 : 0, flash: 0, burn: 0, cd: 0 };
  if (d.ext) b.rot = rot & 1;
  const [bw, bh] = bWH(b);
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    const o = G.occ[(y + j) * N + x + i];
    if (o && o.kind === 'tree') removeTree(o);
    G.occ[(y + j) * N + x + i] = b;
  }
  G.buildings.push(b); G.bver++;
  return b;
}
function removeTree(t) { const i = G.trees.indexOf(t); if (i >= 0) G.trees.splice(i, 1); if (G.occ[t.y * N + t.x] === t) G.occ[t.y * N + t.x] = null; G.tver++; }
function destroyBuilding(b, silent) {
  if (b.type === 'tunnelpit') for (const t of G.tunnels || []) if (t.pid === b.id && t.ph !== 'closed') t.lost = true;   // the entrance falls: the order ends, no damage later
  if (RECRUIT[b.type]) { const tm = G.teams[b.team]; if (tm && tm.rass) { tm.rass = tm.rass.filter(a => a.bid !== b.id); flagGC(tm); } }   // only this building's entries go
  if (!G.buildings.includes(b)) return;
  for (const q of G.buildings.slice()) if (q.on === b.id) destroyBuilding(q, true);
  if (!silent && WALK_Z[b.type] != null) { const tm = G.teams[b.team]; if (tm) tm.breachT = G.t; }
  G.buildings.splice(G.buildings.indexOf(b), 1); G.bver++;
  if (!silent && WALK_Z[b.type] != null && b.type !== 'stairs') for (let j = 0; j < b.s; j++) for (let i = 0; i < b.s; i++) if ((i + j) % 2 === 0 || b.s === 1) fxAdd({ type: 'rubble', x: b.x + i + .5, y: b.y + j + .5, z: 0, life: 120, seed: (b.x + i) * 7 + b.y + j });
  { const [bw, bh] = bWH(b); for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) if (G.occ[(b.y + j) * N + b.x + i] === b) G.occ[(b.y + j) * N + b.x + i] = null; }
  if (B[b.type].show) for (const u of G.units) if (u.watch === b.id) { u.watch = null; u.watchT = 0; }
  for (const w of b.workers) { w.job = null; w.st = 'idle'; w.path = null; }
  for (const u of G.units.slice()) if (u.L === 1 && u.x >= b.x && u.x < b.x + b.s && u.y >= b.y && u.y < b.y + b.s) { if (U[u.type].tw) { u.silent = true; killUnit(u); continue; } u.L = 0; u.path = null; damage(u, 15); }
  const c = bCenter(b);
  for (let i = 0; i < 6 + b.s * 4; i++) fxAdd({ type: 'dust', x: c.x + rnd(-b.s / 2, b.s / 2), y: c.y + rnd(-b.s / 2, b.s / 2), z: rnd(0, 1.5), life: rnd(.8, 1.8), r: rnd(6, 16) });
  fxAdd({ type: 'snd', name: 'collapse', x: c.x, y: c.y, v: .7 });
  if (G.selB === b) G.selB = null;
  if (!silent && G.teams[b.team] && G.teams[b.team].human) {
    G.teams[b.team].stats.blost++;
    const pos = { x: b.x + b.s / 2, y: b.y + b.s / 2 };
    if (b.type === 'gate') { notify(b.team, 'Das Tor ist gefallen!', 1, 'adv_gate', 20, pos); fxAdd({ type: 'snd', name: 'gatecrash', x: pos.x, y: pos.y }); }
    else if (WALK_Z[b.type] != null) notify(b.team, 'Die Mauer ist durchbrochen!', 1, 'adv_breach', 30, pos);
    else notify(b.team, B[b.type].name + ' wurde zerstört!', 1, b.type === 'granary' || b.type === 'armory' ? 'ev_' + b.type + '_lost' : 'ev_building_lost', 20, pos);
  }
}
function bCenter(b) { return { x: b.x + b.s / 2, y: b.y + b.s / 2 }; }
function distToB(x, y, b) { return dist(x, y, clamp(x, b.x, b.x + b.s), clamp(y, b.y, b.y + b.s)); }
function count(type, team) { let n = 0; for (const b of G.buildings) if (b.type === type && b.team === team) n++; return n; }
function housing(team) { return Math.max(10, (CFG.peasants || 10) + 4) + count('hovel', team) * B.hovel.housing; }
function canPlace(type, x, y, team, rot) {
  const d = Object.prototype.hasOwnProperty.call(B, type) ? B[type] : null;
  if (!d) return 'Unbekannter Gebäudetyp';
  const FW = d.ext ? (rot & 1 ? d.s : d.s + d.ext) : d.s, FH = d.ext ? (rot & 1 ? d.s + d.ext : d.s) : d.s;
  if (!Number.isInteger(x) || !Number.isInteger(y)) return 'Ungültige Position';
  if (d.req && G && !G.buildings.some(b => b.team === team && b.type === d.req && b.built >= 1)) return 'Erst ' + B[d.req].name + ' bauen';
  if ((type === 'moat' || type === 'pit') && G && !G.buildings.some(b => b.team === team && b.built >= 1 && (WALK_Z[b.type] != null || b.type === 'keep') && distToB(x + .5, y + .5, b) <= 4.5)) return 'Nur direkt an der eigenen Burgmauer (bis 4 Felder)';
  if (type !== 'siegetent' && G && G.units.some(u => hostile(u.team, team) && !u.dead && u.type !== 'peasant' && !u.under && dist(u.x, u.y, x + d.s / 2, y + d.s / 2) < 7 + d.s / 2)) return 'Feinde in der Nähe – hier kann gerade nicht gebaut werden';
  if (type === 'drawbridge') { const o = inb(x, y) && G.occ[y * N + x]; if (!o || o.kind !== 'b' || o.type !== 'moat' || o.team !== team) return 'Nur auf den eigenen Burggraben'; }
  if (x < 0 || y < 0 || x + FW > N || y + FH > N) return 'Außerhalb der Karte';
  if (type !== 'siegetent') for (const tm of G.teams) if (tm && tm.keep && hostile(team, tm.id) && dist(x, y, tm.keep.x + 2, tm.keep.y + 2) < (tm.ai ? 14 : 9)) return 'Zu nah an einer feindlichen Burg';
  let iron = 0, stone = 0, grass = 0, pitch = 0;
  for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) {
    const k = (y + j) * N + x + i, t = G.T[k], o = G.occ[k];
    if (o && o.kind === 'b') {
      if ((GATES.includes(type) || INWALL.includes(type)) && (o.type === 'wall' || o.type === 'lowwall') && o.team === team && o.built >= 1) continue;   // gates and towers can be set straight into the wall
      if (type === 'drawbridge' && o.type === 'moat' && o.team === team) continue;
      if (type === 'brazier' && d.s === 1 && BRAZIER_ON.includes(o.type) && o.team === team && o.built >= 1) { if (G.buildings.some(q => q.on && q.x === x && q.y === y)) return 'Hier steht schon ein Feuerbecken'; return null; }
      return 'Platz belegt';
    }
    for (const tm of G.teams) if (tm && tm.campfire && Math.floor(tm.campfire.x) === x + i && Math.floor(tm.campfire.y) === y + j) return 'Lagerfeuer im Weg';
    if (t === WATER) return 'Wasser';
    if (t === ROCK) return 'Felsgebirge';
    if (t === IRON) iron++; if (t === STONE) stone++; if (t === GRASS) grass++; if (t === PITCH) pitch++;
  }
  { let mn = 99, mx = -99; for (let j = 0; j <= FH; j++) for (let i = 0; i <= FW; i++) { const h = hC(x + i, y + j); if (h < mn) mn = h; if (h > mx) mx = h; } if (mx - mn > (WALK_Z[type] != null ? 1.2 : .75)) return 'Zu steil – such ebenen Boden'; }
  const near = want => { for (let j = -1; j <= d.s; j++) for (let i = -1; i <= d.s; i++) if (inb(x + i, y + j) && G.T[(y + j) * N + x + i] === want) return true; return false; };
  if (type === 'ironmine') { if (!iron && !near(IRON)) return 'Muss auf oder neben Eisenerz stehen'; if (stone) return 'Felsen'; return null; }
  if (type === 'quarry') { if (!stone && !near(STONE)) return 'Muss auf oder neben Felsen stehen'; if (iron) return 'Eisenerz'; return null; }
  if (type === 'pitchrig') { if (!pitch && !near(PITCH)) return 'Muss auf oder neben einem Pechfeld stehen'; return null; }
  if (pitch) return 'Pechfeld – nur für den Pechsieder';
  if (iron) return 'Eisenerz – nur für Eisenminen';
  if (stone) return 'Felsen – nur für Steinbrüche';
  if (['orchard', 'wheatfarm', 'hopfarm'].includes(type) && grass < Math.ceil(d.s * d.s / 2)) return 'Braucht grünen Oasenboden';
  if ((type === 'stockpile' || type === 'granary') && G.teams[team] && G.teams[team].human) { const own = G.buildings.filter(b => b.team === team && b.type === type); if (own.length && !own.some(b => (x + d.s === b.x || b.x + b.s === x) && y < b.y + b.s && b.y < y + d.s || (y + d.s === b.y || b.y + b.s === y) && x < b.x + b.s && b.x < x + d.s)) return (type === 'granary' ? 'Muss direkt an einen bestehenden Kornspeicher angrenzen' : 'Muss direkt an ein bestehendes Lager angrenzen'); }
  for (const u of G.units) if (hostile(u.team, team) && u.x >= x && u.x < x + d.s && u.y >= y && u.y < y + d.s) return 'Feinde im Weg';
  return null;
}
function affordable(cost, res, mult = 1) { if (!cost || !res || !Number.isFinite(mult) || mult < 0) return false; for (const k of Object.keys(cost)) { const need = cost[k] * mult, have = res[k]; if (!Number.isFinite(need) || need < 0 || !Number.isFinite(have) || have < need) return false; } return true; }
function pay(cost, res, mult = 1) { for (const k in cost) res[k] -= cost[k] * mult; }
function costStr(cost) { return Object.entries(cost).map(([k, v]) => v + ' ' + RES_NAMES[k]).join(', ') || 'kostenlos'; }
function costHtml(cost) { const e = Object.entries(cost); return e.length ? e.map(([k, v]) => `<span><img src="${icon(k)}" alt="">${v}</span>`).join('') : '<span>frei</span>'; }
const DIG_T = 8;   // seconds one ordinary soldier needs for one moat tile
function digRate(t) {   // who can dig and how fast – light foot fast, heavy armour slow; riders, engines, the lord and assassins do not dig
  const d = U[t]; if (!d || t === 'lord' || t === 'peasant' || t === 'assassin' || d.mounted || d.dog || d.siege || d.crew || d.tw || d.ram || d.tower || d.shield || d.fixed) return 0;
  return ['firestarter', 'tunneler', 'ladderman', 'spearman', 'engineer'].includes(t) ? 1.35 : ['swordsman', 'pikeman', 'templar', 'saracen'].includes(t) ? .55 : 1;
}
const undug = (b, team) => !!b && b.kind === 'b' && b.type === 'moat' && b.built < 1 && b.team === team && G.buildings.includes(b);
function moatSegment(b0, max = 400) {   // the connected stretch of marked moat
  const out = [b0], seen = new Set([b0.id]);
  for (let i = 0; i < out.length && out.length < max; i++) { const b = out[i]; for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const o = inb(b.x + k, b.y + j) && G.occ[(b.y + j) * N + b.x + k]; if (o && !seen.has(o.id) && undug(o, b0.team)) { seen.add(o.id); out.push(o); } } }
  return out;
}
function nextDig(u) {   // the nearest marked tile with the fewest diggers
  let best = null, bs = 1e9;
  for (const b of G.buildings) { if (b.type !== 'moat' || b.built >= 1 || b.team !== u.team) continue; const d = dist(u.x, u.y, b.x + .5, b.y + .5); if (d > 10) continue; let n = 0; for (const v of G.units) if (v !== u && v.digId === b.id) n++; const sc = d + n * 2.5; if (sc < bs) { bs = sc; best = b; } }
  return best;
}
function digTick(u, dt) {
  let b = bById(u.digId);
  if (!undug(b, u.team)) { b = nextDig(u); if (!b) { u.digId = null; u.working = false; guard(u); return false; } u.digId = b.id; u.path = null; u.digBad = 0; }
  const r = digRate(u.type); if (!r) { u.digId = null; return false; }
  if (u.L === 0 && Math.floor(u.x) === b.x && Math.floor(u.y) === b.y) {
    u.working = true; u.path = null; u.target = null;
    b.built = Math.min(1, b.built + dt * r / DIG_T);
    if (Math.random() < dt * .6) fxAdd({ type: 'dust', x: u.x + rnd(-.3, .3), y: u.y + rnd(-.3, .3), z: .1, life: .7, r: 5 });
    if (b.built >= 1) { G.bver++; pushOut(b); fxAdd({ type: 'snd', name: 'build', x: b.x, y: b.y, team: u.team, v: .4 }); }
    return true;
  }
  u.working = false;
  if (!u.path || u.pi >= u.path.length) {
    if (!pathTo(u, goalTile(b.x, b.y, 0), b.x + .5, b.y + .5) || (u.path && u.path.partial)) {
      u.digBad = (u.digBad || 0) + 1; u.path = null;
      if (u.digBad > 3) { u.digId = null; notify(u.team, U[u.type].name + ' kommt nicht an den Graben heran.', 1, null, 10); return false; }
      return true;
    }
  }
  moveAlong(u, dt); return true;
}
function musterSpot(u, bar, pos) {   // no rally flag: fresh recruits take free places near the door instead of standing on one another
  const spots = tilesAround(Math.floor(pos.x), Math.floor(pos.y), 0, 48, u.team).filter(([x, y]) => { const o = G.occ[y * N + x]; return !(o && o.kind === 'b') && dist(x + .5, y + .5, pos.x, pos.y) >= 1.4; });
  if (!spots.length) { u.home = { x: pos.x, y: pos.y, L: 0 }; return; }
  const taken = new Set(); for (const v of G.units) if (v.team === u.team && v !== u && v.type !== 'peasant' && v.home) taken.add(Math.floor(v.home.x) + ',' + Math.floor(v.home.y));
  const pick = spots.find(([x, y]) => !taken.has(x + ',' + y)) || spots[(bar.mN = (bar.mN || 0) + 1) % spots.length];
  u.home = { x: pick[0] + .5, y: pick[1] + .5, L: 0 }; u.st = 'move'; pathTo(u, goalTile(pick[0], pick[1], 0), u.home.x, u.home.y);
}
function pushOut(b) {
  if (!B[b.type].walk) for (const u of G.units) if (u.L === 0 && u.x >= b.x && u.x < b.x + b.s && u.y >= b.y && u.y < b.y + b.s) { const p = freeNear(u.x, u.y, u.team); u.x = p.x; u.y = p.y; u.path = null; }
  return b;
}
function repairCost(b) {   // stone for stone buildings, wood for wooden ones – in proportion to the damage
  const c = B[b.type].cost || {}, base = c.stone ? ['stone', c.stone] : c.wood ? ['wood', c.wood] : ['stone', 4], miss = 1 - b.hp / b.maxhp;
  return { [base[0]]: Math.max(1, Math.ceil(base[1] * miss * (WALK_Z[b.type] != null ? 1.5 : 1))) };
}
const canRepair = b => b && b.built >= 1 && b.type !== 'keep' && !B[b.type].flat && b.hp < b.maxhp * .98 && !(b.burn > 0) && !b.repair;
function layoutRot(tm, x, y, s) {   // the computer's gatehouse turns with the wall drawn in its plan
  const L = new Set(); for (const e of tm.layout || []) if (e[0] === 'wall' || e[0] === 'lowwall') L.add(e[1] + ',' + e[2]);
  const W = (X, Y) => L.has(X + ',' + Y) ? 1 : 0; let ax = 0, ay = 0;
  for (let j = 0; j < s; j++) { ax += W(x - 1, y + j) + W(x + s, y + j); ay += W(x + j, y - 1) + W(x + j, y + s); }
  return ay > ax ? 1 : ay < ax ? 0 : gateRot(x, y, s, tm.id);
}
function gateRot(x, y, s, team) {   // 0: the wall runs along x (as drawn), 1: along y (mirrored)
  const W = (X, Y) => { const o = inb(X, Y) && G.occ[Y * N + X]; return o && o.kind === 'b' && o.team === team && (o.type === 'wall' || o.type === 'lowwall') ? 1 : 0; };
  let ax = 0, ay = 0; for (let j = 0; j < s; j++) { ax += W(x - 1, y + j) + W(x + s, y + j); ay += W(x + j, y - 1) + W(x + j, y + s); }
  return ay > ax ? 1 : 0;
}
const INWALL = ['tower', 'greattower', 'lookout'];   // towers that may stand in place of wall pieces
function replaceUnder(type, x, y, team) {   // gate into wall, drawbridge onto moat: the old pieces make room (stone refunded)
  const d = B[type]; let n = 0;
  for (let j = 0; j < d.s; j++) for (let i = 0; i < d.s; i++) {
    const o = G.occ[(y + j) * N + x + i];
    if (o && o.kind === 'b' && o.team === team && (((GATES.includes(type) || INWALL.includes(type)) && (o.type === 'wall' || o.type === 'lowwall')) || (type === 'drawbridge' && o.type === 'moat'))) { G.buildings.splice(G.buildings.indexOf(o), 1); G.occ[(y + j) * N + x + i] = null; n++; for (const q of G.buildings.slice()) if (q.on === o.id) destroyBuilding(q, true); }
  }
  if (n) G.bver++;
  return n;
}
function placeAttached(type, x, y, team) {   // a brazier standing on top of a wall/tower: no ground tile of its own
  const host = G.occ[y * N + x], d = B[type];
  const b = { kind: 'b', id: nextId++, type, team, x, y, s: 1, hp: d.hp, maxhp: d.hp, workers: [], built: 0, flash: 0, burn: 0, cd: 0, on: host.id };
  G.buildings.push(b); G.bver++; return b;
}
function thickLine(pts, type) {   // wall thickness 2/3: extra rows on the inner side (towards the keep)
  const w = (type === 'wall' || type === 'lowwall' || type === 'moat') ? (G.wallW || 1) : 1; if (w < 2 || pts.length < 2) return pts;
  const k = T() && T().keep, cx = k ? k.x + 2 : 0, cy = k ? k.y + 2 : 0, seen = new Set(pts.map(p => p[0] + ',' + p[1])), out = pts.slice();
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1], horiz = Math.abs(bx - ax) >= Math.abs(by - ay);
  for (const [x, y] of pts) for (let i = 1; i < w; i++) {
    const nx = horiz ? x : x + (cx > x ? i : -i), ny = horiz ? y + (cy > y ? i : -i) : y, key = nx + ',' + ny;
    if (!seen.has(key)) { seen.add(key); out.push([nx, ny]); }
  }
  return out;
}
function wallLine(x0, y0, x1, y1, rect) {
  if (rect) {
    const pts = [], xa = Math.min(x0, x1), xb = Math.max(x0, x1), ya = Math.min(y0, y1), yb = Math.max(y0, y1);
    for (let x = xa; x <= xb; x++) { pts.push([x, ya]); if (yb !== ya) pts.push([x, yb]); }
    for (let y = ya + 1; y < yb; y++) { pts.push([xa, y]); if (xb !== xa) pts.push([xb, y]); }
    return pts;
  }
  const pts = []; const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy, x = x0, y = y0;
  for (let n = 0; n < 400; n++) {   // 4-connected: a diagonal step gets an extra tile, so wall pieces always share a side
    pts.push([x, y]); if (x === x1 && y === y1) break; const e2 = 2 * err, mx = e2 > -dy, my = e2 < dx;
    if (mx && my) { if (dx >= dy) pts.push([x + sx, y]); else pts.push([x, y + sy]); }
    if (mx) { err -= dy; x += sx; } if (my) { err += dx; y += sy; }
  }
  return pts;
}
function spawnPoint(b, team) {
  // a tile next to the building that is actually connected to the castle (not boxed in by water/trees)
  if (b.spawnPt && walkCost(Math.floor(b.spawnPt.x), Math.floor(b.spawnPt.y), 0, team, false) > 0) return b.spawnPt;
  const tm = G.teams[team], home = tm.campfire || bCenter(tm.keep), ring = [];
  for (let y = b.y - 1; y <= b.y + b.s; y++) for (let x = b.x - 1; x <= b.x + b.s; x++) if ((x < b.x || x >= b.x + b.s || y < b.y || y >= b.y + b.s) && walkCost(x, y, 0, team, false) > 0) ring.push([x, y]);
  ring.sort((p, q) => dist(p[0], p[1], home.x, home.y) - dist(q[0], q[1], home.x, home.y));
  for (const [x, y] of ring) { const p = findPath(x + .5, y + .5, 0, goalNear(home.x, home.y, 2.5, 0), home.x, home.y, team, { ground: true, max: 4000 }); if (p && !p.partial || dist(x, y, home.x, home.y) < 3) { b.spawnPt = { x: x + .5, y: y + .5 }; return b.spawnPt; } }
  return freeNear(b.x + b.s + .5, b.y + b.s + .5, team);
}
function freeNear(x, y, team) {
  for (let r = 0; r < 8; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const tx = Math.floor(x) + i, ty = Math.floor(y) + j;
    if (inb(tx, ty) && walkCost(tx, ty, 0, team, false) > 0) return { x: tx + .5, y: ty + .5 };
  }
  return { x, y };
}

// ================================================================ pathfinding (ground / wall-walk layers)
function walkCost(x, y, L, team, breach, climb) {
  if (!inb(x, y)) return -1;
  const k = y * N + x, t = G.T[k], o = G.occ[k];
  if (L === 1) {
    if (!o || o.kind !== 'b' || WALK_Z[o.type] == null || o.built < 1) return -1;
    if (o.team === team) return 1;
    if (o.type === 'keep') return 1;   // enemies can storm the keep platform too – through the door
    return hostile(o.team, team) && ladderAccess(team, x, y) ? 1 : -1;
  }
  if (t === WATER || t === STONE || t === IRON || t === ROCK) return -1;
  if (!o) return 1;
  if (o.kind === 'tree') return -1;
  if (o.type === 'drawbridge') return o.up ? (breach && hostile(o.team, team) ? 12 : -1) : 1;
  if (o.type === 'moat' && o.built < 1) return 1;   // only marked, not dug yet
  if (B[o.type].walk) return 1;
  if (GATES.includes(o.type) && !hostile(o.team, team)) { if (o.lock) return -1; if (o.s >= 3 && (o.rot ? y - o.y : x - o.x) !== 1) return -1; return 1; }
  if (hostile(o.team, team) && o.type !== 'keep') { if (climb && WALK_Z[o.type] != null) return 3; if (breach) return 12; }
  return -1;
}
function gateStep(x, y, nx, ny) {   // a gatehouse is crossed straight along its passage – no cutting in from the side or across the pillars
  const a = G.occ[y * N + x], b = G.occ[ny * N + nx], bad = o => o && o.kind === 'b' && GATES.includes(o.type) && (o.rot ? ny !== y : nx !== x);
  return !bad(a) && !bad(b);
}
function gateNear(path, i) {   // the gatehouse this path node lies in, or lines up with just before or after it
  const n = path[i];
  for (const j of [i, i - 1, i + 1]) {
    const p = path[j]; if (!p || p[2] !== 0) continue;
    const o = G.occ[p[1] * N + p[0]]; if (!(o && o.kind === 'b' && GATES.includes(o.type))) continue;
    if (j === i) return o;
    const a = o.rot ? n[1] - o.y : n[0] - o.x; if (n[2] === 0 && a >= 0 && a < o.s) return o;
  }
  return null;
}
const gateOf = (x, y) => { const o = inb(Math.floor(x), Math.floor(y)) && G.occ[Math.floor(y) * N + Math.floor(x)]; return o && o.kind === 'b' && GATES.includes(o.type) ? o : null; };
const gateMid = o => (o.rot ? o.y : o.x) + o.s / 2 + (GATE_ARCH[o.type] || GATE_ARCH.gate)[4];   // where the archway's middle line runs (the painted arch sits a little off centre)
const laneOff = (o, x, y) => (o.rot ? y : x) - gateMid(o);   // sideways distance from the middle of the archway
const archDepth = (o, x, y) => (o.rot ? x - o.x : y - o.y) - o.s + (GATE_ARCH[o.type] || GATE_ARCH.gate)[3];   // < 0: behind the front facade, inside the tunnel
function ladderAccess(team, x, y) {
  const Ls = G.ladders; if (!Ls || !Ls.length) return false;
  for (const l of Ls) if (l.team === team && Math.abs(l.wx - x) + Math.abs(l.wy - y) <= 12) return true;
  return false;
}
function keepDoor(k) { return { x: k.x + Math.floor(k.s / 2), y: k.y + k.s - 1 }; }
function isLink(x, y, team) {
  if (!inb(x, y)) return false;
  const o = G.occ[y * N + x];
  if (!(o && o.kind === 'b' && LINK[o.type] && o.built >= 1)) return false;
  if (o.type === 'keep') { const d = keepDoor(o); return x === d.x && y === d.y; }   // the keep is entered through its door, by anyone
  return o.team === team || (hostile(o.team, team) && ladderAccess(team, x, y));
}
let PF_BIG = false;   // player orders may search the whole map, automatic re-plans get a smaller budget
const PF = { g: new Float32Array(NN * 2), from: new Int32Array(NN * 2), stamp: new Uint32Array(NN * 2), closed: new Uint32Array(NN * 2), cur: 0, wv: new Float32Array(NN * 2), ws: new Uint32Array(NN * 2), wst: 0 };   // wv/ws: walking costs, worked out once per search
function findPath(sx, sy, sL, goal, hx, hy, team, opt = {}) {
  sx = clamp(Math.floor(sx), 0, N - 1); sy = clamp(Math.floor(sy), 0, N - 1);
  const breach = !!opt.breach, ground = !!opt.ground, climb = !!opt.climb, maxNodes = opt.max || (PF_BIG ? Math.round(NN * 1.1) : 9000);
  const st = ++PF.cur; const { g, from, stamp, closed } = PF;
  const hk = [], hf = [];
  const push = (k, f) => { hk.push(k); hf.push(f); let i = hk.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= hf[i]) break; let t = hf[p]; hf[p] = hf[i]; hf[i] = t; t = hk[p]; hk[p] = hk[i]; hk[i] = t; i = p; } };
  const pop = () => {
    const top = hk[0], lk = hk.pop(), lf = hf.pop();
    if (hk.length) { hk[0] = lk; hf[0] = lf; let i = 0; for (; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < hk.length && hf[l] < hf[m]) m = l; if (r < hk.length && hf[r] < hf[m]) m = r; if (m === i) break; let t = hf[m]; hf[m] = hf[i]; hf[i] = t; t = hk[m]; hk[m] = hk[i]; hk[i] = t; i = m; } }
    return top;
  };
  let cur = 0;
  if (PF.wv.length !== NN * 2) { PF.wv = new Float32Array(NN * 2); PF.ws = new Uint32Array(NN * 2); }
  const wst = ++PF.wst, wv = PF.wv, ws = PF.ws;
  const wc = (x, y, L) => { const k = L * NN + y * N + x; if (ws[k] === wst) return wv[k]; const v = walkCost(x, y, L, team, breach, climb); ws[k] = wst; wv[k] = v; return v; };
  const relax = (nk, ng, nx, ny) => { if (stamp[nk] === st && ng >= g[nk]) return; stamp[nk] = st; g[nk] = ng; from[nk] = cur; push(nk, ng + dist(nx, ny, hx, hy) * 1.05); };
  const s = sL * NN + sy * N + sx; g[s] = 0; stamp[s] = st; from[s] = -1; push(s, 0);
  let best = s, bestH = 1e9, n = 0;
  const lad = !ground && G.ladders && G.ladders.some(l => l.team === team) ? G.ladders.filter(l => l.team === team) : null;   // once per search, not once per node
  while (hk.length && n++ < maxNodes) {
    cur = pop();
    if (closed[cur] === st) continue; closed[cur] = st;
    const L = cur >= NN ? 1 : 0, k = cur - L * NN, x = k % N, y = (k / N) | 0;
    if (goal(x, y, L)) return build(cur);
    const h = dist(x, y, hx, hy); if (h < bestH) { bestH = h; best = cur; }
    const linkHere = !ground && L === 1 && isLink(x, y, team);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy, diag = dx && dy;
      if (!inb(nx, ny)) continue;
      const nk = ny * N + nx;
      const c = wc(nx, ny, L);
      if (c > 0 && (L || gateStep(x, y, nx, ny)) && !(diag && L === 0 && (wc(x + dx, y, 0) !== 1 || wc(x, y + dy, 0) !== 1)))
        relax(L * NN + nk, g[cur] + c * (diag ? 1.414 : 1), nx, ny);
      if (ground || diag) continue;
      if (L === 0 && isLink(nx, ny, team)) relax(NN + nk, g[cur] + 1.5, nx, ny);
      if (linkHere) { const c0 = walkCost(nx, ny, 0, team, breach); if (c0 > 0) relax(nk, g[cur] + c0 + .5, nx, ny); }
    }
    if (lad) for (const l of lad) {
      if (L === 0 && l.x === x && l.y === y) relax(NN + l.wy * N + l.wx, g[cur] + 2, l.wx, l.wy);
      else if (L === 1 && l.wx === x && l.wy === y) relax(l.y * N + l.x, g[cur] + 2, l.x, l.y);
    }
  }
  return best === s ? null : Object.assign(build(best), { partial: true });
  function build(k) { const p = []; while (k !== s && k >= 0) { const L = k >= NN ? 1 : 0, kk = k - L * NN; p.push([kk % N, (kk / N) | 0, L]); k = from[k]; } return p.reverse(); }
}
const goalNear = (cx, cy, r, gl = 0) => (x, y, L) => L === gl && dist(x + .5, y + .5, cx, cy) <= r;
const goalTile = (tx, ty, tl) => (x, y, L) => x === tx && y === ty && L === tl;
const goalB = b => (x, y, L) => L === 0 && x >= b.x - 1 && x <= b.x + b.s && y >= b.y - 1 && y <= b.y + b.s && !(x >= b.x && x < b.x + b.s && y >= b.y && y < b.y + b.s);
function pathTo(u, goal, hx, hy, opt = {}) {
  if (u.type === 'peasant' || U[u.type].crew || U[u.type].mounted) opt.ground = true;
  if (U[u.type].climb) opt.climb = true;
  const hk = Math.round(hx) * 4096 + Math.round(hy);
  if (!PF_BIG && u.pfBadK === hk && G.t < u.pfBadT) {   // the same goal was out of reach a moment ago: no new search (hundreds of soldiers sent onto water used to search every two seconds)
    const P = u.pfBadP; if (P && u.path === P && u.pi < P.length) { u.repath = 1; return true; }   // still walking the best try
    u.path = null; u.pi = 0; return false;
  }
  const p = findPath(u.x, u.y, u.L, goal, hx, hy, u.team, opt);
  u.path = p; u.pi = 0; u.repath = 1.6 + Math.random() * .9;
  if (!p || p.partial) { u.pfBadK = hk; u.pfBadT = G.t + 4 + Math.random() * 2; u.pfBadP = p; } else u.pfBadK = -1;
  return !!p;
}

// ================================================================ units
function spawnUnit(type, team, x, y) {
  const d = U[type];
  const u = { kind: 'u', id: nextId++, type, team, x, y, z: 0, L: 0, hp: d.hp, maxhp: d.hp, cd: 0, path: null, pi: 0, st: 'idle', anim: Math.random() * 8, face: 1, up: false, scan: Math.random() * .5, repath: 0, carry: null, wander: 0, atkT: 0, ammo: 'stone' };
  G.units.push(u);
  return u;
}
function spawnOnTop(b, type, tx, ty) {
  tx = tx ?? b.x + Math.floor(Math.random() * b.s); ty = ty ?? b.y + Math.floor(Math.random() * b.s);
  const u = spawnUnit(type, b.team, tx + .5 + rnd(-.2, .2), ty + .5 + rnd(-.2, .2));
  u.L = 1; u.z = WALK_Z[b.type]; guard(u); return u;
}
// a new peasant steps out of the keep's door, bows once to his lord, then walks to the campfire
function newcomer(tm) {
  const k = tm.keep; if (!k) return spawnUnit('peasant', tm.id, tm.arrive.x, tm.arrive.y);
  const d = freeNear(k.x + k.s / 2, k.y + k.s + .3, tm.id), u = spawnUnit('peasant', tm.id, d.x, d.y);
  u.bow = 1.6; u.emerge = .5; u.face = 1; u.path = null;
  return u;
}
function killUnit(u) {
  if (u.dead) return; u.dead = true;
  const i = G.units.indexOf(u); if (i >= 0) G.units.splice(i, 1);
  if (u.job) { const w = u.job.workers; const k = w.indexOf(u); if (k >= 0) w.splice(k, 1); }
  if (u.tree) u.tree.claimed = false;
  G.selUnits = G.selUnits.filter(v => v !== u);
  if (!u.silent) fxAdd({ type: 'corpse', x: u.x, y: u.y, z: u.z, life: 7, team: u.team, utype: u.type, face: u.face });
  if (G.teams[u.team] && G.teams[u.team].human && u.type !== 'peasant' && !u.silent) G.teams[u.team].stats.lost++;
  if (u.type === 'peasant' && !u.silent && u.killer != null && G.teams[u.team]) {   // a peasant killed by the enemy: counted, reported, and his workplace stands empty
    const tm = G.teams[u.team]; tm.stats.peasants = (tm.stats.peasants || 0) + 1; tm.monthKilled = (tm.monthKilled || 0) + 1; tm.lastKill = { x: u.x, y: u.y };
    if (u.job) u.job.warn = 'Arbeiter getötet';
    if (u.carry) fxAdd({ type: 'text', x: u.x, y: u.y, z: 1, life: 1.5, txt: (u.order && u.order.n || 1) + ' ' + RES_NAMES[u.carry] + ' verloren', team: u.team });
  }
  if (u.killer != null && G.teams[u.killer] && G.teams[u.killer].stats) G.teams[u.killer].stats.kills++;
  if (u.type === 'lord') lordDied(u.team);
  else if (G.teams[u.team] && G.teams[u.team].human && !u.silent) { for (const ai of G.teams) if (ai && ai.ai && ai.alive && ai.keep && hostile(ai.id, u.team) && dist(u.x, u.y, ai.keep.x, ai.keep.y) < 14 && Math.random() < .3) { notify(u.team, null, 0, lordVoice(ai.id, 'mock'), 90); break; } }
}
function zAt(x, y, L) { if (L !== 1) return 0; const o = G.occ[Math.floor(y) * N + Math.floor(x)]; return o && o.kind === 'b' ? (WALK_Z[o.type] || 0) : 0; }

function moveAlong(u, dt) {
  if (!u.path || u.pi >= u.path.length) return 'done';
  const [tx, ty, L] = u.path[u.pi];
  const o = G.occ[ty * N + tx];
  if (L === 0) {
    const climb = !!U[u.type].climb;
    const c = walkCost(tx, ty, 0, u.team, true, climb);
    if (c < 0) { u.path = null; return 'blocked'; }
    if (c > 1 && o && o.kind === 'b' && hostile(o.team, u.team) && !(climb && WALK_Z[o.type] != null)) return o;
  } else if (walkCost(tx, ty, 1, u.team) < 0) { u.path = null; return 'blocked'; }
  if (L === 0 && G.wear && u.type !== 'ox') { const k = ty * N + tx, v = G.wear[k], nv = Math.min(1, v + dt * .012); G.wear[k] = nv; if ((nv * 5 | 0) !== (v * 5 | 0)) (G.wearDirty || (G.wearDirty = new Set())).add(((tx / CH) | 0) + ',' + ((ty / CH) | 0)); }
  const nd = u.path[u.pi]; let gx = nd[3] ?? tx + .5, gy = nd[4] ?? ty + .5;   // the last node may carry an exact standing spot
  const gq = L === 0 && nd[3] == null && gateNear(u.path, u.pi); if (gq) { if (gq.rot) gy = gateMid(gq); else gx = gateMid(gq); }   // through a gate: right down the middle of the archway, from the step before to the step after
  const dx = gx - u.x, dy = gy - u.y, d = Math.hypot(dx, dy);
  const climbing = U[u.type].climb && L === 0 && o && o.kind === 'b' && WALK_Z[o.type] != null && u.z < WALK_Z[o.type] - .25;
  const sp = U[u.type].speed * dt * (L === 1 ? .85 : 1) * (u.sick > 0 ? .7 : 1) * (u.drunk > 0 ? .6 : 1) * (climbing ? .22 : 1);
  if (L !== u.L && !u.inKeep && ((o && o.kind === 'b' && o.type === 'keep') || (G.occ[Math.floor(u.y) * N + Math.floor(u.x)] || {}).type === 'keep')) { u.inKeep = 1.1; u.x = gx; u.y = gy; }   // through the door: unseen for a moment, then on top (or back out)
  if (u.inKeep > 0) { u.inKeep -= dt; if (u.inKeep > 0) { u.moving = false; return 'moving'; } u.inKeep = 0; u.pi++; u.L = L; u.z = L ? WALK_Z.keep : 0; return 'moving'; }
  if (d <= sp) { u.x = gx; u.y = gy; u.pi++; u.L = L; }
  else { u.x += dx / d * sp; u.y += dy / d * sp; if (d < .6) u.L = L; }
  const sdx = dx - dy, sdy = dx + dy;
  if (Math.abs(sdx) > .02) u.face = sdx > 0 ? 1 : -1;
  if (Math.abs(sdy) > .02) u.up = sdy < 0;
  if (Math.abs(sdx) + Math.abs(sdy) > .03) u.oct = octOf(sdx, sdy / 2);
  u.anim += dt * 11 * U[u.type].speed / 1.6; u.moving = true;
  return 'moving';
}
// columns: no armour, leather, metal, armoured horse
const DMG_VS = { arrow: [1, .65, .3, .35], bolt: [1, .9, .75, .8], sling: [1, .5, .2, .2], spear: [1, .8, .5, .8], pike: [1, .9, .7, 1.45], mace: [1, 1, .8, .8], sword: [1, 1, .85, .85], fire: [1, 1, .8, .8], blunt: [1, .7, .4, .4] };
const ATK_CLASS = { archer: 'arrow', arabarcher: 'arrow', horsearcher: 'arrow', crossbowman: 'bolt', slinger: 'sling', spearman: 'spear', pikeman: 'pike', maceman: 'mace', monk: 'mace', swordsman: 'sword', knight: 'sword', templar: 'sword', saracen: 'sword', lord: 'sword', desertwarrior: 'sword', assassin: 'sword', firethrower: 'fire' };
function armorClass(v) { const d = v && v.kind === 'u' && U[v.type]; if (!d || !d.armor) return 0; return d.mounted ? 3 : d.armor === 'heavy' ? 2 : 1; }
function armorMul(at, v) { const c = armorClass(v); return c ? (DMG_VS[ATK_CLASS[at]] || DMG_VS.blunt)[c] : 1; }
function canHit(u, v) { const d = U[u.type]; if (d.ram || d.ladder || d.tower || d.shield || v.under) return false; if (d.ranged || d.siege) return true; return u.L === v.L; }
const UG = new Map();
function buildUGrid() { UG.clear(); for (const u of G.units) { if (u.dead) continue; const k = ((u.x / 4) | 0) * 4096 + ((u.y / 4) | 0); let a = UG.get(k); if (!a) UG.set(k, a = []); a.push(u); } }
function unitsNear(x, y, r, cb) {   // calls cb for every unit in the grid cells around (x,y) – callers still check the exact distance
  const x0 = Math.max(0, ((x - r) / 4) | 0), x1 = ((x + r) / 4) | 0, y0 = Math.max(0, ((y - r) / 4) | 0), y1 = ((y + r) / 4) | 0;
  for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) { const a = UG.get(cx * 4096 + cy); if (a) for (let i = 0; i < a.length; i++) if (cb(a[i]) === true) return true; }
  return false;
}
function enemiesNear(u, r) {
  if (inPeace()) return null;   // peace time: nobody looks for a fight
  const pacted = G.pacts && G.pacts.length ? v => !!pactOf(u.team, v.team) : null;
  let best = null, bd = r; const mr = U[u.type].minRange || 0;
  if (U[u.type].ram || U[u.type].ladder || U[u.type].tower || U[u.type].shield) return null;
  unitsNear(u.x, u.y, r, v => {
    if (!hostile(v.team, u.team) || v.dead || v.under || !canHit(u, v) || (v === u.noReach && G.t < u.noReachT) || (pacted && pacted(v))) return;
    const d = dist(u.x, u.y, v.x, v.y);
    if (d < bd && d >= mr) { bd = d; best = v; }
  });
  return best;
}
function buildingNear(u, r, economyOnly) {
  let best = null, bd = r; const mr = U[u.type].minRange || 0;
  for (const b of G.buildings) {
    if (!hostile(b.team, u.team) || b.type === 'keep' || B[b.type].flat) continue;
    if (economyOnly && !B[b.type].wood) continue;
    const d = distToB(u.x, u.y, b); if (d < bd && d >= mr) { bd = d; best = b; }
  }
  return best;
}
function structNear(u, r) {
  let best = null, bd = r;
  for (const b of G.buildings) { if (!hostile(b.team, u.team) || b.type === 'keep' || B[b.type].walk) continue; const d = distToB(u.x, u.y, b) - (b.type === 'gate' ? 2 : 0); if (d < bd) { bd = d; best = b; } }
  return best;
}
function wallNear(u, r) {
  let best = null, bd = r;
  for (const b of G.buildings) { if (!hostile(b.team, u.team) || WALK_Z[b.type] == null || b.type === 'stairs' || b.type === 'keep' || b.built < 1) continue; const d = distToB(u.x, u.y, b) + (b.type === 'wall' ? 0 : 3); if (d < bd) { bd = d; best = b; } }
  return best;
}
function placeLadder(u, b) {
  if (b.type === 'keep') return false;
  const fx = Math.floor(u.x), fy = Math.floor(u.y);
  if (walkCost(fx, fy, 0, u.team, false) < 0) return false;
  let best = null, bd = 9;   // straight against a wall face (no corner-wise ladders); step aside to a free tile if needed
  for (let j = 0; j < b.s; j++) for (let i = 0; i < b.s; i++) for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const wx = b.x + i, wy = b.y + j, gx = wx + ax, gy = wy + ay; if (G.occ[gy * N + gx] === b || walkCost(gx, gy, 0, u.team, false) < 0) continue;
    if (G.ladders.some(l => l.wx === wx && l.wy === wy)) continue;
    const d = Math.abs(gx - fx) + Math.abs(gy - fy); if (d < bd) { bd = d; best = [wx, wy, gx, gy]; }
  }
  if (!best || bd > 2) return false;
  G.ladders.push({ x: best[2], y: best[3], wx: best[0], wy: best[1], team: u.team });
  u.silent = true; killUnit(u);
  for (const v of G.units) if (v.team === u.team && (v.st === 'wave' || v.st === 'amove' || v.ordered)) v.repath = 0;
  fxAdd({ type: 'snd', name: 'build', x: fx, y: fy, v: .6 });
  if (G.teams[b.team] && G.teams[b.team].human) notify(b.team, 'Leitern an der Mauer!', 1, 'adv_ladder', 40, { x: fx, y: fy });
  return true;
}
function ffOf(team) {
  const tm = G.teams[team]; if (!tm || !tm.human) return 0;
  if (NET.mode === 'client') return tm.ff || 0;
  const sec = Math.floor(G.t); if (tm.ffAt === sec) return tm.ff;
  tm.ffAt = sec; let pts = 0;
  const funN = {};
  for (const b of G.buildings) if (b.team === team && b.built >= 1) { const d = B[b.type]; if (d.fun && (funN[b.type] = (funN[b.type] || 0) + 1) > 2) continue; pts += (d.good || 0) - (d.bad || 0); }   // at most two of each attraction count
  tm.ff = clamp(Math.round(pts * 20 / Math.max(20, peasants(team).length)), -5, 5);
  return tm.ff;
}
const workMul = team => (1 + ffOf(team) * 0.08) * (G && G.storm > 0 ? 1.5 : 1);      // good things slow the work, bad things speed it up
const dmgMul = team => 1 + ffOf(team) * 0.04;       // good things raise morale
function nearBrazier(u) {   // cached per archer for a moment
  if ((u.brzT = (u.brzT || 0) - .1) > 0) return u.brz;
  u.brzT = 1.5; u.brz = G.buildings.some(b => b.type === 'brazier' && b.team === u.team && b.built >= 1 && dist(b.x + .5, b.y + .5, u.x, u.y) < 5.2);
  return u.brz;
}
const FIRE_ARCHERS = ['archer', 'arabarcher', 'horsearcher'];
function rangeOf(u) {
  const d = U[u.type]; if (!d.ranged) return d.range;
  if (u.L === 1) { const o = G.occ[Math.floor(u.y) * N + Math.floor(u.x)]; return d.range + (o && TOWER_RANGE[o.type] || 2); }
  return d.range;
}
function canShootGround(u) { const d = U[u.type]; return !!(d && (d.ranged || d.firepot || (d.siege && !d.ram && !d.tower && !d.shield && !d.ladder) || (d.tw && !d.antiSiege)) && !(d.crew && (u.crew ?? d.crew) < d.crew)); }
function attack(u, tgt) {
  const d = U[u.type];
  if (u.cd > 0) return;
  u.cd = d.cd * rnd(.9, 1.1);
  const tc = tgt.kind === 'b' ? bCenter(tgt) : tgt.kind === 'g' ? { x: tgt.x + rnd(-.7, .7), y: tgt.y + rnd(-.7, .7) } : tgt;   // shooting at a spot scatters a little
  u.face = (tc.x - tc.y) - (u.x - u.y) > 0 ? 1 : -1; u.up = ENGINE_UP(u) ? (tc.x + tc.y) - (u.x + u.y) < -.05 : false; u.oct = octOf((tc.x - tc.y) - (u.x - u.y), ((tc.x + tc.y) - (u.x + u.y)) / 2);   // engines turn their front to the target
  u.atkT = ATK_DUR;
  const dd = tgt.kind === 'b' ? distToB(u.x, u.y, tgt) : dist(u.x, u.y, tgt.x, tgt.y), mul = dmgMul(u.team);
  if (d.ladder) { if (tgt.kind === 'b' && WALK_Z[tgt.type] != null) placeLadder(u, tgt); return; }
  if (d.tw) {   // tower engines: the ballista shoots a heavy bolt, the mangonel a spray of stones; no ammunition needed
    const z0 = u.z + 1;
    if (d.antiSiege) G.proj.push({ kind: 'arrow', bolt: 1, x: u.x, y: u.y, z: z0, sx: u.x, sy: u.y, sz: z0, tgt, tx: tc.x, ty: tc.y, tz: tgt.kind === 'u' ? tgt.z + .7 : .8, t: 0, dur: Math.max(.3, dd / 24), dmg: d.dmg, team: u.team, rot: 0 });
    else for (let i = 0; i < 5; i++) G.proj.push({ kind: 'stone', small: 1, x: u.x, y: u.y, z: z0, sx: u.x, sy: u.y, sz: z0, tgt: null, tx: tc.x + rnd(-1.3, 1.3), ty: tc.y + rnd(-1.3, 1.3), tz: 0, t: -i * .04, dur: Math.max(.8, dd / 9), team: u.team, bld: d.bld, dmg: d.dmg, rot: 0 });
    fxAdd({ type: 'snd', name: d.antiSiege ? 'arrow' : 'catapult', x: u.x, y: u.y, v: .8 });
    return;
  }
  if (d.siege) {
    let ammo = u.ammo;
    const tm = G.teams[u.team];
    if (tm.human) { if (u.shots == null) u.shots = d.shots; if (u.shots <= 0) { u.cd = 1.5; u.atkT = 0; notify(u.team, d.name + ' hat keine Munition mehr – Nachladen kostet 10 Stein.', 1, 'adv_noammo', 30, { x: u.x, y: u.y }); return; } u.shots--; }
    if (ammo === 'cow') { if (tm.ai || tm.res.cows > 0) { if (!tm.ai) tm.res.cows--; } else ammo = 'stone'; }
    const tx = tc.x + rnd(-.6, .6), ty = tc.y + rnd(-.6, .6);
    G.proj.push({ kind: ammo, x: u.x, y: u.y, z: d.fixed ? 3 : 1.5, sx: u.x, sy: u.y, sz: d.fixed ? 3 : 1.5, tgt: null, tx, ty, tz: 0, t: 0, dur: Math.max(1.2, dd / (d.fixed ? 8 : 7)), team: u.team, bld: d.bld, dmg: d.dmg, rot: 0, big: d.fixed ? 1 : 0 });
    fxAdd({ type: 'snd', name: 'catapult', x: u.x, y: u.y });
  } else if (d.firepot && dd > 1.4) {
    G.proj.push({ kind: 'fire', small: 1, x: u.x, y: u.y, z: u.z + 1.2, sx: u.x, sy: u.y, sz: u.z + 1.2, tgt: null, tx: tc.x + rnd(-.3, .3), ty: tc.y + rnd(-.3, .3), tz: 0, t: 0, dur: Math.max(.6, dd / 6), team: u.team, bld: d.bld, dmg: d.dmg, rot: 0 });
  } else if (d.ranged && dd > 1.6) {
    const z0 = u.z + 1.1;
    G.proj.push({ kind: 'arrow', x: u.x, y: u.y, z: z0, sx: u.x, sy: u.y, sz: z0, tgt, tx: tc.x, ty: tc.y, tz: tgt.kind === 'u' ? tgt.z + .7 : tgt.kind === 'g' ? .05 : .8, at: u.type, t: -0.25, dur: Math.max(.35, dd / (u.type === 'crossbowman' ? 20 : 14)), dmg: d.dmg * mul * (u.L === 1 ? 1.2 : 1) * armorMul(u.type, tgt) * (FIRE_ARCHERS.includes(u.type) && nearBrazier(u) ? 1.25 : 1), team: u.team, rot: 0, stone: d.sling ? 1 : 0, fire: FIRE_ARCHERS.includes(u.type) && nearBrazier(u) ? 1 : 0 });
    if (d.sling) fxAdd({ type: 'snd', name: 'arrow', x: u.x, y: u.y, v: .35 });
    if (!d.sling && Math.random() < .35) fxAdd({ type: 'snd', name: u.type === 'crossbowman' ? 'bolt_1' : 'arrow_' + (1 + Math.floor(Math.random() * 3)), x: u.x, y: u.y, v: .55 });
  } else if (d.arson && tgt.kind === 'b') {
    igniteB(tgt); damage(tgt, 8, u);
  } else {
    const castle = tgt.kind === 'b' && WALK_Z[tgt.type] != null && !d.ram;   // stone walls: swords and spears barely scratch them, maces and the lord a bit more
    damage(tgt, tgt.kind === 'b' ? d.bld * (castle ? (u.type === 'maceman' || u.type === 'lord' ? .35 : .15) : 1) : d.dmg * mul * (d.ranged ? 0.35 : 1) * armorMul(u.type, tgt), u);
    if (d.ram && tgt.kind === 'b' && G.teams[tgt.team] && G.teams[tgt.team].human) notify(tgt.team, 'Ein Rammbock hämmert gegen die Burg!', 1, 'adv_ram', 40);
    if (Math.random() < .3) fxAdd({ type: 'snd', name: d.ram ? 'collapse' : 'sword', x: u.x, y: u.y, v: d.ram ? .5 : .6 });
  }
}
function damage(tgt, amt, src) {
  if (src && src.team != null && tgt.team != null && hostile(src.team, tgt.team) && peaceBetween(src.team, tgt.team)) return;
  if (tgt.kind === 'b') {
    if (tgt.type === 'keep') return;
    tgt.hp -= amt; tgt.flash = .15;
    const tm = G.teams[tgt.team];
    if (tm && tm.human && !B[tgt.type].flat && src && src.team != null && hostile(src.team, tgt.team)) {   // only a real enemy is an attack (a fire is not)
      if (tgt.type === 'granary' || tgt.type === 'armory') notify(tgt.team, B[tgt.type].name + ' wird angegriffen!', 1, 'ev_' + tgt.type + '_attack', 30, fmtPos(tgt));
      else notify(tgt.team, 'Die Burg wird angegriffen!', 1, 'adv_attack', 35, { x: tgt.x + tgt.s / 2, y: tgt.y + tgt.s / 2 });
      for (const a of G.teams) if (a && a.human && a.id !== tgt.team && !hostile(a.id, tgt.team)) notify(a.id, 'Dein Verbündeter wird angegriffen!', 1, 'adv_ally', 60);
    }
    if (tm && tm.ai && src && G.teams[src.team] && G.teams[src.team].human && !tm.aiS.taunted.hit) { tm.aiS.taunted.hit = 1; notify(src.team, null, 0, lordVoice(tgt.team, 'hit')); }
    if (tgt.hp <= 0) destroyBuilding(tgt);
    return;
  }
  if (tgt.dead || tgt.under) return;
  if ((U[tgt.type].ram || U[tgt.type].tower) && (!src || !U[src.type] || U[src.type].ranged)) amt *= .2;     // rams and towers are covered with hides
  if (src && src.kind === 'u' && U[src.type]) amt *= COMBAT_PACE;   // battles take time: soldiers are not cut down in a blink
  if (src && src.kind === 'u' && U[src.type] && U[src.type].ranged && !tgt.moving) { if (tgt.form === 'wall' && !U[tgt.type].ranged) amt *= .7; else if (tgt.form === 'loose') amt *= .85; }   // shields up / spread out
  tgt.hp -= amt; tgt.flash = .15; tgt.hitT = G.t;
  if (src && src.kind === 'u' && U[src.type] && !tgt.target && !tgt.retreat && tgt.st !== 'move' && tgt.type !== 'peasant' && !U[tgt.type].siege && canHit(tgt, src)) tgt.target = src;
  if (tgt.type === 'lord' && tgt.hp < tgt.maxhp * .5) {
    const tm = G.teams[tgt.team];
    if (tm && tm.human) notify(tgt.team, 'Der Burgherr ist verwundet!', 1, 'adv_lordhurt', 60);
    else if (tm) for (const h of G.teams) if (h && h.human && hostile(h.id, tgt.team)) { if (tm.lk === 'kadar') notify(h.id, tm.name + ' wankt!', 0, 'adv_emirhurt', 120); notify(h.id, null, 0, lordVoice(tgt.team, 'hurt'), 120); }
  }
  if (tgt.type === 'peasant' && src && src.team != null && hostile(src.team, tgt.team)) notify(tgt.team, 'Unsere Bauern werden angegriffen!', 1, 'adv_peasant_attack', 30, { x: tgt.x, y: tgt.y });
  if (tgt.hp <= 0) { if (src && src.team != null && hostile(src.team, tgt.team)) tgt.killer = src.team; killUnit(tgt); }   // own stones, fire or pitch are no enemy
}

function updateUnit(u, dt) {
  u.cd -= dt; u.moving = false; if (u.atkT > 0) u.atkT -= dt; if (u.flash > 0) u.flash -= dt;
  if (u.sick > 0) { u.sick -= dt; u.hp -= 3 * dt; if (u.hp <= 0) { killUnit(u); return; } }
  if (u.type === 'lord' && u.hp < u.maxhp && G.t - (u.hitT ?? -99) > 8) u.hp = Math.min(u.maxhp, u.hp + u.maxhp * .012 * dt);   // the lord catches his breath between fights
  let zt = zAt(u.x, u.y, u.L);
  if (u.L === 0 && U[u.type].climb) { const o = G.occ[Math.floor(u.y) * N + Math.floor(u.x)]; if (o && o.kind === 'b' && WALK_Z[o.type] != null) zt = WALK_Z[o.type]; }
  const climbUp = U[u.type].climb && u.L === 0 && zt > u.z + .15;
  u.climb = climbUp || (U[u.type].climb && u.L === 0 && zt < u.z - .15) ? zt : 0;
  u.z += (zt - u.z) * Math.min(1, dt * (u.climb ? 1.1 : 10));
  if (u.L === 1 && walkCost(Math.floor(u.x), Math.floor(u.y), 1, u.team) < 0 && !(u.path && u.pi < u.path.length)) u.L = 0;
  const tm = G.teams[u.team];
  if (u.type === 'peasant' && tm && (tm.human || tm.ai)) return updatePeasant(u, dt);
  const d = U[u.type];
  if (u.target && (u.target.dead || (u.target.kind === 'b' && !G.buildings.includes(u.target)))) { u.target = null; if (u.ordered) { u.ordered = false; if (u.st === 'idle') guard(u); } }
  if (u.target && u.target.kind === 'u' && !canHit(u, u.target)) {
    const o = G.occ[Math.floor(u.target.y) * N + Math.floor(u.target.x)];
    u.target = o && o.kind === 'b' && hostile(o.team, u.team) && u.ordered ? o : null;
  }
  if (d.tw) { if (u.towerB == null && u.L === 1) { const o = G.occ[Math.floor(u.y) * N + Math.floor(u.x)]; if (o && o.kind === 'b' && o.type === 'greattower') u.towerB = o.id; } const tb = u.towerB != null && bById(u.towerB); if (tb) { u.x = tb.x + tb.s / 2; u.y = tb.y + tb.s / 2; u.path = null; } }   // a tower engine sits in the middle of its tower
  if (d.crew && (u.crew ?? d.crew) < d.crew) { u.target = null; u.path = null; u.st = 'idle'; return; }   // no crew: the engine stands still
  if (d.eng) { u.working = false; if (u.task && engTask(u, dt)) return; }
  if (d.tunnel && tunnelTick(u, dt)) return;
  if (u.digId != null && digTick(u, dt)) return;
  if (u.st === 'move') {
    const r = moveAlong(u, dt);
    if (r !== 'moving') { u.st = 'idle'; guard(u); }
    return;
  }
  if (d.tower) { towerTick(u, dt); return; }
  if (d.shield) { if (u.path && u.pi < u.path.length) moveAlong(u, dt); return; }
  // ladder carriers: walk to a hostile wall and raise the ladder
  if (d.ladder) {
    if ((!u.target || u.target.kind !== 'b') && (u.st === 'wave' || u.st === 'amove')) u.target = wallNear(u, 60);
    if (u.target && u.target.kind === 'b' && WALK_Z[u.target.type] != null) {
      if (distToB(u.x, u.y, u.target) <= 1.35 && placeLadder(u, u.target)) return;
      u.repath -= dt;
      if (!u.path || u.repath <= 0 || u.pi >= u.path.length) { u.repath = 2; if (!pathTo(u, goalB(u.target), u.target.x + .5, u.target.y + .5)) u.target = null; }
      if (moveAlong(u, dt) !== 'moving') u.path = null;
      return;
    }
    u.target = null;
  }
  const stance = u.stance || 'def';
  const leash = u.type === 'lord' ? (tm && tm.ai ? 2.5 : 7) : stance === 'aggr' ? 14 : stance === 'hold' ? 1 : 8;
  if (u.st === 'idle' && !u.ordered && u.home && !u.retreat && dist(u.x, u.y, u.home.x, u.home.y) > leash) {
    u.retreat = true; u.target = null; pathTo(u, goalNear(u.home.x, u.home.y, 1, u.home.L || 0), u.home.x, u.home.y);
  }
  if (u.retreat) {
    u.target = null;
    if (dist(u.x, u.y, u.home.x, u.home.y) < 1.6 || moveAlong(u, dt) !== 'moving') u.retreat = false;
    return;
  }
  if (!u.home && !u.ordered && u.st === 'idle' && !u.target && !(u.path && u.pi < u.path.length)) guard(u);   // a soldier without orders holds where he stands
  u.scan -= dt;
  if (u.scan <= 0) {
    u.scan = .5;
    let sight = Math.max(d.sight || 6, rangeOf(u) + 1);
    if (stance === 'aggr') sight += 5;
    if (stance === 'hold' && u.st === 'idle') sight = rangeOf(u) + .3;
    if (d.tw) { if (!u.ordered) u.target = (d.antiSiege ? G.units.find(v => hostile(v.team, u.team) && !v.dead && !v.under && (U[v.type].siege || U[v.type].ram || U[v.type].tower || U[v.type].shield) && dist(u.x, u.y, v.x, v.y) <= d.range) : null) || enemiesNear(u, d.range) || null; }
    else if (d.siege) { if (!u.ordered) u.target = buildingNear(u, d.range) || enemiesNear(u, d.range) || null; }
    else if (d.ram) { if (!u.ordered) u.target = structNear(u, 3) || null; }
    else if (d.arson) { if (!u.ordered || !u.target) u.target = buildingNear(u, sight, true) || enemiesNear(u, 2) || u.target; }
    else if (!u.target || (u.target.kind === 'b' && !u.ordered)) { const e = u.st === 'wave' && tm && tm.ai && aiTac(tm).focus ? smartFoe(u, sight) : enemiesNear(u, sight); if (e && (u.ordered || u.st === 'wave' || u.st === 'amove' || !u.home || dist(e.x, e.y, u.home.x, u.home.y) <= leash + rangeOf(u))) u.target = e; }
  }
  if (u.target && !u.ordered && u.home && u.st === 'idle' && u.target.kind === 'u' && dist(u.target.x, u.target.y, u.home.x, u.home.y) > leash + rangeOf(u) + 2) { u.target = null; u.retreat = true; pathTo(u, goalNear(u.home.x, u.home.y, 1, u.home.L || 0), u.home.x, u.home.y); return; }
  if (u.target) {
    const t = u.target;
    const dd = t.kind === 'b' ? distToB(u.x, u.y, t) : dist(u.x, u.y, t.x, t.y);
    if (dd <= rangeOf(u) && !(d.minRange && dd < d.minRange)) { attack(u, t); return; }
    if ((u.L === 1 || stance === 'hold') && !u.ordered && u.st === 'idle') { u.target = null; return; }
    if (d.fixed) { if (u.ordered && G.teams[u.team] && G.teams[u.team].human) notify(u.team, 'Das Ziel ist außer Reichweite des Triboks (' + d.minRange + '–' + d.range + ' Felder).', 1, null, 10); u.target = null; u.ordered = false; return; }
    u.repath -= dt;
    const tc = t.kind === 'b' ? bCenter(t) : t;
    if (!u.path || u.repath <= 0 || u.pi >= u.path.length) {
      const reach = d.siege ? d.range - 1 : Math.max(1, Math.min(rangeOf(u), 5)), close = d.minRange && dd < d.minRange;
      const goal = close ? (x, y, L) => L === 0 && dist(x + .5, y + .5, tc.x, tc.y) >= d.minRange + .6 && dist(x + .5, y + .5, tc.x, tc.y) <= reach : t.kind === 'b' && !d.siege ? goalB(t) : goalNear(tc.x, tc.y, reach, 0);
      const away = close ? { x: u.x + (u.x - tc.x) / Math.max(.1, dd) * (d.minRange + 1), y: u.y + (u.y - tc.y) / Math.max(.1, dd) * (d.minRange + 1) } : tc;   // too close: roll back to the minimum range
      if (!pathTo(u, goal, away.x, away.y, { breach: !G.teams[u.team].human || u.ordered })) { if (t.kind === 'u') { u.noReach = t; u.noReachT = G.t + 6; } u.target = null; return; }
    }
    const r = moveAlong(u, dt);
    if (typeof r === 'object') attack(u, r);
    return;
  }
  if (u.ordered) { u.ordered = false; if (!u.home && u.st === 'idle') guard(u); }
  if (u.st === 'wave' || u.st === 'amove') {
    if (u.raid) { const b = buildingNear(u, 80, true); if (b) { u.target = b; u.ordered = true; return; } }
    let goal = u.goal;
    if (u.st === 'wave') { const tg = G.teams[u.goalTeam]; if (!tg || !tg.alive) u.goalTeam = pickWaveTarget(u.team); goal = G.teams[u.goalTeam] && G.teams[u.goalTeam].lord; }
    if (!goal || goal.dead) { u.st = 'idle'; guard(u); return; }
    if (u.mw && u.st === 'wave') {   // gather first (and with "siege first" the foot soldiers wait a while longer)
      const A = tm && tm.aiS, M = A && A.mw && A.mw.id === u.mw ? A.mw : null;
      if (!M) u.mw = 0;
      else if (!M.go || (M.meleeT && G.t < M.meleeT && !d.ranged)) {
        if (dist(u.x, u.y, M.x, M.y) > 2.6) { u.repath -= dt; if (!u.path || u.pi >= u.path.length || u.repath <= 0) { u.repath = 10; if (!pathTo(u, goalNear(M.x, M.y, 2.2, 0), M.x, M.y, { max: 30000 })) { u.mw = 0; return; } } moveAlong(u, dt); }
        else { u.path = null; if (!M.hold) u.mw = 0; }
        return;
      } else { u.mw = 0; u.path = null; }
    }
    if (u.st === 'amove' && dist(u.x, u.y, goal.x, goal.y) < 1.5) { u.st = 'idle'; guard(u); return; }
    u.repath -= dt;
    if (!u.path || u.pi >= u.path.length || u.repath <= 0) { pathTo(u, goalNear(goal.x, goal.y, 1.2, 0), goal.x, goal.y, { breach: true, max: 30000 }); u.repath = 14; }
    const r = moveAlong(u, dt);
    if (typeof r === 'object') { if (d.bld > 1 || u.type === 'lord') attack(u, r); else { u.target = r; u.ordered = true; } }
    return;
  }
  if (!u.home) guard(u);
  u.homeT = (u.homeT || 0) - dt;
  if (u.path && u.pi < u.path.length) { if (moveAlong(u, dt) !== 'moving') u.path = null; }
  else if (u.homeT <= 0 && dist(u.x, u.y, u.home.x, u.home.y) > 2) {
    u.homeT = rnd(2, 3);
    pathTo(u, goalNear(u.home.x, u.home.y, 1.2, u.home.L || 0), u.home.x, u.home.y);
  }
}
// ================================================================ siege: engineers, tents, engines, tunnels
function shieldFor(v) {
  if (U[v.type].shield) return null;
  let best = null, bd = 1.7;
  for (const s of G.units) if (U[s.type].shield && !s.dead && !hostile(s.team, v.team)) { const d = dist(s.x, s.y, v.x, v.y); if (d < bd) { bd = d; best = s; } }
  return best && Math.random() < .8 ? best : null;
}
function walkTo(u, goal, hx, hy, dt) {
  u.repath -= dt;
  if (!u.path || u.repath <= 0 || u.pi >= u.path.length) { u.repath = 2.5; if (!pathTo(u, goal, hx, hy)) return false; }
  const r = moveAlong(u, dt); if (r === 'blocked') u.path = null;
  return true;
}
function engTask(u, dt) {
  const t = u.task;
  if (t.k === 'tent') {
    const b = bById(t.id);
    if (!b || b.type !== 'siegetent') { u.task = null; guard(u); return false; }
    if (distToB(u.x, u.y, b) <= 1.25) { u.path = null; u.working = true; const c = bCenter(b); u.face = (c.x - c.y) - (u.x - u.y) > 0 ? 1 : -1; u.up = false; return true; }
    if (!walkTo(u, goalB(b), b.x + b.s / 2, b.y + b.s / 2, dt)) { u.task = null; guard(u); return false; }
    return true;
  }
  if (t.k === 'man') {
    const e = G.units.find(v => v.id === t.id);
    if (!e || e.dead || !U[e.type].crew || (e.crew ?? U[e.type].crew) >= U[e.type].crew) { u.task = null; guard(u); return false; }
    if (dist(u.x, u.y, e.x, e.y) <= 1.3) {
      e.crew = (e.crew ?? 0) + 1; u.silent = true; killUnit(u);
      if (e.crew >= U[e.type].crew) { guard(e); notify(e.team, U[e.type].name + ' ist bemannt und einsatzbereit.', 0, null, 4, { x: e.x, y: e.y }); }
      return true;
    }
    if (!walkTo(u, goalNear(e.x, e.y, 1.1, e.L || 0), e.x, e.y, dt)) { u.task = null; guard(u); return false; }
    return true;
  }
  u.task = null; return false;
}
function tentWorkers(b) { return G.units.filter(u => u.type === 'engineer' && u.task && u.task.k === 'tent' && u.task.id === b.id); }
function siegeTick(dt) {
  for (const b of G.buildings.slice()) {
    if (b.type !== 'siegetent') continue;
    const need = b.need || 1, ws = tentWorkers(b), tm = G.teams[b.team];
    if (ws.length < need) {   // idle engineers nearby join automatically
      for (const u of G.units) if (ws.length < need && u.type === 'engineer' && u.team === b.team && !u.task && !u.ordered && u.st === 'idle' && dist(u.x, u.y, b.x, b.y) < 40) { u.task = { k: 'tent', id: b.id }; u.path = null; u.home = null; ws.push(u); }
      if (ws.length < need && tm && tm.human && !b.warned) { b.warned = 1; notify(b.team, 'Für ' + U[b.eng].name + ' fehlen Ingenieure (' + ws.length + ' / ' + need + ').', 1, 'sg_noeng', 20, fmtPos(b)); }
    }
    const at = ws.filter(u => u.working).length;
    b.nWorkers = at;
    if (at) b.prog = Math.min(1, (b.prog || 0) + dt / U[b.eng].bt * Math.min(1, at / need) / workMul(b.team));
    if (at && Math.random() < dt * 1.2) fxAdd({ type: 'snd', name: 'build', x: b.x + 1, y: b.y + 1, team: b.team, v: .25 });
    if ((b.prog || 0) >= 1 && at >= need) finishTent(b, ws.filter(u => u.working));
  }
  tunnelSimTick(dt);

}
function finishTent(b, ws) {
  const c = bCenter(b), team = b.team, type = b.eng, aw = b.aiWave;
  destroyBuilding(b, true);
  const e = spawnUnit(type, team, c.x, c.y); e.crew = U[type].crew; e.face = 1;
  for (const w of ws.slice(0, U[type].crew)) { w.silent = true; killUnit(w); }
  for (const w of ws.slice(U[type].crew)) { w.task = null; guard(w); }
  if (aw) { e.st = 'wave'; e.goalTeam = aw.goalTeam; e.stance = 'aggr'; if (aw.ammo) e.ammo = aw.ammo; }
  else { guard(e); notify(team, U[type].name + ' ist fertig!', 0, 'sg_ready', 3, c); }
  fxAdd({ type: 'snd', name: 'build', x: c.x, y: c.y, team, v: .8 });
  for (let i = 0; i < 8; i++) fxAdd({ type: 'dust', x: c.x + rnd(-1, 1), y: c.y + rnd(-1, 1), z: rnd(0, 1), life: rnd(.6, 1.2), r: rnd(6, 12) });
}
function placeTent(team, eng, x, y) {
  const b = place('siegetent', x, y, team, true); pushOut(b);
  b.eng = eng; b.need = U[eng].crew; b.prog = 0; b.hp = b.maxhp;
  return b;
}
function unman(e) {
  const n = e.crew ?? U[e.type].crew; e.crew = 0; e.target = null; e.path = null; e.st = 'idle';
  if (e.docked) undock(e);
  for (let i = 0; i < n; i++) { const p = freeNear(e.x + rnd(-1, 1), e.y + rnd(-1, 1), e.team); guard(spawnUnit('engineer', e.team, p.x, p.y)); }
}
function undock(u) { u.docked = false; G.ladders = G.ladders.filter(l => l.tower !== u.id); }
function towerTick(u, dt) {
  if (u.docked) { if (!G.ladders.some(l => l.tower === u.id)) u.docked = false; else return; }
  let w = u.target && u.target.kind === 'b' && WALK_Z[u.target.type] != null && u.target.type !== 'stairs' && G.buildings.includes(u.target) ? u.target : null;
  if (!w && (u.st === 'wave' || u.st === 'amove')) w = u.target = wallNear(u, 90);
  if (!w) { if (u.path && u.pi < u.path.length) moveAlong(u, dt); return; }
  if (distToB(u.x, u.y, w) <= 1.5) {
    const fx = Math.floor(u.x), fy = Math.floor(u.y); let best = null, bd = 9;
    for (let j = 0; j < w.s; j++) for (let i = 0; i < w.s; i++) { const d = Math.abs(w.x + i - fx) + Math.abs(w.y + j - fy); if (d < bd) { bd = d; best = [w.x + i, w.y + j]; } }
    if (best && walkCost(fx, fy, 0, u.team, false) > 0) {
      G.ladders.push({ x: fx, y: fy, wx: best[0], wy: best[1], team: u.team, tower: u.id }); u.docked = true; u.path = null; { const wx = best[0] + .5, wy = best[1] + .5; u.face = (wx - wy) - (u.x - u.y) > 0 ? 1 : -1; u.up = (wx + wy) - (u.x + u.y) < 0; }
      for (const v of G.units) if (v.team === u.team && (v.st === 'wave' || v.st === 'amove' || v.ordered)) v.repath = 0;
      fxAdd({ type: 'snd', name: 'gatecrash', x: fx, y: fy, v: .5 });
      if (G.teams[w.team] && G.teams[w.team].human) notify(w.team, 'Ein Belagerungsturm hat an der Mauer angelegt!', 1, 'sg_enemytower', 30, { x: fx, y: fy });
      if (G.teams[u.team] && G.teams[u.team].human) notify(u.team, 'Der Belagerungsturm hat angelegt – Truppen können auf die Mauer.', 0, null, 10);
      return;
    }
  }
  for (const h of G.teams) if (h && h.human && hostile(h.id, u.team) && w.team === h.id && distToB(u.x, u.y, w) < 14) notify(h.id, null, 1, 'sg_enemytower', 90);
  if (!walkTo(u, goalB(w), w.x + .5, w.y + .5, dt)) u.target = null;
}
function unitGold(type) { const c = U[type].cost || {}; let g = c.gold || 0; for (const k in c) if (k !== 'gold') g += (PRICES[k] ? PRICES[k][0] : 20) * c[k]; return g; }
function aiPay(tm, cost) {   // the AI pays real prices; missing goods are bought at market price
  if (affordable(cost, tm.res)) { pay(cost, tm.res); return true; }
  let g = 0; for (const k in cost) { if (k === 'gold') g += cost[k]; else g += Math.max(0, cost[k] - (tm.res[k] || 0)) * (PRICES[k] ? PRICES[k][0] : 20); }
  if (tm.res.gold < g) return false;
  for (const k in cost) { if (k === 'gold') continue; const use = Math.min(tm.res[k] || 0, cost[k]); if (use) tm.res[k] -= use; }
  tm.res.gold -= g; return true;
}
function aiLog(tm, m) { const A = tm.aiS; if (!A) return; A.log = A.log || []; A.log.push([Math.round(G.t), m]); if (A.log.length > 14) A.log.shift(); }
function aiSiegeTent(tm, type, target, ammo) {
  if (tm.res.gold < (U[type].cost.gold || 0)) { aiLog(tm, 'Kein Gold für ' + U[type].name); return false; }
  const tg = G.teams[target], goal = tg && (tg.keep ? bCenter(tg.keep) : tg.lord); if (!goal) return false;
  const sp = tm.spawn, dd = Math.max(1, dist(sp.x, sp.y, goal.x, goal.y)), k = Math.min(.35, 9 / dd);
  const cx = Math.round(sp.x + (goal.x - sp.x) * k), cy = Math.round(sp.y + (goal.y - sp.y) * k);
  for (let r = 0; r < 9; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
    const x = cx + i, y = cy + j; if (canPlace('siegetent', x, y, tm.id)) continue;
    tm.res.gold -= U[type].cost.gold || 0; const b = placeTent(tm.id, type, x, y); b.aiWave = { goalTeam: target, ammo }; aiLog(tm, 'Belagerungszelt: ' + U[type].name);
    for (let n = 0; n < U[type].crew; n++) { if (!aiTakePeasant(tm) && n > 0) break; const e = spawnUnit('engineer', tm.id, sp.x + rnd(-1, 2), sp.y + rnd(-.5, 1)); e.task = { k: 'tent', id: b.id }; }
    return true;
  }
  return false;
}
// ---------------------------------------------------------------- tunnels (Kreuzfeste profile, V18.2)
// The player picks only the start; the entrance is a real (flat) map object, the burrow moves underground along a path the
// simulation chooses itself towards the nearest allowed enemy fortification – no range, no preview, no target shown.
const TUN = { maxLen: 24, open: 2.4, down: 1.1, perTile: 1.5, pause: .6, collapse: 2.5, closed: 22 };   // tiles / seconds – Kreuzfeste's own values
const TUNNEL_OK = ['wall', 'lowwall', 'gate', 'biggate', 'tower', 'lookout'];   // great towers, keep and everything else stand firm
const TUNNEL_T = b => b && TUNNEL_OK.includes(b.type);
const tunnelPass = (x, y) => { if (!inb(x, y)) return false; const t = G.T[y * N + x], o = G.occ[y * N + x]; return t !== WATER && t !== ROCK && !(o && o.kind === 'b' && ((o.type === 'moat' && o.built >= 1) || o.type === 'keep' || o.type === 'greattower')); };
function digSpotOk(team, x, y, uid) {   // free, walkable ground – no water, building, wall or other pit
  if (!inb(x, y)) return false;
  const t = G.T[y * N + x], o = G.occ[y * N + x];
  if (t === WATER || t === ROCK || t === STONE || t === IRON || (o && o.kind === 'b') || walkCost(x, y, 0, team, false) <= 0) return false;
  if (G.units.some(u => u.id !== uid && u.digAt && Math.floor(u.digAt.x) === x && Math.floor(u.digAt.y) === y)) return false;
  return true;
}
function tunnelRoute(team, sx, sy) {   // cheapest underground way to the nearest allowed enemy fortification (ties: lowest id)
  const lim = TUN.maxLen * 1.6, best = new Map(), prev = new Map(), open = [[0, sx, sy]], key = (x, y) => y * N + x; best.set(key(sx, sy), 0);
  let hit = null;
  while (open.length) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [c, x, y] = open.splice(bi, 1)[0]; if (c > (best.get(key(x, y)) ?? 1e9)) continue;
    if (hit && c > hit.c) break;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue; const X = x + dx, Y = y + dy; if (!inb(X, Y)) continue;
      if (dx && dy && (!tunnelPass(x + dx, y) || !tunnelPass(x, y + dy))) continue;   // no squeezing between two blocked corners
      const nc = c + (dx && dy ? 1.414 : 1), o = G.occ[key(X, Y)];
      if (o && o.kind === 'b' && TUNNEL_T(o) && hostile(o.team, team) && o.built >= 1) {
        if (!hit || nc < hit.c - 1e-6 || (Math.abs(nc - hit.c) < 1e-6 && o.id < hit.b.id)) hit = { c: nc, b: o, x, y, X, Y };
        continue;
      }
      if (!tunnelPass(X, Y) || nc > lim || nc >= (best.get(key(X, Y)) ?? 1e9)) continue;
      best.set(key(X, Y), nc); prev.set(key(X, Y), key(x, y)); open.push([nc, X, Y]);
    }
  }
  if (!hit) return { pts: [], len: 0, bid: null, ok: false };
  const tiles = []; for (let k = key(hit.x, hit.y); k != null; k = prev.get(k)) tiles.unshift([k % N + .5, Math.floor(k / N) + .5]);
  const raw = [...tiles, [(hit.x + hit.X) / 2 + .5, (hit.y + hit.Y) / 2 + .5]];   // the head stops at the outer face of the wall
  const pts = [raw[0]];   // straighten where the ground allows, so the burrow does not hop from tile to tile
  for (let i = 1; i < raw.length; i++) { const a = pts[pts.length - 1], nx = raw[i + 1]; if (nx && tunnelLine(a, nx)) continue; pts.push(raw[i]); }
  let len = 0; for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  return { pts, len, bid: hit.b.id, ok: len <= TUN.maxLen };
}
function tunnelLine(a, b) { const n = Math.ceil(dist(a[0], a[1], b[0], b[1]) * 3); for (let i = 1; i < n; i++) { const x = Math.floor(a[0] + (b[0] - a[0]) * i / n), y = Math.floor(a[1] + (b[1] - a[1]) * i / n); const o = G.occ[y * N + x]; if (!tunnelPass(x, y) || (o && o.kind === 'b' && TUNNEL_T(o))) return false; } return true; }
function tunnelAt(t, d) {   // position along the route after d tiles
  const p = t.pts; if (!p || !p.length) return { x: t.x, y: t.y };
  for (let i = 1; i < p.length; i++) { const l = dist(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]); if (d <= l) { const k = l ? d / l : 0; return { x: p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k, y: p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k }; } d -= l; }
  return { x: p[p.length - 1][0], y: p[p.length - 1][1] };
}
const tunnelById = id => (G.tunnels || []).find(t => t.id === id);
function tunnelTick(u, dt) {   // the tunneler himself: march to the chosen spot, then he belongs to his tunnel
  u.working = false;
  if (u.dig != null) {
    const t = tunnelById(u.dig);
    if (!t || t.ph === 'closed') { u.dig = null; u.sink = 0; u.under = false; return false; }
    u.path = null; u.target = null; u.x = t.x - .1; u.y = t.y - .1; u.pitX = t.x; u.pitY = t.y;
    u.working = t.ph === 'open'; u.sink = t.ph === 'down' ? clamp(t.t / TUN.down, 0, 1) : t.ph === 'open' ? 0 : 1; u.under = t.ph !== 'open' && t.ph !== 'down';
    return true;
  }
  if (!u.digAt && u.st === 'wave' && G.teams[u.team] && G.teams[u.team].ai && !u.noTunnel) {   // a computer lord's tunneler starts digging near the enemy wall
    const w = wallNear(u, 11);
    if (w && TUNNEL_T(w)) { const x = Math.floor(u.x), y = Math.floor(u.y); if (digSpotOk(u.team, x, y, u.id)) u.digAt = { x: x + .5, y: y + .5 }; else { const f = freeNear(u.x, u.y, u.team); if (digSpotOk(u.team, Math.floor(f.x), Math.floor(f.y), u.id)) u.digAt = { x: Math.floor(f.x) + .5, y: Math.floor(f.y) + .5 }; else u.noTunnel = true; } }
  }
  if (!u.digAt) return false;
  const { x, y } = u.digAt, tx = Math.floor(x), ty = Math.floor(y);
  if (dist(u.x, u.y, x, y) < .45) {
    if (!digSpotOk(u.team, tx, ty, u.id)) { u.digAt = null; u.ordered = false; if (G.teams[u.team] && G.teams[u.team].human) notify(u.team, 'Hier kann nicht gegraben werden – der Platz ist inzwischen belegt.', 1, null, 4); return false; }
    startTunnel(u, tx, ty); return true;
  }
  if (!walkTo(u, goalNear(x, y, .5, 0), x, y, dt)) { u.digAt = null; u.ordered = false; if (G.teams[u.team] && G.teams[u.team].human) notify(u.team, 'Der Tunnelgräber kommt dort nicht hin.', 1, null, 4); return false; }
  return true;
}
function startTunnel(u, x, y) {   // first spade: from now on the order is bound
  const pit = place('tunnelpit', x, y, u.team, true);
  const t = { id: nextId++, team: u.team, uid: u.id, pid: pit.id, x: x + .5, y: y + .5, ph: 'open', t: 0, d: 0, pts: null, len: 0, bid: null, ok: false, snd: 0 };
  G.tunnels.push(t); u.dig = t.id; u.digAt = null; u.path = null; u.target = null; u.ordered = false; u.up = false;
  u.face = Math.random() < .5 ? 1 : -1;
  fxAdd({ type: 'snd', name: '@scrape', x: t.x, y: t.y });
  if (G.teams[u.team] && G.teams[u.team].human) notify(u.team, 'Der Tunnelgräber hat mit dem Graben begonnen.', 0, 'sg_digging', 30, { x: t.x, y: t.y });
}
function tunnelSimTick(dt) {
  for (let i = G.tunnels.length - 1; i >= 0; i--) {
    const t = G.tunnels[i], u = G.units.find(v => v.id === t.uid), pit = G.buildings.find(b => b.id === t.pid);
    t.t += dt;
    if (t.ph === 'closed') { if (t.t > TUN.closed) G.tunnels.splice(i, 1); continue; }
    if (!pit || t.lost || !u || u.dead) { endTunnel(t, u, pit, 'lost'); continue; }   // losses at the entrance come first
    if (t.ph === 'open') {
      if (Math.floor((t.t - dt) / .55) !== Math.floor(t.t / .55)) fxAdd({ type: 'snd', name: Math.random() < .5 ? '@scrape' : '@drop', x: t.x, y: t.y, v: .8 });
      if (Math.random() < dt * 3) fxAdd({ type: 'dust', x: t.x + rnd(-.3, .4), y: t.y + rnd(-.3, .4), z: 0, life: .7, r: 4, soil: 1 });
      if (t.t >= TUN.open) { t.ph = 'down'; t.t = 0; fxAdd({ type: 'snd', name: '@descend', x: t.x, y: t.y }); }
    } else if (t.ph === 'down') {
      if (t.t >= TUN.down) {   // the head is gone: only now the way and the target are decided – and kept
        const r = tunnelRoute(t.team, Math.floor(t.x), Math.floor(t.y));
        t.pts = r.pts; t.len = r.ok ? r.len : Math.min(r.len, TUN.maxLen); t.bid = r.bid; t.ok = r.ok; t.ph = 'under'; t.t = 0;
        G.selUnits = G.selUnits.filter(v => v !== u);
      }
    } else if (t.ph === 'under') {
      if (t.len <= 0) { endTunnel(t, u, pit, 'fail'); continue; }
      const step = t.pts && t.pts.length > 1 ? dt / TUN.perTile / workMul(t.team) : 0, d0 = t.d; t.d = Math.min(t.len, t.d + step);
      if (Math.floor(d0 / 1.6) !== Math.floor(t.d / 1.6)) { fxAdd({ type: 'snd', name: '@under', x: t.x, y: t.y, v: .55 }); const h = tunnelAt(t, t.d); fxAdd({ type: 'snd', name: '@shift', x: h.x, y: h.y, v: .5, near: 1 }); }
      if (t.d >= t.len - 1e-6) { if (t.ok) { t.ph = 'arrive'; t.t = 0; } else endTunnel(t, u, pit, 'fail'); }
    } else if (t.ph === 'arrive') {
      if (t.t >= TUN.pause) {
        const b = G.buildings.find(q => q.id === t.bid), h = tunnelAt(t, t.len);
        if (!b || !hostile(b.team, t.team) || !TUNNEL_T(b)) { endTunnel(t, u, pit, 'fail'); continue; }   // gone or allied meanwhile: no damage elsewhere
        t.hx = h.x; t.hy = h.y; t.ph = 'collapse'; t.t = 0; t.full = b.type === 'wall' || b.type === 'lowwall' || b.hp <= b.maxhp * .7;
        fxAdd({ type: 'snd', name: '@crack', x: h.x, y: h.y });
        for (let k = 0; k < 4; k++) fxAdd({ type: 'dust', x: h.x + rnd(-.3, .3), y: h.y + rnd(-.3, .3), z: rnd(.5, 1.5), life: .5, r: 4, stone: 1 });
      }
    } else if (t.ph === 'collapse') {
      const b = G.buildings.find(q => q.id === t.bid);
      if (!t.applied && t.t >= .4) {   // the result is applied exactly once
        t.applied = 1;
        if (b && hostile(b.team, t.team)) {
          const owner = b.team, c = bCenter(b);
          if (t.full) { destroyBuilding(b); sfx('collapse', c.x, c.y, 1); fxAdd({ type: 'snd', name: 'collapse', x: c.x, y: c.y, v: 1 }); }
          else { damage(b, b.maxhp * .55, { team: t.team }); fxAdd({ type: 'snd', name: '@crack', x: c.x, y: c.y }); }
          for (let k = 0; k < (t.full ? 12 : 4); k++) fxAdd({ type: 'dust', x: c.x + rnd(-1, 1), y: c.y + rnd(-1, 1), z: rnd(0, t.full ? 1.2 : .6), life: rnd(1, 2.2), r: rnd(8, t.full ? 20 : 10), stone: 1 });
          if (G.teams[owner] && G.teams[owner].human) notify(owner, t.full ? 'Ein Tunnel ist eingestürzt – ' + B[b.type].name + ' ist gefallen!' : 'Ein Tunnel hat ' + B[b.type].name + ' schwer beschädigt!', 1, 'sg_collapse', 15, c);
          if (G.teams[t.team] && G.teams[t.team].human) notify(t.team, t.full ? 'Der Tunnel ist eingestürzt – Bresche geschlagen!' : 'Der Tunnel hat das Bauwerk beschädigt.', 0, null, 5, c);
          for (const v of G.units) if (v.team === t.team && (v.st === 'wave' || v.st === 'amove')) v.repath = 0;
        }
      }
      if (t.applied && t.t >= .9 && !t.tail) { t.tail = 1; fxAdd({ type: 'snd', name: '@debris', x: t.hx, y: t.hy, v: .8 }); }
      if (t.t >= TUN.collapse) endTunnel(t, u, pit, 'done');
    }
  }
}
function endTunnel(t, u, pit, why) {   // close the entrance: soft earth slides in; the tunneler does not come back
  if (t.ph === 'closed') return;
  const was = t.ph; t.ph = 'closed'; t.t = 0; t.why = why;
  if (pit && G.buildings.includes(pit)) destroyBuilding(pit, true);
  if (u && !u.dead) { u.silent = true; killUnit(u); }
  fxAdd({ type: 'snd', name: '@close', x: t.x, y: t.y, v: .9 });
  for (let k = 0; k < 5; k++) fxAdd({ type: 'dust', x: t.x + rnd(-.4, .4), y: t.y + rnd(-.4, .4), z: 0, life: rnd(.6, 1.2), r: rnd(5, 9), soil: 1 });
  if (why === 'fail' && G.teams[t.team] && G.teams[t.team].human) notify(t.team, was === 'under' && t.len > 0 ? 'Der Tunnel ist zu lang geworden und eingestürzt – kein Schaden.' : 'Der Tunnel fand kein Ziel und ist eingestürzt – kein Schaden.', 1, null, 4, { x: t.x, y: t.y });
  if (why === 'lost' && G.teams[t.team] && G.teams[t.team].human) notify(t.team, 'Der Tunneleingang ist verloren – der Tunnelgräber mit ihm.', 1, null, 4, { x: t.x, y: t.y });
}
// ---- drawing: dark pit with a lit back rim and spoil, one flat bump wandering through the ground, a short settling trail
function groundTone(x, y) { const t = inb(Math.floor(x), Math.floor(y)) ? G.T[Math.floor(y) * N + Math.floor(x)] : SAND; return t === GRASS ? [96, 120, 52] : [206, 168, 112]; }
const PIT_HX = .613, PIT_HY = .475, PIT_LIP = .64, PIT_W = 1.75;   // hole centre and front lip in the painted pit (fractions of the picture)
function pitImg(t, z, open, front) {   // front: only the part below the hole's front edge, drawn again over the digger's legs
  const im = IMG.tunnel_pit; if (!im) return false;
  const a = toScreen(t.x, t.y), s = .45 + .55 * open, w = TW * z * PIT_W * s, h = w * im.height / im.width, x0 = a.x - w * PIT_HX, y0 = a.y - h * PIT_HY;
  if (front) { const ly = y0 + h * PIT_LIP; ctx.save(); ctx.beginPath(); ctx.rect(x0 - 2, ly, w + 4, h); ctx.clip(); ctx.drawImage(im, x0, y0, w, h); ctx.restore(); }
  else ctx.drawImage(im, x0, y0, w, h);
  return true;
}
function drawPitBack(t, z, open) {
  if (pitImg(t, z, open)) return;
  const a = toScreen(t.x, t.y), [r, g, b] = groundTone(t.x, t.y), s = .35 + .65 * open, w = 15 * z * s, h = 7.5 * z * s;
  const mix = (k, o = 1) => `rgba(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)},${o})`;
  ctx.fillStyle = mix(.78, .55); ctx.beginPath(); ctx.ellipse(a.x + 2 * z, a.y + 1 * z, w * 1.55, h * 1.55, 0, 0, 7); ctx.fill();   // scuffed, lighter-dark ring of churned soil
  for (let i = 0; i < 3; i++) { const ang = 2.4 + i * .5 + hs(t.id, i) * .3, dd = w * (1.25 + hs(i, t.id) * .3); ctx.fillStyle = mix(i % 2 ? .9 : .7, .95); ctx.beginPath(); ctx.ellipse(a.x + Math.cos(ang) * dd, a.y + Math.sin(ang) * dd * .5, w * (.32 + .1 * open), h * (.42 + .1 * open), 0, 0, 7); ctx.fill(); }   // spoil heaps on the sun side
  ctx.fillStyle = mix(1.12, .9); ctx.beginPath(); ctx.ellipse(a.x, a.y - h * .25, w * 1.02, h * .95, 0, Math.PI, 0); ctx.fill();   // bright back edge
  const gr = ctx.createRadialGradient(a.x, a.y + h * .2, 1, a.x, a.y, w); gr.addColorStop(0, 'rgba(14,9,4,.98)'); gr.addColorStop(.6, 'rgba(46,28,12,.95)'); gr.addColorStop(1, mix(.45, .9));
  ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(a.x, a.y, w * .9, h * .85, 0, 0, 7); ctx.fill();
}
function drawPitFront(t, z, open) {
  if (pitImg(t, z, open, true)) return;
  const a = toScreen(t.x, t.y), [r, g, b] = groundTone(t.x, t.y), s = .35 + .65 * open, w = 15 * z * s, h = 7.5 * z * s;
  ctx.fillStyle = `rgb(${Math.round(r * .82)},${Math.round(g * .8)},${Math.round(b * .78)})`;
  ctx.beginPath(); ctx.ellipse(a.x, a.y + h * .35, w * .98, h * .62, 0, 0, Math.PI); ctx.lineTo(a.x - w * .98, a.y + h * .35); ctx.fill();
  ctx.fillStyle = `rgba(${Math.min(255, r + 20)},${Math.min(255, g + 16)},${Math.min(255, b + 10)},.85)`; ctx.beginPath(); ctx.ellipse(a.x - w * .35, a.y + h * .55, w * .3, h * .22, 0, 0, 7); ctx.fill();   // one corner higher, the other trodden flat
}
function drawTunnels(vis) {
  const z = cam.z;
  for (const t of G.tunnels || []) {
    const inView = vis(Math.floor(t.x), Math.floor(t.y));
    if (t.ph === 'closed') {   // a slumped, darker patch – no collision, fades away
      if (!inView) continue; const a = toScreen(t.x, t.y), k = 1 - t.t / TUN.closed, [r, g, b] = groundTone(t.x, t.y);
      if (IMG.tunnel_closed) { const im = IMG.tunnel_closed, w = TW * z * 1.5, h = w * im.height / im.width; ctx.globalAlpha = Math.min(1, k * 1.6); ctx.drawImage(im, a.x - w / 2, a.y - h / 2, w, h); ctx.globalAlpha = 1; continue; }
      ctx.fillStyle = `rgba(${r * .55 | 0},${g * .5 | 0},${b * .45 | 0},${(.55 * k).toFixed(3)})`; ctx.beginPath(); ctx.ellipse(a.x, a.y, 15 * z, 7 * z, 0, 0, 7); ctx.fill();
      continue;
    }
    const open = t.ph === 'open' ? clamp(t.t / TUN.open, 0, 1) : 1;
    if (inView) { drawPitBack(t, z, open); if (t.ph !== 'open' && t.ph !== 'down') drawPitFront(t, z, open); }
    if ((t.ph === 'under' || t.ph === 'arrive') && t.pts && t.pts.length > 1) {   // the wandering bump: lifted ground, light shoulder north-west, thin shadow south-east
      const rise = t.ph === 'under' ? Math.min(1, t.d / .6) : Math.max(0, 1 - t.t / TUN.pause);
      for (let k = 4; k >= 1; k--) {   // just behind it the earth settles back within about a second
        const back = t.d - k * .3; if (back <= .2) continue; const p = tunnelAt(t, back); if (!vis(Math.floor(p.x), Math.floor(p.y))) continue;
        const q = toScreen(p.x, p.y), [r, g, b] = groundTone(p.x, p.y);
        ctx.fillStyle = `rgba(${Math.min(255, r + 18)},${Math.min(255, g + 14)},${Math.min(255, b + 8)},${(.22 * (1 - k / 5)).toFixed(3)})`; ctx.beginPath(); ctx.ellipse(q.x, q.y, (6 - k * .8) * z, (3 - k * .4) * z, 0, 0, 7); ctx.fill();
      }
      const h = tunnelAt(t, t.d); if (!vis(Math.floor(h.x), Math.floor(h.y))) continue;
      const q = toScreen(h.x, h.y), [r, g, b] = groundTone(h.x, h.y), wob = Math.sin(t.d * 9) * .08, R = (10 + wob * 10) * z * rise;
      if (IMG.tunnel_bump) {   // the painted bump, squashed flat and breathing a little as it rises, peaks and sinks
        const im = IMG.tunnel_bump, w = TW * z * (.82 + wob * .5) * rise, hh = w * im.height / im.width * (.42 + .06 * Math.sin(t.d * 4.3));   // a low, modest swell – not a mound
        ctx.globalAlpha = .9; ctx.drawImage(im, q.x - w / 2, q.y - hh * .7, w, hh); ctx.globalAlpha = 1;
        for (let i = 0; i < 2; i++) { const ph = (t.d * 2.3 + i / 2) % 1, ang = hs(i, t.id) * 6.28; ctx.fillStyle = `rgba(${r * .7 | 0},${g * .65 | 0},${b * .55 | 0},${(.8 * (1 - ph)).toFixed(2)})`; ctx.beginPath(); ctx.arc(q.x + Math.cos(ang) * w * .4 * (.7 + ph * .5), q.y + Math.sin(ang) * w * .14 * (.7 + ph * .5), .9 * z, 0, 7); ctx.fill(); }
        continue;
      }
      ctx.fillStyle = `rgba(${r * .62 | 0},${g * .58 | 0},${b * .5 | 0},.55)`; ctx.beginPath(); ctx.ellipse(q.x + 2 * z, q.y + 2 * z, R * 1.05, R * .5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = `rgb(${Math.min(255, r + 14)},${Math.min(255, g + 10)},${Math.min(255, b + 4)})`; ctx.beginPath(); ctx.ellipse(q.x, q.y - 1.5 * z * rise, R, R * .48, 0, 0, 7); ctx.fill();
      ctx.fillStyle = `rgba(255,240,205,${(.35 * rise).toFixed(3)})`; ctx.beginPath(); ctx.ellipse(q.x - R * .3, q.y - 2.4 * z * rise, R * .5, R * .2, -.2, 0, 7); ctx.fill();
      for (let i = 0; i < 3; i++) { const ph = (t.d * 2.3 + i / 3) % 1, ang = hs(i, t.id) * 6.28; ctx.fillStyle = `rgba(${r * .7 | 0},${g * .65 | 0},${b * .55 | 0},${(1 - ph).toFixed(2)})`; ctx.beginPath(); ctx.arc(q.x + Math.cos(ang) * R * (.7 + ph * .6), q.y + Math.sin(ang) * R * .35 * (.7 + ph * .6), 1.4 * z, 0, 7); ctx.fill(); }   // crumbs rolling off
    }
  }
}
// ---- sounds made on the spot (no files): earth scraping, clods, muffled work underground, cracking stone, rolling debris
let NOISE = null;
function procSnd(kind, v) {
  if (!actx || actx.state !== 'running') return;
  if (!NOISE) { NOISE = actx.createBuffer(1, actx.sampleRate * 2, actx.sampleRate); const d = NOISE.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const t0 = actx.currentTime, out = sfxOut();
  const burst = (at, len, type, f, q, gain, sweep) => {
    const s = actx.createBufferSource(), fl = actx.createBiquadFilter(), g = actx.createGain();
    s.buffer = NOISE; s.playbackRate.value = .8 + Math.random() * .4; fl.type = type; fl.frequency.value = f; fl.Q.value = q; if (sweep) fl.frequency.exponentialRampToValueAtTime(sweep, t0 + at + len);
    g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(gain * v, t0 + at + Math.min(.02, len / 4)); g.gain.exponentialRampToValueAtTime(.0005, t0 + at + len);
    s.connect(fl).connect(g).connect(out); s.start(t0 + at, Math.random() * 1.2, len + .05);
  };
  const r = Math.random;
  if (kind === 'scrape') { const n = 3 + (r() * 3 | 0); for (let i = 0; i < n; i++) burst(i * .07 + r() * .03, .08 + r() * .06, 'bandpass', 1400 + r() * 1400, 1.2, .5); burst(n * .07, .12, 'highpass', 3500, .7, .18); }
  else if (kind === 'drop') { burst(0, .18, 'lowpass', 260, 1, .9); burst(.05, .3, 'highpass', 2500, .6, .14); }
  else if (kind === 'descend') { burst(0, .7, 'lowpass', 1600, .8, .45, 300); burst(.1, .45, 'bandpass', 900, 1.5, .2); }
  else if (kind === 'under') { burst(0, .14, 'lowpass', 150, 1.5, .7); if (r() < .6) burst(.18 + r() * .2, .25, 'lowpass', 500, .8, .25); }
  else if (kind === 'shift') { for (let i = 0; i < 4; i++) burst(i * .09 + r() * .05, .05, 'bandpass', 2200 + r() * 1500, 2, .12); }
  else if (kind === 'close') { burst(0, .8, 'lowpass', 900, .9, .6, 200); burst(.35, .4, 'bandpass', 220, 6, .35); }
  else if (kind === 'crack') { for (let i = 0; i < 3; i++) burst(i * .045 + r() * .02, .04, 'highpass', 2800 + r() * 2000, 1, .8); }
  else if (kind === 'debris') { for (let i = 0; i < 9; i++) { const at = .1 + i * .17 + r() * .1; burst(at, .05 + r() * .04, 'bandpass', 1200 + r() * 2200, 2, .5 * (1 - i / 10)); } }
}
// ---------------------------------------------------------------- wildlife
const ANIMAL_CAP = 34;
function animalOk(x, y) { const tx = Math.floor(x), ty = Math.floor(y); if (!inb(tx, ty)) return false; const t = G.T[ty * N + tx]; if (t === WATER || t === ROCK || t === STONE || t === IRON) return false; const o = G.occ[ty * N + tx]; return !o || (o.kind === 'b' && B[o.type].walk); }
function nearKeep(x, y, r) { return G.teams.some(t => t && t.keep && dist(x, y, t.keep.x + 2, t.keep.y + 2) < r); }
function spawnAnimal(x, y, herd) { const a = { id: nextId++, x, y, herd, st: 'graze', t: rnd(1, 6), tx: x, ty: y, hp: 2, meat: 10, face: Math.random() < .5 ? 1 : -1, claim: null }; G.animals.push(a); return a; }
function initAnimals() {
  G.animals = []; let herds = 0;
  const own = isCustom() && CFG.custom.herds;   // the map maker placed the herds himself
  if (own && own.length) { for (let i = 0; i + 1 < own.length; i += 2) { herds++; const x = own[i] + .5, y = own[i + 1] + .5, n = 3 + (i / 2 % 3); for (let k = 0; k < n; k++) { const ax = x + rnd(-1.5, 1.5), ay = y + rnd(-1.5, 1.5); if (animalOk(ax, ay)) spawnAnimal(ax, ay, herds); } } G.breedT = 50; return; }
  for (let tries = 0; tries < 4000 && herds < 7; tries++) {
    const x = 6 + Math.random() * (N - 12), y = 6 + Math.random() * (N - 12);
    if (!animalOk(x, y) || nearKeep(x, y, 20)) continue;
    let grass = 0; for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) if (inb(Math.floor(x) + i, Math.floor(y) + j) && G.T[(Math.floor(y) + j) * N + Math.floor(x) + i] === GRASS) grass++;
    if (grass < 3 && Math.random() < .7) continue;
    herds++; const n = 3 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) { const ax = x + rnd(-1.5, 1.5), ay = y + rnd(-1.5, 1.5); if (animalOk(ax, ay)) spawnAnimal(ax, ay, herds); }
  }
  G.breedT = 50;
}
function animalTick(dt) {
  if (!G.animals) initAnimals();
  for (let i = G.animals.length - 1; i >= 0; i--) {
    const a = G.animals[i];
    if (a.st === 'dead') { a.rot = (a.rot ?? 150) - dt; if (a.rot <= 0 || a.meat <= 0) G.animals.splice(i, 1); continue; }
    // flee from anyone who comes close (hunters included)
    let thr = null, td = 3.6;
    if ((a.scanT = (a.scanT ?? Math.random() * .4) - dt) <= 0) { a.scanT = .35; unitsNear(a.x, a.y, 3.6, u => { if (u.under) return; const d = Math.abs(u.x - a.x) + Math.abs(u.y - a.y); if (d < td) { td = d; thr = u; } }); }
    if (thr && a.st !== 'flee') {
      const dx = a.x - thr.x, dy = a.y - thr.y, l = Math.hypot(dx, dy) || 1;
      a.st = 'flee'; a.t = 2.5; a.tx = a.x + dx / l * 7 + rnd(-1.5, 1.5); a.ty = a.y + dy / l * 7 + rnd(-1.5, 1.5);
      for (const b of G.animals) if (b !== a && b.herd === a.herd && b.st !== 'dead' && b.st !== 'flee' && dist(a.x, a.y, b.x, b.y) < 4) { b.st = 'flee'; b.t = 2.5; b.tx = b.x + dx / l * 7 + rnd(-1, 1); b.ty = b.y + dy / l * 7 + rnd(-1, 1); }
      if (Math.random() < .3) fxAdd({ type: 'snd', name: 'gazelle_flee', x: a.x, y: a.y, v: .45 });
    }
    a.t -= dt;
    if (a.st === 'graze') {
      if (a.t <= 0) {   // wander to a new spot near the herd
        const mates = G.animals.filter(b => b.herd === a.herd && b.st !== 'dead'); let cx = 0, cy = 0; for (const b of mates) { cx += b.x; cy += b.y; } cx /= mates.length; cy /= mates.length;
        const tx = cx + rnd(-3.5, 3.5), ty = cy + rnd(-3.5, 3.5);
        if (animalOk(tx, ty) && !nearKeep(tx, ty, 12)) { a.tx = tx; a.ty = ty; a.st = 'walk'; } else a.t = rnd(1, 3);
      }
    } else {
      const sp = (a.st === 'flee' ? 3.4 : .8) * dt, dx = a.tx - a.x, dy = a.ty - a.y, d = Math.hypot(dx, dy);
      if (d < .15 || a.t < -8 || (a.st === 'flee' && a.t <= 0)) { a.st = 'graze'; a.t = rnd(3, 9); continue; }
      const nx = a.x + dx / d * Math.min(sp, d), ny = a.y + dy / d * Math.min(sp, d);
      if (animalOk(nx, ny)) { a.x = nx; a.y = ny; } else { a.st = 'graze'; a.t = rnd(1, 3); }
      const sdx = dx - dy; if (Math.abs(sdx) > .02) a.face = sdx > 0 ? 1 : -1;
    }
  }
  G.breedT = (G.breedT ?? 50) - dt;
  if (G.breedT <= 0) {   // herds slowly grow back – over-hunting empties the land
    G.breedT = 50;
    const alive = G.animals.filter(a => a.st !== 'dead');
    if (alive.length < ANIMAL_CAP && alive.length >= 2) { const p = alive[Math.floor(Math.random() * alive.length)]; if (alive.some(b => b !== p && b.herd === p.herd)) { const x = p.x + rnd(-1, 1), y = p.y + rnd(-1, 1); if (animalOk(x, y)) spawnAnimal(x, y, p.herd); } }
  }
}
function preyOf(u) { return u.prey != null ? G.animals.find(a => a.id === u.prey) : null; }
function nearestPrey(u, b) {
  const claimed = id => id != null && id !== u.id && G.units.some(v => v.id === id && !v.dead && v.prey != null);
  let best = null, bd = 34;
  for (const a of G.animals || []) {
    if (a.st === 'dead' ? a.meat <= 0 : false) continue;
    if (claimed(a.claim)) continue;
    const d = dist(b.x + 1, b.y + 1, a.x, a.y) + (a.st === 'dead' ? -6 : 0);
    if (d < bd) { bd = d; best = a; }
  }
  return best;
}
const SG = new Map(); let sepSkip = false;
function separate(dt) {   // units standing on each other step apart; a fine grid (one tile per cell) and every other step keep this cheap with a thousand units
  if ((sepSkip = !sepSkip)) { buildUGrid(); return; }
  dt *= 2; SG.clear();
  for (const u of G.units) { if (u.dead || u.under) continue; const k = (u.x | 0) * 4096 + (u.y | 0); let a = SG.get(k); if (!a) SG.set(k, a = []); a.push(u); }
  const f = Math.min(1, dt * 8) * .5;
  for (const a of G.units) {
    if (a.dead || a.under) continue;
    const ax = a.x | 0, ay = a.y | 0, ca = U[a.type].crew;
    for (let cx = ax - 1; cx <= ax + 1; cx++) for (let cy = ay - 1; cy <= ay + 1; cy++) {
      const arr = SG.get(cx * 4096 + cy); if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i]; if (b.id <= a.id || b.dead || a.L !== b.L) continue;
        if ((a.moving || b.moving) && a.team === b.team) continue;   // marching units pass through friends
        const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy, rr = (ca || U[b.type].crew) ? .7 : .3;
        if (d2 < rr * rr && d2 > 1e-6) {
          const d = Math.sqrt(d2), p = (rr - d) * f, nx = dx / d * p, ny = dy / d * p;
          if (canStand(a.x + nx, a.y + ny, a)) { a.x += nx; a.y += ny; }
          if (canStand(b.x - nx, b.y - ny, b)) { b.x -= nx; b.y -= ny; }
        }
      }
    }
  }
  buildUGrid();
}
function canStand(x, y, u) {
  if (walkCost(Math.floor(x), Math.floor(y), u.L, u.team, false) <= 0) return false;
  const g = !u.L && gateOf(x, y); return !g || Math.abs(laneOff(g, x, y)) <= (g.s >= 3 ? .3 : .16);   // nobody is shoved into the gate's pillars
}

// ================================================================ fire, oil, plague
function impact(p) {
  const tm = p.team;
  if (p.kind === 'stone') {
    const o = G.occ[Math.floor(p.ty) * N + Math.floor(p.tx)];
    if (o && o.kind === 'b' && hostile(o.team, tm)) damage(o, p.bld, { team: tm });
    for (const u of G.units.slice()) if (hostile(u.team, tm) && !u.under && dist(u.x, u.y, p.tx, p.ty) < (p.big ? 1.4 : 1)) damage(u, p.dmg);
    for (let i = 0; i < 6; i++) fxAdd({ type: 'dust', x: p.tx + rnd(-.5, .5), y: p.ty + rnd(-.5, .5), z: 0, life: 1, r: 10 });
    fxAdd({ type: 'snd', name: 'collapse', x: p.tx, y: p.ty, v: .5 });
  } else if (p.kind === 'fire' || p.kind === 'oil') {
    const r = p.small ? .9 : p.kind === 'oil' ? 2 : 1.3;
    G.fires.push({ x: p.tx, y: p.ty, r, t: 0, life: p.small ? 5 : p.kind === 'oil' ? 9 : 6, team: tm, dps: p.small ? 14 : p.kind === 'oil' ? 22 : 15 });
    for (const b of G.buildings) if (hostile(b.team, tm) && distToB(p.tx, p.ty, b) < r && b.type !== 'keep') { igniteB(b); damage(b, 30, { team: tm }); }
    fxAdd({ type: 'snd', name: 'explode', x: p.tx, y: p.ty });
  } else if (p.kind === 'cow') {
    G.clouds.push({ x: p.tx, y: p.ty, r: 2.4, t: 0, life: 20, team: tm });
    const o = G.occ[Math.floor(p.ty) * N + Math.floor(p.tx)];
    if (o && o.kind === 'b' && hostile(o.team, tm)) damage(o, 25, { team: tm });
    if (G.t - (G.mooT ?? -99) > 12) { G.mooT = G.t; fxAdd({ type: 'snd', name: 'moo', x: p.tx, y: p.ty, v: .22 }); }   // quiet, and not on every throw
    for (const h of G.teams) if (h && h.human && hostile(h.id, tm) && h.keep && dist(h.keep.x, h.keep.y, p.tx, p.ty) < 25) notify(h.id, 'Seuche! Ein Kadaver wurde in die Burg geschleudert.', 1, 'adv_plague', 40);
  }
}
function igniteB(b) {
  if (b.burn > 0 || (WALK_Z[b.type] != null && !B[b.type].wood) || b.type === 'stairs') return;   // stone walls, towers and gates do not burn
  const wellNear = G.buildings.some(w => w.type === 'well' && w.team === b.team && dist(w.x, w.y, b.x, b.y) < 8);
  b.burn = wellNear ? 3.5 : (B[b.type].wood ? 14 : 7);
  if (G.teams[b.team] && G.teams[b.team].human) notify(b.team, 'Feuer! ' + B[b.type].name + ' brennt.', 1, 'adv_fire', 30);
}
function igniteDitch(b0) {
  const q = [b0], seen = new Set([b0.id]);
  while (q.length) {
    const b = q.shift();
    G.fires.push({ x: b.x + .5, y: b.y + .5, r: .95, t: 0, life: 12, team: b.team, dps: 35 });
    destroyBuilding(b, true);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const x = b.x + dx, y = b.y + dy; if (!inb(x, y)) continue;
      const o = G.occ[y * N + x]; if (o && o.kind === 'b' && o.type === 'pitch' && o.team === b.team && !seen.has(o.id)) { seen.add(o.id); q.push(o); }
    }
  }
  fxAdd({ type: 'snd', name: 'explode', x: b0.x, y: b0.y });
  notify(b0.team, 'Der Pechgraben brennt!', 0, 'adv_pitch', 15);
}
function gateTick(dt) {
  if ((G.gateT = (G.gateT || 0) - dt) > 0) return; G.gateT = .25;
  for (const b of G.buildings) if (GATES.includes(b.type) && b.built >= 1) {
    const c = bCenter(b); let mine = false, foe = false;
    unitsNear(c.x, c.y, 5, u => { if (u.L !== 0 || u.dead) return; const d = dist(u.x, u.y, c.x, c.y); if (d < b.s * .5 + 1.4 && u.team === b.team) mine = true; else if (d < 5 && hostile(u.team, b.team)) foe = true; });
    const open = !b.lock && mine && !foe;
    if (open !== !!b.open) { b.open = open; if (open || b.wasOpen) fxAdd({ type: 'snd', name: 'gate', x: c.x, y: c.y, v: .35, team: b.team }); b.wasOpen = open; }
  }
}
// Is the castle closed? Flood fill from the keep as an enemy would walk (no breaching): reaching the map edge means there is a gap.
function castleClosed(team) {
  const tm = G.teams[team], k = tm && tm.keep; if (!k) return false;
  const seen = new Uint8Array(NN), q = [];
  const pass = (x, y) => {
    const i = y * N + x, t = G.T[i]; if (t === WATER || t === ROCK || t === STONE || t === IRON) return false;
    const o = G.occ[i]; if (!o || o.kind === 'tree') return true;
    if (o.type === 'drawbridge') return !o.up;
    return (!!B[o.type].walk && o.type !== 'moat') || (o.type === 'moat' && o.built < 1);
  };
  for (let y = k.y - 1; y <= k.y + k.s; y++) for (let x = k.x - 1; x <= k.x + k.s; x++) if (inb(x, y) && pass(x, y) && !seen[y * N + x]) { seen[y * N + x] = 1; q.push(y * N + x); }
  let n = 0;
  while (q.length) {
    const i = q.pop(), x = i % N, y = (i / N) | 0; n++;
    if (x === 0 || y === 0 || x === N - 1 || y === N - 1 || n > NN * .45) return false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, j = ny * N + nx; if (!seen[j] && pass(nx, ny)) { seen[j] = 1; q.push(j); } }
  }
  return n > 0;
}
function castleLeak(team) {   // shortest way out from the keep; the last spot next to the own walls is the gap
  const tm = G.teams[team], k = tm && tm.keep; if (!k) return null;
  const from = new Int32Array(NN).fill(-2), q = new Int32Array(NN), wallish = (x, y) => { for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const o = inb(x + i, y + j) && G.occ[(y + j) * N + x + i]; if (o && o.kind === 'b' && o.team === team && (WALK_Z[o.type] != null || o.type === 'moat') && o.type !== 'keep') return true; } return false; };
  const pass = (x, y) => { const i = y * N + x, t = G.T[i]; if (t === WATER || t === ROCK || t === STONE || t === IRON) return false; const o = G.occ[i]; if (!o || o.kind === 'tree') return true; if (o.type === 'drawbridge') return !o.up; return (!!B[o.type].walk && o.type !== 'moat') || (o.type === 'moat' && o.built < 1); };
  let h = 0, e = 0;
  for (let y = k.y - 1; y <= k.y + k.s; y++) for (let x = k.x - 1; x <= k.x + k.s; x++) if (inb(x, y) && pass(x, y) && from[y * N + x] === -2) { from[y * N + x] = -1; q[e++] = y * N + x; }
  const R = 46, cx = k.x + k.s / 2, cy = k.y + k.s / 2;
  while (h < e) {
    const i = q[h++], x = i % N, y = (i / N) | 0;
    if (x === 0 || y === 0 || x === N - 1 || y === N - 1 || Math.abs(x - cx) > R || Math.abs(y - cy) > R) {   // out: walk back to the last spot by the walls
      let j = i, gap = null; while (j >= 0) { const gx = j % N, gy = (j / N) | 0; if (wallish(gx, gy)) { gap = { x: gx + .5, y: gy + .5 }; break; } j = from[j]; }
      return gap || { x: x + .5, y: y + .5, far: true };
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, j = ny * N + nx; if (inb(nx, ny) && from[j] === -2 && pass(nx, ny)) { from[j] = i; q[e++] = j; } }
  }
  return null;   // closed
}
window.showGap = () => {
  const tm = T(); if (!tm) return; const g = castleLeak(ME);
  if (!g) { msg('Die Burg ist rundum geschlossen.'); return; }
  G.gapMark = { x: g.x, y: g.y, t: G.t }; centerOn(g.x, g.y); click(500);
  msg(g.far ? 'Die Burg ist noch weit offen – ziehe eine geschlossene Mauer um den Bergfried.' : 'Hier ist die Burg noch offen (rote Markierung).', 1);
};
function armyThreatTick(dt) {   // a player's army at another player's gate: that player hears the attacker's threat
  if ((G.thrT = (G.thrT || 0) - dt) > 0) return; G.thrT = 1;
  for (const a of G.teams) if (a && a.human && a.alive) for (const d of G.teams) if (d && d.human && d.alive && d.keep && hostile(a.id, d.id) && !pactOf(a.id, d.id)) {
    const n = G.units.filter(u => u.team === a.id && !u.dead && u.type !== 'peasant' && dist(u.x, u.y, d.keep.x, d.keep.y) < 22).length;
    const k = 'thr' + a.id + '_' + d.id; if (n >= 8 && G.t - (G[k] ?? -999) > 180) { G[k] = G.t; notify(d.id, null, 0, lordVoice(a.id, 'wave'), 0); }
  }
}
function enclosureTick(dt) {
  if (G.encV === G.bver) return; if ((G.encT = (G.encT || 0) - dt) > 0) return; G.encT = .8; G.encV = G.bver;
  for (const tm of G.teams) if (tm && tm.human && tm.alive && tm.keep) {
    const walls = G.buildings.filter(b => b.team === tm.id && WALK_Z[b.type] != null && b.built >= 1).length;
    const closed = walls >= 8 && castleClosed(tm.id);
    if (closed !== !!tm.enclosed) {
      if (closed) { notify(tm.id, 'Die Burg ist geschlossen – kein Feind kommt hinein, ohne die Mauern zu brechen.', 0, 'adv_enclosed', 20); G.gapMark = null; }
      else if (tm.enclosed) notify(tm.id, G.t - (tm.breachT || -99) < 6 ? 'Die Mauer ist gefallen – der Feind kann eindringen!' : 'Die Burgmauer hat eine Lücke!', 1, G.t - (tm.breachT || -99) < 6 ? 'adv_breach' : 'adv_open_again', 20);
      tm.enclosed = closed;
    }
  }
}
// ---------- fire fighting: the well's water carrier runs with a bucket to every fire nearby
function waterTick(u, well, dt) {
  const fire = u.fireId != null ? bById(u.fireId) : null;
  switch (u.wst || 'idle') {
    case 'idle': {
      u.bucket = 0;
      if ((u.scanT = (u.scanT || 0) - dt) <= 0) {
        u.scanT = 1; let best = null, bd = 16;
        for (const b of G.buildings) if (b.team === u.team && b.burn > 0) { const d = distToB(well.x + .5, well.y + .5, b); if (d < bd) { bd = d; best = b; } }
        if (best && pathTo(u, goalB(best), best.x + best.s / 2, best.y + best.s / 2)) { u.fireId = best.id; u.wst = 'tofire'; u.bucket = 1; notify(u.team, 'Feuer! Der Wasserträger eilt zum Brand.', 1, 'adv_fire_fight', 40, { x: best.x + 1, y: best.y + 1 }); return; }
        if (distToB(u.x, u.y, well) > 1.6 && !u.path) pathTo(u, goalB(well), well.x + .5, well.y + .5);
      }
      moveAlong(u, dt); return;
    }
    case 'tofire': {
      if (!fire || !(fire.burn > 0)) { u.wst = 'back'; u.bucket = 0; pathTo(u, goalB(well), well.x + .5, well.y + .5); return; }
      const r = moveAlong(u, dt); if (r === 'done') { u.wst = 'douse'; u.timer = 1; } else if (r !== 'moving') { u.wst = 'back'; pathTo(u, goalB(well), well.x + .5, well.y + .5); }
      return;
    }
    case 'douse': {
      u.working = true; if (fire) u.face = (fire.x - fire.y) - (u.x - u.y) > 0 ? 1 : -1;
      if (u.timer > 0) return;
      if (fire && fire.burn > 0) { fire.burn -= 5; fxAdd({ type: 'snd', name: 'splash', x: fire.x + .5, y: fire.y + .5, v: .6 }); for (let i = 0; i < 4; i++) fxAdd({ type: 'dust', x: fire.x + fire.s / 2 + rnd(-.4, .4), y: fire.y + fire.s / 2 + rnd(-.4, .4), z: rnd(.5, 1.5), life: 1, r: 9 }); if (fire.burn <= 0) { fire.burn = 0; if (G.teams[u.team].human) notify(u.team, 'Das Feuer ist gelöscht.', 0, 'adv_fire_out', 20); } }
      u.bucket = 0; u.wst = 'back'; pathTo(u, goalB(well), well.x + .5, well.y + .5); return;
    }
    case 'back': { const r = moveAlong(u, dt); if (r !== 'moving') { u.wst = 'idle'; u.scanT = 0; } return; }
  }
}
// ---------- the apothecary's healer visits sick peasants
function healTick(u, apo, dt) {
  const sick = u.sickId != null ? G.units.find(v => v.id === u.sickId && !v.dead) : null;
  switch (u.hst || 'idle') {
    case 'idle': {
      if ((u.scanT = (u.scanT || 0) - dt) <= 0) {
        u.scanT = 1.5; let best = null, bd = 26;
        for (const v of G.units) if (v.team === u.team && v.sick > 0 && v !== u) { const d = dist(v.x, v.y, apo.x + 1.5, apo.y + 1.5); if (d < bd) { bd = d; best = v; } }
        if (best && pathTo(u, goalNear(best.x, best.y, 1), best.x, best.y)) { u.sickId = best.id; u.hst = 'go'; u.repT = 2; return; }
        if (distToB(u.x, u.y, apo) > 1.6 && !u.path) pathTo(u, goalB(apo), apo.x + 1.5, apo.y + 1.5);
      }
      moveAlong(u, dt); return;
    }
    case 'go': {
      if (!sick || !(sick.sick > 0)) { u.hst = 'back'; pathTo(u, goalB(apo), apo.x + 1.5, apo.y + 1.5); return; }
      if (dist(u.x, u.y, sick.x, sick.y) < 1.3) { u.hst = 'heal'; u.timer = 1.6; u.path = null; return; }
      if ((u.repT -= dt) <= 0) { u.repT = 2; pathTo(u, goalNear(sick.x, sick.y, 1), sick.x, sick.y); }
      if (moveAlong(u, dt) === 'blocked') u.hst = 'idle';
      return;
    }
    case 'heal': { u.working = true; if (u.timer > 0) return; if (sick) { sick.sick = 0; fxAdd({ type: 'text', x: sick.x, y: sick.y, z: 1.2, life: 1.3, txt: 'Geheilt', team: u.team }); const tm = G.teams[u.team]; if (tm && tm.plagueT > 0) tm.plagueT = 0; if (tm && tm.human && !tm.apoMsg) { tm.apoMsg = 1; notify(u.team, null, 0, 'adv_apothecary'); } } u.hst = 'back'; pathTo(u, goalB(apo), apo.x + 1.5, apo.y + 1.5); return; }
    case 'back': { const r = moveAlong(u, dt); if (r !== 'moving') { u.hst = 'idle'; u.scanT = 0; } return; }
  }
}
// ---------- oxen: carry stone/iron from the piles at quarries and mines to the stockpile
const OX_LOAD = { stone: 12, iron: 6 }, PILE_MAX = 36, OX_CART = { x: -.23, y: -.72 };   // cart bed position in the ox sprite (fraction of its width, from the feet)
const hasOx = team => (G.oxen || []).some(o => o.team === team);
function oxTick(dt) {
  G.oxen = G.oxen || [];
  for (const b of G.buildings) if (b.type === 'oxtether' && b.built >= 1 && !G.oxen.some(o => o.tether === b.id)) {
    const p = freeNear(b.x + b.s + .5, b.y + b.s / 2, b.team);
    G.oxen.push({ kind: 'ox', id: nextId++, type: 'ox', team: b.team, tether: b.id, x: p.x, y: p.y, z: 0, L: 0, path: null, pi: 0, st: 'idle', load: 0, r: null, face: 1, timer: 1 });
    if (G.teams[b.team] && G.teams[b.team].human && !G.teams[b.team].oxMsg) { G.teams[b.team].oxMsg = 1; notify(b.team, null, 0, 'adv_ox'); }
  }
  for (let i = G.oxen.length - 1; i >= 0; i--) {
    const o = G.oxen[i], home = bById(o.tether);
    if (!home) { G.oxen.splice(i, 1); continue; }
    o.timer -= dt; const ox0 = o.x, oy0 = o.y;
    switch (o.st) {
      case 'idle': {
        if (o.timer <= 0) {
          o.timer = 1.5; let best = null, bv = -1e9;
          for (const q of G.buildings) if (q.team === o.team && (q.pile || 0) >= 4 && !G.oxen.some(x => x !== o && x.src === q.id && x.st === 'toQ')) { const v = q.pile - distToB(o.x, o.y, q) * .2; if (v > bv) { bv = v; best = q; } }
          if (best && pathTo(o, goalB(best), best.x + best.s / 2, best.y + best.s / 2)) { o.src = best.id; o.st = 'toQ'; break; }
          if (Math.hypot(o.x - home.x - home.s - .6, o.y - home.y - .4) > .9 && !o.path) pathTo(o, goalNear(home.x + home.s + .6, home.y + .4, .6), home.x + home.s + .6, home.y + .4);
        }
        moveAlong(o, dt); break;
      }
      case 'toQ': { const r = moveAlong(o, dt); if (r === 'done') { const q = bById(o.src); if (q && q.pile > 0) { const rr = q.pileR || 'stone', n = Math.min(q.pile, OX_LOAD[rr] || 8); q.pile -= n; o.load = n; o.r = rr; o.st = 'load'; o.timer = 1.2; } else o.st = 'idle'; } else if (r !== 'moving') o.st = 'idle'; break; }
      case 'load': if (o.timer <= 0) { const s = nearestStore(STORE_OF[o.r], o.x, o.y, o.team); if (s && storeFree(o.team, o.r) >= o.load && walkToStore(o, s, o.r)) { o.store = s; o.st = 'toS'; } else o.timer = 3; } break;
      case 'toS': { const r = moveAlong(o, dt); if (r === 'done') { if (G.buildings.includes(o.store) && atStore(o, o.store) && storeFree(o.team, o.r) >= o.load) { depositGoods(o, o.store, o.r, o.load); fxAdd({ type: 'text', x: o.x, y: o.y, z: 1.2, life: 1.3, txt: '+' + o.load + ' ' + RES_NAMES[o.r], team: o.team }); o.load = 0; o.r = null; o.st = 'idle'; o.timer = .5; } else { o.st = 'load'; o.timer = 2; } } else if (r !== 'moving') { o.st = 'load'; o.timer = 1; } break; }
    }
    if (o.oface == null) o.oface = o.face || 1;
    const sdx = (o.x - ox0) - (o.y - oy0), mv = Math.abs(o.x - ox0) + Math.abs(o.y - oy0) > 1e-4;
    o.movT = mv ? .35 : Math.max(0, (o.movT || 0) - dt); o.moving = o.movT > 0;
    if (mv) { o.sdx = (o.sdx || 0) * .92 + sdx * .08; if (Math.abs(o.sdx) > .015) o.oface = o.sdx > 0 ? 1 : -1; }   // own smoothed facing (moveAlong flips u.face on every zigzag step)
  }
}
function drawOx(o) {
  const z = cam.z * US, p = toScreen(o.x, o.y), sh = IMG.ox_walk_se, im = IMG.ox;
  ctx.fillStyle = 'rgba(40,20,5,.3)'; ctx.beginPath(); ctx.ellipse(p.x + 2 * z, p.y, 20 * z, 8 * z, 0, 0, 7); ctx.fill();
  const W0 = 48 * cam.z;   // ox and cart: about three quarters of a tile
  ctx.save(); ctx.translate(p.x, p.y + 3 * z); if ((o.oface ?? 1) < 0) ctx.scale(-1, 1);
  const esh = IMG.ox_empty_walk, eim = IMG.ox_empty, emptyCart = !!(esh || eim);
  const S2 = emptyCart ? esh : sh, I2 = emptyCart ? eim : im;
  if (S2 && o.moving) { const fw = S2.width / 8, fh = S2.height, f = Math.floor(G.t * 8 + o.id) % 8; ctx.drawImage(S2, f * fw, 0, fw, fh, -W0 / 2, -W0 * fh / fw, W0, W0 * fh / fw); }
  else if (I2) { const bob = o.moving ? Math.abs(Math.sin(G.t * 6 + o.id)) * 1.3 * cam.z : 0; if (o.moving) ctx.rotate(Math.sin(G.t * 6 + o.id) * .02); ctx.drawImage(I2, -W0 / 2, -W0 * I2.height / I2.width - bob, W0, W0 * I2.height / I2.width); }
  if (emptyCart && o.load > 0 && o.r) {   // the load lies on the cart: stone blocks or iron bars, as many as he carries
    const it = IMG['it_' + o.r], n = Math.min(o.r === 'iron' ? 4 : 6, Math.ceil(o.load / (o.r === 'iron' ? 1 : 1.4)));
    if (it) for (let i = 0; i < n; i++) { const lx = OX_CART.x * W0 + ((i % 3) - 1) * W0 * .075, ly = OX_CART.y * W0 + (i % 3) * W0 * .03 - Math.floor(i / 3) * W0 * .05, sz = W0 * (o.r === 'iron' ? .27 : .16); ctx.drawImage(it, lx - sz / 2, ly - sz * .7, sz, sz * it.height / it.width); }
  }
  ctx.restore();
  if (o.load && o.team === ME && (G.hoverObj === o || G.selB && G.selB.type === 'oxtether')) bubble(p.x, p.y - 34 * cam.z, o.load + ' ' + RES_NAMES[o.r]);
}
function hazardTick(dt) {
  gateTick(dt); enclosureTick(dt); oxTick(dt);
  for (const b of G.buildings.slice()) {
    if (b.built < 1) continue;
    if (b.type === 'pit') {
      const v = G.units.find(u => hostile(u.team, b.team) && u.L === 0 && Math.floor(u.x) === b.x && Math.floor(u.y) === b.y);
      if (v) { damage(v, 150); destroyBuilding(b, true); notify(b.team, 'Ein Feind ist in eine Fallgrube gestürzt!', 0, 'adv_pit', 20); fxAdd({ type: 'dust', x: b.x + .5, y: b.y + .5, z: 0, life: 1, r: 12 }); }
    } else if (b.type === 'pitch' && G.buildings.includes(b)) {
      if (G.t - (b.lit || -9) > 2 && unitsNear(b.x + .5, b.y + .5, 1, u => hostile(u.team, b.team) && u.L === 0 && Math.floor(u.x) === b.x && Math.floor(u.y) === b.y)) {
        // only an archer standing by a brazier can light the pitch – he shoots a burning arrow into it
        const a = G.units.find(u => u.team === b.team && FIRE_ARCHERS.includes(u.type) && !u.dead && dist(u.x, u.y, b.x + .5, b.y + .5) <= rangeOf(u) + 1 && nearBrazier(u));
        if (a) { b.lit = G.t; a.face = (b.x - b.y) - (a.x - a.y) > 0 ? 1 : -1; a.atkT = ATK_DUR; const z0 = a.z + 1.1, dd = dist(a.x, a.y, b.x + .5, b.y + .5);
          G.proj.push({ kind: 'arrow', fire: 1, x: a.x, y: a.y, z: z0, sx: a.x, sy: a.y, sz: z0, tgt: null, tx: b.x + .5, ty: b.y + .5, tz: 0, t: 0, dur: Math.max(.35, dd / 14), dmg: 0, team: a.team, rot: 0 }); fxAdd({ type: 'snd', name: 'arrow', x: a.x, y: a.y, v: .6 }); }
      }
    }
  }
  for (let i = G.ladders.length - 1; i >= 0; i--) {
    const l = G.ladders[i], o = G.occ[l.wy * N + l.wx];
    if (!o || o.kind !== 'b' || WALK_Z[o.type] == null) { G.ladders.splice(i, 1); continue; }
    if (l.tower) { const tw = G.units.find(v => v.id === l.tower); if (!tw || tw.dead || !tw.docked) G.ladders.splice(i, 1); continue; }
    if (Math.random() < dt * .12 && G.units.some(u => hostile(u.team, l.team) && u.L === 1 && dist(u.x, u.y, l.wx + .5, l.wy + .5) < 1.7)) { G.ladders.splice(i, 1); fxAdd({ type: 'dust', x: l.x + .5, y: l.y + .5, z: .5, life: .8, r: 8 }); }
  }
  for (const b of G.buildings.slice()) {
    if (b.burn > 0) {
      b.burn -= dt; damage(b, (B[b.type].wood ? 14 : 6) * dt);
      if (B[b.type].wood && Math.random() < dt * .25) for (const o of G.buildings) if (o !== b && o.team === b.team && B[o.type].wood && distToB(b.x + b.s / 2, b.y + b.s / 2, o) < b.s / 2 + 1.2) { igniteB(o); break; }
    }
    if (b.type === 'oilpot' && b.built >= 1) {
      b.cd -= dt;
      if (b.cd <= 0) {
        let tgt = null; unitsNear(b.x + .5, b.y + .5, 3.2, u => { if (hostile(u.team, b.team) && u.L === 0 && dist(u.x, u.y, b.x + .5, b.y + .5) < 3.2) { tgt = u; return true; } });
        if (tgt) { b.cd = 14; G.fires.push({ x: tgt.x, y: tgt.y, r: 1.8, t: 0, life: 7, team: b.team, dps: 26 }); fxAdd({ type: 'snd', name: 'explode', x: tgt.x, y: tgt.y }); }
      }
    }
  }
  for (let i = G.fires.length - 1; i >= 0; i--) {
    const f = G.fires[i]; f.t += dt; if (f.t > f.life) { G.fires.splice(i, 1); continue; }
    for (const u of G.units.slice()) if (hostile(u.team, f.team) && u.L === 0 && dist(u.x, u.y, f.x, f.y) < f.r) damage(u, f.dps * dt);
  }
  for (let i = G.clouds.length - 1; i >= 0; i--) {
    const c = G.clouds[i]; c.t += dt; if (c.t > c.life) { G.clouds.splice(i, 1); continue; }
    for (const u of G.units) if (hostile(u.team, c.team) && dist(u.x, u.y, c.x, c.y) < c.r) u.sick = Math.max(u.sick || 0, 6);
  }
}

// ================================================================ peasants & economy
function nearestStore(type, x, y, team) {
  let best = null, bd = 1e9;
  for (const b of G.buildings) if (b.team === team && b.type === type && b.built >= 1) { const d = distToB(x, y, b); if (d < bd) { bd = d; best = b; } }
  return best;
}
function nearestTree(x, y) {
  let best = null, bd = 1e9;
  for (const t of G.trees) { if (t.claimed || (t.grow != null && t.grow < 1)) continue; const d = dist(x, y, t.x + .5, t.y + .5); if (d < bd && d < 24) { bd = d; best = t; } }
  return best;
}
function updatePeasant(u, dt) {
  if (u.drunk > 0) { u.drunk -= dt; if (u.job) u.drunk = 0; else if (Math.random() < dt * .12 && G.teams[u.team] && G.teams[u.team].human) fxAdd({ type: 'text', x: u.x, y: u.y, z: 1.2, life: 1.2, txt: Math.random() < .5 ? 'hicks!' : '♪', team: u.team }); }
  if (u.bow > 0) { u.bow -= dt; if (u.emerge > 0) u.emerge -= dt; u.working = false; u.moving = false; return; }
  const b = u.job, tm = G.teams[u.team];
  u.working = false;
  if (b && !G.buildings.includes(b)) { u.job = null; u.st = 'idle'; }
  if (!u.job && u.haul) return haulTick(u, dt);
  if (!u.job && tm.incoming && (u.haulT = (u.haulT || 0) - dt) <= 0) { u.haulT = .5 + Math.random(); if (startHaul(u, tm)) return; }
  if (!u.job) {
    u.carry = null;
    if (u.tree) { u.tree.claimed = false; u.tree = null; }
    const c = tm.campfire;
    if (u.watch && G.t < (u.watchT || 0)) { if (!u.path || u.pi >= u.path.length) { u.face = (u.watchAt.x - u.watchAt.y) - (u.x - u.y) > 0 ? 1 : -1; } return; }
    if (u.watch) { u.watch = null; u.wander = rnd(.5, 2); }
    if (!u.path || u.pi >= u.path.length) {
      u.wander -= dt;
      if (u.wander <= 0 || dist(u.x, u.y, c.x, c.y) > 3) {
        u.wander = u.drunk > 0 ? rnd(1, 2.5) : rnd(3, 8);   // drunks stagger about in short zigzags
        const sp = u.drunk > 0 ? 3.2 : 2.2, tx = c.x + rnd(-sp, sp), ty = c.y + rnd(-sp, sp);
        if (walkCost(Math.floor(tx), Math.floor(ty), 0, u.team, false) > 0) pathTo(u, goalNear(tx, ty, .8), tx, ty, { max: 600 });   // a stroll: a blocked spot is skipped, and the search stays small (a spot inside a building used to search half the map)
      }
    }
    moveAlong(u, dt);
    return;
  }
  if (b.built < 1) { u.st = 'start'; u.timer = .5; }
  const J = jobOf(b), res = tm.res, O = u.order || J;
  if (b.warn === 'Arbeiter getötet' && b.workers.includes(u)) b.warn = null;
  LCAUSE = 'Werkstatt';
  u.timer = (u.timer || 0) - dt;
  if (J.mode === 'water') return waterTick(u, b, dt);
  if (J.mode === 'heal') return healTick(u, b, dt);
  switch (u.st) {
    case 'go': {
      if (J.mode === 'hunt') {   // the prey moves: re-plan the stalk regularly
        const a = preyOf(u); u.huntT = (u.huntT || 0) - dt;
        if (!a || (a.st !== 'dead' && dist(u.x, u.y, a.x, a.y) <= 5.5) || (a.st === 'dead' && dist(u.x, u.y, a.x, a.y) <= 1.1) || u.huntT <= 0) { u.st = 'start'; u.timer = 0; break; }
        if (moveAlong(u, dt) !== 'moving') { u.st = 'start'; u.timer = .3; }
        break;
      }
      const r = moveAlong(u, dt);
      if (r === 'done') {
        u.st = 'work'; u.timer = u.workT = J.t * rnd(.9, 1.1) * workMul(u.team); u.order = { out: J.out, n: J.n, b: b.id };
        if (J.in) { if (res[J.in] >= J.inN) res[J.in] -= J.inN; else { u.st = 'wait'; u.timer = 2; u.order = null; } }
      } else if (r !== 'moving') { u.st = 'start'; u.timer = 1.5; }
      break;
    }
    case 'start': {
      if (u.timer > 0 || b.built < 1) return;
      if (J.cap && res[J.out] >= J.cap * count(b.type, u.team)) { b.warn = 'Stall ist voll'; u.timer = 4; return; }
      if (J.mode === 'tree') {
        if (u.tree && !G.trees.includes(u.tree)) u.tree = null;
        if (!u.tree) { u.tree = nearestTree(b.x + 1, b.y + 1); if (u.tree) u.tree.claimed = true; }
        if (!u.tree) { u.timer = 4; b.warn = 'Keine Bäume in der Nähe'; return; }
        b.warn = null;
        if (!pathTo(u, goalNear(u.tree.x + .5, u.tree.y + .5, 1.5), u.tree.x, u.tree.y)) { u.tree.claimed = false; u.tree = null; u.timer = 3; return; }
      } else if (J.mode === 'hunt') {
        let a = preyOf(u); if (a && a.st === 'dead' && a.meat <= 0) a = null;
        if (!a) { u.prey = null; a = nearestPrey(u, b); if (a) { a.claim = u.id; u.prey = a.id; } }
        if (!a) { b.warn = 'Keine Tiere in der Nähe'; u.timer = 4; return; }
        b.warn = null;
        const reach = a.st === 'dead' ? 1.1 : 5.5;
        if (dist(u.x, u.y, a.x, a.y) <= reach) { u.path = null; if (a.st === 'dead') { u.st = 'butcher'; u.timer = 2.5 * workMul(u.team); } else { u.st = 'shoot'; u.timer = .9; } break; }
        if (!pathTo(u, goalNear(a.x, a.y, reach - .4), a.x, a.y)) { u.prey = null; a.claim = null; u.timer = 2; return; }
        u.huntT = 1.3;
      } else if (!pathTo(u, goalB(b), b.x + b.s / 2, b.y + b.s / 2)) { u.timer = 3; return; }
      u.st = 'go';
      break;
    }
    case 'wait': {
      if (u.timer > 0) return;
      if (res[J.in] >= J.inN) { res[J.in] -= J.inN; u.st = 'work'; u.timer = u.workT = J.t * workMul(u.team); u.order = { out: J.out, n: J.n, b: b.id }; b.warn = null; }
      else { u.timer = 2; b.warn = 'Wartet auf ' + RES_NAMES[J.in]; if (J.serve) notify(u.team, 'Das Bier ist ausgegangen!', 1, 'adv_ale', 150); }
      break;
    }
    case 'work': {
      u.working = true;
      if (J.mode === 'tree' && u.tree) u.face = (u.tree.x - u.tree.y) - (u.x - u.y) > 0 ? 1 : -1;
      if (FARMS[b.type]) b.grow = clamp(1 - u.timer / (u.workT || J.t), 0, 1);
      if (u.timer > 0) return;
      u.working = false;
      if (FARMS[b.type]) b.grow = 0;   // harvested: the field is bare again until the next cycle
      if (J.mode === 'tree' && u.tree) { u.tree.wood -= J.n; if (u.tree.wood <= 0) removeTree(u.tree); else u.tree.claimed = false; u.tree = null; }
      if (J.serve) { for (const p of peasants(u.team)) if (!p.job && !p.drunk && Math.random() < .35 && dist(p.x, p.y, b.x + 1.5, b.y + 1.5) < 30) p.drunk = 25 + Math.random() * 30;
        tm.aleServed = (tm.aleServed || 0) + J.inN; spawnZecher(b, u.team, 1 + (Math.random() * 3 | 0)); if (!tm.innMsg) { tm.innMsg = 1; notify(u.team, 'Die Schenke schenkt Bier aus.', 0, 'adv_inn'); } u.st = 'start'; u.timer = .5; break; }
      if (J.extra) { b.herd = (b.herd || 0) + 1; if (b.herd % 2 === 0) { res.cows++; fxAdd({ type: 'text', x: b.x + 1.5, y: b.y + 1.5, z: 1.5, life: 1.3, txt: '+1 Kuh', team: u.team }); } }
      if (!u.order) u.order = { out: J.out, n: J.n, b: b.id };
      if ((b.type === 'quarry' || b.type === 'ironmine') && hasOx(u.team) && (b.pile || 0) + u.order.n <= PILE_MAX) {   // the ox fetches it: drop it on the pile; when the pile is full the worker carries it himself
        b.pile = (b.pile || 0) + u.order.n; b.pileR = u.order.out; fxAdd({ type: 'text', x: b.x + b.s - .5, y: b.y + b.s - .5, z: 1, life: 1, txt: '+' + u.order.n, team: u.team });
        u.order = null; u.carry = null; u.st = 'start'; u.timer = .4; break;
      }
      u.carry = u.order.out; u.st = 'deliverStart';
      break;
    }
    case 'deliverStart': {
      const s = nearestStore(STORE_OF[O.out], u.x, u.y, u.team);
      if (!s) { b.warn = 'Kein ' + B[STORE_OF[O.out]].name + ' vorhanden'; u.timer = 3; u.st = 'deliverWait'; return; }
      if (storeFree(u.team, O.out) < 1) { const tp = STORE_OF[O.out]; b.warn = B[tp].name + ' ist voll'; u.timer = 3; u.st = 'deliverWait'; notify(u.team, fullText(u.team, tp), 1, STORE_VOICE[tp] || 'adv_full', 45, { x: s.x + 1, y: s.y + 1 }); return; }
      b.warn = null;
      if (!walkToStore(u, s, O.out)) { u.timer = 3; u.st = 'deliverWait'; return; }
      u.store = s; u.st = 'deliver';
      break;
    }
    case 'deliverWait': if (u.timer <= 0) u.st = 'deliverStart'; break;
    case 'shoot': {
      const a = preyOf(u); if (!a || a.st === 'dead') { u.st = 'start'; u.timer = 0; break; }
      u.working = true; u.face = (a.x - a.y) - (u.x - u.y) > 0 ? 1 : -1; u.up = false;
      if (u.timer > 0) return;
      u.working = false;
      fxAdd({ type: 'arrowfly', sx: u.x, sy: u.y, tx: a.x, ty: a.y, life: .45 });
      fxAdd({ type: 'snd', name: 'arrow', x: u.x, y: u.y, v: .45 });
      if (Math.random() < .7) { a.hp--; if (a.hp <= 0) { a.st = 'dead'; a.rot = 150; a.claim = u.id; fxAdd({ type: 'text', x: a.x, y: a.y, z: 1, life: 1.2, txt: 'Erlegt!', team: u.team }); } }
      u.st = 'start'; u.timer = .5;
      break;
    }
    case 'butcher': {
      const a = preyOf(u); if (!a || a.st !== 'dead' || a.meat <= 0) { u.prey = null; u.st = 'start'; u.timer = 0; break; }
      u.working = true; if (u.timer > 0) return; u.working = false;
      const n = Math.min(J.n, a.meat); a.meat -= n; if (a.meat <= 0) { u.prey = null; G.animals.splice(G.animals.indexOf(a), 1); }
      u.order = { out: J.out, n, b: b.id }; u.carry = J.out; u.st = 'deliverStart';
      break;
    }
    case 'putdown': { u.working = true; if (u.timer > 0) return; u.working = false; if (!G.buildings.includes(u.store) || storeFree(u.team, O.out) < 1) { u.st = 'deliverStart'; return; } depositGoods(u, u.store, O.out, Math.min(O.n, Math.floor(storeFree(u.team, O.out)))); u.carry = null; u.order = null; u.st = 'start'; u.timer = .4; break; }
    case 'deliver': {
      const r = moveAlong(u, dt);
      if (r === 'done') {
        if (!G.buildings.includes(u.store)) { u.st = 'deliverStart'; return; }
        if (!atStore(u, u.store)) { u.st = 'deliverStart'; u.timer = 1.5; return; }   // the way ended short of the store (a moat, a closed gate): no throwing goods across
        if (storeFree(u.team, O.out) < 1) { u.st = 'deliverStart'; return; }
        u.st = 'putdown'; u.timer = .55;
        fxAdd({ type: 'text', x: u.x, y: u.y, z: 1.2, life: 1.3, txt: '+' + O.n + ' ' + RES_NAMES[O.out], team: u.team });
      } else if (r !== 'moving') u.st = 'deliverStart';
      break;
    }
    default: u.st = 'start';
  }
}
function pickSlot(b, r) { const sl = ensureBSlots(b), per = slotCap(b.type); let i = sl.findIndex(s => s && s.r === r && s.n < per); if (i < 0) i = sl.findIndex(s => !s); return i; }
function atStore(u, s) { return !!s && G.buildings.includes(s) && distToB(u.x, u.y, s) <= 1.6; }   // standing at the store, not on the far side of a moat
function walkToStore(u, s, r) {
  if (s.type === 'stockpile') { const i = pickSlot(s, r); if (i >= 0) { const p = slotPos(s, i); u.slotI = i; if (pathTo(u, goalNear(p.x, p.y, .75), p.x, p.y, { max: 1500 }) && !u.path.partial) return true; } }   // the free slot is usually close; if it cannot be reached, walk to the stockpile's edge instead of searching the whole map
  u.slotI = -1; return pathTo(u, goalB(s), s.x + 1, s.y + 1);
}
function depositGoods(u, store, r, n) {
  LCAUSE = u.haul ? 'Einlagerung' : 'Produktion';
  const tm = G.teams[u.team]; if (!tm) return;
  const before = ensureBSlots(store).map(s => s && s.r === r ? s.n : -1);
  const left = SLOT_OF[store.type] ? addToSlots(store, r, n) : 0;
  tm.res[r] += n;
  if (SLOT_OF[store.type]) { const sl = store.slots; let i = sl.findIndex((s, k) => s && s.r === r && s.n !== before[k]); if (i < 0) i = 0; const p = slotPos(store, i); fxAdd({ type: 'drop', r, x: p.x, y: p.y, sx: u.x, sy: u.y, life: .35, team: u.team }); }
  if (left > 0) addToSlots(store, r, 0);
  fxAdd({ type: 'snd', name: 'drop', x: store.x + 1, y: store.y + 1, v: .5, team: u.team });
}
function haulTick(u, dt) {   // idle peasants carry the starting goods from the keep into the stores
  const tm = G.teams[u.team], h = u.haul;
  if (h.st === 'toKeep') {
    const r = moveAlong(u, dt);
    if (r === 'done' || (r !== 'moving' && distToB(u.x, u.y, tm.keep) < 2.5)) {
      u.carry = h.r; h.st = 'toStore';
      const s = nearestStore(STORE_OF[h.r], u.x, u.y, u.team);
      const free = s ? Math.floor(storeFree(u.team, h.r)) : 0;   // take only what still fits – the rest stays in the keep
      if (s && free < 1) notify(u.team, fullText(u.team, s.type) + ' Der Rest bleibt solange im Bergfried.', 1, null, 120);   // start goods wait safely in the keep – no alarm
      if (s && free >= 1 && free < h.n) { tm.incoming[h.r] = (tm.incoming[h.r] || 0) + h.n - free; h.n = free; }
      if (!s || free < 1 || !walkToStore(u, s, h.r)) { tm.incoming[h.r] = (tm.incoming[h.r] || 0) + h.n; u.haul = null; u.carry = null; return; }
      h.store = s;
    } else if (r !== 'moving') { tm.incoming[h.r] = (tm.incoming[h.r] || 0) + h.n; u.haul = null; }
    return;
  }
  if (h.st === 'putdown') {
    u.working = true; h.t -= dt; if (h.t > 0) return; u.working = false;
    const fr = G.buildings.includes(h.store) ? Math.floor(storeFree(u.team, h.r)) : 0, put = Math.min(h.n, fr);
    if (h.n - put > 0) tm.incoming[h.r] = (tm.incoming[h.r] || 0) + h.n - put;
    if (put > 0) depositGoods(u, h.store, h.r, put); u.haul = null; u.carry = null; return;
  }
  const r = moveAlong(u, dt);
  if (r === 'done' && !atStore(u, h.store)) { tm.incoming[h.r] = (tm.incoming[h.r] || 0) + h.n; u.haul = null; u.carry = null; return; }   // could not get to the store: the goods stay in the keep
  if (r === 'done') { h.st = 'putdown'; h.t = .55;
  } else if (r !== 'moving') { tm.incoming[h.r] = (tm.incoming[h.r] || 0) + h.n; u.haul = null; u.carry = null; }
}
function startHaul(u, tm) {
  const inc = tm.incoming; if (!inc || !tm.keep) return false;
  const keys = Object.keys(inc).filter(r => inc[r] > 0); if (!keys.length) return false;
  // goods without a store of their kind go straight into the treasury of goods
  for (const r of keys) if (!G.buildings.some(b => b.team === u.team && b.type === STORE_OF[r] && b.built >= 1)) { tm.res[r] += inc[r]; inc[r] = 0; }
  const ks = keys.filter(r => inc[r] > 0); if (!ks.length) return false;
  const total = ks.reduce((a, r) => a + inc[r], 0), crew = Math.max(4, peasants(u.team).length);
  const r = ks[Math.floor(Math.random() * ks.length)], per = WEAPONS.includes(r) ? 10 : FOODS.includes(r) ? 15 : 20;
  const n = Math.min(inc[r], clamp(Math.ceil(total / (crew * 2.5)), per, 60));
  if (!pathTo(u, goalB(tm.keep), tm.keep.x + 2, tm.keep.y + 2)) return false;
  inc[r] -= n; u.haul = { r, n, st: 'toKeep' };
  return true;
}
function peasants(team) { return G.units.filter(u => u.type === 'peasant' && u.team === team); }
let LCAUSE = 'Sonstiges', LTX = 0;
function wrapRes(tm) {
  if (!tm || !tm.res || tm.res.__led) return;
  const raw = { ...tm.res };
  if (!tm.ledger) { tm.ledger = { start: { ...raw }, sum: {}, cur: {}, prev: {}, tx: [] }; }
  const L = tm.ledger;
  tm.res = new Proxy(raw, {
    get(t, k) { return k === '__led' ? true : t[k]; },
    set(t, k, v) {
      const old = Number.isFinite(t[k]) ? t[k] : 0, d = v - old; t[k] = v;
      if (d && typeof k === 'string') {
        L.sum[k] = (L.sum[k] || 0) + d;
        const c = (L.cur[k] = L.cur[k] || {}); c[LCAUSE] = (c[LCAUSE] || 0) + d;
        L.tx.push([G ? Math.round(G.t * 30) : 0, ++LTX, k, Math.round(d * 100) / 100, LCAUSE]); if (L.tx.length > 300) L.tx.splice(0, L.tx.length - 300);
      }
      return true;
    },
  });
}
function ledgerRoll(tm) { if (tm.ledger) { tm.ledger.prev = tm.ledger.cur; tm.ledger.cur = {}; } }
function inTransit(team) { const o = {}; for (const u of G.units) if (u.team === team && u.carry) o[u.carry] = (o[u.carry] || 0) + ((u.order && u.order.n) || u.carryN || 1); const tm = G.teams[team]; if (tm && tm.incoming) for (const r in tm.incoming) o[r] = (o[r] || 0) + tm.incoming[r]; return o; }
function ledgerCheck(tm) {   // invariant: start + Σ booked changes = current stock
  const bad = []; if (!tm.ledger) return bad;
  for (const r of RES) { const exp = (tm.ledger.start[r] || 0) + (tm.ledger.sum[r] || 0), have = tm.res[r] || 0; if (Math.abs(exp - have) > 1e-6) bad.push(r + ': erwartet ' + exp + ', ist ' + have); }
  return bad;
}
function foodTotal(res) { return FOODS.reduce((a, f) => a + (Number.isFinite(res[f]) ? res[f] : 0), 0); }
function builtCount(type, team) { let n = 0; for (const b of G.buildings) if (b.type === type && b.team === team && b.built >= 1) n++; return n; }
// religion: chapels, churches and cathedrals bless a share of the people; each higher tier adds to it
function religionOf(team) {
  const n = Math.max(1, peasants(team).length), c1 = builtCount('church', team), c2 = builtCount('church2', team), c3 = builtCount('cathedral', team);
  const cov = Math.min(1, (c1 * 20 + c2 * 50 + c3 * 120) / n), tier = c3 ? 3 : c2 ? 2 : c1 ? 1 : 0;
  return { cov, tier, bonus: c1 + c2 + c3 ? Math.round(cov * 3) + (tier >= 2 ? 1 : 0) + (tier >= 3 ? 1 : 0) : 0 };
}
function popEffects(team) {
  const tm = G.teams[team], res = tm.res;
  const r = foodTotal(res) > 0 ? tm.ration : 0;
  const types = FOODS.filter(f => res[f] > 0).length;
  return {
    'Nahrung': RATIONS[r][1],
    'Vielfalt': r > 0 ? Math.max(0, types - 1) * 2 : 0,
    'Steuern': TAXES[tm.tax][1],
    'Bier': Math.round((tm.aleCov || 0) * 8),
    'Furcht-Faktor': ffOf(team),
    'Religion': religionOf(team).bonus,
    'Seuche': G.clouds.some(c => hostile(c.team, team) && tm.keep && dist(c.x, c.y, tm.keep.x, tm.keep.y) < 15) ? (builtCount('apothecary', team) ? -2 : -4) : 0,
    'Überfüllung': peasants(team).length > housing(team) ? -4 : 0,
    'Jahrmarkt': tm.fairT > 0 ? 4 : 0,
    'Krankheit': tm.plagueT > 0 ? (builtCount('apothecary', team) ? -1 : -3) : 0,
  };
}
const fmtPos = b => b ? { x: b.x + b.s / 2, y: b.y + b.s / 2 } : null;
function monthlyReport(tm) {
  if (tm.monthKilled) { notify(tm.id, 'Diesen Monat wurden ' + tm.monthKilled + ' Bauern vom Feind getötet' + (tm.lastKill ? ' – klicken zeigt den letzten Ort.' : '.'), 1, 'adv_peasant_lost', 0, tm.lastKill); tm.monthKilled = 0; }
  const team = tm.id, res = tm.res, food = foodTotal(res) + (tm.incoming ? FOODS.reduce((a, f) => a + (tm.incoming[f] || 0), 0) : 0), n = peasants(team).length;
  const gr = G.buildings.find(b => b.team === team && b.type === 'granary');
  if (tm.lastFood != null && n > 0) {
    const d = food - tm.lastFood;
    if (food <= 0 && tm.ration > 0) notify(team, 'Der Kornspeicher ist leer!', 1, 'ev_food_empty', 50, fmtPos(gr));
    else if (d < -Math.max(4, n * .15)) notify(team, 'Der Kornspeicher schwindet (' + d + ' im letzten Monat).', 1, 'ev_food_falling', 70, fmtPos(gr));
    else if (d > Math.max(6, n * .25)) notify(team, 'Die Vorräte im Kornspeicher wachsen (+' + d + ').', 0, 'ev_food_growing', 140, fmtPos(gr));
  }
  tm.lastFood = food;
  { const R = religionOf(team); if (R.tier && R.cov >= .8 && (tm.relTier || 0) < R.tier) { tm.relTier = R.tier; notify(team, ['', 'Die Kapelle segnet Euer Volk.', 'Die Kirche füllt sich – Euer Volk wird frömmer.', 'Die Kathedrale strahlt über das Land – Euer Volk ist tief religiös.'][R.tier], 0, 'adv_religion', 30); }
    else if (!R.tier && n >= 30 && !tm.noRelMsg) { tm.noRelMsg = 1; notify(team, 'Euer Volk vermisst eine Kapelle.', 0, 'adv_noreligion', 600); } }
  const sum = Object.values(popEffects(team)).reduce((a, b) => a + b, 0), sg = Math.sign(sum);
  if (tm.lastTrend != null && sg !== Math.sign(tm.lastTrend)) { if (sg > 0) notify(team, 'Eure Beliebtheit steigt.', 0, 'ev_pop_rising', 60); else if (sg < 0) notify(team, 'Eure Beliebtheit sinkt!', 1, 'ev_pop_falling', 60); }
  tm.lastTrend = sum;
  const idle = peasants(team).filter(p => !p.job && !p.haul).length;
  if (idle >= 8 && tm.month > 2) notify(team, idle + ' Bauern sind ohne Arbeit – baue Betriebe.', 0, 'ev_idle', 180, tm.campfire);
  if (tm.fairT > 0) tm.fairT--; if (tm.plagueT > 0) tm.plagueT--;
  // random events (as in the original: fairs, plague, fire, harvests ...)
  tm.evM = (tm.evM ?? (4 + Math.floor(Math.random() * 3))) - 1;
  if (tm.evM <= 0 && tm.month > 3) { tm.evM = 4 + Math.floor(Math.random() * 4); randomEvent(tm); }
}
function randomEvent(tm) {
  LCAUSE = 'Ereignis';
  const team = tm.id, res = tm.res, mine = G.buildings.filter(b => b.team === team && b.built >= 1 && b.type !== 'keep' && !WALK_Z[b.type] && !B[b.type].flat);
  const farms = mine.filter(b => ['orchard', 'wheatfarm', 'hopfarm'].includes(b.type));
  const opts = [['fair', 3], ['harvest', farms.length ? 2 : 0], ['locusts', farms.length ? 1.2 : 0], ['sandstorm', 1.5], ['plague', 1], ['fire', mine.length > 4 ? 1 : 0]];
  let tot = opts.reduce((a, o) => a + o[1], 0), r = Math.random() * tot, ev = 'fair';
  for (const [k, w] of opts) { if ((r -= w) <= 0) { ev = k; break; } }
  if (ev === 'fair') { tm.fairT = 2; notify(team, 'Ein Jahrmarkt ist in der Stadt! (+4 Beliebtheit für 2 Monate)', 0, 'ev_fair', 10, tm.campfire); fxAdd({ type: 'snd', name: 'cheer', team }); }
  if (ev === 'harvest') { const add = 25 + farms.length * 12; res.apples += add; notify(team, 'Reiche Ernte! +' + add + ' Äpfel im Kornspeicher.', 0, 'ev_harvest', 10, fmtPos(farms[0])); }
  if (ev === 'locusts') { const lost = {}; for (const f of ['apples', 'wheat', 'hops']) { lost[f] = Math.floor(res[f] * .3); res[f] -= lost[f]; } notify(team, 'Heuschrecken! Ein Teil der Ernte ist verloren (−' + lost.apples + ' Äpfel).', 1, 'ev_locusts', 10, fmtPos(farms[0])); for (const b of farms) b.warn = 'Heuschrecken!'; setTimeout(() => farms.forEach(b => { if (b.warn === 'Heuschrecken!') b.warn = null; }), 9000); }
  if (ev === 'sandstorm') { G.storm = 28; notify(team, 'Ein Sandsturm zieht auf! Die Arbeit geht langsamer voran.', 1, 'ev_sandstorm', 10); }
  if (ev === 'plague') { tm.plagueT = 1; const ps = peasants(team).sort(() => Math.random() - .5).slice(0, 3); for (const p of ps) p.sick = 30; notify(team, 'Eine Seuche breitet sich aus! (−3 Beliebtheit) – Brunnen und Kirchen helfen.', 1, 'ev_plague', 10, ps[0] && { x: ps[0].x, y: ps[0].y }); }
  if (ev === 'fire') { const b = mine[Math.floor(Math.random() * mine.length)]; b.burn = Math.max(b.burn || 0, 8); notify(team, 'Feuer! ' + B[b.type].name + ' brennt!', 1, 'adv_fire', 10, fmtPos(b)); }
}
function needVoice(cost, res) { for (const k in cost) if (res[k] < cost[k]) return k === 'wood' ? 'ev_need_wood' : k === 'stone' ? 'ev_need_stone' : k === 'iron' ? 'ev_need_iron' : k === 'gold' ? 'adv_gold' : WEAPONS.includes(k) ? 'ev_need_weapons' : 'adv_nores'; return 'adv_nores'; }
function economyTick(tm, dt) {
  const team = tm.id, res = tm.res;
  const sum = Object.values(popEffects(team)).reduce((a, b) => a + b, 0);
  tm.pop = clamp(tm.pop + sum * dt / MONTH * 1.2, 0, 100);
  const ps = peasants(team), n = ps.length;
  tm.monthT -= dt;
  if (tm.monthT <= 0) {
    tm.monthT += MONTH; tm.month++;
    monthlyReport(tm);
    tm.aleCov = n ? Math.min(1, (tm.aleServed || 0) * 10 / n) : 0; tm.aleServed = 0;
    ledgerRoll(tm); LCAUSE = 'Nahrung (Rationen)';
    let need = Math.ceil(n * RATIONS[tm.ration][2]);
    for (let pass = 0; pass < 2 && need > 0; pass++) for (const f of FOODS) { const take = Math.min(res[f], pass ? need : Math.ceil(need / FOODS.length)); res[f] -= take; need -= take; if (need <= 0) break; }
    if (need > 0 && tm.ration > 0) { notify(team, 'Das Volk hungert! Es gibt nicht genug Nahrung.', 1, 'adv_hunger', 60); const kad = G.teams.find(t => t && t.ai && t.alive && t.lk === 'kadar'); if (kad && Math.random() < .5) notify(team, null, 0, 'emir_hunger', 200); }
    const g = Math.round(n * TAXES[tm.tax][2]); LCAUSE = g >= 0 ? 'Steuern' : 'Almosen';
    if (g < 0 && res.gold < -g) { tm.tax = TAX_NONE; notify(team, 'Kein Gold für Almosen – Steuern auf „Keine“ gesetzt.', 1, 'adv_gold', 60); }
    else res.gold += g;
    const perMonth = n * RATIONS[tm.ration][2];
    if (perMonth > 0 && foodTotal(res) < perMonth * 1.5 && foodTotal(res) > 0) notify(team, 'Die Nahrung wird knapp.', 1, 'adv_foodlow', 90);
  }
  tm.immT -= dt;
  if (tm.immT <= 0) {
    tm.immT = n < 12 ? 1.5 : tm.pop >= 75 ? 2.5 : 3.5;   // an emptied town fills up quickly again
    if (tm.pop >= 50 && n < housing(team)) { newcomer(tm); notify(team, null, 0, 'adv_arrive', 150); }
    else if (tm.pop >= 50 && n >= housing(team)) notify(team, 'Kein Wohnraum mehr – baue Lehmhütten.', 0, 'adv_housing', 150);
  }
  tm.leaveT -= dt;
  if (tm.leaveT <= 0) {
    tm.leaveT = 5;
    if (tm.pop < 40 && n > 0) {
      const p = ps.slice().sort((a, b) => (a.job ? 1 : 0) - (b.job ? 1 : 0))[0];
      if (p) { if (p.job) { p.job.workers.splice(p.job.workers.indexOf(p), 1); p.job = null; } p.dead = true; G.units.splice(G.units.indexOf(p), 1); notify(team, null, 0, 'ev_emigrate', 90); notify(team, 'Ein Bauer hat die Burg verlassen – die Beliebtheit ist zu niedrig.', 1, 'adv_poplow', 60); }
    }
  }
  const idle = ps.filter(u => !u.job && !u.dead && !u.haul);
  for (const b of G.buildings) {
    if (b.team !== team || !idle.length) continue;
    const need = (B[b.type].workers || 0) - b.workers.length;
    for (let i = 0; i < need && idle.length; i++) {
      idle.sort((p, q) => distToB(p.x, p.y, b) - distToB(q.x, q.y, b));
      const p = idle.shift(); p.job = b; b.workers.push(p); p.st = 'start'; p.timer = 0; p.path = null;
    }
  }
}

// ================================================================ commands (all player actions go through exec)
function issue(cmd) {
  if (NET.mode === 'client') {   // every order waits in a queue until the host confirms it – after a reconnect the open ones are sent again
    const cid = NET.sid + '.' + (NET.cid = (NET.cid || 0) + 1), q = NET.outQ || (NET.outQ = []);
    q.push({ cid, c: cmd, at: performance.now() }); if (q.length > 80) q.shift();
    if (NET.host && NET.host.open && !NET.rejoin) { try { NET.host.send({ t: 'cmd', c: cmd, cid }); if (NET.fast && NET.fast.readyState === 'open') NET.fast.send(JSON.stringify({ t: 'cmd', c: cmd, cid })); } catch (e) { reportErr('send command', e); } }   // the copy on the fast lane is not held up by a lost packet
    else if (performance.now() - (NET.noLineT || 0) > 4000) { NET.noLineT = performance.now(); msg('Keine Verbindung zum Host – der Befehl wird nachgereicht, sobald die Verbindung wieder steht.', 1); }
  }
  else { try { exec(ME, cmd); } catch (e) { reportErr('command ' + (cmd && cmd.k), e); } }
}
function byIds(team, ids) { const set = new Set(ids || []); return G.units.filter(u => set.has(u.id) && u.team === team); }
function bById(id) { return G.buildings.find(b => b.id === id); }
const RECRUIT = {
  barracks: ['archer', 'spearman', 'maceman', 'crossbowman', 'pikeman', 'swordsman', 'knight', 'templar'],
  mercpost: ['arabarcher', 'firestarter', 'slinger', 'assassin', 'horsearcher', 'saracen', 'firethrower'],
  siege: ['engineer', 'ladderman'], tunguild: ['tunneler'], church: ['monk'], church2: ['monk'], cathedral: ['monk'],
};
// Rally flags (V11.1): per team flags {id,x,y,L} and assignments {fid,bid,type}; bid null = all buildings, type null = all kinds
const RALLY_A = .45;   // opacity of the preview figures
const RALLY_TYPES = () => [...new Set(Object.values(RECRUIT).flat())];
function canWallType(t) { const d = U[t]; return !!d && !d.mounted && !d.siege && !d.ram && !d.crew && !d.fixed; }
function flagById(tm, id) { return (tm.flags || []).find(f => f.id === id) || null; }
function rallyChain(tm, bid, type) {   // 1. this kind here, 2. everything from this building, 3. all troops
  const A = tm.rass || [], out = [];
  for (const m of [a => a.bid === bid && a.type === type, a => a.bid === bid && a.type == null, a => a.bid == null && a.type == null]) { const a = A.find(m), f = a && flagById(tm, a.fid); if (f) out.push(f); }
  return out;
}
function rallyFlagFor(tm, bid, type) { return rallyChain(tm, bid, type).find(f => f.L !== 1 || canWallType(type)) || null; }
function flagGC(tm) { const used = new Set((tm.rass || []).map(a => a.fid)); tm.flags = (tm.flags || []).filter(f => used.has(f.id)); }
function flagTarget(x, y, team) {   // where a flag may stand: open ground, or the walkway of an own finished wall/tower
  const tx = Math.floor(x), ty = Math.floor(y); if (!inb(tx, ty)) return null;
  const o = G.occ[ty * N + tx];
  if (o && o.kind === 'b' && o.team === team && WALK_Z[o.type] != null && o.type !== 'stairs' && o.built >= 1 && walkCost(tx, ty, 1, team, false) > 0) return { x: tx + .5, y: ty + .5, L: 1 };
  if (walkCost(tx, ty, 0, team, false) > 0) return { x: tx + .5, y: ty + .5, L: 0 };
  return null;
}
function recruitBuildings(team) { return G.buildings.filter(b => b.team === team && RECRUIT[b.type]).sort((a, b) => a.id - b.id); }
function scopeTypes(team, bid, type) {
  if (type) return [type];
  if (bid != null) { const b = bById(bid); return b ? RECRUIT[b.type].slice() : []; }
  const bs = recruitBuildings(team); return bs.length ? [...new Set(bs.flatMap(b => RECRUIT[b.type]))] : RALLY_TYPES();
}
function flagWarn(team, f, types) { const bad = f.L === 1 ? [...new Set(types)].filter(t => !canWallType(t)) : []; if (bad.length) notify(team, 'Den Wehrgang erreichen nicht: ' + bad.map(t => U[t].name).join(', ') + ' – sie gehen zum nächsten Sammelpunkt.', 1, null, 0); }
function rallySpots(f, team) {   // standing places round the flag in a fixed order; gates, stairs and bridges stay free
  return tilesAround(Math.floor(f.x), Math.floor(f.y), f.L, 60, team).filter(([x, y]) => { const o = G.occ[y * N + x]; return !(o && o.kind === 'b' && (o.type === 'stairs' || o.type === 'drawbridge' || GATES.includes(o.type))); });
}
function sendToRally(u, tm, bar, type) {   // once, when a recruit is ready: an ordinary march order to the flag that applies
  for (const f of rallyChain(tm, bar.id, type)) {
    if (f.L === 1 && !canWallType(type)) continue;
    const spots = rallySpots(f, u.team); if (!spots.length) continue;
    const [gx, gy] = spots[(f.n = (f.n || 0) + 1) % spots.length];
    u.target = null; u.ordered = false; u.retreat = false; u.home = null; u.st = 'move';
    if (pathTo(u, goalTile(gx, gy, f.L), gx + .5, gy + .5) && !(u.path && u.path.partial)) return true;
    u.st = 'idle';
    if (!f.warned) { f.warned = 1; notify(u.team, U[type].name + ' findet keinen Weg zur Sammelfahne – geht zum nächsten Sammelpunkt.', 1, null, 10); }
  }
  return false;
}
function recruitAt(type) { for (const b in RECRUIT) if (RECRUIT[b].includes(type)) return b; return U[type] && U[type].merc ? 'mercpost' : 'barracks'; }
// ---------------------------------------------------------------- command gateway (V9 §03)
// Every command (human UI, network client, AI, tests) passes here: parse → schema → ownership/phase → apply → structured result.
const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const V_ = {
  int: v => Number.isInteger(v) && Math.abs(v) < 1e7,
  tile: v => Number.isInteger(v) && v >= 0 && v < N,
  num: v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6,
  bool: v => typeof v === 'boolean',
  str: v => typeof v === 'string' && v.length > 0 && v.length <= 40,
  ids: v => Array.isArray(v) && v.length <= 600 && v.every(x => Number.isInteger(x)),
  pts: v => Array.isArray(v) && v.length > 0 && v.length <= 200 && v.every(p => Array.isArray(p) && p.length === 2 && V_.tile(p[0]) && V_.tile(p[1])),
  btype: v => typeof v === 'string' && own(B, v),
  utype: v => typeof v === 'string' && own(U, v),
  good: v => typeof v === 'string' && own(PRICES, v),
  qty: v => Number.isInteger(v) && v >= 1 && v <= 75,
  res: v => typeof v === 'string' && own(RES_NAMES, v) && v !== 'cows',
  amt: v => Number.isInteger(v) && v >= 1 && v <= 5000,
  dir: v => v === 1 || v === -1,
};
const CMD_SCHEMA = {
  build: { type: 'btype', x: 'tile', y: 'tile', rot: 'int?' }, line: { type: 'btype', pts: 'pts' }, demolish: { id: 'int' },
  ration: { v: 'int' }, tax: { v: 'int' }, trade: { r: 'good', n: 'qty?', dir: 'dir' }, rally: { x: 'num', y: 'num' }, flag: { x: 'num', y: 'num', fid: 'int?', bid: 'int?', type: 'utype?', keep: 'bool?' }, flagMove: { fid: 'int', x: 'num', y: 'num' }, unflag: { fid: 'int', bid: 'int?', type: 'utype?' },
  product: { id: 'int', v: 'str' }, stance: { ids: 'ids', v: 'str' }, recruit: { type: 'utype', bid: 'int', n: 'qty?' },
  reload: { ids: 'ids' }, dig: { ids: 'ids', id: 'int' }, surrender: {}, tactic: { id: 'str', x: 'num', y: 'num', nonce: 'int?', flag: 'bool?' }, stop: { ids: 'ids' }, ammo: { ids: 'ids', ammo: 'str' },
  order: { ids: 'ids', x: 'num', y: 'num', tu: 'int?', tb: 'int?', amove: 'bool?', form: 'str?' },
  demolishMany: { ids: 'ids' }, persona: { v: 'str' }, taunt: { v: 'str' }, ground: { ids: 'ids', x: 'num', y: 'num' }, tdig: { ids: 'ids', x: 'tile', y: 'tile' }, show: { id: 'int' }, ping: { x: 'num', y: 'num' }, tribute: { to: 'int', r: 'res', n: 'amt' }, pact: { to: 'int', min: 'int' },
  repair: { id: 'int' }, disband: { ids: 'ids' }, towall: { ids: 'ids' },
  gift: { to: 'int', r: 'res', n: 'amt' }, ask: { to: 'int', r: 'res', n: 'amt' }, askans: { id: 'int', v: 'bool' },
  gate: { id: 'int', v: 'bool' }, bridge: { id: 'int', v: 'bool' }, towereng: { id: 'int', eng: 'utype' }, towerengdel: { id: 'int' },
  tent: { eng: 'utype', x: 'tile', y: 'tile', ids: 'ids?' }, totent: { ids: 'ids', id: 'int' }, man: { ids: 'ids', id: 'int' }, unman: { ids: 'ids' },
};
function validateCmd(team, c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return 'Kein Befehl';
  if (typeof c.k !== 'string' || !own(CMD_SCHEMA, c.k)) return 'Unbekannter Befehl';
  const tm = G && G.teams[team]; if (!tm) return 'Unbekanntes Team'; if (!tm.alive) return 'Team ist besiegt'; if (G.over) return 'Spiel ist beendet';
  const sc = CMD_SCHEMA[c.k];
  for (const f in sc) {
    const opt = sc[f].endsWith('?'), kind = opt ? sc[f].slice(0, -1) : sc[f], v = c[f];
    if (v === undefined || v === null) { if (opt) continue; return 'Feld fehlt: ' + f; }
    if (!V_[kind](v)) return 'Ungültiger Wert: ' + f;
  }
  if (c.k === 'line' && !LINE_TYPES.includes(c.type)) return 'Kein Linienbau';
  if (c.k === 'demolish' || c.k === 'repair' || c.k === 'product' || c.k === 'gate' || c.k === 'bridge' || c.k === 'towereng') { const b = bById(c.id); if (!b || b.team !== team) return 'Nicht dein Gebäude'; }
  return null;
}
function reject(...a) { notify(...a); return { ok: false, reason: typeof a[1] === 'string' ? a[1] : 'abgelehnt' }; }   // same arguments as notify()
let cmdSeq = 0;
const CMD_CAUSE = { repair: 'Reparatur', towereng: 'Turmgeschütz', build: 'Bau', line: 'Bau', demolish: 'Abriss (Rückerstattung)', trade: 'Markt', recruit: 'Rekrutierung', reload: 'Munition', tent: 'Belagerungsgerät', tactic: 'Taktik' };
function exec(team, c) {
  const why = validateCmd(team, c);
  if (why) { if (G && G.debugCmds) console.warn('cmd rejected', why, c); return { ok: false, reason: why }; }
  const id = ++cmdSeq;
  LCAUSE = CMD_CAUSE[c.k] || 'Befehl';
  try { const r = execRaw(team, c); return r && r.ok === false ? { ...r, commandId: id } : { ok: true, commandId: id }; }
  catch (e) { console.error('command failed', c && c.k, e); return { ok: false, reason: 'Interner Fehler', commandId: id }; }
}
function execRaw(team, c) {
  const tm = G.teams[team]; if (!tm || !tm.alive || !c) return;
  const res = tm.res;
  if (['order', 'stop', 'ground', 'towall', 'totent', 'man', 'disband'].includes(c.k) && Array.isArray(c.ids)) for (const u of byIds(team, c.ids)) { u.digId = null; u.working = false; }   // a new order ends the digging
  switch (c.k) {
    case 'dig': {
      const b0 = bById(c.id); if (!undug(b0, team)) return reject(team, 'Dort ist kein abgesteckter Graben mehr.', 1, null, 3);
      const us = byIds(team, c.ids).filter(u => !u.dead && digRate(u.type) > 0);
      if (!us.length) return reject(team, 'Diese Truppen graben nicht (Reiter, Geräte, Burgherr und Meuchelmörder).', 1, null, 3);
      const seg = moatSegment(b0).sort((a, b) => dist(a.x, a.y, b0.x, b0.y) - dist(b.x, b.y, b0.x, b0.y));
      us.forEach((u, i) => { if (u.docked) undock(u); u.target = null; u.task = null; u.retreat = false; u.ordered = false; u.st = 'idle'; u.path = null; u.home = null; u.digBad = 0; u.digId = seg[i % seg.length].id; });
      notify(team, us.length + (us.length > 1 ? ' Mann heben' : ' Mann hebt') + ' den Graben aus.', 0, null, 2);
      break;
    }
    case 'build': {
      const d = B[c.type]; if (!d || c.type === 'keep' || d.nomenu) return;
      const half = c.type === 'pitch' && (tm.pitchCred || 0) > 0;   // one pitch covers two tiles
      if (!half && !affordable(d.cost, res)) return reject(team, 'Nicht genug Ressourcen: ' + costStr(d.cost), 1, needVoice(d.cost, res), 8);
      const why = canPlace(c.type, c.x, c.y, team, c.rot); if (why) return reject(team, why, 1, 'adv_noplace', 10);
      if (c.type === 'brazier') { const o = G.occ[c.y * N + c.x]; if (o && o.kind === 'b') { pay(d.cost, res); tm.stats.built++; placeAttached('brazier', c.x, c.y, team); fxAdd({ type: 'snd', name: 'brazier', x: c.x, y: c.y, team, v: .6 }); if (!tm.brzMsg) { tm.brzMsg = 1; notify(team, null, 0, 'adv_brazier'); } break; } }
      let replaced = 0;
      if (c.type === 'biggate' || c.type === 'drawbridge' || INWALL.includes(c.type)) replaced = replaceUnder(c.type, c.x, c.y, team) * (c.type === 'drawbridge' ? 0 : 1);
      if (c.type === 'gate') for (let j = 0; j < d.s; j++) for (let i = 0; i < d.s; i++) { const o = G.occ[(c.y + j) * N + c.x + i]; if (o && o.kind === 'b' && o.type === 'wall' && o.team === team) { G.buildings.splice(G.buildings.indexOf(o), 1); G.occ[(c.y + j) * N + c.x + i] = null; replaced++; } }
      if (half) tm.pitchCred--; else { pay(d.cost, res); if (c.type === 'pitch') tm.pitchCred = 1; } tm.stats.built++; if (replaced) res.stone += replaced;
      if (c.type === 'moat') notify(team, 'Graben abgesteckt – wählt Truppen und klickt mit der Schaufel darauf, dann heben sie ihn aus.', 0, null, 25);
      const rot0 = GATES.includes(c.type) ? (c.rot != null ? c.rot & 1 : gateRot(c.x, c.y, d.s, team)) : 0;
      const b = pushOut(place(c.type, c.x, c.y, team, !!replaced, d.ext ? c.rot & 1 : 0)); if (GATES.includes(c.type)) { b.rot = rot0; G.bver++; } if (replaced) notify(team, (INWALL.includes(c.type) ? B[c.type].name : 'Torhaus') + ' in die Mauer eingesetzt (' + replaced + ' Mauerstücke ersetzt, Stein zurück).', 0); fxAdd({ type: 'snd', name: 'build', x: c.x, y: c.y, team, v: .6 });
      if (d.good && !tm.goodMsg) { tm.goodMsg = 1; notify(team, null, 0, 'adv_good'); }
      if (d.bad && !tm.badMsg) { tm.badMsg = 1; notify(team, null, 0, 'adv_bad'); }
      break;
    }
    case 'line': {
      if (!LINE_TYPES.includes(c.type) || !Array.isArray(c.pts)) return;
      const cost = B[c.type].cost; let n = 0, fail = 0;
      for (const [x, y] of c.pts.slice(0, 200)) { if (canPlace(c.type, x, y, team)) continue; const half = c.type === 'pitch' && (tm.pitchCred || 0) > 0; if (!half && !affordable(cost, res)) { fail++; continue; } if (half) tm.pitchCred--; else { pay(cost, res); if (c.type === 'pitch') tm.pitchCred = 1; } if (c.type === 'drawbridge') replaceUnder('drawbridge', x, y, team); pushOut(place(c.type, x, y, team, false)); n++; }
      if (n) fxAdd({ type: 'snd', name: 'build', x: c.pts[0][0], y: c.pts[0][1], team, v: .6 });
      if (fail) notify(team, 'Nicht genug Ressourcen für den ganzen Abschnitt.', 1, 'adv_nores', 8);
      if (n && c.type === 'moat') notify(team, 'Graben abgesteckt – wählt Truppen und klickt mit der Schaufel darauf, dann heben sie ihn aus.', 0, null, 25);
      break;
    }
    case 'demolish': { const b = bById(c.id); if (!b || b.team !== team || b.type === 'keep') return; for (const k in B[b.type].cost) if (k !== 'gold') res[k] += Math.floor(B[b.type].cost[k] / 2); destroyBuilding(b, true); break; }
    case 'ration': { const old = tm.ration; tm.ration = clamp(c.v | 0, 0, 4); if (old !== tm.ration) notify(team, null, 0, 'ev_ration_' + tm.ration, 3); break; }
    case 'tax': { const old = tm.tax, v = clamp(c.v | 0, 0, TAXES.length - 1); tm.tax = v; if (v !== old) notify(team, null, 0, v < TAX_NONE ? 'ev_tax_bribe' : v >= 9 ? 'ev_tax_cruel' : v > old ? 'ev_tax_up' : 'ev_tax_down', 4); break; }
    case 'trade': { const r = c.r; let n = clamp(c.n | 0 || 5, 1, 75); if (!PRICES[r] || !G.buildings.some(b => b.team === team && b.type === 'market' && b.built >= 1)) return reject(team, 'Du brauchst einen fertigen Markt.', 1);
      if (c.dir > 0) { if (res.gold < PRICES[r][0] * n) return reject(team, 'Nicht genug Gold.', 1, 'adv_gold', 10); if (storeFree(team, r) >= 1 && storeFree(team, r) < n) n = Math.floor(storeFree(team, r)); if (storeFree(team, r) < n || n < 1) return reject(team, (B[STORE_OF[r]] ? B[STORE_OF[r]].name : 'Lager') + ' ist voll – oder fehlt.', 1, 'adv_full', 10); res.gold -= PRICES[r][0] * n; res[r] += n; }
      else { if (res[r] < n) return; res[r] -= n; res.gold += PRICES[r][1] * n; } break; }
    case 'rally': return exec(team, { k: 'flag', x: c.x, y: c.y, keep: true });   // old single rally point = flag for all troops
    case 'flag': {
      tm.flags = tm.flags || []; tm.rass = tm.rass || [];
      const bid = c.bid != null ? c.bid : null, type = c.type || null;
      if (bid != null) { const b = bById(bid); if (!b || b.team !== team || !RECRUIT[b.type] || (type && !RECRUIT[b.type].includes(type))) return; }
      else if (type) return;
      let f = c.fid != null ? flagById(tm, c.fid) : null;
      if (!f) { const tg = flagTarget(c.x, c.y, team); if (!tg) return reject(team, 'Dort kann keine Fahne stehen – die bisherige bleibt.', 1); f = { id: nextId++, ...tg, n: 0 }; tm.flags.push(f); }
      tm.rass = tm.rass.filter(a => !(a.bid === bid && a.type === type));
      if (!c.keep) { if (bid == null) tm.rass = tm.rass.filter(a => a.bid == null); else if (!type) tm.rass = tm.rass.filter(a => !(a.bid === bid && a.type)); }
      tm.rass.push({ fid: f.id, bid, type }); flagGC(tm); G.bver++;
      flagWarn(team, f, scopeTypes(team, bid, type));
      break;
    }
    case 'flagMove': {
      const f = flagById(tm, c.fid); if (!f) return;
      const tg = flagTarget(c.x, c.y, team); if (!tg) return reject(team, 'Dort kann keine Fahne stehen – sie bleibt, wo sie ist.', 1);
      Object.assign(f, tg, { n: 0, warned: 0 }); G.bver++;
      flagWarn(team, f, (tm.rass || []).filter(a => a.fid === f.id).flatMap(a => scopeTypes(team, a.bid, a.type)));
      break;
    }
    case 'unflag': { tm.rass = (tm.rass || []).filter(a => !(a.fid === c.fid && a.bid === (c.bid ?? null) && a.type === (c.type || null))); flagGC(tm); G.bver++; break; }
    case 'show': { const b = bById(c.id); if (!b || b.team !== team || !B[b.type].show || b.built < 1 || b.showS >= 0) return; if (showAlarm(b)) return reject(team, 'Feinde in der Nähe – keine Vorstellung.', 1); b.showN = Math.min(b.showN ?? 1e9, G.t + 3); break; }
    case 'demolishMany': {
      let n = 0; for (const id of c.ids.slice(0, 200)) { const b = bById(id); if (!b || b.team !== team || b.type === 'keep') continue; for (const k in B[b.type].cost) if (k !== 'gold') res[k] += Math.floor(B[b.type].cost[k] / 2); destroyBuilding(b, true); n++; }
      if (n > 1) notify(team, n + ' Gebäude abgerissen – halbe Kosten zurück.', 0, null, 0); break;
    }
    case 'ping': {
      const x = clamp(+c.x, 0, N), y = clamp(+c.y, 0, N), f = { type: 'ping', x, y, z: 0, t: 0, life: 7, col: (TEAMC[tm.color] || TEAMC[0]).col, who: tm.name };
      for (const a of G.teams) if (a && a.human && !hostile(a.id, team)) { if (a.id === ME) G.fx.push({ ...f }); else netEvent(a.id, { k: 'fx', f: { ...f } }); if (a.id !== team) notify(a.id, '📍 ' + tm.name + ' markiert eine Stelle auf der Karte.', 0, null, 4, { x, y }); }
      fxAdd({ type: 'snd', name: 'ui_page', team }); break;
    }
    case 'tribute': {
      const to = G.teams[c.to]; if (!to || !to.alive || c.to === team) return reject(team, 'Tribut geht nur an einen lebenden Gegner.', 1);
      const n = allyXfer(team, c.to, c.r, c.n); if (!n) break;
      if (to.ai && hostile(team, c.to)) {   // a computer lord accepts and calls back his men; the next attack comes later
        const val = c.r === 'gold' ? n : n * ((PRICES[c.r] && PRICES[c.r][1]) || 2), A = to.aiS;
        const back = recallArmy(c.to, team), delay = Math.min(600, Math.round(val / 4));
        if (A) A.waveT = Math.max(A.waveT, 0) + delay;
        notify(team, to.name + ' nimmt den Tribut an' + (back ? ' und zieht ' + back + ' Mann zurück' : '') + '. Der nächste Angriff verzögert sich um ' + Math.round(delay / 60) + ' Min.', 0, 'adv_tribute', 0);
      }
      break;
    }
    case 'pact': {
      const to = G.teams[c.to], min = clamp(c.min | 0, 1, 60); if (!to || !to.alive || c.to === team || !hostile(team, c.to)) return reject(team, 'Ein Pakt geht nur mit einem Gegner.', 1);
      if (pactOf(team, c.to)) return reject(team, 'Mit ' + to.name + ' besteht schon ein Pakt.', 1);
      if (to.ai) {
        const price = pactPrice(c.to, min); if (res.gold < price) return reject(team, to.name + ' verlangt ' + price + ' Gold für ' + min + ' Minuten Frieden.', 1, 'adv_gold', 5);
        LCAUSE = 'Diplomatie'; res.gold -= price; to.res.gold += price; makePact(team, c.to, min);
        notify(team, to.name + ' nimmt ' + price + ' Gold und schließt einen Nichtangriffspakt für ' + min + ' Minuten.', 0, 'adv_pact', 0); break;
      }
      G.reqs = G.reqs || []; if (G.reqs.some(q => q.kind === 'pact' && q.from === team && q.to === c.to)) return reject(team, 'Das Angebot wartet noch auf Antwort.', 1);
      G.reqs.push({ id: (G.reqId = (G.reqId || 0) + 1), kind: 'pact', from: team, to: c.to, r: 'gold', n: min, t: G.t });
      notify(c.to, '✉ ' + tm.name + ' bietet einen Nichtangriffspakt für ' + min + ' Minuten an – antworten im Team-Fenster (J).', 0, null, 0);
      notify(team, 'Pakt-Angebot an ' + to.name + ' gesendet.', 0, null, 0); break;
    }
    case 'gift': case 'ask': {
      const to = G.teams[c.to]; if (!to || !to.alive || c.to === team || hostile(team, c.to)) return reject(team, 'Das geht nur mit einem lebenden Verbündeten.', 1);
      if (c.k === 'gift') { allyXfer(team, c.to, c.r, c.n); break; }
      G.reqs = G.reqs || [];
      if (G.reqs.filter(q => q.from === team).length >= 8) return reject(team, 'Zu viele offene Anfragen – wartet auf Antwort.', 1);
      const q = { id: (G.reqId = (G.reqId || 0) + 1), from: team, to: c.to, r: c.r, n: c.n, t: G.t };
      if (to.ai) q.aiT = G.t + 2 + Math.random() * 3;
      G.reqs.push(q);
      notify(c.to, '✉ ' + tm.name + ' bittet um ' + c.n + ' ' + RES_NAMES[c.r] + ' – antworten im Team-Fenster (J).', 0, null, 0);
      notify(team, 'Anfrage an ' + to.name + ': ' + c.n + ' ' + RES_NAMES[c.r] + '.', 0, null, 0);
      break;
    }
    case 'askans': {
      const i = (G.reqs || []).findIndex(q => q.id === c.id && (q.to === team || (q.from === team && !c.v))); if (i < 0) return;
      const q = G.reqs.splice(i, 1)[0];
      if (q.from === team) break;   // own request withdrawn
      if (q.kind === 'pact') { if (c.v) { makePact(team, q.from, q.n); for (const id of [team, q.from]) notify(id, 'Nichtangriffspakt zwischen ' + tm.name + ' und ' + G.teams[q.from].name + ' für ' + q.n + ' Minuten.', 0, 'adv_pact', 0); } else notify(q.from, tm.name + ' lehnt den Pakt ab.', 1, null, 0); break; }
      if (c.v) allyXfer(team, q.from, q.r, q.n);
      else notify(q.from, tm.name + ' lehnt ab: ' + q.n + ' ' + RES_NAMES[q.r] + '.', 1, null, 0);
      break;
    }
    case 'repair': {
      const b = bById(c.id); if (!canRepair(b)) return reject(team, 'Hier gibt es nichts zu reparieren.', 1);
      if (G.units.some(u => hostile(u.team, team) && distToB(u.x, u.y, b) < 7)) return reject(team, 'Nicht während Feinde in der Nähe sind.', 1);
      const cost = repairCost(b); if (!affordable(cost, res)) return reject(team, 'Nicht genug für die Reparatur: ' + costStr(cost), 1, needVoice(cost, res), 8);
      pay(cost, res); b.repair = true; fxAdd({ type: 'snd', name: 'build', x: b.x + b.s / 2, y: b.y + b.s / 2, team, v: .6 }); break;
    }
    case 'towall': {   // man the walls: every soldier gets his own place on the nearest wall walk; the rest wait at the stairs
      const sel = byIds(team, c.ids).filter(u => !u.dead && u.type !== 'peasant' && !U[u.type].crew && !U[u.type].ram && !U[u.type].ladder);
      const mounted = sel.filter(u => U[u.type].mounted), foot = sel.filter(u => !U[u.type].mounted).sort((a, b) => (U[b.type].ranged ? 1 : 0) - (U[a.type].ranged ? 1 : 0));
      if (!foot.length) { if (mounted.length) notify(team, 'Reiter können nicht auf die Mauer.', 1, null, 3); break; }
      let cx = 0, cy = 0; for (const u of foot) { cx += u.x; cy += u.y; } cx /= foot.length; cy /= foot.length;
      const tiles0 = [];
      for (const b of G.buildings) if (b.team === team && b.built >= 1 && WALK_Z[b.type] != null && b.type !== 'stairs' && distToB(cx, cy, b) < 30)
        for (let j = 0; j < b.s; j++) for (let i = 0; i < b.s; i++) { const x = b.x + i, y = b.y + j; if (G.occ[y * N + x] === b) tiles0.push([x, y, dist(cx, cy, x + .5, y + .5) - (TOWER_RANGE[b.type] && b.type !== 'gate' && b.type !== 'biggate' ? 1.5 : 0)]); }
      tiles0.sort((a, b) => a[2] - b[2]);
      const tiles = wallSlots(tiles0, team, new Set(foot));
      const stairs = G.buildings.filter(b => b.team === team && b.type === 'stairs' && b.built >= 1).sort((a, b) => dist(cx, cy, a.x, a.y) - dist(cx, cy, b.x, b.y));
      let up = 0, wait = 0, fail = 0, ti = 0;
      for (const u of foot) {
        u.target = null; u.ordered = false; u.retreat = false; u.home = null; u.task = null; if (u.docked) undock(u);
        let ok = false, tries = 0;
        while (ti < tiles.length && !ok && tries++ < 6) { const [gx, gy, px, py] = tiles[ti++]; u.st = 'move'; if (pathTo(u, goalTile(gx, gy, 1), px, py) && !u.path.partial) { ok = true; up++; u.wallGoal = 1; exactEnd(u, gx, gy, px, py); } }
        if (!ok) {
          const s = stairs[0]; if (s && pathTo(u, goalNear(s.x + .5, s.y + .5, 2.2, 0), s.x + .5, s.y + .5)) { u.st = 'move'; wait++; } else fail++;
        }
      }
      if (tm.human) notify(team, up ? up + ' Mann auf die Mauer' + (wait ? ', ' + wait + ' warten an der Treppe – kein Platz mehr oben.' : '.') : fail ? 'Kein Weg auf die Mauer – baue eine Treppe an die Mauer.' : wait + ' warten an der Treppe – kein Platz auf der Mauer.', !up, null, 2);
      if (mounted.length && tm.human) notify(team, mounted.length + ' Reiter bleiben unten.', 0, null, 2);
      break;
    }
    case 'disband': {   // soldiers become peasants again; their weapons and armour go back to the armoury
      let n = 0;
      for (const u of byIds(team, c.ids)) {
        if (u.type === 'lord' || u.type === 'peasant' || U[u.type].crew || u.dead) continue;
        for (const k in U[u.type].cost || {}) if (k !== 'gold' && WEAPONS.includes(k) || k === 'horses') { LCAUSE = 'Auflösung'; res[k] += U[u.type].cost[k]; }
        const p = spawnUnit('peasant', team, u.x, u.y); p.L = 0; p.z = 0; if (u.L === 1) { const f = freeNear(u.x, u.y, team); p.x = f.x; p.y = f.y; }
        u.silent = true; killUnit(u); n++;
      }
      if (n && tm.human) notify(team, n + (n > 1 ? ' Soldaten kehren' : ' Soldat kehrt') + ' als Bauer zum Lagerfeuer zurück. Waffen und Rüstungen liegen wieder in der Waffenkammer.', 0, null, 3);
      break;
    }
    case 'gate': { const b = bById(c.id); if (!b || !GATES.includes(b.type)) return; b.lock = !!c.v; G.bver++; fxAdd({ type: 'snd', name: 'gate', x: b.x + 1, y: b.y + 1, team, v: .7 }); notify(team, b.lock ? 'Das Tor ist verriegelt – niemand kommt hindurch.' : 'Das Tor ist offen für Eure Leute.', 0, b.lock ? 'adv_gate_closed' : 'adv_gate_open', 3); break; }
    case 'bridge': {
      const b0 = bById(c.id); if (!b0 || b0.type !== 'drawbridge') return;
      const q = [b0], seen = new Set([b0.id]);   // the whole connected bridge moves together
      while (q.length) { const b = q.shift(); b.up = !!c.v; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const o = inb(b.x + dx, b.y + dy) && G.occ[(b.y + dy) * N + b.x + dx]; if (o && o.type === 'drawbridge' && o.team === b.team && !seen.has(o.id)) { seen.add(o.id); q.push(o); } } }
      if (c.v) for (const id of seen) { const b = bById(id); for (const u of G.units) if (u.L === 0 && Math.floor(u.x) === b.x && Math.floor(u.y) === b.y) { const p = freeNear(u.x, u.y, u.team); u.x = p.x; u.y = p.y; u.path = null; } }
      G.bver++; fxAdd({ type: 'snd', name: 'bridge', x: b0.x, y: b0.y, team, v: .8 }); notify(team, c.v ? 'Die Zugbrücke ist hochgezogen.' : 'Die Zugbrücke ist herabgelassen.', 0, c.v ? 'adv_bridge_up' : 'adv_bridge_down', 3);
      break;
    }
    case 'towereng': {
      const b = bById(c.id); if (!b || b.type !== 'greattower' || b.built < 1 || !TOWER_ENG.includes(c.eng)) return reject(team, 'Nur auf einem fertigen Großen Turm.', 1);
      if (G.units.some(u => U[u.type].tw && u.team === team && u.L === 1 && u.x >= b.x && u.x < b.x + b.s && u.y >= b.y && u.y < b.y + b.s)) return reject(team, 'Auf diesem Turm steht schon ein Geschütz.', 1);
      const cost = U[c.eng].cost; if (!affordable(cost, res)) return reject(team, 'Nicht genug Gold: ' + costStr(cost), 1, 'adv_gold', 8);
      pay(cost, res); const u = spawnOnTop(b, c.eng, b.x + 1, b.y + 1); u.x = b.x + b.s / 2; u.y = b.y + b.s / 2; u.towerB = b.id; u.crew = 0; u.home = null; tm.stats.built++;
      notify(team, U[c.eng].name + ' steht auf dem Turm – wähle einen Ingenieur und klicke auf das Geschütz, damit er es bedient.', 0, 'sg_unmanned', 3);
      break;
    }
    case 'towerengdel': {   // take the engine down again: half the gold back, its engineer climbs off
      const u = G.units.find(v => v.id === c.id && v.team === team && U[v.type].tw && !v.dead); if (!u) return reject(team, 'Kein Turmgeschütz.', 1);
      res.gold += Math.floor((U[u.type].cost.gold || 0) / 2);
      const tb = u.towerB != null && bById(u.towerB); for (let i = 0; i < (u.crew || 0); i++) { const e = tb ? spawnOnTop(tb, 'engineer') : spawnUnit('engineer', team, u.x, u.y); guard(e); }
      u.silent = true; killUnit(u); if (G.selUnits) G.selUnits = G.selUnits.filter(v => v !== u);
      fxAdd({ type: 'snd', name: 'build', x: u.x, y: u.y, team, v: .7 }); if (tm.human) notify(team, U[u.type].name + ' abgebaut – die Hälfte des Goldes ist zurück.', 0, null, 3);
      break;
    }
    case 'product': { const b = bById(c.id); if (b && b.team === team && PRODUCTS[b.type] && PRODUCTS[b.type][c.v]) b.product = c.v; break; }
    case 'stance': for (const u of byIds(team, c.ids)) u.stance = ['aggr', 'def', 'hold'].includes(c.v) ? c.v : 'def'; break;
    case 'recruit': {
      const type = c.type; if (!U[type] || !U[type].cost || U[type].crew) return;
      const where = recruitAt(type), bar = bById(c.bid), merc = !!U[type].merc;
      if (!bar || bar.team !== team || bar.built < 1 || bar.type !== where) return reject(team, 'Dafür brauchst du ein fertiges Gebäude: ' + B[where].name + '.', 1);
      const cost = U[type].cost, times = clamp(c.n || 1, 1, 50); let made = 0, pulled = 0;
      for (let i = 0; i < times; i++) {
        if (!affordable(cost, res)) { if (!made) { if (cost.horses && res.horses < cost.horses) notify(team, 'Keine Pferde – baue einen Stall.', 1, 'adv_horse', 15); else notify(team, 'Nicht genug: ' + costStr(cost), 1, 'adv_nores', 8); } break; }
        let ps = [];
        { const need = U[type].crew || 1, all = peasants(team).filter(q => !q.dead);
          ps = all.filter(q => !q.job).slice(0, need);   // idle peasants first, then workers from the workshops, food production last
          const pull = [...all.filter(q => q.job && !FOOD_B.includes(q.job.type) && !q.carry && !q.haul), ...all.filter(q => q.job && FOOD_B.includes(q.job.type) && !q.carry && !q.haul)];
          while (ps.length < need && pull.length) { const q = pull.shift(); ps.push(q); pulled++; }
          if (ps.length < need) { if (!made) notify(team, (U[type].crew ? need + ' Bauern als Besatzung nötig.' : 'Keine Bauern mehr zum Rekrutieren.'), 1, 'adv_nopeasant', 15); break; } }
        for (const p of ps) if (p.job) { const w = p.job.workers, k = w.indexOf(p); if (k >= 0) w.splice(k, 1); p.job = null; }
        pay(cost, res);
        for (const p of ps) { p.dead = true; G.units.splice(G.units.indexOf(p), 1); }
        const pos = spawnPoint(bar, team);
        const u = spawnUnit(type, team, pos.x + rnd(-.2, .2), pos.y + rnd(-.2, .2));
        if (!sendToRally(u, tm, bar, type)) musterSpot(u, bar, pos);
        made++;
      }
      tm.stats.recruited += made;
      if (U[type].mounted) fxAdd({ type: 'snd', name: 'horse', x: bar.x, y: bar.y, team });
      if (made) notify(team, made + '× ' + U[type].name + ' bereit.', 0, U[type].eng ? 'sg_engineer' : U[type].tunnel ? 'sg_tunneler' : U[type].mounted && !merc ? 'adv_knight' : merc ? 'adv_merc' : 'adv_recruit', 40);
      break;
    }
    case 'reload': { for (const u of byIds(team, c.ids)) if (U[u.type].siege && (u.shots ?? 20) < 20) { if (res.stone < 10) { notify(team, 'Nicht genug Stein zum Nachladen (10 nötig).', 1, 'adv_nores', 8); break; } res.stone -= 10; u.shots = 20; } break; }
    case 'surrender': if (tm.lord && !tm.lord.dead) { tm.lord.hp = 0; killUnit(tm.lord); } break;
    case 'tactic': useTactic(team, c); break;
    case 'tdig': {   // tunnel start: the nearest free tunneler of the selection walks there; nothing else is chosen by the player
      if (inPeace()) return reject(team, 'Friedenszeit – Tunnel erst danach.', 1);
      const x = Math.floor(+c.x), y = Math.floor(+c.y);
      if (!digSpotOk(team, x, y)) return reject(team, 'Hier kann nicht gegraben werden.', 1);
      const cand = byIds(team, c.ids).filter(u => !u.dead && U[u.type].tunnel && u.dig == null && !u.under).sort((a, b) => dist(a.x, a.y, x + .5, y + .5) - dist(b.x, b.y, x + .5, y + .5) || a.id - b.id);
      const u = cand.find(v => !v.digAt) || cand[0]; if (!u) return reject(team, 'Kein Tunnelgräber verfügbar.', 1);
      if (u.docked) undock(u); u.task = null; u.target = null; u.path = null; u.st = 'idle'; u.ordered = true; u.noTunnel = false; u.digAt = { x: x + .5, y: y + .5 };
      break;
    }
    case 'ground': {
      if (inPeace()) return reject(team, 'Friedenszeit – angreifen geht erst danach.', 1);
      const x = clamp(+c.x, 0, N - .01), y = clamp(+c.y, 0, N - .01); let n = 0;
      for (const u of byIds(team, c.ids)) { if (u.dead || !canShootGround(u)) continue; if (u.docked) undock(u); u.task = null; u.path = null; u.st = 'idle'; u.retreat = false; u.ordered = true; u.target = { kind: 'g', x, y }; n++; }
      if (!n) notify(team, 'Nur Schützen und Belagerungsgeräte können eine Stelle beschießen.', 1, null, 3);
      break;
    }
    case 'persona': { if (LORDS[c.v] && tm.human) { tm.per = c.v; notify(team, 'Eure Figur: ' + LORDS[c.v].name + '.', 0, null, 0); } break; }
    case 'taunt': {   // a message to every hostile player: threat, mockery, greeting, triumph
      if (!tm.human || !['wave', 'mock', 'intro', 'win'].includes(c.v)) return;
      if (G.t - (tm.tauntT ?? -99) < 15) return reject(team, 'Eure Boten sind noch unterwegs – gleich wieder.', 1);
      tm.tauntT = G.t; const v = lordVoice(team, c.v);
      for (const h of G.teams) if (h && h.human && h.id !== team && hostile(h.id, team)) notify(h.id, null, 0, v, 0);
      notify(team, 'Botschaft gesandt.', 0, null, 0);
      break;
    }
    case 'stop': for (const u of byIds(team, c.ids)) { u.path = null; u.target = null; u.st = 'idle'; u.ordered = false; guard(u); } break;
    case 'ammo': for (const u of byIds(team, c.ids)) if (U[u.type].siege) u.ammo = AMMO[c.ammo] ? c.ammo : 'stone'; break;
    case 'order': {
      { const tu = c.tu != null && G.units.find(u => u.id === c.tu), tb = c.tb != null && bById(c.tb), foe = tu ? tu.team : tb ? tb.team : null;
        if (inPeace() || (foe != null && pactOf(team, foe))) {   // still walk there, but no attack order against an enemy at peace
          if (foe != null && hostile(foe, team)) { delete c.tu; delete c.tb; notify(team, inPeace() ? 'Friedenszeit – angreifen geht erst in ' + Math.ceil((CFG.peace * 60 - G.t) / 60) + ' Min.' : 'Mit ' + G.teams[foe].name + ' besteht ein Nichtangriffspakt.', 1, null, 3); }
          if (inPeace()) c.amove = false;
        } }
      orderUnits(team, c); break;
    }
    case 'tent': {
      const eng = c.eng; if (!ENGINES.includes(eng)) return;
      const x = c.x | 0, y = c.y | 0, cost = U[eng].cost;
      if (!affordable(cost, res)) return reject(team, 'Nicht genug Gold: ' + costStr(cost), 1, 'adv_gold', 8);
      const why = canPlace('siegetent', x, y, team); if (why) return reject(team, why, 1, 'adv_noplace', 10);
      if (G.units.some(v => hostile(v.team, team) && !v.dead && v.type !== 'peasant' && dist(v.x, v.y, x + 1, y + 1) < 6)) return reject(team, 'Feinde zu nah – im Umkreis von 6 Feldern lässt sich kein Belagerungszelt aufschlagen.', 1);
      pay(cost, res); const b = placeTent(team, eng, x, y); tm.stats.built++;
      const ws = byIds(team, c.ids).filter(u => u.type === 'engineer').slice(0, b.need);
      for (const u of ws) { u.task = { k: 'tent', id: b.id }; u.target = null; u.ordered = false; u.path = null; u.home = null; u.st = 'idle'; }
      fxAdd({ type: 'snd', name: 'build', x, y, team, v: .6 });
      notify(team, 'Belagerungszelt für ' + U[eng].name + ' errichtet (' + ws.length + ' / ' + b.need + ' Ingenieure).', 0, 'sg_tent', 4);
      break;
    }
    case 'totent': { const b = bById(c.id); if (!b || b.team !== team || b.type !== 'siegetent') return; let free = (b.need || 1) - tentWorkers(b).length; for (const u of byIds(team, c.ids)) if (u.type === 'engineer' && free-- > 0) { u.task = { k: 'tent', id: b.id }; u.path = null; u.home = null; u.ordered = false; } break; }
    case 'man': {
      const e = G.units.find(v => v.id === c.id); if (!e || e.team !== team || !U[e.type].crew) return;
      let free = U[e.type].crew - (e.crew ?? U[e.type].crew) - G.units.filter(v => v.task && v.task.k === 'man' && v.task.id === e.id).length;
      for (const u of byIds(team, c.ids)) if (u.type === 'engineer' && free-- > 0) { u.task = { k: 'man', id: e.id }; u.path = null; u.home = null; u.ordered = false; u.target = null; }
      break;
    }
    case 'unman': for (const e of byIds(team, c.ids)) if (U[e.type].crew && (e.crew ?? U[e.type].crew) > 0) unman(e); break;
  }
}
function exactEnd(u, gx, gy, px, py) { if (!u.path) return; if (!u.path.length) u.path.push([gx, gy, 1]); const l = u.path[u.path.length - 1]; l[3] = px; l[4] = py; }
function wallSlots(tiles, team, keepOut) {   // [[x,y],…] → standing places [x,y,px,py] in a fixed order, several per tile
  const tm = G.teams[team], kc = tm && tm.keep ? bCenter(tm.keep) : null, cnt = new Map();
  for (const v of G.units) if (v.L === 1 && v.team === team && !(keepOut && keepOut.has(v))) { const k = Math.floor(v.x) + ',' + Math.floor(v.y); cnt.set(k, (cnt.get(k) || 0) + 1); }
  const out = [];
  for (const [x, y] of tiles) {
    const o = G.occ[y * N + x], isWall = o && (o.type === 'wall' || o.type === 'lowwall'), wn = (X, Y) => { const q = inb(X, Y) && G.occ[Y * N + X]; return q && q.kind === 'b' && WALK_Z[q.type] != null && q.type !== 'stairs'; };
    const ax = wn(x - 1, y) || wn(x + 1, y), ay = wn(x, y - 1) || wn(x, y + 1), alongX = ax || !ay;
    const ox = kc ? Math.sign(x + .5 - kc.x) : 0, oy = kc ? Math.sign(y + .5 - kc.y) : 0;
    const offs = isWall ? [-.3, 0, .3].map(u => alongX ? [u, oy * .12] : [ox * .12, u]) : [[-.24, -.24], [.24, .24], [.24, -.24], [-.24, .24]];
    const used = cnt.get(x + ',' + y) || 0;
    for (const [dx, dy] of offs.slice(used)) out.push([x, y, x + .5 + dx, y + .5 + dy]);
  }
  return out;
}
function tilesAround(tx, ty, L, n, team) {
  const out = [], seen = new Set([ty * N + tx]), q = [[tx, ty]];
  while (q.length && out.length < n) {
    const [x, y] = q.shift();
    if (walkCost(x, y, L, team, false) > 0) out.push([x, y]);
    else if (out.length) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const nx = x + dx, ny = y + dy, k = ny * N + nx;
      if (inb(nx, ny) && !seen.has(k) && Math.abs(nx - tx) + Math.abs(ny - ty) < 16) { seen.add(k); q.push([nx, ny]); }
    }
  }
  return out;
}
const FORMS = { clump: 'Haufen', line: 'Reihe', wall: 'Schildwall', loose: 'Locker' };
function formationSpots(sel, x, y, form, team) {   // rows across the direction of march; shield wall: melee in front, archers behind
  let cx = 0, cy = 0; for (const u of sel) { cx += u.x; cy += u.y; } cx /= sel.length; cy /= sel.length;
  let dx = x - cx, dy = y - cy; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l; const px = -dy, py = dx, n = sel.length;
  const sp = form === 'loose' ? 2.3 : 1, cols = form === 'line' ? Math.max(4, Math.ceil(n / 2)) : form === 'wall' ? Math.max(3, Math.ceil(Math.sqrt(n * 2.5))) : Math.max(2, Math.ceil(Math.sqrt(n)));
  const order = sel.slice().sort((a, b) => (U[a.type].ranged ? 1 : 0) - (U[b.type].ranged ? 1 : 0) || (a.x * px + a.y * py) - (b.x * px + b.y * py));
  const taken = new Set(), spots = [];
  order.forEach((u, i) => {
    const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols), col = i % cols - (inRow - 1) / 2;
    const fx = x + px * col * sp - dx * row * sp, fy = y + py * col * sp - dy * row * sp;
    const cand = tilesAround(clamp(Math.floor(fx), 0, N - 1), clamp(Math.floor(fy), 0, N - 1), 0, 12, team).find(([a, b]) => !taken.has(a + ',' + b));
    const s = cand || [Math.floor(x), Math.floor(y)]; taken.add(s[0] + ',' + s[1]); spots.push(s);
  });
  return { spots, order };
}
function orderUnits(team, c) { PF_BIG = true; try { orderUnits0(team, c); } finally { PF_BIG = false; } }
function orderUnits0(team, c) {
  let sel = byIds(team, c.ids).filter(u => !u.dead && !u.under && u.dig == null);   // a tunneler at work is bound to his tunnel
  for (const u of sel) { if (u.task) u.task = null; if (u.docked) undock(u); u.noTunnel = false; u.digAt = null; }
  const idle = sel.filter(u => U[u.type].crew && (u.crew ?? U[u.type].crew) < U[u.type].crew);
  if (idle.length) notify(team, 'Das Gerät hat keine Besatzung – wähle Ingenieure und klicke auf das Gerät.', 1, 'sg_unmanned', 8);
  sel = sel.filter(u => !idle.includes(u));
  if (c.tb == null && c.tu == null && sel.some(u => U[u.type].fixed)) { notify(team, 'Ein Tribok kann nicht bewegt werden – nur abgebaut und neu errichtet.', 1, null, 8); sel = sel.filter(u => !U[u.type].fixed); }
  if (!sel.length) return;
  if (c.tu != null) {
    const ev = G.units.find(u => u.id === c.tu);
    if (ev && hostile(ev.team, team)) { for (const u of sel) { u.target = ev; u.st = 'idle'; u.ordered = true; u.path = null; u.home = null; u.retreat = false; } return; }
  }
  if (c.tb != null) {
    const o = bById(c.tb);
    if (o && hostile(o.team, team) && !c.amove) { for (const u of sel) { u.target = o; u.st = 'idle'; u.ordered = true; u.path = null; u.home = null; u.retreat = false; } return; }
    if (o && o.team === team && WALK_Z[o.type] != null && o.built >= 1 && !c.amove) {
      const foot = sel.filter(u => !U[u.type].siege && !U[u.type].ram && !U[u.type].mounted);
      const spots = wallSlots(tilesAround(clamp(Math.floor(c.x), o.x, o.x + o.s - 1), clamp(Math.floor(c.y), o.y, o.y + o.s - 1), 1, foot.length + 8, team), team, new Set(foot));
      const st = G.buildings.filter(b => b.team === team && b.type === 'stairs' && b.built >= 1).sort((a, b) => dist(c.x, c.y, a.x, a.y) - dist(c.x, c.y, b.x, b.y))[0];
      let failed = 0, waitN = 0;
      foot.forEach((u, i) => { u.target = null; u.ordered = false; u.retreat = false; u.home = null;
        if (i < spots.length) { const [gx, gy, px, py] = spots[i]; u.st = 'move'; if (!pathTo(u, goalTile(gx, gy, 1), px, py) || u.path.partial) failed++; else exactEnd(u, gx, gy, px, py); }
        else if (st && pathTo(u, goalNear(st.x + .5, st.y + .5, 2.2, 0), st.x + .5, st.y + .5)) { u.st = 'move'; waitN++; } });
      if (failed) notify(team, 'Kein Zugang zum Wehrgang – baue eine Treppe an die Mauer.', 1);
      else if (waitN) notify(team, waitN + ' warten an der Treppe – oben ist kein Platz mehr.', 0, null, 4);
      if (sel.some(u => U[u.type].mounted)) notify(team, 'Reiter können nicht auf die Mauer.', 0, null, 6);
      return;
    }
  }
  const tx = clamp(Math.floor(c.x), 0, N - 1), ty = clamp(Math.floor(c.y), 0, N - 1), form = FORMS[c.form] ? c.form : 'clump';
  let spots = tilesAround(tx, ty, 0, sel.length * 2, team);
  if (!spots.length) return;
  let order = sel.slice().sort((a, b) => dist(a.x, a.y, c.x, c.y) - dist(b.x, b.y, c.x, c.y));
  for (const u of sel) u.form = form;
  if (form !== 'clump' && sel.length > 1) { const r = formationSpots(sel, c.x, c.y, form, team); spots = r.spots; order = r.order; }
  order.forEach((u, i) => {
    const [gx, gy] = spots[Math.min(spots.length - 1, i)];
    u.target = null; u.ordered = false; u.retreat = false;
    if (c.amove) { u.st = 'amove'; u.goal = { x: gx + .5, y: gy + .5 }; u.path = null; u.home = null; return; }
    u.st = 'move';
    if (!pathTo(u, goalTile(gx, gy, 0), gx + .5, gy + .5)) u.st = 'idle';
  });
}

// ================================================================ AI
function pickWaveTarget(aiTeam) {   // nearest / weakest (fewest soldiers) / richest (most gold) – from the lord's personality
  let best = null, bd = 1e9; const me = G.teams[aiTeam], mode = PS(me).att.target;
  for (const t of G.teams) if (t && t.alive && hostile(t.id, aiTeam) && t.lord && !t.lord.dead && !pactOf(t.id, aiTeam)) {
    let d = dist(t.lord.x, t.lord.y, me.keep.x, me.keep.y) * (0.6 + Math.random() * .8) * (t.human ? 1 : 1.6);
    if (mode === 'weakest') d *= .4 + G.units.filter(u => u.team === t.id && u.type !== 'peasant' && u.type !== 'lord').length / 25;
    if (mode === 'richest') d /= 1 + t.res.gold / 2500;
    if (d < bd) { bd = d; best = t.id; }
  }
  return best;
}
// Build plans: the common base first, then the lord's own order. Each entry = [building, wanted count].
const AI_PLAN = {
  base: [['woodcutter', 2], ['hovel', 1], ['orchard', 1], ['quarry', 1], ['woodcutter', 3], ['hunter', 1], ['market', 1], ['well', 1], ['hovel', 2], ['ironmine', 1], ['orchard', 2], ['hovel', 3]],
  _kadar: [['fletcher', 1], ['poleturner', 1], ['dairy', 1], ['blacksmith', 1], ['armourer', 1], ['tanner', 1], ['wheatfarm', 1], ['mill', 1], ['bakery', 1], ['hovel', 5], ['woodcutter', 4], ['poleturner', 2], ['fletcher', 2], ['quarry', 2], ['ironmine', 2], ['hovel', 7], ['blacksmith', 2]],
  malik: [['fletcher', 1], ['poleturner', 1], ['blacksmith', 1], ['ironmine', 2], ['armourer', 1], ['dairy', 1], ['tanner', 1], ['hovel', 5], ['woodcutter', 4], ['quarry', 2], ['blacksmith', 2], ['armourer', 2], ['hovel', 7]],
  tarik: [['hovel', 5], ['dairy', 1], ['wheatfarm', 1], ['mill', 1], ['bakery', 1], ['woodcutter', 4], ['hopfarm', 1], ['brewery', 1], ['inn', 1], ['hovel', 8], ['quarry', 2], ['fletcher', 1], ['hovel', 10]],
  zahra: [['poleturner', 1], ['fletcher', 1], ['ironmine', 2], ['armourer', 1], ['dairy', 1], ['tanner', 1], ['wheatfarm', 1], ['mill', 1], ['bakery', 1], ['woodcutter', 4], ['armourer', 2], ['poleturner', 2], ['hovel', 6], ['quarry', 2], ['fletcher', 2], ['hovel', 8]],
};
const FOOD_B = ['orchard', 'hunter', 'dairy', 'wheatfarm', 'mill', 'bakery'];
function aiPlan(tm) {
  const E = PS(tm).econ, n = Math.max(peasants(tm.id).length, 8), out = [...AI_PLAN.base];
  out.push(['woodcutter', Math.min(E.max.woodcutter, Math.ceil(n / E.perWood))], ['quarry', Math.min(E.max.quarry, Math.ceil(n / E.perQuarry))], ['ironmine', Math.min(E.max.ironmine, Math.ceil(n / E.perIron))]);
  const farms = Math.min(E.max.farm, Math.ceil(n / E.perFarm)), cnt = {};
  for (let i = 0; i < farms; i++) { const f = E.farms[i % E.farms.length]; cnt[f] = (cnt[f] || 0) + 1; }
  for (const f in cnt) out.push([f, cnt[f]]);
  if (cnt.wheatfarm) out.push(['mill', Math.ceil(cnt.wheatfarm / 3)], ['bakery', Math.ceil(cnt.wheatfarm / 2)]);
  if (cnt.hopfarm) out.push(['brewery', Math.ceil(cnt.hopfarm / 2)], ['inn', 1]);
  if (n >= 30) out.push(['church2', 1]);   // a growing town needs a bigger church (religion keeps the people content)
  if (n >= 60 && E.pious) out.push(['cathedral', 1]);
  return [...out, ...E.build];
}
function aiBuy(tm, r, n) {   // buys through the real market command, keeps a gold reserve
  if (!PRICES[r] || !G.buildings.some(b => b.team === tm.id && b.type === 'market' && b.built >= 1)) return false;
  n = clamp(Math.ceil(n), 1, 50); if (tm.res.gold - PRICES[r][0] * n < 150) return false;
  const res = exec(tm.id, { k: 'trade', r, n, dir: 1 }); if (res.ok) aiLog(tm, 'kauft ' + n + ' ' + RES_NAMES[r]); return res.ok;
}
function aiSell(tm, r, n) { if (!G.buildings.some(b => b.team === tm.id && b.type === 'market' && b.built >= 1)) return false; return exec(tm.id, { k: 'trade', r, n: clamp(Math.floor(n), 1, 50), dir: -1 }).ok; }
function armyNeeds(tm) {   // which weapons/armour the lord's current troop mix and home guard ask for
  const P = PS(tm), need = {};
  for (const t of [...stageOf(P, (tm.aiS.wave || 0) + 1), ...P.def.units.map(x => x[0])]) for (const k in U[t].cost || {}) if (k !== 'gold') need[k] = (need[k] || 0) + 1;
  return need;
}
function aiTakePeasant(tm) {   // soldiers are recruited from real peasants: idle ones first, never from food production
  const ps = peasants(tm.id); let p = ps.find(q => !q.job && !q.haul) || ps.find(q => q.job && !FOOD_B.includes(q.job.type) && !q.carry);
  if (!p) return false; p.silent = true; killUnit(p); return true;
}
function aiRecruit(tm, type) {
  if (!peasants(tm.id).length) return 'keine Bauern';
  if (!aiPay(tm, U[type].cost || {})) return 'zu wenig Gold';
  aiTakePeasant(tm); return null;
}
const AI_ECON = [['woodcutter', 2], ['quarry', 1], ['orchard', 1], ['hovel', 1], ['woodcutter', 3], ['orchard', 2], ['ironmine', 1], ['hovel', 2], ['hunter', 1], ['quarry', 2], ['woodcutter', 4], ['orchard', 3], ['hovel', 4], ['ironmine', 2], ['hunter', 2], ['hovel', 6], ['orchard', 4]];
function aiFindSpot(tm, type) {
  const k = tm.keep, cx = k.x + 2, cy = k.y + 2, s = B[type].s; let best = null, bd = 1e9;
  for (let n = 0; n < 240; n++) {
    const r0 = Math.max(12, (tm.castR || 10) + 2), a = Math.random() * 6.283, d = r0 + Math.random() * 24, x = Math.round(cx + Math.cos(a) * d - s / 2), y = Math.round(cy + Math.sin(a) * d - s / 2);
    if (canPlace(type, x, y, tm.id)) continue;
    if ((tm.layout || []).some(([t, lx, ly]) => lx >= x - 2 && lx <= x + s + 1 && ly >= y - 2 && ly <= y + s + 1)) continue;
    let score = d;
    if (type === 'woodcutter') { let nt = 0; for (const t of G.trees) if (Math.abs(t.x - x) < 7 && Math.abs(t.y - y) < 7) nt++; if (nt < 4) continue; score -= nt * 1.2; }
    if (type === 'hovel') score = Math.abs(d - 13);
    { let touch = 0; for (let j = -1; j <= s; j++) for (let i = -1; i <= s; i++) { if (i >= 0 && i < s && j >= 0 && j < s) continue; const o = inb(x + i, y + j) && G.occ[(y + j) * N + x + i]; if (o && o.kind === 'b' && !B[o.type].flat && WALK_Z[o.type] == null) touch++; } score += touch * 1.5; }   // a gap between buildings, so big pictures do not cover each other
    if (score < bd) { bd = score; best = { x, y }; }
  }
  return best;
}
function aiEconTick(tm, dt) {
  const A = tm.aiS, team = tm.id, ps = peasants(team), res = tm.res, pw = CFG.aiPower || 1, P = PS(tm), E = P.econ;
  { const sum = Object.values(popEffects(team)).reduce((a, b) => a + b, 0); tm.pop = clamp(tm.pop + sum * dt / MONTH * 1.2, 0, 100); }   // same popularity rules as the player
  tm.immT -= dt;
  if (tm.immT <= 0) { tm.immT = 4.5; if (tm.pop >= 50 && ps.length < Math.min(housing(team), 80) && foodTotal(res) > 0 && !(A.hungry > 0)) newcomer(tm); }
  tm.leaveT -= dt;
  if (tm.leaveT <= 0) { tm.leaveT = 5; if (tm.pop < 40 && ps.length > 2) { const p = ps.find(q => !q.job) || ps[0]; p.silent = true; killUnit(p); aiLog(tm, 'ein Bauer verlässt die Burg (Beliebtheit ' + Math.round(tm.pop) + ')'); } }
  const idle = ps.filter(u => !u.job && !u.dead && !u.haul);
  const order = G.buildings.filter(b => b.team === team && b.built >= 1 && (B[b.type].workers || 0) > b.workers.length).sort((p, q) => (FOOD_B.includes(q.type) ? 1 : 0) - (FOOD_B.includes(p.type) ? 1 : 0));
  for (const b of order) {
    const need = (B[b.type].workers || 0) - b.workers.length;
    for (let i = 0; i < need && idle.length; i++) { idle.sort((p, q) => distToB(p.x, p.y, b) - distToB(q.x, q.y, b)); const p = idle.shift(); p.job = b; b.workers.push(p); p.st = 'start'; p.timer = 0; p.path = null; }
  }
  tm.monthT -= dt;
  if (tm.monthT <= 0) {
    tm.monthT += MONTH; tm.month++; ledgerRoll(tm);
    // the AI's people eat like the player's (normal rations)
    tm.aleCov = ps.length ? Math.min(1, (tm.aleServed || 0) * 10 / ps.length) : 0; tm.aleServed = 0;
    if (tm.fairT > 0) tm.fairT--; if (tm.plagueT > 0) tm.plagueT--;
    LCAUSE = 'Nahrung (Rationen)'; let need = Math.ceil(ps.length * RATIONS[tm.ration][2]);
    for (let pass = 0; pass < 2 && need > 0; pass++) for (const f of FOODS) { const take = Math.min(res[f], pass ? need : Math.ceil(need / FOODS.length)); if (take > 0) { res[f] -= take; need -= take; } if (need <= 0) break; }
    if (need > 0) { A.hungry = 2; const leave = Math.min(3, Math.ceil(need / 4)); for (let i = 0; i < leave; i++) { const p = peasants(team).find(q => !q.job) || peasants(team)[0]; if (p) { p.silent = true; killUnit(p); } } aiLog(tm, 'Hunger: ' + leave + ' Bauern wandern ab'); }
    else if (A.hungry > 0) A.hungry--;
    // taxes and rations by the lord's rule of thumb
    const R = P.rule, food = foodTotal(res), months = food / Math.max(1, ps.length * .5), old = tm.tax;
    if (tm.pop < R.popCrit) tm.tax = res.gold > 1500 ? TAX_NONE - 2 : res.gold > 600 ? TAX_NONE - 1 : TAX_NONE;
    else if (tm.pop < R.popLow) tm.tax = clamp(tm.tax - 1, Math.min(R.taxMin, TAX_NONE), R.taxMax);
    else if (tm.pop > R.popHigh) tm.tax = clamp(tm.tax + 1, R.taxMin, R.taxMax);
    else tm.tax = clamp(tm.tax, R.taxMin, R.taxMax);
    if (tm.tax !== old) aiLog(tm, 'Steuern: ' + TAXES[tm.tax][0] + ' (Beliebtheit ' + Math.round(tm.pop) + ')');
    tm.ration = tm.pop < R.popLow && months > 4 ? Math.min(4, R.ration + 1) : months < 1 ? Math.max(1, R.ration - 1) : R.ration;
    { const g = Math.round(ps.length * TAXES[tm.tax][2]); LCAUSE = g >= 0 ? 'Steuern' : 'Almosen'; if (g < 0 && res.gold < -g) tm.tax = TAX_NONE; else res.gold += g; }
    if (food < E.minFood * .5 && res.gold > 600) { const f = ['apples', 'bread', 'cheese', 'meat'].sort((a, b) => PRICES[a][0] - PRICES[b][0])[0]; aiBuy(tm, f, 10); }
    const allow = Math.round(Math.max(0, pw - 1) * 90 + (CFG.extreme ? 150 : 0));
    if (allow) { LCAUSE = 'Szenario-Zuschuss'; res.gold += allow; }   // only on raised difficulty / Extreme – shown in the ledger
    // sell surplus through the market, keep a reserve of what the build plan and the army need
    const K = E.keep, keep = { wood: K.wood, stone: K.stone, iron: K.iron, apples: K.food, meat: K.food * .6, cheese: K.food * .6, bread: K.food, wheat: 40, flour: 40, hops: 40, ale: K.ale };
    for (const r in keep) if (res[r] > keep[r] + 20) aiSell(tm, r, Math.min(50, res[r] - keep[r]));
    // surplus weapons beyond two waves' worth are sold as well
    const nd = armyNeeds(tm); for (const r of WEAPONS) if (res[r] > (nd[r] || 0) * K.weapons + 10) aiSell(tm, r, Math.min(20, res[r] - (nd[r] || 0) * K.weapons));
  }
  A.econT = (A.econT == null ? 4 : A.econT) - dt;
  if (A.econT > 0) return;
  A.econT = 8 / Math.max(.6, Math.sqrt(pw));
  A.fail = A.fail || {};
  const mine = G.buildings.filter(b => b.team === team), have = type => mine.filter(b => b.type === type).length;
  // workshops make what the army is short of
  const nd = armyNeeds(tm);
  for (const b of mine) if (PRODUCTS[b.type]) { let best = null, bs = -1e9; for (const k in PRODUCTS[b.type]) { const sc = (nd[k] || 0) * 10 * (E.shop[k] || 1) - (res[k] || 0); if (sc > bs) { bs = sc; best = k; } } if (best && b.product !== best) exec(team, { k: 'product', id: b.id, v: best }); }
  if (G.units.some(u => hostile(u.team, team) && u.type !== 'peasant' && dist(u.x, u.y, tm.keep.x, tm.keep.y) < 26)) { A.state = 'Verteidigung'; return; }
  // pick the next goal: emergencies first, then the plan
  let goal = null;
  const food = foodTotal(res), foodB = FOOD_B.filter(t => t !== 'mill' && t !== 'bakery').reduce((a, t) => a + have(t), 0);
  if (food < ps.length * .8 && foodB < 3 + Math.floor(ps.length / 8)) goal = (A.fail.orchard || 0) > G.t ? 'hunter' : 'orchard';
  else if (ps.length >= housing(team) - 1 && housing(team) < 80) goal = 'hovel';
  else for (const [type, n] of aiPlan(tm)) { if (have(type) < n && (A.fail[type] || 0) <= G.t) { goal = type; break; } }
  if (!goal) { A.state = 'Plan erfüllt'; return; }
  const cost = B[goal].cost;
  if (!affordable(cost, res)) {
    for (const k in cost) if (k !== 'gold' && (res[k] || 0) < cost[k]) aiBuy(tm, k, cost[k] - (res[k] || 0));
    if (!affordable(cost, res)) { A.state = 'wartet auf Mittel für ' + B[goal].name; if (A.waitGoal !== goal) { A.waitGoal = goal; A.waitT = G.t; aiLog(tm, A.state); } if (G.t - (A.waitT || G.t) > 240) { A.fail[goal] = G.t + 120; aiLog(tm, 'steckt fest bei ' + B[goal].name + ' – überspringt es vorerst'); } return; }
  }
  const spot = aiFindSpot(tm, goal);
  if (!spot) { A.fail[goal] = G.t + 90; aiLog(tm, 'kein Bauplatz für ' + B[goal].name); return; }
  const r = exec(team, { k: 'build', type: goal, x: spot.x, y: spot.y });
  if (r.ok) { A.state = 'baut ' + B[goal].name; A.waitGoal = null; aiLog(tm, 'baut ' + B[goal].name + ' (' + costStr(cost) + ')'); }
  else { A.fail[goal] = G.t + 45; aiLog(tm, 'Bau abgelehnt: ' + B[goal].name + ' – ' + r.reason); }
}
function aiTick(dt) { for (const tm of G.teams) if (tm && tm.ai && tm.alive) aiTeamTick(tm, dt); }
function aiTeamTick(tm, dt) {
  const A = tm.aiS, P = PS(tm), S = P.siege, pw = CFG.aiPower * (CFG.extreme ? 2 : 1);
  aiWaveTick(tm, dt);
  if (tm.keep) {   // alarm: enemies inside the castle grounds
    const kc = bCenter(tm.keep), intr = G.units.filter(v => hostile(v.team, tm.id) && v.type !== 'peasant' && !v.dead && !v.under && dist(v.x, v.y, kc.x, kc.y) < 24);
    A.alarmT = (A.alarmT || 0) - dt;
    if (intr.length) {
      if (A.alarmT <= 0) {
        A.alarmT = 6; let n = Math.min(4, Math.ceil(intr.length / 3) + 1), made = 0;
        while (n-- > 0) { const ty = wpick(P.def.units); if (tm.res.gold < unitGold(ty) + 40 || peasants(tm.id).length < 2 || aiRecruit(tm, ty)) break; const u = guard(spawnUnit(ty, tm.id, tm.spawn.x + rnd(-1, 1), tm.spawn.y + rnd(-.5, .5))); u.stance = 'aggr'; made++; }
        if (made) aiLog(tm, 'Alarm: ' + made + ' Verteidiger rekrutiert');
        for (const g of G.units) if (g.team === tm.id && !g.dead && g.st === 'idle' && !g.target && g.type !== 'peasant' && g.type !== 'lord' && !U[g.type].crew && dist(g.x, g.y, kc.x, kc.y) < 20) { let best = null, bd = 16; for (const v of intr) { const dv = dist(g.x, g.y, v.x, v.y); if (dv < bd) { bd = dv; best = v; } } if (best && canHit(g, best)) g.target = best; }
      }
      const L0 = tm.lord; if (L0 && !L0.dead && L0.home && intr.some(v => dist(v.x, v.y, L0.x, L0.y) < 6) && dist(L0.x, L0.y, L0.home.x, L0.home.y) > 1.5) { L0.target = null; L0.retreat = true; pathTo(L0, goalNear(L0.home.x, L0.home.y, 1, L0.home.L || 0), L0.home.x, L0.home.y); }
    }
  }
  const RD = P.raid;   // plundering parties between the big attacks
  if (RD.every) {
    A.raidT = (A.raidT ?? RD.from * 60) - (inPeace() ? 0 : dt);
    if (A.raidT <= 0) {
      A.raidT = RD.every * 60 * (.8 + Math.random() * .4);
      const target = pickWaveTarget(tm.id), n = Math.min(RD.max, Math.round((RD.size + (A.wave || 0) * RD.grow) * Math.sqrt(pw)));
      if (target == null || tm.res.gold < unitGold(RD.units[0]) * n * .6 + 200 || peasants(tm.id).length < 5) aiLog(tm, 'Überfall verschoben');
      else {
        let made = 0;
        for (let i = 0; i < n; i++) { const type = RD.units[i % RD.units.length]; if (aiRecruit(tm, type)) break; const u = spawnUnit(type, tm.id, tm.spawn.x + rnd(-1, 2), tm.spawn.y + rnd(-.5, 1)); u.st = 'wave'; u.goalTeam = target; u.stance = 'aggr'; u.raid = true; made++; }
        A.raids = (A.raids || 0) + 1; aiLog(tm, 'Überfall mit ' + made + ' Plünderern');
        if (made) for (const h of G.teams) if (h && h.human && h.id === target) { notify(h.id, 'Späher melden: Plünderer von ' + tm.name + ' ziehen auf Eure Höfe zu!', 1, null, 30, tm.spawn); fxAdd({ type: 'snd', name: 'horn', team: h.id, v: .5 }); }
      }
    }
  }
  A.waveT -= inPeace() ? 0 : dt;   // the clock for attacks only starts when peace time is over
  if (A.waveT <= 30 && !A.warned) { A.warned = true; for (const h of G.teams) if (h && h.human) fxAdd({ type: 'snd', name: 'drums', team: h.id, v: .7 }); notifyHumans('Späher melden: ' + tm.name + ' sammelt die Truppen!', 1, 'adv_wave'); }
  if (A.waveT <= 0) {
    A.wave++; A.warned = false; A.waveT = CFG.waveEvery * 60 * P.att.every;
    const w = A.wave, target = pickWaveTarget(tm.id);
    if (target != null) {
      const econ = G.buildings.filter(b => b.team === tm.id && B[b.type].workers && b.built >= 1).length, ecoMul = clamp(.75 + econ * .04 + tm.res.gold / 20000, .75, 1.5);
      const n = Math.min(160, Math.max(2, Math.round((3 + 3 * (w - 1)) * pw * P.att.size * ecoMul)));
      const mix = stageOf(P, w), sp = tm.spawn;
      let made = 0, short = 0; const wu = [];
      const mk = type => { const why = aiRecruit(tm, type); if (why) { short++; A.shortWhy = why; return null; } made++; const u = spawnUnit(type, tm.id, sp.x + rnd(-1, 2), sp.y + rnd(-.5, 1)); wu.push(u); u.st = 'wave'; u.goalTeam = target; u.stance = 'aggr'; if (P.att.raidWaves && !U[type].siege && !U[type].ladder) u.raid = true; return u; };
      if (tm.res.gold < unitGold(mix[0]) * 2 || peasants(tm.id).length < 3) { A.wave--; A.waveT = 40; aiLog(tm, 'Welle verschoben: ' + Math.floor(tm.res.gold) + ' Gold, ' + peasants(tm.id).length + ' Bauern'); return; }
      { const cost = mix.reduce((a, t) => a + unitGold(t), 0) / mix.length * n, eager = ((LORDS[tm.lk] || LORDS.kadar).r[1] || 3) >= 4;   // a patient lord waits until he can field the whole army, a hothead marches anyway
        if (tm.res.gold < cost * (eager ? .35 : .6) && (A.waitN || 0) < (eager ? 2 : 3)) { A.waitN = (A.waitN || 0) + 1; A.wave--; A.waveT = 35; A.warned = true; aiLog(tm, 'Welle wartet auf Mittel (' + Math.floor(tm.res.gold) + ' von ' + Math.round(cost) + ' Gold)'); return; }
        A.waitN = 0; }
      const tun = w >= (S.tunneler[0] ? (CFG.extreme ? Math.min(S.tunneler[0], 2) : S.tunneler[0]) : 1e9) ? Math.min(S.tunneler[1], 2 + Math.floor(w / 2)) : 0;
      for (let i = 0; i < tun; i++) mk('tunneler');   // specialists first, so the money does not run out on them
      const tunMade = made;
      for (let i = 0; i < n; i++) mk(mix[i % mix.length]);
      const soldiers = made - tunMade;
      const extra = [];
      const from = e => S[e][0] ? (CFG.extreme ? Math.min(S[e][0], 2) : S[e][0]) : 1e9;
      const cats = w >= from('catapult') ? Math.min(S.catapult[1], (w - from('catapult') + 1) * Math.max(1, Math.round(CFG.aiPower / 2))) : 0;
      let tents = 0;
      for (let i = 0; i < cats; i++) { const ammo = S.ammo[Math.floor(Math.random() * S.ammo.length)]; if (aiSiegeTent(tm, 'catapult', target, ammo)) tents++; }
      if (cats) extra.push(cats + ' Katapulte');
      const rams = w >= from('ram') ? Math.min(S.ram[1], 1 + Math.floor((w - from('ram')) / 3)) : (CFG.extreme && w >= 3 ? 1 : 0);
      for (let i = 0; i < rams; i++) { if (aiSiegeTent(tm, 'ram', target)) tents++; }
      if (rams) extra.push(rams + ' Rammböcke');
      const stw = w >= from('siegetower') ? Math.min(S.siegetower[1], 1 + Math.floor((w - from('siegetower')) / 2)) : 0;
      for (let i = 0; i < stw; i++) { if (aiSiegeTent(tm, 'siegetower', target)) tents++; }
      if (stw) extra.push(stw + ' Belagerungstürme');
      if (tunMade) extra.push(tunMade + ' Tunnelgräber');
      if (tents) for (const h of G.teams) if (h && h.human && hostile(h.id, tm.id)) notify(h.id, 'Späher melden: ' + tm.name + ' errichtet ' + tents + ' Belagerungszelt' + (tents > 1 ? 'e' : '') + '!', 1, 'sg_enemysiege', 60, tm.spawn);
      const lad = w >= from('ladders') ? Math.max(2, Math.round(n * S.ladders[1])) : 0;
      for (let i = 0; i < lad; i++) mk('ladderman');
      if (lad) extra.push(lad + ' Leiterträger');
      { const TP = aiTac(tm), id = (G.waveSeq = (G.waveSeq || 0) + 1);   // gathering point and retreat watch for this wave
        const st = (TP.muster || TP.side || TP.siege) && wu.length ? stagePoint(tm, target, TP.side) : null;
        if (st) { const travel = dist(sp.x, sp.y, st.x, st.y) / .9; A.mw = { id, x: st.x, y: st.y, t0: G.t, max: travel + (TP.muster === 2 ? 60 : TP.muster === 1 ? 20 : 0), hold: TP.muster > 0, full: TP.muster === 2, siege: !!(TP.siege && tents) }; for (const u of wu) u.mw = id; }
        else A.mw = null;
        A.rw = TP.retreat && wu.length >= 4 ? { id, ids: wu.map(u => u.id), n0: wu.length, t0: G.t, loss: TP.retreat === 2 ? .5 : .67, target } : null; }
      for (const h of G.teams) if (h && h.human) fxAdd({ type: 'snd', name: 'horn', team: h.id });
      aiLog(tm, 'Welle ' + w + ': ' + made + ' Einheiten rekrutiert' + (short ? ', ' + short + ' gestrichen (' + A.shortWhy + ')' : '') + ', Rest ' + Math.floor(tm.res.gold) + ' Gold');
    notifyHumans('⚔ ' + tm.name + ' – Angriffswelle ' + w + ': ' + soldiers + ' Soldaten' + (extra.length ? ', ' + extra.join(', ') : '') + ' rücken an!', 1, lordVoice(tm.id, 'wave'));
    }
  }
  A.towerT -= dt;
  if (A.towerT <= 0) {
    A.towerT = 30 / pw;
    for (const b of G.buildings) if (b.team === tm.id && INWALL.includes(b.type) && b.built >= 1) {   // towers, great towers and lookouts get their archers
      const on = G.units.filter(u => u.team === tm.id && u.L === 1 && u.x >= b.x && u.x < b.x + b.s && u.y >= b.y && u.y < b.y + b.s).length;
      const tt = wpick(P.def.towerUnits);
      if (on < P.def.towers && tm.res.gold >= unitGold(tt) + 100 && peasants(tm.id).length > 4) {
        const tx = b.x + (Math.random() * 2 | 0), ty = b.y + (Math.random() * 2 | 0), sp = tm.spawn || bCenter(tm.keep);
        const probe = findPath(sp.x, sp.y, 0, goalTile(tx, ty, 1), tx + .5, ty + .5, tm.id, { max: 6000 });
        if (probe && !probe.partial && !aiRecruit(tm, tt)) { const u = spawnUnit(tt, tm.id, sp.x + rnd(-.5, .5), sp.y + rnd(-.5, .5)); u.home = { x: tx + .5, y: ty + .5, L: 1 }; u.st = 'move'; pathTo(u, goalTile(tx, ty, 1), tx + .5, ty + .5); }
        break;
      }
    }
  }
  A.guardT -= dt;
  if (A.guardT <= 0) {
    A.guardT = 35 / pw;
    const guards = G.units.filter(u => u.team === tm.id && u.st === 'idle' && u.L === 0 && u.type !== 'lord' && u.type !== 'peasant').length;
    const gt = wpick(P.def.units);
    if (guards < P.def.base + A.wave * P.def.grow && tm.res.gold >= unitGold(gt) + 150 && peasants(tm.id).length > 6 && !aiRecruit(tm, gt)) guard(spawnUnit(gt, tm.id, tm.spawn.x + rnd(-1, 2), tm.spawn.y));
  }
  A.rebuildT -= dt;
  if (A.rebuildT <= 0) {
    { const dmg = G.buildings.find(b => b.team === tm.id && WALK_Z[b.type] != null && b.hp < b.maxhp * .7 && canRepair(b)); if (dmg) exec(tm.id, { k: 'repair', id: dmg.id }); }
    const missing = (tm.layout || []).some(([type, x, y]) => !(G.occ[y * N + x] && G.occ[y * N + x].kind === 'b'));
    A.rebuildT = A.fortified ? 25 / pw : 1.1 / Math.max(.6, pw);
    if (!missing && !A.fortified) A.fortified = true;
    for (const [type, x, y] of tm.layout || []) if (GATES.includes(type)) { const o = G.occ[y * N + x], r = layoutRot(tm, x, y, B[type].s); if (o && o.type === type && o.x === x && o.y === y && (o.rot || 0) !== r) { o.rot = r; G.bver++; } }
    for (const [type, x, y] of tm.layout || []) {
      const o = G.occ[y * N + x]; if (o && o.kind === 'b') continue;
      if (canPlace(type, x, y, tm.id) && !(G.occ[y * N + x] && G.occ[y * N + x].kind === 'tree')) continue;
      if (G.units.some(u => hostile(u.team, tm.id) && dist(u.x, u.y, x, y) < 7)) continue;
      if (A.fortified && !aiPay(tm, B[type].cost)) { aiLog(tm, 'Wiederaufbau ' + B[type].name + ': zu wenig Mittel'); break; }
      { const nb = pushOut(place(type, x, y, tm.id, false)); if (GATES.includes(type)) { nb.rot = layoutRot(tm, x, y, B[type].s); G.bver++; } }
      if (A.fortified) notifyHumans(tm.name + ' baut die Befestigungen wieder auf.', 0, 'adv_rebuild', null, 150);
      break;
    }
  }
}
// How cleverly the computer lords attack: five levels, each a set of tactics that can also be set one by one (Kreuzfeste's own design)
const AI_PARAMS = [
  ['muster', 'Sammeln vor dem Angriff', ['Nein – jeder Trupp zieht sofort los', 'Kurz sammeln (bis 20 s)', 'Bis die ganze Welle da ist (bis 60 s)']],
  ['side', 'Angriffsseite', ['Kürzester Weg zur Burg', 'Die schwächste Seite (wenig Türme und Schützen)']],
  ['focus', 'Zielwahl im Kampf', ['Der nächste Feind', 'Zuerst Schützen und Verwundete']],
  ['retreat', 'Rückzug', ['Kämpfen bis zuletzt', 'Rückzug bei 2/3 Verlusten', 'Rückzug schon bei der Hälfte']],
  ['siege', 'Belagerung zuerst', ['Alle stürmen gleichzeitig', 'Geräte und Schützen zuerst – das Fußvolk wartet bis 45 s']],
];
const AI_LEVELS = [null,
  { name: 'Einfältig', desc: 'Jeder Trupp läuft los, sobald er bereit ist, und rennt geradewegs auf Euren Burgherrn zu.', p: { muster: 0, side: 0, focus: 0, retreat: 0, siege: 0 } },
  { name: 'Einfach', desc: 'Die Angreifer sammeln sich kurz vor Eurer Burg, dann stürmen sie den kürzesten Weg.', p: { muster: 1, side: 0, focus: 0, retreat: 0, siege: 0 } },
  { name: 'Normal', desc: 'Die ganze Welle sammelt sich und greift geschlossen an. Im Kampf trifft es zuerst Eure Schützen und Verwundeten.', p: { muster: 2, side: 0, focus: 1, retreat: 0, siege: 0 } },
  { name: 'Klug', desc: 'Wie Normal – dazu suchen sie die Seite mit den wenigsten Türmen und Schützen und ziehen sich bei hohen Verlusten zurück, um Truppen für die nächste Welle zu retten.', p: { muster: 2, side: 1, focus: 1, retreat: 1, siege: 0 } },
  { name: 'Meisterhaft', desc: 'Wie Klug – dazu gehen Belagerungsgeräte und Schützen zuerst vor; das Fußvolk stürmt erst, wenn Eure Mauern unter Beschuss stehen. Rückzug schon bei der Hälfte.', p: { muster: 2, side: 1, focus: 1, retreat: 2, siege: 1 } },
];
function aiTac(tm) { const fx = tm && LORDS[tm.lk] && LORDS[tm.lk].r ? Math.trunc((LORDS[tm.lk].r[2] - 3) / 2) : 0, L = AI_LEVELS[clamp(Math.round(CFG.aiSmart ?? 3) + fx, 1, 5)] || AI_LEVELS[3]; return CFG.aiCustom && CFG.aiP ? { ...L.p, ...CFG.aiP } : L.p; }   // a rigid lord plays one level simpler, a very flexible one a level cleverer
function stagePoint(tm, target, side) {   // where a wave gathers: ~19 fields out from the victim's keep, on the chosen side
  const tg = G.teams[target], k = tg && (tg.keep || tg.lord); if (!k) return null;
  const kc = k.s ? bCenter(k) : k, sp = tm.spawn || (tm.keep && bCenter(tm.keep)); if (!sp) return null;
  const base = Math.atan2(sp.y - kc.y, sp.x - kc.x); let best = null, bs = 1e9;
  for (let i = 0; i < (side ? 12 : 1); i++) {
    const a = base + i * Math.PI / 6, p = freeNear(clamp(kc.x + Math.cos(a) * 19, 2, N - 3), clamp(kc.y + Math.sin(a) * 19, 2, N - 3), tm.id);
    if (!p || dist(p.x, p.y, kc.x, kc.y) < 12) continue;
    let sc = 0;
    if (side) { const m = { x: (p.x + kc.x) / 2, y: (p.y + kc.y) / 2 };
      for (const u of G.units) if (u.team === target && !u.dead && (U[u.type].ranged || U[u.type].tw) && dist(u.x, u.y, m.x, m.y) < 9) sc += 3;
      for (const b of G.buildings) if (b.team === target && INWALL.includes(b.type) && dist(b.x + 1, b.y + 1, m.x, m.y) < 9) sc += 4;
      sc += dist(p.x, p.y, sp.x, sp.y) * .12; }
    if (sc < bs) { bs = sc; best = p; }
  }
  return best;
}
function smartFoe(u, r) {   // archers on the walls and the wounded first
  if (inPeace()) return null;
  let best = null, bs = 1e9; const mr = U[u.type].minRange || 0;
  for (const v of G.units) {
    if (v.dead || v.under || !hostile(v.team, u.team) || (v === u.noReach && G.t < u.noReachT) || (G.pacts && G.pacts.length && pactOf(u.team, v.team))) continue;
    const d = dist(u.x, u.y, v.x, v.y); if (d > r || d < mr || !canHit(u, v)) continue;
    const sc = d - (U[v.type].ranged ? 3 : 0) - (1 - v.hp / v.maxhp) * 3 + (v.type === 'peasant' ? 2 : 0);
    if (sc < bs) { bs = sc; best = v; }
  }
  return best;
}
function aiWaveTick(tm, dt) {   // gathering, release and retreat of the current wave
  const A = tm.aiS, M = A.mw;
  if (M && !M.go) {
    let n = 0, near = 0; for (const u of G.units) if (u.mw === M.id && !u.dead) { n++; if (dist(u.x, u.y, M.x, M.y) < 5) near++; }
    const el = G.t - M.t0;
    if (!n || (M.hold && near >= n * (M.full ? .9 : .6) && el > 4) || el >= M.max || (!M.hold && near > 0)) {
      M.go = 1; M.goT = G.t; if (M.siege) M.meleeT = G.t + 45;
      aiLog(tm, 'Welle ' + (A.wave || 0) + ' bricht auf (' + near + '/' + n + ' gesammelt)');
    }
  }
  const R = A.rw;
  if (R && G.t - R.t0 > 30 && (!M || M.id !== R.id || M.go)) {
    const ids = new Set(R.ids), alive = G.units.filter(u => ids.has(u.id) && !u.dead && u.st === 'wave');
    const tg = G.teams[R.target], lord = tg && tg.lord;
    if (!alive.length || !tg || !tg.alive) A.rw = null;
    else if (alive.length <= R.n0 * (1 - R.loss) && !(lord && !lord.dead && lord.hp < lord.maxhp * .3)) {
      const home = tm.spawn || bCenter(tm.keep);
      for (const u of G.units) if (u.team === tm.id && !u.dead && u.st === 'wave' && !ids.has(u.id) && u.goalTeam === R.target && (U[u.type].siege || U[u.type].ram || U[u.type].tower)) alive.push(u);   // the engines pull back too
      for (const u of alive) { u.st = 'move'; u.goalTeam = null; u.target = null; u.mw = 0; u.home = { x: home.x + rnd(-2, 2), y: home.y + rnd(-2, 2), L: 0 }; pathTo(u, goalNear(u.home.x, u.home.y, 1.5, 0), u.home.x, u.home.y); }
      A.rw = null; aiLog(tm, 'Rückzug mit ' + alive.length + ' von ' + R.n0);
      notify(R.target, tm.name + ' bläst zum Rückzug – ' + alive.length + ' Angreifer fliehen!', 0, null, 30, { x: alive[0].x, y: alive[0].y });
    }
  }
}
// V13 tactical help: one charge (0–100), three groups. Values are Kreuzfeste's own test profile (configurable).
const TAC_GROUPS = [['supply', 'Versorgung'], ['levy', 'Aufgebot'], ['field', 'Feldhilfe']];
const TACTICS = [
  { id: 'heal', g: 'supply', name: 'Feldpflege', cost: 20, r: 4, target: 1, desc: 'Eigene verletzte Fuß- und Reitertruppen im Umkreis von 4 Feldern bekommen bis zu 35 % ihrer Lebenspunkte zurück.' },
  { id: 'gold', g: 'supply', name: 'Schatzkammer', cost: 55, target: 0, desc: 'Sofort 300, 450 oder 600 Gold (Zufall).' },
  { id: 'spears', g: 'levy', name: 'Stadtwache', cost: 25, target: 2, unit: 'spearman', n: 8 },
  { id: 'eng', g: 'levy', name: 'Bautrupp', cost: 35, target: 2, unit: 'engineer', n: 4 },
  { id: 'maces', g: 'levy', name: 'Burggefolge', cost: 45, target: 2, unit: 'maceman', n: 6 },
  { id: 'knights', g: 'levy', name: 'Reiterreserve', cost: 75, target: 2, unit: 'knight', n: 4 },
  { id: 'volley', g: 'field', name: 'Pfeilhagel', cost: 15, r: 3, target: 1, desc: 'Nach 1,5 Sekunden: Pfeile auf alle Feinde im Umkreis von 3 Feldern (auf Mauern weniger, gegen Rüstung schwächer).' },
  { id: 'rocks', g: 'field', name: 'Steinhagel', cost: 100, r: 3.4, target: 1, desc: 'Nach 1,5 Sekunden: Felsbrocken vernichten Truppen im Kern und schlagen Breschen in feindliche Mauern und Türme.' },
];
for (const t of TACTICS) if (t.unit) t.desc = t.n + ' ' + (U[t.unit] ? U[t.unit].name : t.unit) + ' – erscheinen sofort an der Stelle, die Ihr anklickt.';
const TAC_MAX = 100, TAC_RANGE = 8, UNIT_CAP = 10000;
const tacOn = () => !!CFG.extreme && CFG.tac !== false;
const outpostsOn = () => !!CFG.extreme && CFG.outposts !== false;
function tacInjured(team, x, y, r) { return G.units.filter(u => u.team === team && !u.dead && u.type !== 'peasant' && u.type !== 'lord' && !U[u.type].crew && !U[u.type].siege && u.hp < u.maxhp - .5 && dist(u.x, u.y, x, y) < r); }
function tacSpots(team, x, y, n) {   // free ground places for a whole group – anywhere on the map, just not inside an enemy castle
  const tx = Math.floor(x), ty = Math.floor(y);
  if (!inb(tx, ty)) return { why: 'Außerhalb der Karte' };
  for (const t of G.teams) if (t && t.keep && hostile(t.id, team) && distToB(tx + .5, ty + .5, t.keep) < 7) return { why: 'Zu nah an einer feindlichen Burg' };
  const ok = (X, Y) => { const o = G.occ[Y * N + X]; return walkCost(X, Y, 0, team, false) > 0 && !(o && o.kind === 'b'); };
  if (!ok(tx, ty)) return { why: 'Dort ist kein freier Boden' };
  const spots = tilesAround(tx, ty, 0, n * 4, team).filter(([X, Y]) => ok(X, Y)).slice(0, n);
  if (spots.length < n) return { why: 'Nur ' + spots.length + ' von ' + n + ' Plätzen frei' };
  if (G.units.length + n > UNIT_CAP) return { why: 'Kartenlimit erreicht' };
  return { spots };
}
function tacCheck(team, T_, x, y) {   // the one rule set used by the preview and by the simulation
  const tm = G.teams[team];
  if (!tacOn() || !T_ || !tm || !tm.human) return { why: 'Taktische Hilfe ist aus' };
  if ((tm.charge || 0) < T_.cost) return { why: 'Es fehlen ' + Math.ceil(T_.cost - (tm.charge || 0)) + ' Punkte' };
  if (inPeace() && T_.g !== 'supply') return { why: 'Friedenszeit – erst danach' };
  if (T_.id === 'heal') { const h = tacInjured(team, x, y, T_.r); return h.length ? { units: h } : { why: 'Keine verletzten Truppen' }; }
  if (T_.unit) return tacSpots(team, x, y, T_.n);
  if (T_.target === 1 && !inb(Math.floor(x), Math.floor(y))) return { why: 'Außerhalb der Karte' };
  return {};
}
function useTactic(team, c) {
  LCAUSE = 'Taktik';
  const tm = G.teams[team], T_ = TACTICS.find(t => t.id === c.id); if (!tm || !T_) return;
  tm.tacN = tm.tacN || [];
  if (c.nonce != null && tm.tacN.includes(c.nonce)) return;   // the same order delivered twice books once
  const x = +c.x, y = +c.y, chk = tacCheck(team, T_, x, y);
  if (chk.why) return reject(team, T_.name + ': ' + chk.why + '.', 1);
  tm.charge -= T_.cost; if (c.nonce != null) { tm.tacN.push(c.nonce); if (tm.tacN.length > 40) tm.tacN.shift(); }
  if (T_.id === 'volley' || T_.id === 'rocks') { G.delayed.push({ t: G.t + 1.5, f: T_.id, x, y, team }); fxAdd({ type: T_.id === 'volley' ? 'rain' : 'rockrain', x, y, r: T_.r, life: 1.7 }); fxAdd({ type: 'snd', name: 'tac_' + T_.id, x, y }); }
  if (T_.id === 'heal') { for (const u of chk.units) u.hp = Math.min(u.maxhp, u.hp + u.maxhp * .35); fxAdd({ type: 'heal', x, y, r: T_.r, life: 1.2 }); fxAdd({ type: 'snd', name: 'tac_heal', x, y }); }
  if (T_.id === 'gold') { const g = [300, 450, 600][Math.floor(Math.random() * 3)]; tm.res.gold += g; fxAdd({ type: 'snd', name: 'tac_gold', team }); notify(team, 'Schatzkammer: +' + g + ' Gold.', 0, null, 0); }
  if (T_.unit) {
    const us = chk.spots.map(([X, Y]) => guard(spawnUnit(T_.unit, team, X + .5, Y + .5)));
    fxAdd({ type: 'snd', name: T_.id === 'knights' ? 'tac_knights' : 'tac_reinforce', x, y, team });
    notify(team, T_.name + ': ' + T_.n + ' ' + U[T_.unit].name + ' sind da.', 0, 'adv_reinforce', 5, { x, y });
  }
}
function delayedTick(dt = 1 / 30) {
  for (let i = G.delayed.length - 1; i >= 0; i--) {
    const e = G.delayed[i]; if (G.t < e.t) continue; G.delayed.splice(i, 1);
    const r = e.f === 'volley' ? 3 : 3.4;
    for (const u of G.units.slice()) if (hostile(u.team, e.team) && u.type !== 'lord' && dist(u.x, u.y, e.x, e.y) < r) {   // targets are chosen at impact; lords are spared; close to the centre hits hardest
      const k = 1 - .35 * dist(u.x, u.y, e.x, e.y) / r;
      damage(u, (e.f === 'volley' ? (u.L === 1 ? 25 : 60) * (armorClass(u) >= 2 ? .55 : 1) : 320) * k, { team: e.team, kind: 'p' });
    }
    if (e.f === 'rocks') { for (const b of G.buildings.slice()) if (hostile(b.team, e.team) && b.type !== 'keep' && distToB(e.x, e.y, b) < r) damage(b, WALK_Z[b.type] != null ? 480 : 300, { team: e.team }); for (let j = 0; j < 8; j++) fxAdd({ type: 'dust', x: e.x + rnd(-2, 2), y: e.y + rnd(-2, 2), z: 0, life: 1.2, r: 12 }); fxAdd({ type: 'snd', name: 'collapse', x: e.x, y: e.y }); }
  }
  if (tacOn()) for (const t of G.teams) if (t && t.alive && t.human) t.charge = Math.min(TAC_MAX, (t.charge || 0) + dt * (CFG.tacRate || .5));   // 1 point per 2 s; nothing is saved up beyond full
}
function renderTactics() {
  const box = $('#tactics'); if (!box) return;
  const me = T(); if (!tacOn() || !me) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const chf = me.charge || 0, ch = Math.floor(chf), rate = CFG.tacRate || .5, peace = inPeace();
  const key = ch + '|' + input.mode + '|' + peace;
  if (box.dataset.k === key) return; box.dataset.k = key;
  const was = box._ready || new Set(), now = new Set(TACTICS.filter(t => chf >= t.cost && !(peace && t.g !== 'supply')).map(t => t.id)); box._ready = now;
  const btn = t => {
    const ready = now.has(t.id), lockP = peace && t.g !== 'supply', secs = Math.ceil(Math.max(0, t.cost - chf) / rate), gname = TAC_GROUPS.find(g => g[0] === t.g)[1];
    const sub = ready ? `<em class="ok">bereit · ${t.cost}</em>` : lockP ? `<em>nach Friedenszeit</em>` : `<em>${t.cost} · noch ${secs < 60 ? secs + ' s' : Math.ceil(secs / 60) + ' min'}</em>`;
    const tip = `<span class="tip"><b>${t.name}</b> <em>${gname}</em><br>${t.desc}<br><i>${t.cost} Punkte${ready ? ' – bereit' : lockP ? ' – nach der Friedenszeit' : ' – noch ' + Math.ceil(t.cost - chf) + ' Punkte (' + secs + ' s)'}</i></span>`;
    return `<button class="tac ${ready ? 'ready' : 'locked'} ${ready && !was.has(t.id) && box._init ? 'flash' : ''} ${input.mode === 'tac:' + t.id ? 'on' : ''}" onclick="tacticUI('${t.id}')" onmouseenter="tacHover()" style="--p:${Math.min(100, Math.round(chf / t.cost * 100))}%"><img src="assets/ui/tac_${t.id}.png" alt=""><span class="nm"><b>${t.name}</b>${sub}</span>${tip}</button>`;
  };
  if (box._init && [...now].some(id => !was.has(id))) uiSnd('ui_select', 1.15, .7);   // an action has become ready
  box.innerHTML = `<div class="thead"><b>Taktik</b><span>${ch} / ${TAC_MAX}</span></div><div class="hbar" title="Lädt 1 Punkt je ${Math.round(1 / rate)} Sekunden"><i style="width:${chf / TAC_MAX * 100}%"></i>${TACTICS.filter(t => t.cost < TAC_MAX).map(t => `<em style="left:${t.cost}%"></em>`).join('')}</div><div class="tsub">${chf >= TAC_MAX ? 'Leiste voll' : 'lädt · +1 Punkt je ' + Math.round(1 / rate) + ' s'}</div><div class="tlist">`
    + TAC_GROUPS.map(([g, n]) => `<div class="tg">${n}</div>` + TACTICS.filter(t => t.g === g).map(btn).join('')).join('') + `</div>`
    + (peace ? `<div class="tnote">Friedenszeit: Punkte sammeln sich, Aufgebot und Feldhilfe erst danach.</div>` : '');
  box._init = 1;
}
window.tacHover = () => { const n = performance.now(); if (n - (window._tacH || 0) > 90) { window._tacH = n; uiSnd('ui_click', 1.5, .3); } };
let tacNonce = Math.floor(Math.random() * 1e6) * 10;
window.tacticUI = id => {
  const t = TACTICS.find(q => q.id === id), me = T(); if (!t || !me) return;
  const lock = (me.charge || 0) < t.cost ? 'Es fehlen ' + Math.ceil(t.cost - (me.charge || 0)) + ' Punkte (noch ' + Math.ceil((t.cost - (me.charge || 0)) / (CFG.tacRate || .5)) + ' s)' : inPeace() && t.g !== 'supply' ? 'Friedenszeit – erst danach' : null;
  if (lock) { msg(t.name + ': ' + lock + '.', 1); uiSnd('ui_error'); return; }
  uiSnd('ui_tac_' + id) || click(600);
  if (t.target) { input.mode = input.mode === 'tac:' + id ? null : 'tac:' + id; G.build = null; refreshInfo(); renderTactics(); return; }   // switching actions is free
  const chk = tacCheck(ME, t, 0, 0); if (chk.why) { msg(t.name + ': ' + chk.why + '.', 1); uiSnd('ui_error'); return; }
  if (G.tacBusy && performance.now() - G.tacBusy < 700) return; G.tacBusy = performance.now();
  issue({ k: 'tactic', id, x: 0, y: 0, nonce: ++tacNonce });
};
function tacClick(mx, my) {   // a map click while an action is chosen: check first, then one order with its own number
  const t = TACTICS.find(q => 'tac:' + q.id === input.mode); if (!t) return;
  const w = toWorld(mx, my), chk = tacCheck(ME, t, w.x, w.y);
  if (chk.why) { msg(t.name + ': ' + chk.why + '.', 1); uiSnd('ui_error'); return; }
  issue({ k: 'tactic', id: t.id, x: w.x, y: w.y, nonce: ++tacNonce });
  input.mode = null; refreshInfo(); renderTactics();
}
function drawTacPreview() {   // circle, affected units, allowed area and the group's places – nothing about hidden enemies
  const t = TACTICS.find(q => 'tac:' + q.id === input.mode), me = T(); if (!t || !me) return;
  const w = toWorld(input.mx, input.my), chk = tacCheck(ME, t, w.x, w.y), z = cam.z;
  if (t.r) { const p = toScreen(w.x, w.y); ctx.save(); ctx.setLineDash([7, 5]); ctx.strokeStyle = chk.why ? '#ff8a6a' : t.g === 'supply' ? '#9fe07d' : '#ffcf5a'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.ellipse(p.x, p.y, t.r * TW / 2 * z * 1.41, t.r * TH / 2 * z * 1.41, 0, 0, 7); ctx.stroke(); ctx.restore(); }
  if (t.id === 'heal' && chk.units) for (const u of chk.units) { const p = toScreen(u.x, u.y, u.z * FL()); selRing(p.x, p.y, 10 * z * US * 1.5, 5 * z * US * 1.5, '#9fe07d', 'rgba(10,40,10,.6)'); }
  if (t.unit && me.keep) {
    if (chk.spots) { const S2 = z * US, ci = colIdx(ME), S = SHEET[t.unit], im = S && S.walk_se && (S.walk_se[ci] || S.walk_se[AI_TEAM]);
      for (const [X, Y] of chk.spots) { const p = toScreen(X + .5, Y + .5); ctx.save(); ctx.globalAlpha = RALLY_A; if (im) { const fw = im.width / 8, hgt = U[t.unit].h * S2, ww = hgt * fw / im.height; ctx.drawImage(im, 0, 0, fw, im.height, p.x - ww / 2, p.y + 2 * S2 - hgt, ww, hgt); } else { ctx.fillStyle = myTeamCol(ME); ctx.beginPath(); ctx.arc(p.x, p.y - 8 * z, 5 * z, 0, 7); ctx.fill(); } ctx.restore(); }
    }
  }
  label(input.mx, input.my - 20, chk.why ? t.name + ': ' + chk.why : t.name + ' – Klick: auslösen (' + t.cost + ' Punkte)', chk.why ? '#ffb0a0' : '#ffe08a');
}
function lordDied(team) {
  const tm = G.teams[team]; if (!tm || !tm.alive) return;
  tm.alive = false;
  for (const u of G.units.slice()) if (u.team === team) killUnit(u);
  for (const b of G.buildings.slice()) if (b.team === team && b.type !== 'keep') destroyBuilding(b, true);
  G.ladders = G.ladders.filter(l => l.team !== team);
  if (tm.human) {
    for (const h of G.teams) if (h && h.human && h.id !== team) notify(h.id, null, 0, lordVoice(team, 'lose'));   // the fallen player's character speaks once more
    notify(team, 'Dein Burgherr ist gefallen.', 1);
    const ai = G.teams.find(t => t && t.ai && t.alive && hostile(t.id, team)); if (ai) notify(team, null, 0, lordVoice(ai.id, 'win'));
    notifyHumans(tm.name + ' wurde besiegt!', 1, null, team);
  } else notifyHumans(tm.name + ' ist gefallen!', 0, lordVoice(team, 'lose'));
  checkEnd();
}
function wealthOf(t) { const r = t.res; let v = r.gold || 0; for (const k in r) if (k !== 'gold' && PRICES[k]) v += (r[k] || 0) * PRICES[k][1]; return Math.floor(v); }
function ecoTick() {   // economic victory: the first to reach the goal wins for his whole alliance
  if (CFG.mode !== 'eco' || G.over) return;
  G.ecoT = (G.ecoT || 0) - 1 / 30; if (G.ecoT > 0) return; G.ecoT = 1;
  const best = G.teams.filter(t => t && t.alive).sort((a, b) => wealthOf(b) - wealthOf(a))[0];
  if (!best || wealthOf(best) < CFG.ecoGoal) return;
  notifyHumans('💰 ' + best.name + ' hat das Wirtschaftsziel von ' + CFG.ecoGoal.toLocaleString('de') + ' Gold-Wert erreicht!', 0);
  for (const t of G.teams) if (t && t.human && !t.endSent) { t.endSent = 1; sendEnd(t.id, !hostile(t.id, best.id)); }
  G.over = true;
}
function checkEnd() {
  const alive = G.teams.filter(t => t && t.alive);
  const alliances = new Set(alive.map(t => t.alliance));
  for (const t of G.teams) if (t && t.human && !t.endSent) {
    if (!t.alive) { t.endSent = 1; sendEnd(t.id, false); }
    else if (alliances.size === 1) { t.endSent = 1; sendEnd(t.id, true); }
  }
  if (alliances.size <= 1) G.over = true;
}
function sendEnd(team, win) { if (team === ME) showEnd(win); else netEvent(team, { k: 'end', win }); }

// ================================================================ notifications & events (local or routed to remote players)
function notify(team, text, warn, voice, cd, pos) {
  const tm = G.teams[team]; if (!tm || !tm.human) return;
  if (cd) {
    const key = voice || 'm:' + text;
    if (tm.cd[key] != null && G.t - tm.cd[key] < cd) return;
    tm.cd[key] = G.t;
  }
  if (team === ME) { if (text) msg(text, warn, pos); if (voice) say(voice); }
  else netEvent(team, { k: 'note', text, warn, voice, pos });
}
function allyXfer(from, to, r, n) {   // goods change hands between allies; capped by what the giver has and what the taker can store
  const A = G.teams[from], Bt = G.teams[to];
  const have = Math.floor(A.res[r] || 0), room = Math.floor(storeFree(to, r));
  n = n | 0;
  if (have < n) { notify(from, have < 1 ? 'Ihr habt keine ' + RES_NAMES[r] + ' zum Schicken.' : 'Ihr habt nur ' + have + ' ' + RES_NAMES[r] + '.', 1, null, 0); return 0; }
  if (room < n) { notify(from, (B[STORE_OF[r]] ? B[STORE_OF[r]].name : 'Lager') + ' von ' + Bt.name + (room < 1 ? ' ist voll – oder fehlt.' : ' hat nur Platz für ' + room + '.'), 1, null, 0); return 0; }
  const lc = LCAUSE; LCAUSE = 'Verbündete';
  A.res[r] -= n; Bt.res[r] = (Bt.res[r] || 0) + n; LCAUSE = lc;
  A.stats.sent = (A.stats.sent || 0) + n;
  notify(to, '🤝 ' + A.name + ' schickt Euch ' + n + ' ' + RES_NAMES[r] + '.', 0, null, 0);
  notify(from, n + ' ' + RES_NAMES[r] + ' an ' + Bt.name + ' geschickt.', 0, null, 0);
  return n;
}
function recallArmy(aiId, victim) {   // the computer's attackers on their way to a team go back home
  const tm = G.teams[aiId]; let n = 0; if (!tm) return 0; const home = tm.spawn || bCenter(tm.keep);
  for (const u of G.units) if (u.team === aiId && (u.st === 'wave' || u.raid) && (victim == null || u.goalTeam === victim || (u.target && u.target.team === victim))) {
    u.st = 'move'; u.raid = false; u.goalTeam = null; u.target = null; u.home = { x: home.x + rnd(-2, 2), y: home.y + rnd(-2, 2), L: 0 }; pathTo(u, goalNear(u.home.x, u.home.y, 1.5, 0), u.home.x, u.home.y); n++;
  }
  return n;
}
function pactPrice(aiId, min) { const tm = G.teams[aiId]; return Math.round((150 + min * 45) * (CFG.aiPower || 1) * (CFG.extreme ? 1.5 : 1) * (PS(tm).att.target === 'richest' ? 1.4 : 1) / 10) * 10; }
function makePact(a, b, min) {
  G.pacts = (G.pacts || []).filter(p => !((p.a === a && p.b === b) || (p.a === b && p.b === a)));
  G.pacts.push({ a, b, until: G.t + min * 60 });
  for (const [x, y] of [[a, b], [b, a]]) if (G.teams[x] && G.teams[x].ai) recallArmy(x, y);
  for (const u of G.units) if ((u.team === a && u.target && u.target.team === b) || (u.team === b && u.target && u.target.team === a)) u.target = null;
}
function reqTick() {
  if (G.pacts && G.pacts.length) for (const p of G.pacts.slice()) if (G.t >= p.until) { G.pacts.splice(G.pacts.indexOf(p), 1); for (const [x, y] of [[p.a, p.b], [p.b, p.a]]) if (G.teams[y]) notify(x, '⚔ Der Nichtangriffspakt mit ' + G.teams[y].name + ' ist abgelaufen.', 1, 'adv_pact_end', 0); }   // requests expire after a while; computer allies answer on their own
  if (!G.reqs || !G.reqs.length) return;
  for (const q of G.reqs.slice()) {
    const to = G.teams[q.to], fr = G.teams[q.from];
    if (!to || !fr || !to.alive || !fr.alive || G.t - q.t > 90) { G.reqs.splice(G.reqs.indexOf(q), 1); if (fr && fr.alive && to) notify(q.from, 'Keine Antwort von ' + to.name + ' – Anfrage verfallen.', 0, null, 0); continue; }
    if (!to.ai || q.aiT == null || G.t < q.aiT) continue;
    G.reqs.splice(G.reqs.indexOf(q), 1);
    const gen = PS(to).ally ?? 1, keep = gen <= 0 ? 1e9 : (q.r === 'gold' ? 200 : FOODS.includes(q.r) ? peasants(to.id).length * 2 + 10 : 6) / gen;   // some lords share gladly, some never
    const give = Math.min(q.n, Math.floor((to.res[q.r] || 0) - keep), Math.floor(storeFree(q.from, q.r)));
    if (give >= Math.max(1, Math.ceil(q.n / 2))) allyXfer(q.to, q.from, q.r, give);
    else notify(q.from, to.name + ': „' + RES_NAMES[q.r] + ' kann ich gerade nicht entbehren.“', 1, null, 0);
  }
}
function notifyHumans(text, warn, voice, except, cd) { for (const t of G.teams) if (t && t.human && t.id !== except) notify(t.id, text, warn, voice, cd); }
function fxAdd(f) {
  f.t = 0; f.life = f.life || 0;
  if (f.type === 'snd') { if (f.team == null || f.team === ME) sfx(f.name, f.x, f.y, f.v || 1); if (NET.mode === 'host') NET.events.push({ k: 'fx', f, to: f.team }); return; }
  if (f.type === 'text' && f.team != null && f.team !== ME) { if (NET.mode === 'host') NET.events.push({ k: 'fx', f, to: f.team }); return; }
  G.fx.push(f);
  if (NET.mode === 'host') NET.events.push({ k: 'fx', f: { ...f } });
}
function netEvent(team, ev) { if (NET.mode === 'host') NET.events.push({ ...ev, to: team }); }

// ================================================================ update (authoritative)
function update(dt) {
  if (G.over || G.edit) return;   // the map editor shows the world but runs no simulation
  if (G.netWait) { G.netWaitT -= dt; if (G.netWaitT <= 0) { G.netWait = false; NET.bSnapT = 0; NET.lastB = -1; msg('Nicht alle Mitspieler haben geladen – das Spiel startet trotzdem.', 1); } return; }
  G.t += dt;
  if (G.storm > 0) G.storm -= dt;
  if ((G.slotT = (G.slotT || 0) - dt) <= 0) { G.slotT = .2; for (const tm of G.teams) if (tm) syncSlots(tm.id); }
  for (const b of G.buildings) {
    if (b.built < 1 && (b.type !== 'moat' || (G.teams[b.team] && G.teams[b.team].ai))) { b.built = Math.min(1, b.built + dt / (b.type === 'moat' ? 25 : b.type === 'wall' || b.type === 'stairs' ? .5 : 2)); if (b.built >= 1) { G.bver++; if (b.type === 'moat') pushOut(b); } }   // a human's moat is only marked – his troops dig it
    if (b.repair) { b.hp = Math.min(b.maxhp, b.hp + b.maxhp * dt / 5); if (Math.random() < dt * 3) fxAdd({ type: 'dust', x: b.x + Math.random() * b.s, y: b.y + Math.random() * b.s, z: rnd(.3, 1.5), life: .7, r: 6 }); if (b.hp >= b.maxhp || b.burn > 0) b.repair = false; }
    if (b.flash > 0) b.flash -= dt;
  }
  for (const tm of G.teams) if (tm) wrapRes(tm);
  LCAUSE = 'Wirtschaft';
  for (const tm of G.teams) if (tm && tm.alive) { if (tm.human) economyTick(tm, dt); else if (tm.ai && tm.keep) aiEconTick(tm, dt); }
  LCAUSE = 'KI-Heer'; aiTick(dt); reqTick(); outpostTick(dt); treeTick(dt); armyThreatTick(dt); ecoTick(); kennelTick(dt); showTick(); jesterTick(dt); zecherTick(dt);
  if (CFG.peace > 0 && !G.peaceDone && !inPeace()) { G.peaceDone = 1; notifyHumans('⚔ Die Friedenszeit ist vorbei – ab jetzt darf angegriffen werden!', 1, 'adv_peace_end'); for (const h of G.teams) if (h && h.human) fxAdd({ type: 'snd', name: 'horn', team: h.id }); }
  LCAUSE = 'Belagerung'; siegeTick(dt);
  LCAUSE = 'Einheiten';
  buildUGrid();
  for (const u of G.units.slice()) if (!u.dead) updateUnit(u, dt);
  animalTick(dt);
  separate(dt);
  hazardTick(dt);
  delayedTick(dt);
  for (let i = G.proj.length - 1; i >= 0; i--) {
    const p = G.proj[i];
    p.t += dt; if (p.t < 0) continue;
    if (p.tgt && !p.tgt.dead && p.tgt.kind === 'u') { p.tx = p.tgt.x; p.ty = p.tgt.y; p.tz = p.tgt.z + .7; }
    projPos(p);
    p.rot += dt * 8;
    if (p.t >= p.dur) {
      G.proj.splice(i, 1);
      if (p.kind === 'arrow' && p.fire) {   // a burning arrow lights pitch where it lands and sometimes sets buildings alight
        const o = G.occ[Math.floor(p.ty) * N + Math.floor(p.tx)];
        if (o && o.kind === 'b' && o.type === 'pitch') igniteDitch(o);
        else if (p.tgt && p.tgt.kind === 'b' && hostile(p.tgt.team, p.team) && Math.random() < .25 && !B[p.tgt.type].flat && WALK_Z[p.tgt.type] == null) igniteB(p.tgt);
        if (!p.tgt) continue;
      }
      if (p.kind !== 'arrow') impact(p);
      else if (p.tgt.kind === 'u' && !p.tgt.dead && dist(p.tgt.x, p.tgt.y, p.tx, p.ty) < .8) { const sh = shieldFor(p.tgt); if (sh) { damage(sh, p.dmg * .4); fxAdd({ type: 'arrow', x: sh.x + rnd(-.3, .3), y: sh.y + rnd(-.3, .3), life: 3 }); } else damage(p.tgt, p.dmg * (p.tgt.L === 1 ? .5 : 1), { team: p.team, kind: 'p' }); }
      else if (p.tgt.kind === 'b' && G.buildings.includes(p.tgt)) damage(p.tgt, 1);
      else if (p.tgt.kind === 'g') {   // an arrow on a spot hits whoever hostile stands there
        let v = null, bd = .75; unitsNear(p.tx, p.ty, .8, w => { if (w.dead || w.under || !hostile(w.team, p.team)) return; const dd = dist(w.x, w.y, p.tx, p.ty); if (dd < bd) { bd = dd; v = w; } });
        if (v) damage(v, p.dmg * (v.L === 1 ? .5 : 1) * armorMul(p.at || 'archer', v), { team: p.team, kind: 'p' });
        else { const o = G.occ[Math.floor(p.ty) * N + Math.floor(p.tx)]; if (o && o.kind === 'b' && hostile(o.team, p.team)) damage(o, 1); else fxAdd({ type: 'arrow', x: p.tx, y: p.ty, life: 4 }); }
      }
      else fxAdd({ type: 'arrow', x: p.x, y: p.y, life: 4 });
    }
  }
  for (let i = G.fx.length - 1; i >= 0; i--) { const f = G.fx[i]; f.t += dt; if (f.t >= f.life) G.fx.splice(i, 1); }
}
function projPos(p) {
  const k = clamp(p.t / p.dur, 0, 1);
  p.x = p.sx + (p.tx - p.sx) * k; p.y = p.sy + (p.ty - p.sy) * k;
  p.z = p.sz * (1 - k) + p.tz * k + Math.sin(k * Math.PI) * (p.kind === 'arrow' ? 0.6 + p.dur * 2.2 : p.small ? 1.1 + p.dur * 1.4 : 4 + p.dur * 2);
}

// ================================================================ networking (PeerJS, host-authoritative)
function code5() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)]; return s; }
function netStatus(t) { $('#netStatus').textContent = t; }
function lobbyPlayers() { return NET.mode === 'single' ? [{ name: $('#pname').value || 'Burgherr' }] : NET.players; }
function ensureSlots() {
  if (isCustom()) { if (N !== CFG.custom.n) setMapSize(CFG.custom.n); else applyCustomSlots(CFG.custom); }
  const M = MAPS[CFG.map] || MAPS.oase, pl = lobbyPlayers(), first = !CFG.slots;
  const prev = CFG.slots || [];
  const out = M.slots.map((si, i) => { const o = prev.find(x => x.slot === si) || prev[i]; return o ? { ...o, slot: si } : { slot: si, k: 'off', team: i + 1, col: -1 }; });
  const seenP = new Set();
  for (const o of out) if (o.k === 'human') { if (o.p >= pl.length || seenP.has(o.p)) o.k = 'off'; else seenP.add(o.p); }
  pl.forEach((p, i) => { if (seenP.has(i)) return; const o = out.find(q => q.k === 'off') || [...out].reverse().find(q => q.k === 'ai'); if (o) { Object.assign(o, { k: 'human', p: i }); seenP.add(i); } });
  if (first) { const o = out.find(q => q.k === 'off'); if (o) Object.assign(o, { k: 'ai', lk: 'kadar' }); }
  out.forEach((o, i) => { if (!o.team) o.team = i + 1; });
  const used = new Set();
  for (const o of out) { if (o.k === 'off') continue; if (o.col == null || o.col < 0 || used.has(o.col)) o.col = o.k === 'ai' && !used.has(4) ? 4 : [0, 1, 2, 3, 4].find(c => !used.has(c)); used.add(o.col); }
  CFG.slots = out;
}
const PREV = new Map();
function mapTerrainCanvas(id, seed) {
  const key = id === 'custom' && isCustom() ? 'custom:' + CFG.custom.name + ':' + (CFG.custom.saved || 0) + ':' + N : id + ':' + seed + ':' + N; if (PREV.has(key)) return PREV.get(key);
  const r = genTerrain(id, seed), saveG = G; G = { H: r.H, T: r.T };
  const cols = [[217, 182, 121], [111, 154, 60], [58, 154, 168], [168, 154, 130], [138, 74, 50], [118, 98, 74], [34, 28, 24]];
  const c = document.createElement('canvas'); c.width = N; c.height = N; const g = c.getContext('2d'), im = g.createImageData(N, N);
  const tr = new Set(r.trees.map(([x, y]) => y * N + x));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const t = r.T[y * N + x], c0 = tr.has(y * N + x) ? [70, 110, 45] : cols[t], a = hC(x, y), b = hC(x + 1, y), c2 = hC(x, y + 1), d = hC(x + 1, y + 1);
    const l = 1 + clamp(-((b + d - a - c2) / 2) * 1.1 - ((c2 + d - a - b) / 2) * .4, -.5, .4), i = (y * N + x) * 4;
    im.data[i] = clamp(c0[0] * l, 0, 255); im.data[i + 1] = clamp(c0[1] * l, 0, 255); im.data[i + 2] = clamp(c0[2] * l, 0, 255); im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0); G = saveG; PREV.set(key, c); return c;
}
function drawMapPreview(cv, id, seed, marks) {
  const g = cv.getContext('2d'), w = cv.width, h = cv.height, src = mapTerrainCanvas(id, seed);
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
  g.setTransform(w / 2 / N, h / 2 / N, -w / 2 / N, h / 2 / N, w / 2, 0); g.imageSmoothingEnabled = true; g.drawImage(src, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (const s of (MAPS[id] || MAPS.oase).slots) {
    const k = slotCenter(s), px = w / 2 + (k.x - k.y) * w / 2 / N, py = (k.x + k.y) * h / 2 / N, o = marks && (CFG.slots || []).find(q => q.slot === s);
    g.fillStyle = o && o.k !== 'off' ? TEAMC[o.col].col : 'rgba(255,245,220,.85)'; g.strokeStyle = '#1a0f06'; g.lineWidth = 2;
    g.beginPath(); g.arc(px, py, marks ? 9 : 4, 0, 7); g.fill(); g.stroke();
    if (marks) { g.fillStyle = '#fff'; g.font = '800 11px Cinzel,serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText((CFG.slots || []).findIndex(q => q.slot === s) + 1, px, py + 1); }
  }
}
let mapGridKey = '';
function savedMaps() { try { return JSON.parse(localStorage.getItem('kf_maps') || '{}') || {}; } catch (e) { return {}; } }
function renderMaps() {
  const grid = $('#mapGrid'); if (!grid) return;
  const lock = NET.mode === 'client', own = savedMaps(), key = CFG.seed + '|' + lock + '|' + Object.values(own).map(m => m.name + m.saved).join() + '|' + (isCustom() ? CFG.custom.name + CFG.custom.saved : '');
  if (mapGridKey !== key) {
    mapGridKey = key;
    const builtIn = Object.entries(MAPS).filter(([id]) => id !== 'custom');
    grid.innerHTML = builtIn.map(([id, M]) => `<div class="mapcard" data-m="${id}"><canvas width="150" height="76"></canvas><span>${M.name}</span><small>${M.slots.length === 2 ? '2 Burgen' : '2–4 Burgen'}</small></div>`).join('')
      + Object.values(own).map(m => `<div class="mapcard own" data-m="custom" data-name="${escH(m.name)}"><canvas width="150" height="76"></canvas><span>✎ ${escH(m.name)}</span><small>Eigene Karte · ${(m.keeps || []).filter(Boolean).length} Burgen</small></div>`).join('')
      + (lock && isCustom() && !own[CFG.custom.name] ? `<div class="mapcard own" data-m="custom" data-name="${escH(CFG.custom.name)}"><canvas width="150" height="76"></canvas><span>✎ ${escH(CFG.custom.name)}</span><small>Karte des Gastgebers</small></div>` : '');
    const n0 = N;
    grid.querySelectorAll('.mapcard').forEach(el => {
      const nm = el.dataset.name, m = nm != null ? (own[nm] || (isCustom() && CFG.custom.name === nm ? CFG.custom : null)) : null;
      if (m) { const keep = { map: CFG.map, custom: CFG.custom }; CFG.map = 'custom'; CFG.custom = m; setMapSize(m.n); drawMapPreview(el.querySelector('canvas'), 'custom', 0, false); CFG.map = keep.map; CFG.custom = keep.custom; }
      else { setMapSize(isCustom() ? n0 : (CFG.size || 160)); drawMapPreview(el.querySelector('canvas'), el.dataset.m, CFG.seed, false); }
      el.onclick = () => { if (NET.mode === 'client') return; if (m) { CFG.map = 'custom'; CFG.custom = m; CFG.size = m.n; } else { CFG.map = el.dataset.m; if (CFG.custom) { CFG.custom = null; CFG.size = +($('#cfgSize') && $('#cfgSize').value) || 160; } } setMapSize(CFG.size || 160); mapGridKey = ''; click(600); lobbyChanged(); };
    });
    setMapSize(isCustom() ? CFG.custom.n : (CFG.size || 160));
  }
  grid.querySelectorAll('.mapcard').forEach(el => el.classList.toggle('on', el.dataset.m === CFG.map && (el.dataset.m !== 'custom' || (isCustom() && el.dataset.name === CFG.custom.name))));
  if ($('#cfgSize')) { $('#cfgSize').disabled = lock || !!isCustom(); if (isCustom()) $('#cfgSize').value = CFG.custom.n; }
  const M = MAPS[CFG.map] || MAPS.oase;
  drawMapPreview($('#mapPrev'), CFG.map, CFG.seed, true);
  $('#mapName').textContent = M.name; $('#mapDesc').textContent = M.desc;
  $('#reseed').disabled = lock;
}
function renderSlots() {
  const box = $('#slots'); if (!box) return;
  ensureSlots();
  const pl = lobbyPlayers(), lock = NET.mode === 'client';
  const opts = o => `<option value="off" ${o.k === 'off' ? 'selected' : ''}>– geschlossen –</option>`
    + pl.map((p, i) => `<option value="h${i}" ${o.k === 'human' && o.p === i ? 'selected' : ''}>Spieler: ${escH(p.name)}${i === NET.me && NET.mode !== 'single' ? ' (du)' : ''}</option>`).join('')
    + Object.entries(LORDS).map(([k, L]) => `<option value="a${k}" title="${escH(L.desc)}" ${o.k === 'ai' && o.lk === k ? 'selected' : ''}>KI: ${L.name}${LORD_TAG[k] ? ' (' + LORD_TAG[k] + ')' : ''}${L.r ? ' ' + '★'.repeat(L.r[0]) + '☆'.repeat(5 - L.r[0]) : ''}</option>`).join('');
  const act = CFG.slots.filter(o => o.k !== 'off'), teams = new Set(act.map(o => o.team)), ais = act.filter(o => o.k === 'ai');
  box.innerHTML = CFG.slots.map((o, i) => `<div class="slot"><b class="sn">${i + 1}</b><i class="col" data-i="${i}" style="background:${o.k === 'off' ? '#8a7a60' : TEAMC[o.col].col}" title="Farbe wechseln"></i>`
    + `<select class="who" data-i="${i}" ${lock ? 'disabled' : ''}>${opts(o)}</select>`
    + `<select class="tm" data-i="${i}" ${lock || o.k === 'off' ? 'disabled' : ''} title="Team – gleiche Nummer = verbündet">${[1, 2, 3, 4].map(t => `<option value="${t}" ${o.team === t ? 'selected' : ''}>Team ${t}</option>`).join('')}</select></div>`
    + (o.k === 'ai' && LORDS[o.lk] ? `<div class="lordrow"><img src="assets/ui/por_${o.lk}.jpg" alt=""><div><b>${LORDS[o.lk].name}</b>${LORD_TAG[o.lk] ? ` <i style="opacity:.75">– ${LORD_TAG[o.lk]}</i>` : ''}<small>${LORDS[o.lk].desc}</small>${LORDS[o.lk].r ? `<small class="lstat">${lordStats(LORDS[o.lk])}</small>` : ''}</div></div>` : '')).join('')
    + `<div class="m" style="margin-top:4px">${act.length < 2 || teams.size < 2 ? 'Sandkasten: keine Gegner – frei bauen, keine Angriffe.' : ais.length ? `${act.length} Burgen, ${teams.size} Teams. Gleiche Teamnummer = verbündet.` : 'Nur menschliche Spieler – Gefecht gegeneinander.'}</div>`;
  box.querySelectorAll('select.who').forEach(sel => sel.onchange = () => {
    const o = CFG.slots[+sel.dataset.i], v = sel.value;
    if (v === 'off') o.k = 'off';
    else if (v[0] === 'h') { const p = +v.slice(1); for (const q of CFG.slots) if (q !== o && q.k === 'human' && q.p === p) q.k = 'off'; Object.assign(o, { k: 'human', p }); }
    else Object.assign(o, { k: 'ai', lk: v.slice(1) });
    if (o.k !== 'off' && (o.col == null || o.col < 0 || CFG.slots.some(q => q !== o && q.k !== 'off' && q.col === o.col))) o.col = -1;
    click(500); lobbyChanged();
  });
  box.querySelectorAll('select.tm').forEach(sel => sel.onchange = () => { CFG.slots[+sel.dataset.i].team = +sel.value; lobbyChanged(); });
  box.querySelectorAll('i.col').forEach(el => el.onclick = () => {
    if (lock) return; const o = CFG.slots[+el.dataset.i]; if (o.k === 'off') return;
    const used = new Set(CFG.slots.filter(q => q !== o && q.k !== 'off').map(q => q.col));
    for (let n = 1; n <= 5; n++) { const c = (o.col + n) % 5; if (!used.has(c)) { o.col = c; break; } }
    click(500); lobbyChanged();
  });
}
function renderPlist() {
  const pl = lobbyPlayers();
  $('#plist').innerHTML = pl.map((p, i) => `<div><i style="background:${TEAMC[i].col}"></i>${escH(p.name)}${i === 0 && NET.mode !== 'single' ? ' (Host)' : ''}${i === NET.me && NET.mode !== 'single' ? ' – du' : ''}</div>`).join('');
  renderSlots(); renderMaps();
}
function lordStats(L) { const st = n => '★'.repeat(n) + '☆'.repeat(5 - n), q = (1 - (lordLevel() - 3) * (.03 + .02 * L.r[1])) * (lordRich() > .5 && L.r[1] >= 4 ? 1 - .07 * lordRich() : 1), a = Math.max(1, Math.round(L.first[0] * q)), b = Math.max(1, Math.round(L.first[1] * q)), f = a === b ? a : a + '–' + b; return [['Stärke', L.r[0]], ['Früh', L.r[1]], ['Anpassung', L.r[2]], ['Wirtschaft', L.r[3]], ['Burg', L.r[4]]].map(([a, n]) => `<i>${a}</i><em>${st(n)}</em>`).join('') + `<i>1. Angriff</i><em>~${f} Min.</em>`; }
function renderLords() {
  const box = $('#lordList'); if (!box) return;
  box.innerHTML = Object.entries(LORDS).map(([k, L]) => `<label class="chk lord"><input type="checkbox" data-lord="${k}" ${(CFG.lords || []).includes(k) ? 'checked' : ''}><span><b>${L.name}</b><br><small>${L.desc}</small></span></label>`).join('');
  box.querySelectorAll('input').forEach(i => i.onchange = () => {
    const set = new Set(CFG.lords || []); i.checked ? set.add(i.dataset.lord) : set.delete(i.dataset.lord);
    CFG.lords = Object.keys(LORDS).filter(k => set.has(k)).slice(0, Math.max(0, 4 - lobbyPlayers().length));
    CFG.ai = CFG.lords.length > 0; renderLords(); lobbyChanged();
  });
}
function hostGame() {
  if (typeof Peer === 'undefined') return netStatus('Mehrspieler-Bibliothek konnte nicht geladen werden (Internet nötig).');
  NET.mode = 'host'; NET.me = 0; NET.code = code5(); NET.players = [{ name: $('#pname').value || 'Host', id: 'host' }]; NET.conns = [];
  netStatus('Verbinde mit dem Vermittlungsserver …');
  hostListen(NET.code, () => { $('#hcode').textContent = NET.code; netStatus('Bereit. Warte auf Mitspieler …'); renderPlist(); netSessSave(); });
  renderPlist();
}
function hostListen(code, onOpen, tries = 0) {   // the host answers under 'kreuzfeste-CODE'; after a reload that name may still be taken for a moment
  const p = NET.peer = newPeer('kreuzfeste-' + code);
  p.on('open', onOpen);
  hostAttach(p, code, onOpen, tries);
}
function hostAttach(p, code, onOpen, tries = 0) {
  p.on('disconnected', () => { if (NET.peer === p && !p.destroyed) setTimeout(() => { try { p.reconnect(); } catch (e) { } }, 1500); });
  p.on('error', e => {
    if (NET.peer !== p) return;
    if (e.type === 'unavailable-id' && G && G.teams && tries % 2 === 1) probeHost(code);   // maybe a player has taken the match over meanwhile
    if (e.type === 'unavailable-id' && tries < 40) {
      netStatus('Der Code ' + code + ' ist noch vom alten Fenster belegt – gleich wieder frei …'); if (G) netBanner('Spiel-Code ' + code + ' wird wieder freigegeben … (' + (tries + 1) + ')');
      try { p.destroy(); } catch (x) { } setTimeout(() => { if (NET.mode === 'host' && NET.code === code) hostListen(code, onOpen, tries + 1); }, 3000); return;
    }
    netStatus('Fehler: ' + e.type);
  });
  p.on('connection', conn => {
    conn.on('error', e => reportErr('connection', e));
    conn.on('data', d => onHostData(conn, d));
    conn.on('close', () => {
      const i = NET.conns.indexOf(conn); if (i >= 0) NET.conns.splice(i, 1);
      if (!G) { NET.players = NET.players.filter(q => q.id !== conn.peer); broadcastLobby(); renderPlist(); }
      else { const q = NET.players.find(x => x.id === conn.peer); if (q && !NET.conns.some(c => c.open && c.peer === q.id)) msg(q.name + ' hat die Verbindung verloren – kann mit Code ' + NET.code + ' wieder beitreten.', 1); }
    });
  });
}
// ---- coming back after a crash or reload: the code lives in the address (#spiel=CODE) and in the browser
const NETS_KEY = 'kf_netsess';
function kfStores() { const o = []; try { if (typeof sessionStorage !== 'undefined') o.push(sessionStorage); } catch (e) { } try { if (typeof localStorage !== 'undefined') o.push(localStorage); } catch (e) { } return o; }   // this tab first (survives a reload), the browser as fallback
function netSessSave() {
  if (NET.mode === 'single' || !NET.code) return;
  const v = JSON.stringify({ role: NET.mode, code: NET.code, name: $('#pname').value, at: Date.now() });
  for (const st of kfStores()) try { st.setItem(NETS_KEY, v); st.setItem('kf_name', $('#pname').value); } catch (e) { }   // this tab first (survives a reload), the browser as fallback
  try { history.replaceState(history.state, '', location.pathname + location.search + '#spiel=' + NET.code); } catch (e) { }
  netChip();
}
function netSessGet() { try { return JSON.parse(sessionStorage.getItem(NETS_KEY) || localStorage.getItem(NETS_KEY) || 'null'); } catch (e) { return null; } }
function netSessClear() { for (const st of kfStores()) try { st.removeItem(NETS_KEY); } catch (e) { } try { if (/spiel=/.test(location.hash)) history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { } }
function netLink() { return location.origin + location.pathname + location.search + '#spiel=' + NET.code; }
function netChip() { const el = $('#netCode'); if (!el) return; const on = NET.mode !== 'single' && !!NET.code && !!G; el.style.display = on ? '' : 'none'; if (on) el.innerHTML = 'Code <b>' + NET.code + '</b>'; }
window.copyNetLink = () => { const l = netLink(); try { navigator.clipboard.writeText(l).then(() => msg('Link kopiert: ' + l)).catch(() => msg('Spiel-Code: ' + NET.code)); } catch (e) { msg('Spiel-Code: ' + NET.code); } };
function netBanner(t, reload) {
  let el = $('#netBanner'); if (!t) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'netBanner'; el.className = 'tex-wood frame'; document.body.appendChild(el); }
  el.textContent = t; if (reload) el.insertAdjacentHTML('beforeend', ' <button class="btn" onclick="kfReload()">Neu laden</button>');
}
function netSaveNow() {   // the host keeps a fresh copy of the running match, so a crashed or reloaded page can carry on
  if (NET.mode !== 'host' || !G || !G.teams || G.over || !NET.matchId) return;
  try { const S = encodeGame(); S.net = netMeta(); Promise.resolve(storeSave('net', S)).catch(() => { }); } catch (e) { }
}
setInterval(netSaveNow, 15000);
function netLoadSave() {
  const ls = () => { try { return JSON.parse(localStorage.getItem('wf_save_net') || 'null'); } catch (e) { return null; } };
  if (!IDB) return Promise.resolve(ls());
  return idbGet('save_net').then(unpackSave).then(s => s ? JSON.parse(s) : ls()).catch(() => ls());
}
async function resumeHost(code) {
  if (typeof Peer === 'undefined') return netStatus('Mehrspieler-Bibliothek konnte nicht geladen werden (Internet nötig).');
  netStatus('Lade den letzten Stand …'); await loadImages();
  const S = await netLoadSave();
  if (!S || !S.net || S.net.code !== code) { netStatus('Kein gespeicherter Stand für Spiel ' + code + ' gefunden – das Spiel ist leider verloren.'); netSessClear(); return; }
  const nm = $('#pname').value || (netSessGet() || {}).name; let me = S.net.players.indexOf(nm); if (me < 0) me = S.net.host ?? 0;   // our own castle, by name
  hostFromSave(S, code, me);
}
function netMeta() { return { code: NET.code, matchId: NET.matchId, players: NET.players.map(p => p.name), host: NET.me, at: Date.now() }; }
function hostFromSave(S, code, me, peer, note) {   // carry on as host: after a reload (own copy), after the host vanished (the copy he sent us) or from a file
  const age = Math.max(0, Math.round((Date.now() - (S.net.at || Date.now())) / 1000));
  applySave(S); ME = me; G.netWait = false;
  NET.mode = 'host'; NET.me = me; NET.hostIdx = me; NET.code = code; NET.matchId = S.net.matchId; NET.conns = []; NET.ready = new Set(); NET.events = []; NET.seq = 0; NET.bSnapT = 0; NET.lastB = -1; NET.host = null; NET.rejoin = false; NET.bkT = 20;
  NET.players = S.net.players.map((n, i) => ({ name: n, id: i === me ? 'host' : null })); $('#pname').value = S.net.players[me] || $('#pname').value;
  const opened = () => { netSessSave(); if (!G.resumeUntil) netBanner(null); msg(note || 'Spiel ' + code + ' wiederhergestellt – Eure Mitspieler verbinden sich von selbst neu.'); };
  if (peer) { NET.peer = peer; hostAttach(peer, code, opened); opened(); } else hostListen(code, opened);
  bootUI(); ingameLoaded();
  G.lastSpeed = G.speed || G.lastSpeed || 1; G.speed = 0; G.resumeUntil = performance.now() + 60000;   // paused until everybody is back (at most a minute)
  if (NET.players.length > 1) netBanner((note ? note + ' ' : '') + 'Spiel pausiert – warte auf die Mitspieler (Code ' + code + ', Stand von vor ' + age + ' s) …'); else { G.speed = G.lastSpeed; G.resumeUntil = 0; }
}
function probeHost(code) {   // is somebody else running this match now (a player took it over)? then join him instead of fighting for the code
  if (NET.probing || typeof Peer === 'undefined') return; NET.probing = true;
  const p = newPeer(); let done = false; const end = () => { if (done) return; done = true; NET.probing = false; try { p.destroy(); } catch (e) { } };
  setTimeout(end, 8000); p.on('error', end);
  p.on('open', () => { const c = p.connect('kreuzfeste-' + code, { reliable: true }); c.on('open', () => { if (done) return; end(); if (NET.mode === 'host' && NET.code === code) switchToClient(code); }); });
}
function switchToClient(code) {
  msg('Ein Mitspieler führt das Spiel inzwischen weiter – Ihr steigt als Mitspieler wieder ein.');
  try { NET.peer && NET.peer.destroy(); } catch (e) { } NET.peer = null; NET.conns = []; NET.mode = 'client'; NET.rejoin = false; NET.code = code;
  if (G) { G.speed = 0; G.resumeUntil = 0; } netBanner('Verbinde mit dem neuen Host …'); clientConnect(code);
}
// ---- the host sends every player a packed copy of the match once a minute: if the host disappears, a player carries on with it
async function makeBackup() {
  if (NET.bkBusy || NET.mode !== 'host' || !G || !G.teams || G.over) return; NET.bkBusy = true;
  try {
    const S = encodeGame(); S.net = netMeta();
    const packed = await packSave(JSON.stringify(S)), zip = typeof packed !== 'string', data = zip ? new Uint8Array(await packed.arrayBuffer()) : packed;
    const id = (NET.bkId = (NET.bkId || 0) + 1), size = 16384, n = Math.ceil(data.length / size);
    for (const c of NET.conns) if (c.open) c.bkQ = Array.from({ length: n }, (_, i) => ({ t: 'bk', id, i, n, z: zip ? 1 : 0, d: data.slice(i * size, (i + 1) * size) }));
    NET.bkBytes = data.length;
  } catch (e) { reportErr('backup', e); }
  NET.bkBusy = false;
}
function bkTake(d) {   // pieces of the host's copy arrive; when complete it goes where a host's own copy would go
  const B = NET.bkIn && NET.bkIn.id === d.id ? NET.bkIn : (NET.bkIn = { id: d.id, n: d.n, z: d.z, parts: [], got: 0 });
  if (B.parts[d.i] == null) { B.parts[d.i] = d.z ? new Uint8Array(d.d) : d.d; B.got++; }
  if (B.got < B.n) return;
  NET.bkIn = null; NET.bkAt = Date.now();
  const v = B.z ? new Blob(B.parts) : B.parts.join('');
  if (IDB) idbPut('save_net', v).catch(() => { }); else try { localStorage.setItem('wf_save_net', v); } catch (e) { }
}
async function tryTakeover() {   // the host is gone for good: whoever comes first in the line takes the code and runs the match on
  if (NET.tkBusy || NET.mode !== 'client' || typeof Peer === 'undefined') return; NET.tkBusy = true;
  const S = await netLoadSave().catch(() => null);
  if (!S || !S.net || S.net.code !== NET.code || S.net.matchId !== NET.matchId || NET.mode !== 'client' || !NET.rejoin) { NET.tkBusy = false; return; }
  const p = newPeer('kreuzfeste-' + NET.code);
  p.on('open', () => {
    NET.tkBusy = false;
    if (!NET.rejoin || NET.mode !== 'client') { try { p.destroy(); } catch (e) { } return; }
    const old = NET.peer; NET.peer = null; try { old && old.destroy(); } catch (e) { }
    const me = NET.me; hostFromSave(S, NET.code, me, p, 'Der Host ist nicht mehr da – Ihr führt das Spiel jetzt weiter.');
  });
  p.on('error', () => { try { p.destroy(); } catch (e) { } NET.tkBusy = false; });   // code still taken: the old host or another player has it
}
function takeRank() { let r = 0; for (let i = 0; i < NET.me; i++) if (i !== NET.hostIdx) r++; return r; }
setInterval(() => {   // a restored host carries on once all players are back
  if (NET.mode !== 'host' || !G || !G.resumeUntil) return;
  const back = NET.players.every((p, i) => i === NET.me || NET.conns.some(c => c.open && c.peer === p.id));
  if (back || performance.now() > G.resumeUntil) { G.resumeUntil = 0; netBanner(null); setSpeed(G.lastSpeed || 1); msg(back ? 'Alle sind wieder da – weiter geht\'s!' : 'Nicht alle Mitspieler sind zurück – das Spiel läuft weiter. Sie können jederzeit mit dem Code wieder beitreten.', !back); }
}, 1500);
function broadcastLobby() { for (const c of NET.conns) if (c.open) c.send({ t: 'lobby', players: NET.players.map(p => ({ name: p.name })), cfg: CFG, you: NET.players.findIndex(p => p.id === c.peer) }); }
function onHostData(conn, d) { try { onHostData0(conn, d); } catch (e) { reportErr('host message', e); } }
function onHostData0(conn, d) {
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
  if (!d || typeof d !== 'object') return;
  if (d.t === 'hello') {
    conn.z = !!d.z && zOk();
    if (G) {   // the match is running: someone who lost the connection may come back to his castle
      const nm = String(d.name || '').slice(0, 16), idx = NET.players.findIndex((p, i) => i !== NET.me && p.name === nm);   // same name = same castle; a dead old line of that player is dropped
      if (idx >= 0) for (const c of NET.conns.filter(c => c.peer === NET.players[idx].id && c !== conn)) { try { c.close(); } catch (e) { } NET.conns.splice(NET.conns.indexOf(c), 1); }
      if (d.proto > PROTO) netVersionNote(nm);
      if (idx < 0 || d.proto !== PROTO) return conn.send({ t: 'reject', proto: PROTO, why: idx < 0 ? 'Das Spiel läuft bereits. Wer die Verbindung verloren hat, kommt mit demselben Namen wieder hinein (' + NET.players.filter((p, i) => i !== NET.me).map(p => p.name).join(', ') + ').' : 'Andere Spielversion – bitte die Seite neu laden.' });
      NET.players[idx].id = conn.peer; NET.conns = NET.conns.filter(c => c.open); NET.conns.push(conn); if (!conn.fast) conn.fast = mkFast(conn, raw => { const d = typeof raw === 'string' ? JSON.parse(raw) : null; if (d && d.t === 'cmd' && G && !G.netWait) hostCmd(conn, d); });
      conn.send({ t: 'start', proto: PROTO, matchId: NET.matchId, cfg: CFG, Ts: Array.from(G.T).join(''), Hs: Array.from(G.H, v => Math.round(v * 100)).join(','), players: NET.players.map(p => ({ name: p.name })), you: idx, host: NET.me });
      NET.bkT = Math.min(NET.bkT ?? 20, 8);   // the newcomer soon gets a copy of the match
      NET.bSnapT = 0; NET.lastB = -1; msg(nm + ' ist wieder im Spiel.'); return;
    }
    if (d.proto > PROTO) netVersionNote(String(d.name || 'Ein Mitspieler').slice(0, 16));
    if (d.proto !== PROTO) return conn.send({ t: 'reject', proto: PROTO, why: 'Andere Spielversion – Host und Mitspieler brauchen dieselbe Version.' });
    if (NET.players.length >= maxHumans()) return conn.send({ t: 'reject', proto: PROTO, why: 'Das Spiel ist voll.' });
    NET.conns.push(conn); if (!conn.fast) conn.fast = mkFast(conn, raw => { const d = typeof raw === 'string' ? JSON.parse(raw) : null; if (d && d.t === 'cmd' && G && !G.netWait) hostCmd(conn, d); }); NET.players.push({ name: String(d.name || 'Spieler').slice(0, 16), id: conn.peer });
    broadcastLobby(); renderPlist(); click(700);
  } else if (d.t === 'ready' && G && d.matchId === NET.matchId) {
    NET.ready.add(conn.peer);
    if (NET.conns.filter(c => c.open).every(c => NET.ready.has(c.peer))) { G.netWait = false; NET.bSnapT = 0; NET.lastB = -1; msg('Alle Mitspieler sind bereit – die Schlacht beginnt!'); }
  } else if (d.t === 'cmd' && G && !G.netWait) hostCmd(conn, d); else if (d.t === 'pg') { try { conn.send({ t: 'po', a: d.a }); } catch (e) { } }
  else if (d.t === 'po') { conn.rtt = Math.max(0, performance.now() - d.a); conn.rttAt = performance.now(); }
  else if (d.t === 'key') { conn.needKey = true; NET.lastB = -1; }
}
// Commands come over the safe line and, as a second copy, over the fast lane: whichever arrives first counts. Each runs
// once (per player id), and in the order the player gave them – a missing one is waited for at most 300 ms.
function runCmd(team, c) { try { if (c && typeof c.k === 'string') exec(team, c); } catch (e) { console.error('client command', e); } }
function hostCmd(conn, d) {
  const team = NET.players.findIndex(p => p.id === conn.peer), P = NET.players[team]; if (!P) return;
  if (d.cid == null) return runCmd(team, d.c);
  P.seen = P.seen || new Set(); if (P.seen.has(d.cid)) return;
  if (P.seen.size > 600) P.seen = new Set([...P.seen].slice(-300));
  const m = /^(.*)\.(\d+)$/.exec(String(d.cid)); if (!m) { P.seen.add(d.cid); P.ack = d.cid; return runCmd(team, d.c); }
  const sid = m[1], n = +m[2], Q = (P.cq = P.cq || {})[sid] || (P.cq[sid] = { next: n, wait: new Map(), t: 0 });
  if (n < Q.next) { P.seen.add(d.cid); return runCmd(team, d.c); }   // came after we stopped waiting for it: late, but not lost
  if (Q.wait.has(n)) return;
  Q.wait.set(n, d); if (!Q.t) Q.t = performance.now();
  cmdFlush(P, Q, team, false);
}
function cmdFlush(P, Q, team, force) {
  while (Q.wait.size && (Q.wait.has(Q.next) || force)) {
    if (!Q.wait.has(Q.next)) Q.next = Math.min(...Q.wait.keys());   // gave up waiting for a lost one
    const d = Q.wait.get(Q.next); Q.wait.delete(Q.next); Q.next++;
    if (P.seen.has(d.cid)) continue; P.seen.add(d.cid); P.ack = d.cid; runCmd(team, d.c);
  }
  Q.t = Q.wait.size ? performance.now() : 0;
}
function cmdTick() { const now = performance.now(); NET.players.forEach((P, team) => { for (const sid in P.cq || {}) { const Q = P.cq[sid]; if (Q.wait.size && now - Q.t > 300) cmdFlush(P, Q, team, true); } }); }
function joinGame() {
  if (typeof Peer === 'undefined') return netStatus('Mehrspieler-Bibliothek konnte nicht geladen werden (Internet nötig).');
  const code = ($('#jcode').value || '').trim().toUpperCase(); if (code.length !== 5) return netStatus('Bitte den 5-stelligen Code eingeben.');
  NET.mode = 'client'; NET.code = code; NET.rejoin = false; netStatus('Verbinde …'); syncLobbyUI();
  for (const st of kfStores()) try { st.setItem('kf_name', $('#pname').value); } catch (e) { }
  clientConnect(code);
}
// ICE: public STUN for the direct line; a relay (TURN) from Cloudflare when the networks block a direct line.
// The short-lived relay credentials come from our own small Cloudflare Worker – no secret is stored in the game.
const TURN_URL = 'https://kreuzfeste-turn.niklas-068.workers.dev/';
let TURN_LIVE = null, TURN_AT = 0;
function fetchTurn() {
  if (typeof fetch !== 'function' || typeof location === 'undefined' || !/^https?:/.test(location.protocol)) return Promise.resolve(null);
  return fetch(TURN_URL, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d && Array.isArray(d.iceServers)) { TURN_LIVE = d.iceServers; TURN_AT = Date.now(); } return TURN_LIVE; }).catch(() => null);
}
if (typeof window !== 'undefined' && window.addEventListener) { window.addEventListener('load', () => fetchTurn()); setInterval(() => { if (Date.now() - TURN_AT > 4 * 3600e3) fetchTurn(); }, 600e3); }   // credentials live 6 h
function iceServers() {
  const L = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' }];
  if (TURN_LIVE) L.push(...TURN_LIVE.filter(s => /turn/.test(JSON.stringify(s.urls))));
  try { const o = JSON.parse(localStorage.getItem('kf_turn') || 'null'); if (o && o.urls) L.push(o); } catch (e) { }
  return L;
}
function newPeer(id) { const o = { config: { iceServers: iceServers() } }; return id ? new Peer(id, o) : new Peer(o); }
function clientConnect(code) {
  if (NET.peer) { try { NET.peer.destroy(); } catch (e) { } }
  const p = NET.peer = newPeer();
  p.on('error', e => { if (NET.peer !== p || NET.rejoin) return; netStatus('Fehler: ' + e.type + (e.type === 'peer-unavailable' ? ' – Code stimmt nicht oder der Host ist offline.' : '')); });
  p.on('open', () => {
    const c = p.connect('kreuzfeste-' + code, { reliable: true }); NET.host = c;
    if (!NET.rejoin) { netStatus('Verbinde mit dem Host …'); setTimeout(() => { if (NET.host === c && !c.open && !NET.rejoin && NET.mode === 'client') netStatus('Keine Verbindung zum Host möglich. Meist blockiert eines der beiden Netzwerke die Direktverbindung (Handy-Hotspot, Firmen-, Schul- oder Uni-WLAN, manche Router). Versucht ein anderes Netz – oder der andere hostet. Code richtig? Beide auf derselben Version (Strg+F5)?'); }, 15000); }
    c.on('open', () => { if (NET.fast) try { NET.fast.close(); } catch (e) { } NET.fast = mkFast(c, onFastData); c.send({ t: 'hello', proto: PROTO, name: $('#pname').value || 'Spieler', z: zOk() ? 1 : 0 }); NET.lastRx = performance.now(); netSessSave(); if (!NET.rejoin) netStatus('Verbunden. Warte, bis der Host startet …'); });
    c.on('data', onClientData);
    c.on('error', e => reportErr('connection', e));
    c.on('close', () => { if (NET.host !== c) return; if (G && G.teams && !G.over) startRejoin(); else { msg('Verbindung zum Host getrennt.', 1); netStatus('Verbindung getrennt.'); } });
  });
}
function startRejoin() {   // lost the host in a running match: keep knocking until the game is back – if he stays away, a player takes over
  if (NET.rejoin || NET.mode !== 'client') return; NET.rejoin = true; NET.rejoinN = 0; NET.lostAt = performance.now();
  msg('Verbindung zum Host verloren – verbinde neu …', 1);
  const step = () => {
    if (!NET.rejoin || NET.mode !== 'client') return; NET.rejoinN++;
    const wait = 20000 + 12000 * takeRank(), left = Math.ceil((NET.lostAt + wait - performance.now()) / 1000);
    netBanner('Verbindung zum Host verloren – verbinde neu … (Versuch ' + NET.rejoinN + ' · Spiel-Code ' + NET.code + ')' + (NET.bkAt ? (left > 0 ? ' · Kommt er nicht zurück, übernehmt Ihr oder ein Mitspieler in ' + left + ' s' : ' · Übernahme läuft …') : ''));
    clientConnect(NET.code); if (left <= 0) tryTakeover(); setTimeout(step, 6000);
  };
  step();
}
function netUndelta(d) {   // rebuild the full picture from the last one and the changes; false = the chain broke, ask for a complete one
  if (d.k) { NET.cB = {}; for (const k in NLIST) if (d[k]) { const m = new Map(), ii = NLIST[k][0]; for (const r of d[k]) m.set(r[ii], r); NET.cB[k] = m; } NET.cTm = JSON.parse(JSON.stringify(d.tm || [])); return true; }
  if (!d.dl) return true;
  if (!NET.cB) return false;
  for (const k in d.dl) {
    const { c, x, m: mv } = d.dl[k], [ii, pi] = NLIST[k], m = NET.cB[k] || (NET.cB[k] = new Map());
    for (const id of x || []) m.delete(id);
    for (const r of c || []) m.set(r[ii], r);
    if (mv) for (let j = 0; j + 2 < mv.length; j += 3) { const o = m.get(mv[j]); if (!o) return false; const n = o.slice(); n[pi] += mv[j + 1]; n[pi + 1] += mv[j + 2]; m.set(mv[j], n); }
    d[k] = Array.from(m.values());
  }
  for (const [i, ch] of d.tmd || []) NET.cTm[i] = Object.assign(NET.cTm[i] || {}, ch);
  d.tm = JSON.parse(JSON.stringify(NET.cTm)); delete d.dl; delete d.tmd;
  return true;
}
function netVersionNote(who) {   // a player came with a newer game: the host should reload (his match continues from the copy)
  const t = who + ' hat eine neuere Spielversion – bitte diese Seite neu laden' + (G && G.teams ? ' (das Spiel geht danach weiter).' : '.');
  if (G && G.teams) netBanner(t, true); else { netStatus(t); $('#netStatus').insertAdjacentHTML('beforeend', ' <button class="btn" onclick="kfReload()">Neu laden</button>'); }
}
window.kfReload = () => { netSaveNow(); setTimeout(() => { try { const u = new URL(location.href); u.searchParams.set('r', Date.now().toString(36)); location.replace(u.toString()); } catch (e) { location.reload(); } }, 300); };
setInterval(() => { if (NET.mode === 'client' && NET.host && NET.host.open && !NET.rejoin) try { NET.host.send({ t: 'pg', a: performance.now() }); } catch (e) { } }, 2000);
function netQuality() {   // the dot next to the game code: green fine, yellow slow, red bad or cut
  if (NET.mode === 'single' || !G || !G.teams) return null;
  const now = performance.now(), lvl = ms => ms == null ? 2 : ms < 160 ? 0 : ms < 400 ? 1 : 2;
  if (NET.mode === 'client') {
    if (NET.rejoin) return { l: 2, t: 'getrennt', tip: 'Verbindung zum Host unterbrochen – es wird neu verbunden.' };
    const age = now - (NET.lastRx || now);
    if (age > 2500) return { l: 2, t: 'stockt', tip: 'Seit ' + (age / 1000).toFixed(0) + ' s keine Daten vom Host.' };
    const ms = NET.rttAt && now - NET.rttAt < 8000 ? Math.round(NET.rtt) : null;
    return { l: lvl(ms), t: ms == null ? '…' : ms + ' ms', tip: 'Verbindung zum Host: ' + (ms == null ? 'wird gemessen' : ms + ' ms Antwortzeit') + (NET.bkAt ? ' · Sicherungskopie von vor ' + Math.round((Date.now() - NET.bkAt) / 1000) + ' s' : '') };
  }
  const rows = NET.players.map((p, i) => { if (i === NET.me) return null; const c = NET.conns.find(c => c.open && c.peer === p.id); if (!c) return { n: p.name, l: 2, t: 'weg' }; const ms = c.rttAt && now - c.rttAt < 8000 ? Math.round(c.rtt) : null; return { n: p.name, l: lvl(ms) - (ms == null ? 1 : 0), t: ms == null ? '…' : ms + ' ms' }; }).filter(Boolean);
  if (!rows.length) return null;
  const worst = rows.reduce((a, r) => r.l > a.l ? r : a, rows[0]);
  return { l: worst.l, t: rows.length === 1 ? worst.t : worst.l ? worst.n + ' ' + worst.t : 'alle gut', tip: rows.map(r => r.n + ': ' + r.t).join(' · ') };
}
setInterval(() => {
  const el = $('#netQ'); if (!el) return; const q = netQuality();
  el.style.display = q ? '' : 'none'; if (!q) return;
  el.innerHTML = '<i style="background:' + ['#4fc24a', '#e8c23a', '#e0402e'][q.l] + '"></i>' + escH(q.t); el.dataset.tip = q.tip;
}, 1000);
setInterval(() => netCareTick(), 2000);
function netCareTick() {   // a player without a line: after 20 s his soldiers defend the castle on their own until he is back
  if (NET.mode !== 'host' || !G || !G.teams || G.over) return;
  NET.players.forEach((p, i) => {
    if (i === NET.me) return; const tm = G.teams[i]; if (!tm || !tm.alive || !tm.human) return;
    if (NET.conns.some(c => c.open && c.peer === p.id)) { p.goneAt = 0; if (tm.away) { tm.away = false; msg(p.name + ' führt seine Burg wieder selbst.'); } return; }
    p.goneAt = p.goneAt || performance.now(); if (performance.now() - p.goneAt < 20000) return;
    if (!tm.away) { tm.away = true; msg(p.name + ' ist nicht da – seine Truppen verteidigen die Burg selbstständig, bis er zurückkommt.'); }
    standIn(tm);
  });
}
function standIn(tm) {
  if (!tm.keep) return; const kc = bCenter(tm.keep), intr = G.units.filter(v => hostile(v.team, tm.id) && !v.dead && !v.under && dist(v.x, v.y, kc.x, kc.y) < 26); if (!intr.length) return;
  for (const g of G.units) if (g.team === tm.id && !g.dead && g.st === 'idle' && !g.target && g.type !== 'peasant' && g.type !== 'lord' && !U[g.type].crew && dist(g.x, g.y, kc.x, kc.y) < 22) { let best = null, bd = 16; for (const v of intr) { const dv = dist(g.x, g.y, v.x, v.y); if (dv < bd) { bd = dv; best = v; } } if (best && canHit(g, best)) g.target = best; }
}
setInterval(() => {   // no news from the host for a while: the line is dead even if nobody said so
  if (NET.mode === 'client' && G && G.teams && !G.over && !NET.rejoin && NET.lastRx && performance.now() - NET.lastRx > 10000) startRejoin();
}, 2000);
// ---- fast lane: a second, unordered channel without resends on the same connection. It carries only positions,
// so a lost or delayed packet on the safe line no longer freezes the armies until it is resent.
// ---- packed pictures: the browser's built-in deflate makes the pictures 3–4× smaller (a big battle: ~480 → ~140 KB/s per
// player). Purely the transport – what arrives is exactly the same text as before. Used only when both sides can.
const zOk = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function' && typeof Response === 'function' && typeof Blob === 'function';
async function zpack(str) { return new Uint8Array(await new Response(new Blob([str]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); }
async function zunpack(buf) { return await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'))).text(); }
const isBin = d => d && typeof d === 'object' && (d instanceof ArrayBuffer || ArrayBuffer.isView(d) || (typeof Blob === 'function' && d instanceof Blob));
function zsend(c, msg, pst) {   // packed, strictly in order per player (the delta pictures build on each other)
  c.zPend = (c.zPend || 0) + 1;
  c.zq = (c.zq || Promise.resolve()).then(() => zpack(msg)).then(b => { if (c.open) { c.send(b); if (pst) { pst.b += b.length; pst.last = b.length; pst.raw = (pst.raw || 0) + msg.length; pst.packed = (pst.packed || 0) + b.length; } } }, () => { if (c.open) c.send(msg); }).finally(() => { c.zPend--; });
}
function mkFast(c, onMsg) {
  try {
    const pc = c && c.peerConnection; if (!pc || !pc.createDataChannel) return null;
    const ch = pc.createDataChannel('kf-fast', { negotiated: true, id: 101, ordered: false, maxRetransmits: 0 });
    ch.binaryType = 'arraybuffer';
    if (onMsg) ch.onmessage = e => { try { onMsg(e.data); } catch (er) { reportErr('fast', er); } };
    ch.onerror = () => { }; return ch;
  } catch (e) { return null; }
}
function fastPack(s) {   // positions of everything that moved in the last few pictures, the same message for every player
  const q = s.seq, u = [], o = [], a = [];
  for (const x of G.units) { const X = Math.round(x.x * 100), Y = Math.round(x.y * 100), Z = Math.round(x.z * 100); if (X !== x.fX || Y !== x.fY || Z !== x.fZ) { x.fX = X; x.fY = Y; x.fZ = Z; x.fQ = q; } if (q - (x.fQ ?? -9) <= 4) u.push(x.id, X, Y, Z, x.face < 0 ? -1 : 1); }
  for (const x of G.oxen || []) { const X = Math.round(x.x * 100), Y = Math.round(x.y * 100); if (X !== x.fX || Y !== x.fY) { x.fX = X; x.fY = Y; x.fQ = q; } if (q - (x.fQ ?? -9) <= 4) o.push(x.id, X, Y, x.face); }
  for (const x of G.animals || []) { const X = Math.round(x.x * 100), Y = Math.round(x.y * 100); if (X !== x.fX || Y !== x.fY) { x.fX = X; x.fY = Y; x.fQ = q; } if (q - (x.fQ ?? -9) <= 4) a.push(x.id, X, Y, x.face); }
  return JSON.stringify({ q, rt: s.rt, m: NET.matchId, u, o, a });
}
function onFastData(raw) {
  if (isBin(raw)) { zunpack(raw).then(t => { try { onFastData(t); } catch (e) { reportErr('fast', e); } }, () => { }); return; }   // unordered lane: each packet unpacks on its own
  if (NET.mode !== 'client' || !G || !G.gotFull || typeof raw !== 'string') return;
  const d = JSON.parse(raw); if (!d || (d.m && NET.matchId && d.m !== NET.matchId)) return;
  const now = performance.now(); PERF.cl.fast++; PERF.cl.fastAt = now;
  if (d.q > (NET.clkQ ?? -1)) { NET.clkQ = d.q; netClock(d.rt, now); PERF.cl.fastFirst++; }
  const rt = d.rt, u = d.u || [], o = d.o || [], a = d.a || [];
  for (let i = 0; i + 4 < u.length; i += 5) { const x = G.umap.get(u[i]); if (x) histPush(x, rt, u[i + 1] / 100, u[i + 2] / 100, u[i + 3] / 100, u[i + 4]); }
  if (o.length && G.oxen) { const m = new Map(G.oxen.map(x => [x.id, x])); for (let i = 0; i + 3 < o.length; i += 4) { const x = m.get(o[i]); if (x) histPush(x, rt, o[i + 1] / 100, o[i + 2] / 100, 0, o[i + 3]); } }
  if (a.length && G.animals) { const m = new Map(G.animals.map(x => [x.id, x])); for (let i = 0; i + 3 < a.length; i += 4) { const x = m.get(a[i]); if (x) histPush(x, rt, a[i + 1] / 100, a[i + 2] / 100, 0, a[i + 3]); } }
}
function netClock(rt, now) {   // the host's clock, how late pictures come, and how far behind we play so that the next one is (nearly) always there
  if (rt == null) return;
  const smp = rt - now;
  if (NETI.off == null) NETI.off = smp;
  else { NETI.off = smp > NETI.off ? smp : NETI.off + (smp - NETI.off) * .01; }
  const late = Math.max(0, NETI.off - smp); pushR(NETI.late, late, 200);
  NETI.jit += (late - NETI.jit) * .05;
  const want = clamp(SNAP_IV * 1000 + 30 + pct(NETI.late, .95), SNAP_IV * 1000 + 30, 600);   // one picture interval, a small margin, and how late pictures come
  NETI.delay = want > NETI.delay ? NETI.delay + (want - NETI.delay) * .5 : NETI.delay + (want - NETI.delay) * .02;   // grow fast, shrink slowly
}
function onClientData(d) {
  if (isBin(d)) {   // a packed picture: counted on arrival, unpacked strictly in order
    const now = performance.now(), sz = d.byteLength || d.size || 0;
    NET.lastRx = now; PERF.cl.bytes += sz; if (now - PERF.cl.t0 > 1000) { PERF.cl.bps = (PERF.cl.bytes - PERF.cl.b0) / ((now - PERF.cl.t0) / 1000); PERF.cl.b0 = PERF.cl.bytes; PERF.cl.t0 = now; }
    if (PERF.cl.last) pushR(PERF.cl.iv, now - PERF.cl.last); PERF.cl.last = now; pushR(PERF.cl.sz, sz); PERF.cl.zN = (PERF.cl.zN || 0) + 1;
    NET.zq = (NET.zq || Promise.resolve()).then(() => zunpack(d)).then(t => { const t0 = performance.now(); try { onClientData0(t); } catch (e) { reportErr('client message', e); } pushR(PERF.cl.ap, performance.now() - t0); }, e => reportErr('unpack', e));
    return;
  }
  const now = performance.now(), sz = typeof d === 'string' ? d.length : (d && d.byteLength) || 0, snap = typeof d === 'string' && d.charCodeAt(0) === 123 && d.startsWith('{"ev"');
  NET.lastRx = now; PERF.cl.bytes += sz; if (now - PERF.cl.t0 > 1000) { PERF.cl.bps = (PERF.cl.bytes - PERF.cl.b0) / ((now - PERF.cl.t0) / 1000); PERF.cl.b0 = PERF.cl.bytes; PERF.cl.t0 = now; }
  if (snap) { if (PERF.cl.last) pushR(PERF.cl.iv, now - PERF.cl.last); PERF.cl.last = now; pushR(PERF.cl.sz, sz); }
  const t0 = performance.now(); try { onClientData0(d); } catch (e) { reportErr('client message', e); }
  if (snap) pushR(PERF.cl.ap, performance.now() - t0);
}
// ---- live measurements for the settings panel, the overlay and the copyable report
const PERF = { fr: [], up: [], ups: [], net: [], rn: [], cl: { iv: [], sz: [], ap: [], last: 0, bytes: 0, bps: 0, b0: 0, t0: 0, fast: 0, fastFirst: 0, f0: 0, ff0: 0, fps: 0, fwin: 0, fastAt: 0, ft: 0 }, hp: null, sent: 0 };
function pushR(a, v, n = 200) { a.push(v); if (a.length > n) a.shift(); }
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const pct = (a, p) => { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * p))]; };
function perfFrame(ts, up, n, net, rn) {
  if (PERF.lt) pushR(PERF.fr, ts - PERF.lt); PERF.lt = ts;
  pushR(PERF.up, up); pushR(PERF.ups, n); pushR(PERF.net, net); pushR(PERF.rn, rn);
}
function perfSnap() {   // one compact picture of how things run right now
  const fps = PERF.fr.length ? 1000 / avg(PERF.fr) : 0, slow = PERF.fr.filter(v => v > 50).length;
  const o = { ver: GAME_VER, mode: NET.mode, dpr: +DPR.toFixed(2), engine: GFX.engine === 'webgl' ? (GLR.ok ? 'webgl' : 'webgl-failed') : 'canvas', glCalls: GLR.ok ? GLR.stats.calls : undefined, dynres: GFX.auto ? DYNR.s : null, gfx: GFX.preset, screen: (typeof W !== 'undefined' ? W + '×' + H : ''), fps: Math.round(fps), frameP95: Math.round(pct(PERF.fr, .95)), slowFrames: slow, simMs: +avg(PERF.up).toFixed(2), netMs: +avg(PERF.net).toFixed(2), drawMs: +avg(PERF.rn).toFixed(2),
    units: G && G.units ? G.units.length : 0, buildings: G && G.buildings ? G.buildings.length : 0, dogs: G && G.units ? G.units.filter(u => U[u.type] && U[u.type].dog).length : 0 };
  if (NET.mode === 'client') { const iv = PERF.cl.iv; o.client = { ping: Math.round(NET.rtt || 0), pics: iv.length ? +(1000 / avg(iv)).toFixed(1) : 0, gapAvg: Math.round(avg(iv)), gapP95: Math.round(pct(iv, .95)), gapMax: Math.round(iv.length ? Math.max(...iv) : 0), jitter: Math.round(NETI.jit || 0), delay: Math.round(NETI.delay || 0), late95: Math.round(pct(NETI.late, .95)), fast: NET.fast && NET.fast.readyState === 'open' ? (performance.now() - (PERF.cl.fastAt || 0) < 3000 ? 'aktiv' : 'offen, still') : 'aus', fastPs: PERF.cl.fps, fastWin: PERF.cl.fwin, kbs: +(PERF.cl.bps / 1024).toFixed(1), picKB: +(avg(PERF.cl.sz) / 1024).toFixed(1), applyMs: +avg(PERF.cl.ap).toFixed(2), lastRx: Math.round(performance.now() - (NET.lastRx || 0)) }; if (PERF.hp) o.host = PERF.hp; }
  if (NET.mode === 'host') o.players = NET.conns.filter(c => c.open).map(c => { const P = NET.players.find(p => p.id === c.peer) || {}, st = c.pst || {}; let buf = 0; try { const dc = c.dataChannel || c._dc; buf = dc ? dc.bufferedAmount : 0; } catch (e) { } return { name: P.name || '?', fast: c.fast && c.fast.readyState === 'open' ? 'aktiv' : 'aus', packed: c.z && st.packed ? +(st.raw / st.packed).toFixed(1) + '×' : 'aus', ping: Math.round(c.rtt || 0), kbs: +((st.bps || 0) / 1024).toFixed(1), picKB: +(((st.last || 0)) / 1024).toFixed(1), skipped: st.skip || 0, queueKB: Math.round(buf / 1024) }; });
  return o;
}
function perfTick() {   // host: bytes per player and second
  const now = performance.now();
  if (NET.mode === 'client') { const C = PERF.cl; if (now - C.ft >= 2000) { const dt = (now - (C.ft || now)) / 1000 || 1; C.fps = +((C.fast - C.f0) / dt).toFixed(1); C.fwin = C.fast - C.f0 ? Math.round((C.fastFirst - C.ff0) / (C.fast - C.f0) * 100) : 0; C.f0 = C.fast; C.ff0 = C.fastFirst; C.ft = now; } return; }
  if (NET.mode !== 'host') return;
  for (const c of NET.conns) { const st = c.pst || (c.pst = { b: 0, b0: 0, t0: now, bps: 0, skip: 0, last: 0 }); if (now - st.t0 >= 1000) { st.bps = (st.b - st.b0) / ((now - st.t0) / 1000); st.b0 = st.b; st.t0 = now; } }
}
const GAME_VER = (() => { try { const s = [...document.scripts].find(x => /game\.js/.test(x.src)); return (s && (s.src.match(/v=(\d+)/) || [])[1]) || 'dev'; } catch (e) { return 'dev'; } })();
function onClientData0(d) {
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
  if (!d || typeof d !== 'object') return;
  if (d.t === 'reject') {
    const newer = d.proto > PROTO, why = d.proto && d.proto !== PROTO ? (newer ? 'Der Host hat eine neuere Spielversion – bitte diese Seite neu laden.' : 'Der Host hat eine ältere Spielversion – er muss seine Seite neu laden (Ihr seid schon aktuell).') : d.why;
    netStatus(why); if (newer) $('#netStatus').insertAdjacentHTML('beforeend', ' <button class="btn" onclick="kfReload()">Neu laden</button>');
    if (NET.rejoin || (G && G.teams)) { NET.rejoin = false; netBanner(why, newer); } return;
  }
  if (d.t === 'bk') return bkTake(d);
  if (d.t === 'pg') { try { NET.host && NET.host.send({ t: 'po', a: d.a }); } catch (e) { } return; }
  if (d.t === 'po') { NET.rtt = Math.max(0, performance.now() - d.a); NET.rttAt = performance.now(); return; }
  if (d.t === 'lobby') { NET.players = d.players; NET.me = d.you; Object.assign(CFG, d.cfg); if (isCustom()) setMapSize(CFG.custom.n); syncLobbyUI(); renderPlist(); return; }
  if (d.t === 'start') { if (d.proto !== PROTO) { netStatus('Der Host nutzt eine andere Spielversion – bitte dieselbe Version verwenden.'); return; } NET.matchId = d.matchId; NET.lastSeq = -1; NET.pend = []; NET.cB = null; NET.me = d.you; NET.hostIdx = d.host ?? 0; if (d.players) NET.players = d.players; if (NET.rejoin) msg('Wieder verbunden!'); NET.rejoin = false; netBanner(null); netSessSave(); startClient(d); return; }
  if (d.t === 's' || d.k || d.dl) {
    if (d.mid && NET.matchId && d.mid !== NET.matchId) return;            // snapshot of an older match
    if (d.hp) PERF.hp = d.hp;
    if (d.ack != null && NET.outQ) { const i = NET.outQ.findIndex(e => e.cid === d.ack); if (i >= 0) NET.outQ.splice(0, i + 1); }
    if (!netUndelta(d)) { if (performance.now() - (NET.keyAskT || 0) > 1000) { NET.keyAskT = performance.now(); try { NET.host.send({ t: 'key' }); } catch (e) { } } return; }
    if (!G || !G.umap || !G.ready) { NET.pend = NET.pend || []; NET.pend.push(d); if (NET.pend.length > 60) NET.pend.splice(0, NET.pend.length - 60); return; }
    takeSnapshot(d);
  }
}
const PK = ['arrow', 'stone', 'fire', 'oil', 'cow'];
const NLIST = { u: [0, 3], an: [0, 1], ox: [0, 3], je: [0, 2], b: [0, -1], tr: [2, -1] };   // lists sent as changes: [index of the id, index of x (y follows) or −1]
const nsame = (a, b) => a === b || (typeof a === 'object' && a !== null && b !== null && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
function deltaList(base, key, rows) {   // rows that changed since this player's last picture; a row that only moved shrinks to id, dx, dy in one flat list
  const [ii, pi] = NLIST[key], seen = new Set(), c = [], m = [];
  for (const r of rows) {
    const id = r[ii], o = base.get(id); seen.add(id); base.set(id, r);
    if (!o || o.length !== r.length) { c.push(r); continue; }
    let pos = false, other = false;
    for (let k = 0; k < r.length; k++) if (!nsame(o[k], r[k])) { if (pi >= 0 && (k === pi || k === pi + 1)) pos = true; else { other = true; break; } }
    if (other) c.push(r); else if (pos) m.push(id, r[pi] - o[pi], r[pi + 1] - o[pi + 1]);
  }
  const x = []; for (const id of base.keys()) if (!seen.has(id)) x.push(id);
  for (const id of x) base.delete(id);
  const out = { c }; if (m.length) out.m = m; if (x.length) out.x = x; return out;
}
function deltaTm(base, tm) { const out = []; (tm || []).forEach((t, i) => { if (!t) return; const b = base[i] || (base[i] = {}), ch = {}; let any = false; for (const k in t) { const v = JSON.stringify(t[k]); if (b[k] !== v) { b[k] = v; ch[k] = t[k]; any = true; } } if (any) out.push([i, ch]); }); return out; }
function snapFor(c, s) {   // the first picture complete, afterwards only the changes since the last one this player received
  if (!c.dB || c.needKey) {
    c.dB = {}; c.dTm = []; c.needKey = false;
    for (const k in NLIST) if (s[k]) deltaList(c.dB[k] = new Map(), k, s[k]);
    deltaTm(c.dTm, s.tm);
    return JSON.stringify(Object.assign({ k: 1 }, s)).slice(1);
  }
  const d = {}; for (const k in s) if (!NLIST[k] && k !== 'tm') d[k] = s[k];
  d.dl = {}; for (const k in NLIST) if (s[k]) d.dl[k] = deltaList(c.dB[k] || (c.dB[k] = new Map()), k, s[k]);
  d.tmd = deltaTm(c.dTm, s.tm);
  return JSON.stringify(d).slice(1);
}
const PROTO = 20;
function takeSnapshot(d) {
  if (d.seq != null && d.seq <= (NET.lastSeq ?? -1)) return;               // stale or duplicate
  if (!G.gotFull && !(d.b && d.tr)) return;                                // wait for the first complete snapshot
  NET.lastSeq = d.seq ?? NET.lastSeq;
  for (const e of d.ev || []) safeRun('event', () => netEv(e));   // events first: a sound, a note or the end of the match must never get lost
  try { applySnapshot(d); if (d.b && d.tr) G.gotFull = true; } catch (e) { reportErr('snapshot', e); }
}
function encodeSnap(full, trees = full) {
  const s = { t: 's', time: G.t, rt: Math.round(performance.now()), sp: G.speed, seq: (NET.seq = (NET.seq || 0) + 1), mid: NET.matchId, wait: G.netWait ? 1 : 0 };
  s.u = G.units.map(u => [u.id, UTYPES.indexOf(u.type), u.team, Math.round(u.x * 100), Math.round(u.y * 100), Math.round(u.z * 100), Math.ceil(u.hp), (u.up ? 1 : 0) | (u.moving ? 2 : 0) | (u.working ? 4 : 0) | (u.sick > 0 ? 8 : 0) | (u.face < 0 ? 16 : 0), u.L, u.carry ? RES.indexOf(u.carry) : -1, Math.round(Math.max(0, u.atkT) * 100), u.maxhp, u.ammo === 'stone' ? 0 : Object.keys(AMMO).indexOf(u.ammo), ['aggr', 'def', 'hold'].indexOf(u.stance || 'def'), u.shots ?? 20, u.crew ?? -1, u.under ? 1 : 0, u.oct ?? -1]);
  if (full) {
    s.b = G.buildings.map(b => [b.id, BTYPES.indexOf(b.type), b.team, b.x, b.y, Math.ceil(b.hp), Math.round(b.built * 100) / 100, b.burn > 0 ? 1 : 0, b.nWorkers ?? b.workers.length, b.warn || '', b.product || '', b.prog || 0, b.eng || '', b.need || 0, Math.round((b.grow || 0) * 100) / 100, (b.lock ? 1 : 0) | (b.up ? 2 : 0) | (b.open ? 4 : 0) | (b.rot ? 8 : 0), b.pile || 0, b.pileR === 'iron' ? 1 : 0, b.on || 0, b.showS >= 0 ? Math.round(b.showS * 100) / 100 : -1, b.showV || 0, b.dogs ?? -1]);
  }
  if (trees) s.tr = G.trees.map(t => t.grow != null && t.grow < 1 ? [t.x, t.y, t.id, Math.round(t.grow * 20) / 20] : [t.x, t.y, t.id]);
  s.l = G.ladders.map(l => [l.x, l.y, l.wx, l.wy, l.team]);
  s.ox = (G.oxen || []).map(o => [o.id, o.team, o.tether, Math.round(o.x * 100), Math.round(o.y * 100), o.load, o.r === 'iron' ? 1 : 0, o.face, o.moving ? 1 : 0]);
  s.an = (G.animals || []).map(a => [a.id, Math.round(a.x * 100), Math.round(a.y * 100), ['graze', 'walk', 'flee', 'dead'].indexOf(a.st), a.face, Math.round(a.rot ?? 150)]);
  s.tn = G.tunnels.map(t => [t.id, t.x, t.y, ['open', 'down', 'under', 'arrive', 'collapse', 'closed'].indexOf(t.ph), +t.t.toFixed(2), +t.d.toFixed(3), t.team, t.uid, t.pts && t.ph !== 'closed' ? t.pts.map(q => [+q[0].toFixed(2), +q[1].toFixed(2)]) : 0]);
  s.p = G.proj.filter(p => p.t >= 0).map(p => [PK.indexOf(p.kind), +p.sx.toFixed(2), +p.sy.toFixed(2), +p.sz.toFixed(2), +p.tx.toFixed(2), +p.ty.toFixed(2), +p.tz.toFixed(2), +p.t.toFixed(3), +p.dur.toFixed(3)]);
  s.f = G.fires.map(f => [+f.x.toFixed(2), +f.y.toFixed(2), f.r, +(f.life - f.t).toFixed(2)]);
  s.c = G.clouds.map(c => [+c.x.toFixed(2), +c.y.toFixed(2), c.r, +(c.life - c.t).toFixed(2)]);
  s.rq = (G.reqs || []).map(q => [q.id, q.from, q.to, q.r, q.n, q.kind || 0]);
  s.zc = (G.drunks || []).map(z => [z.id, z.team, Math.round(z.x * 100), Math.round(z.y * 100), z.face, z.moving ? 1 : 0]);
  s.je = (G.jesters || []).map(j => [j.id, j.team, Math.round(j.x * 100), Math.round(j.y * 100), j.face, j.st === 'trick' ? 1 : 0, j.moving ? 1 : 0]);
  s.pa = (G.pacts || []).map(p => [p.a, p.b, Math.round(p.until)]);
  s.tm = G.teams.map(t => t && { stats: t.stats, charge: t.charge, res: t.res, pop: t.pop, ration: t.ration, tax: t.tax, month: t.month, monthT: t.monthT, alive: t.alive, per: t.per, flags: t.human ? t.flags : null, rass: t.human ? t.rass : null, peas: peasants(t.id).length, idle: peasants(t.id).filter(p => !p.job).length, housing: housing(t.id), lordId: t.lord && t.lord.id, keepId: t.keep && t.keep.id, campfire: t.campfire, fx: t.human ? popEffects(t.id) : null, name: t.name, alliance: t.alliance, human: t.human, slot: t.slot, ai: t.ai, color: t.color, lk: t.lk, ff: t.human ? ffOf(t.id) : 0, aiWaveT: t.aiS ? t.aiS.waveT : null, aiWave: t.aiS ? t.aiS.wave : null });
  return s;
}
function netBusy(c) {   // bytes still waiting in this player's line
  try { const dc = c.dataChannel || c._dc; return (dc && dc.bufferedAmount > 512 * 1024) || (c.bufferSize || 0) > 40 || (c._buffer && c._buffer.length > 40); } catch (e) { return false; }
}
function hostNetTick(dt) {
  if (NET.mode !== 'host' || !NET.conns.length) { NET.events.length = 0; return; }
  cmdTick();
  NET.snapT -= dt; NET.bSnapT -= dt; NET.trT = (NET.trT || 0) - dt;
  if (NET.snapT > 0) return;
  NET.snapT = NET.snapT < -SNAP_IV ? SNAP_IV : NET.snapT + SNAP_IV;   // an even beat: a late frame is made up by the next picture, not lost
  const all = NET.lastB === -1, full = NET.bSnapT <= 0 || G.bver !== NET.lastB, trees = all || G.tver !== NET.lastT || NET.trT <= 0;
  if (full) { NET.bSnapT = 1; NET.lastB = G.bver; }
  if (trees) { NET.trT = 6; NET.lastT = G.tver; }
  const s = encodeSnap(all || full, all || trees), evs = NET.events.splice(0);
  let fastMsg = null; const fastAny = NET.conns.some(c => c.open && c.fast && c.fast.readyState === 'open');
  if (fastAny) { try { fastMsg = fastPack(s); } catch (e) { reportErr('fast pack', e); } }
  let fastZ = null; if (fastMsg && NET.conns.some(c => c.z && c.open && c.fast && c.fast.readyState === 'open')) fastZ = zpack(fastMsg).catch(() => null);   // packed once for everyone
  NET.bkT = (NET.bkT ?? 20) - SNAP_IV; if (NET.bkT <= 0) { NET.bkT = 60; makeBackup(); }
  NET.pgT = (NET.pgT || 0) - SNAP_IV; const ping = NET.pgT <= 0; if (ping) NET.pgT = 2;
  perfTick(); const hpTxt = ping ? ',"hp":' + JSON.stringify({ fps: Math.round(PERF.fr.length ? 1000 / avg(PERF.fr) : 0), sim: +avg(PERF.up).toFixed(1), net: +avg(PERF.net).toFixed(1), slow: PERF.fr.filter(v => v > 50).length }) : '';
  for (const c of NET.conns) {
    if (!c.open) continue;
    const team = NET.players.findIndex(p => p.id === c.peer);
    c.pendEv = (c.pendEv || []).concat(evs.filter(e => e.to == null || e.to === team)); if (c.pendEv.length > 500) c.pendEv.splice(0, c.pendEv.length - 500);
    if (fastMsg && c.fast && c.fast.readyState === 'open' && c.fast.bufferedAmount < 256 * 1024) try {
      const fs = c.pst || (c.pst = { b: 0, b0: 0, t0: performance.now(), bps: 0, skip: 0, last: 0 }), ch = c.fast;
      if (c.z && fastZ) fastZ.then(b => { if (ch.readyState === 'open') { try { ch.send(b || fastMsg); fs.fb = (fs.fb || 0) + (b ? b.length : fastMsg.length); } catch (e) { } } });
      else { ch.send(fastMsg); fs.fb = (fs.fb || 0) + fastMsg.length; }
    } catch (e) { }
    const busy = netBusy(c) || (c.zPend || 0) > 4;
    const pst = c.pst || (c.pst = { b: 0, b0: 0, t0: performance.now(), bps: 0, skip: 0, last: 0 });
    if (busy && !all && (c.skipN = (c.skipN || 0) + 1) < 2 / SNAP_IV) { pst.skip++; continue; }   // the line is clogged: skip this picture (at most 2 s), keep its events for the next
    c.skipN = 0;
    const P = NET.players[team], ack = P && P.ack != null ? ',"ack":' + JSON.stringify(P.ack) : '';
    try { const msg = '{"ev":' + JSON.stringify(c.pendEv) + ack + hpTxt + ',' + snapFor(c, s); if (c.z) zsend(c, msg, pst); else { c.send(msg); pst.b += msg.length; pst.last = msg.length; } c.pendEv = []; } catch (e) { c.needKey = true; reportErr('send', e); }
    try { if (ping) c.send({ t: 'pg', a: performance.now() }); if (c.bkQ && c.bkQ.length && (NET.seq % Math.round(.2 / SNAP_IV) === 0) && !netBusy(c)) c.send(c.bkQ.shift()); } catch (e) { }
  }
}
function startAsHost() {
  NET.matchId = code5() + Date.now().toString(36); NET.ready = new Set(); NET.seq = 0;
  const open = NET.conns.filter(c => c.open);
  if (open.length) { G.netWait = true; G.netWaitT = 45; msg('Warte, bis alle Mitspieler geladen haben …'); }
  const init = { t: 'start', proto: PROTO, matchId: NET.matchId, cfg: CFG, Ts: Array.from(G.T).join(''), Hs: Array.from(G.H, v => Math.round(v * 100)).join(','), players: NET.players.map(p => ({ name: p.name })), host: NET.me }; NET.bkT = 30;
  NET.conns.forEach(c => { if (c.open) c.send({ ...init, you: NET.players.findIndex(p => p.id === c.peer) }); });
  NET.bSnapT = 0; NET.lastB = -1; netSessSave(); setTimeout(netSaveNow, 3000);
}
async function startClient(d) {
  await loadImages();
  Object.assign(CFG, d.cfg); setMapSize(CFG.size || Math.round(Math.sqrt(d.Ts.length)));
  ME = d.you;
  G = { t: 0, speed: 1, over: false, T: Uint8Array.from(d.Ts.split(''), Number), H: Float32Array.from(d.Hs.split(','), v => v / 100), occ: new Array(NN).fill(null), buildings: [], units: [], trees: [], proj: [], fx: [], fires: [], clouds: [], ladders: [], teams: [], selUnits: [], selB: null, build: null, tab: 0, groups: {}, umap: new Map() };
  bootUI();
  G.ready = true;
  if (NET.host && NET.host.open) {
    NET.host.send({ t: 'ready', matchId: NET.matchId, proto: PROTO });
    const now = performance.now(); NET.outQ = (NET.outQ || []).filter(e => now - e.at < 45000);   // orders given while the line was down
    for (const e of NET.outQ) try { NET.host.send({ t: 'cmd', c: e.c, cid: e.cid }); } catch (er) { }
    if (NET.outQ.length) msg(NET.outQ.length === 1 ? '1 Befehl nachgereicht.' : NET.outQ.length + ' Befehle nachgereicht.');
  }
  netStatus('Bereit – warte auf den Host …');
  const pend = NET.pend || []; NET.pend = [];
  let i = -1; for (let k = pend.length - 1; k >= 0; k--) if (pend[k].b && pend[k].tr) { i = k; break; }
  for (const p of i >= 0 ? pend.slice(i) : []) takeSnapshot(p);
}
const SNAP_IV = .05;   // seconds between two pictures from the host (20 per second)
const NETI = { off: null, jit: 20, delay: 100, late: [] };   // host clock offset, arrival jitter, playback delay (ms)
function hostNow() { return performance.now() + (NETI.off || 0); }
function histPush(o, rt, x, y, z, face) {
  const h = o.h || (o.h = []);
  if (h.length && rt <= h[h.length - 5]) return;
  h.push(rt, x, y, z, face); if (h.length > 100) h.splice(0, h.length - 100);   // 20 pictures: enough for the longest playback buffer
}
function histPlay(o, rt, dt) {   // position at host time rt, between the two snapshots around it
  const h = o.h; if (!h || !h.length) return;
  const n = h.length, px = o.x, py = o.y;
  if (rt >= h[n - 5]) {   // newest snapshot is late: keep going a little in the same direction, then wait
    if (n >= 10) { const dtS = h[n - 5] - h[n - 10], k = Math.min(rt - h[n - 5], 250) / (dtS || SNAP_IV * 1000); o.x = h[n - 4] + (h[n - 4] - h[n - 9]) * k; o.y = h[n - 3] + (h[n - 3] - h[n - 8]) * k; }
    else { o.x = h[n - 4]; o.y = h[n - 3]; }
    o.z = h[n - 2]; o.face = h[n - 1]; histEase(o, px, py, dt); return;
  }
  let i = n - 10; while (i > 0 && h[i] > rt) i -= 5;
  if (i < 0) { o.x = h[1]; o.y = h[2]; o.z = h[3]; o.face = h[4]; return; }
  const a = h[i], b = h[i + 5], k = b > a ? clamp((rt - a) / (b - a), 0, 1) : 1;
  o.x = h[i + 1] + (h[i + 6] - h[i + 1]) * k; o.y = h[i + 2] + (h[i + 7] - h[i + 2]) * k; o.z = h[i + 3] + (h[i + 8] - h[i + 3]) * k; o.face = k < .5 ? h[i + 4] : h[i + 9];
  if (Math.abs(h[i + 6] - h[i + 1]) + Math.abs(h[i + 7] - h[i + 2]) > 3) { o.x = h[i + 6]; o.y = h[i + 7]; return; }   // a jump (respawn, ladder): no sliding across the map
  histEase(o, px, py, dt);
}
function histEase(o, px, py, dt) {   // a small correction (a guess that was a little off) is glided over instead of jumping
  if (!dt || px == null) return; const ex = o.x - px, ey = o.y - py, e = Math.abs(ex) + Math.abs(ey);
  if (e > 1.5 || e < .002) return; const k = 1 - Math.exp(-dt * 22); o.x = px + ex * k; o.y = py + ey * k;
}
function netEv(e) {
  if (!e || typeof e !== 'object') return;
  if (e.k === 'fx' && e.f) { const f = e.f; if (f.type === 'snd') sfx(f.name, f.x, f.y, f.v || 1); else { f.t = 0; G.fx.push(f); if (G.fx.length > 600) G.fx.splice(0, G.fx.length - 600); } }
  else if (e.k === 'note') { if (e.text) msg(e.text, e.warn, e.pos); if (e.voice) say(e.voice); }
  else if (e.k === 'end') showEnd(e.win);
}
function applySnapshot(s) {
  const now = performance.now();
  if (s.rt != null && (s.seq == null || s.seq > (NET.clkQ ?? -1))) { if (s.seq != null) NET.clkQ = s.seq; netClock(s.rt, now); }
  const rt = s.rt ?? now;
  if (G.t == null || Math.abs(s.time - G.t) > 1.5 || !G.speed) G.t = s.time; else G.tCorr = s.time - G.t;   // game clock runs on locally, nudged towards the host
  G.speed = s.sp;
  if (s.b) {
    G.bver = (G.bver || 0) + 1;
    const old = new Map(G.buildings.map(b => [b.id, b]));
    G.buildings = s.b.filter(a => Array.isArray(a) && B[BTYPES[a[1]]]).map(a => {
      const b = old.get(a[0]) || { kind: 'b', id: a[0], workers: [] }, type = BTYPES[a[1]];
      Object.assign(b, { type, team: a[2], x: a[3], y: a[4], s: B[type].s, hp: a[5], maxhp: B[type].hp, built: a[6], burn: a[7], nWorkers: a[8], warn: a[9] || null, product: a[10] || null, prog: a[11] || 0, eng: a[12] || null, need: a[13] || 0, grow: a[14] || 0, lock: !!(a[15] & 1), up: !!(a[15] & 2), open: !!(a[15] & 4), rot: a[15] & 8 ? 1 : 0, pile: a[16] || 0, pileR: a[17] ? 'iron' : 'stone', on: a[18] || undefined, showS: a[19] ?? -1, showV: a[20] || 0, dogs: a[21] >= 0 ? a[21] : undefined });
      if (b.lastHp != null && b.hp < b.lastHp) b.flash = .15; b.lastHp = b.hp; return b;
    });
  }
  if (s.tr) G.trees = s.tr.map(a => ({ kind: 'tree', x: a[0], y: a[1], id: a[2], ...(a[3] != null ? { grow: a[3] } : {}) }));
  if (s.zc) { const old = new Map((G.drunks || []).map(z => [z.id, z])); G.drunks = s.zc.map(a => { const z = old.get(a[0]) || { id: a[0], anim: 0 }; if (a[5]) z.anim += .15; return Object.assign(z, { team: a[1], x: a[2] / 100, y: a[3] / 100, face: a[4], moving: !!a[5] }); }); }
  if (s.je) G.jesters = s.je.map(a => ({ id: a[0], team: a[1], x: a[2] / 100, y: a[3] / 100, face: a[4], st: a[5] ? 'trick' : 'walk', moving: !!a[6] }));
  if (s.rq) G.reqs = s.rq.map(a => ({ id: a[0], from: a[1], to: a[2], r: a[3], n: a[4], kind: a[5] || undefined }));
  if (s.pa) G.pacts = s.pa.map(a => ({ a: a[0], b: a[1], until: a[2] }));
  if (s.b || s.tr) {
    G.occ.fill(null);
    for (const t of G.trees) G.occ[t.y * N + t.x] = t;
    for (const b of G.buildings) if (!b.on) { const [bw, bh] = bWH(b); for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) G.occ[(b.y + j) * N + b.x + i] = b; }
    if (G.selB) G.selB = G.buildings.find(b => b.id === G.selB.id) || null;
    if (!terrainCanvas) resetTerrain();
  }
  G.ladders = (s.l || []).map(a => ({ x: a[0], y: a[1], wx: a[2], wy: a[3], team: a[4] }));
  if (s.ox) { const old = new Map((G.oxen || []).map(o => [o.id, o])); G.oxen = s.ox.map(a => { const o = old.get(a[0]) || { kind: 'ox', id: a[0], type: 'ox', x: a[3] / 100, y: a[4] / 100, z: 0, L: 0, st: 'idle', timer: 1, path: null, pi: 0, face: a[7] }; Object.assign(o, { team: a[1], tether: a[2], load: a[5], r: a[5] ? (a[6] ? 'iron' : 'stone') : null, moving: !!a[8] }); histPush(o, rt, a[3] / 100, a[4] / 100, 0, a[7]); return o; }); }
  if (s.an) { const old = new Map((G.animals || []).map(o => [o.id, o])); G.animals = s.an.map(a => { const o = old.get(a[0]) || { id: a[0], x: a[1] / 100, y: a[2] / 100, face: a[4] }; Object.assign(o, { st: ['graze', 'walk', 'flee', 'dead'][a[3]], rot: a[5] }); histPush(o, rt, a[1] / 100, a[2] / 100, 0, a[4]); return o; }); }
  G.tunnels = (s.tn || []).filter(a => a.length > 8).map(a => ({ id: a[0], x: a[1], y: a[2], ph: ['open', 'down', 'under', 'arrive', 'collapse', 'closed'][a[3]] || 'closed', t: a[4], d: a[5], team: a[6], uid: a[7], pts: a[8] || null }));
  for (const t of G.tunnels) { const u = G.umap && G.umap.get(t.uid); if (u) { u.pitX = t.x; u.pitY = t.y; u.sink = t.ph === 'down' ? clamp(t.t / TUN.down, 0, 1) : 0; } }
  const seen = new Set();
  for (const a of s.u || []) {
    if (!Array.isArray(a) || !U[UTYPES[a[1]]]) continue;
    let u = G.umap.get(a[0]);
    if (!u) { u = { kind: 'u', id: a[0], anim: Math.random() * 8, x: a[3] / 100, y: a[4] / 100, z: a[5] / 100, face: a[7] & 16 ? -1 : 1 }; G.umap.set(a[0], u); }
    const prevHp = u.hp;
    histPush(u, rt, a[3] / 100, a[4] / 100, a[5] / 100, a[7] & 16 ? -1 : 1);
    Object.assign(u, { type: UTYPES[a[1]], team: a[2], hp: a[6], up: !!(a[7] & 1), moving: !!(a[7] & 2), working: !!(a[7] & 4), sick: a[7] & 8 ? 1 : 0, L: a[8], carry: a[9] >= 0 ? RES[a[9]] : null, atkT: a[10] / 100, maxhp: a[11], ammo: Object.keys(AMMO)[a[12]] || 'stone', stance: ['aggr', 'def', 'hold'][a[13]] || 'def', shots: a[14], crew: a[15] >= 0 ? a[15] : undefined, under: !!a[16], oct: a[17] >= 0 ? a[17] : undefined });
    if (prevHp != null && u.hp < prevHp) u.flash = .15;
    seen.add(a[0]);
  }
  for (const id of [...G.umap.keys()]) if (!seen.has(id)) G.umap.delete(id);
  G.units = [...G.umap.values()];
  G.selUnits = G.selUnits.map(u => G.umap.get(u.id)).filter(Boolean);
  const lag = s.rt != null ? (hostNow() - s.rt - NETI.delay) / 1000 * (s.sp || 1) : 0;
  G.proj = (s.p || []).filter(a => PK[a[0]]).map(a => { const p = { kind: PK[a[0]], sx: a[1], sy: a[2], sz: a[3], tx: a[4], ty: a[5], tz: a[6], t: clamp(a[7] + lag, 0, a[8]), dur: a[8], rot: 0 }; projPos(p); return p; });
  G.fires = (s.f || []).map(a => ({ x: a[0], y: a[1], r: a[2], t: 0, life: a[3] }));
  G.clouds = (s.c || []).map(a => ({ x: a[0], y: a[1], r: a[2], t: 0, life: a[3] }));
  if (s.tm) G.teams = s.tm.map((t, i) => t && Object.assign(G.teams[i] || { id: i, cd: {} }, t, { id: i, lord: G.umap.get(t.lordId), keep: G.buildings.find(b => b.id === t.keepId) }));

  if (!G.centered && T() && T().keep) { G.centered = true; centerOn(T().keep.x + 4, T().keep.y + 3); buildCats(); refreshInfo(); }
}
function clientTick(dt) {
  if ((G.slotT = (G.slotT || 0) - dt) <= 0) { G.slotT = .25; for (const tm of G.teams) if (tm && tm.res) syncSlots(tm.id); }
  const c = (G.tCorr || 0) * Math.min(1, dt * 3); G.t += dt * (G.speed || 0) + c; G.tCorr = (G.tCorr || 0) - c;
  const rt = hostNow() - NETI.delay;
  for (const u of G.units) {
    histPlay(u, rt, dt);
    if (u.moving) u.anim += dt * 11 * U[u.type].speed / 1.6;
    if (u.flash > 0) u.flash -= dt;
    if (u.atkT > 0) u.atkT -= dt;
  }
  for (const o of G.oxen || []) histPlay(o, rt, dt);
  for (const a of G.animals || []) histPlay(a, rt, dt);
  for (const b of G.buildings) if (b.flash > 0) b.flash -= dt;
  for (const p of G.proj) { p.t = Math.min(p.dur, p.t + dt * (G.speed || 1)); p.rot += dt * 8; projPos(p); }
  for (let i = G.fx.length - 1; i >= 0; i--) { const f = G.fx[i]; f.t += dt; if (f.t >= f.life) G.fx.splice(i, 1); }
}

// ================================================================ rendering
function iso(x, y) { return { x: (x - y) * TW / 2, y: (x + y) * TH / 2 }; }
function toScreen(x, y, z = 0) { const p = iso(x, y), h = G && G.H ? hAt(x, y) : 0, q = { x: (p.x - cam.x) * cam.z + W / 2, y: (p.y - (z + h) * TH - cam.y) * cam.z + H / 2 }; if (WTRK) { if (q.x < WTRK.x0) WTRK.x0 = q.x; if (q.x > WTRK.x1) WTRK.x1 = q.x; if (q.y < WTRK.y0) WTRK.y0 = q.y; if (q.y > WTRK.y1) WTRK.y1 = q.y; } return q; }
function toScreenFlat(x, y) { const p = iso(x, y); return { x: (p.x - cam.x) * cam.z + W / 2, y: (p.y - cam.y) * cam.z + H / 2 }; }
function toWorld(sx, sy) { let w = toWorldFlat(sx, sy); if (!G || !G.H) return w; for (let i = 0; i < 5; i++) w = toWorldFlat(sx, sy + hAt(w.x, w.y) * TH * cam.z); return w; }
function toWorldFlat(sx, sy) {
  const px = (sx - W / 2) / cam.z + cam.x, py = (sy - H / 2) / cam.z + cam.y;
  return { x: (px / (TW / 2) + py / (TH / 2)) / 2, y: (py / (TH / 2) - px / (TW / 2)) / 2 };
}
function centerOn(x, y) { const p = iso(x, y); cam.x = p.x; cam.y = p.y + (PANEL_H - TOP_H) / 2 / cam.z; }
function zoomAt(f, sx = W / 2, sy = (H - PANEL_H + TOP_H) / 2) {
  const before = toWorldFlat(sx, sy);
  cam.z = clamp(cam.z * f, G && G.edit ? Math.max(.06, Math.min(W / (N * TW), (H - PANEL_H - TOP_H) / (N * TH)) * .92) : 0.45, 2.2);   // the editor may zoom out until the whole map fits
  const after = toWorldFlat(sx, sy);
  const pb = iso(before.x, before.y), pa = iso(after.x, after.y);
  cam.x += pb.x - pa.x; cam.y += pb.y - pa.y;
}

// The playable map is N×N; around it the desert continues forever. Terrain is rendered in
// cached iso chunks (16×16 tiles) that are generated lazily while scrolling.
const CH = 16;
let TPOOL = { hi: [], lo: [] }, TCACHE = new Map(), LOCACHE = new Map(), TSTALE = new Set(), chunkBudget = 0, tcCap = 80;   // TSTALE: chunks to repaint – the old picture stays on screen until the new one is ready
function resetTerrain() { TCACHE = new Map(); LOCACHE = new Map(); terrainCanvas = true; }
let sandT = null;
function sandTone() {   // the stand-in for a not yet painted chunk has the colour of the sand, not a bright flash
  if (sandT) return sandT; const im = IMG.sand; if (!im || !im.width) return '#c8a56c';
  try { const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d'); g.drawImage(im, 0, 0, 8, 8); const d = g.getImageData(0, 0, 8, 8).data; let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; sandT = `rgb(${r / n * .92 | 0},${gg / n * .92 | 0},${b / n * .92 | 0})`; } catch (e) { sandT = '#c8a56c'; }
  return sandT;
}
function staleTerrain() { terrainCanvas = true; for (const k of TCACHE.keys()) TSTALE.add(k); for (const k of LOCACHE.keys()) TSTALE.add('l' + k); }   // repaint everything, but keep showing the old ground meanwhile
function dirtyTerrain(x0, y0, x1, y1) {
  terrainCanvas = true;   // repaint only the chunks around an edit (the editor), the rest stays cached
  for (let cy = Math.floor((y0 - 2) / CH); cy <= Math.floor((y1 + 2) / CH); cy++) for (let cx = Math.floor((x0 - 2) / CH); cx <= Math.floor((x1 + 2) / CH); cx++) { TSTALE.add(cx + ',' + cy); TSTALE.add('l' + cx + ',' + cy); }
}

function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = t => t * t * (3 - 2 * t);
  const a = hs(xi, yi), b = hs(xi + 1, yi), c = hs(xi, yi + 1), d = hs(xi + 1, yi + 1), u = s(xf), v = s(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function terrainAt(x, y) {
  if (inb(x, y)) return G.T[y * N + x];
  const d = Math.max(-x, -y, x - N + 1, y - N + 1), n = vnoise(x / 5 + 31, y / 5 - 17);
  if (d <= 1 + n * 1.5) { const e = G.T[clamp(y, 0, N - 1) * N + clamp(x, 0, N - 1)]; return e === WATER || e === ROCK ? e : (n > .72 ? GRASS : SAND); }
  if (d <= 2.2 + n * 1.8) return n < .3 ? STONE : SAND;     // scree at the foot of the cliffs
  return ROCK;
}
function chunkCanvas(cx, cy, lo) {   // lo: quarter resolution for far zoom, so the whole map fits in memory without thrashing the big cache
  const key = cx + ',' + cy, CA = lo ? LOCACHE : TCACHE;
  let c = CA.get(key);
  const sk = lo ? 'l' + key : key;
  const free = chunkBudget > 0 && (chunkN === 0 || chunkMs < chunkLim);   // a few per frame and at most ~3 ms of painting (one is always allowed): scrolling into new land never stalls a frame
  if (c) { CA.delete(key); CA.set(key, c); if (!TSTALE.has(sk) || !free) return c; }
  else if (!free) return null;
  chunkBudget -= lo ? .25 : 1; TSTALE.delete(sk); TPAINT++; const paintT0 = performance.now();
  const pool = lo ? TPOOL.lo : TPOOL.hi;
  while (CA.size > (lo ? 400 : tcCap)) { const k0 = CA.keys().next().value; if (pool.length < 12) pool.push(CA.get(k0)); CA.delete(k0); }
  const x0 = cx * CH, y0 = cy * CH;
  const ox = -iso(x0, y0 + CH).x, oy = -iso(x0, y0).y + HMAX * TH;
  c = c || pool.pop() || document.createElement('canvas');   // reuse canvases instead of feeding the garbage collector (its pauses stutter the picture and the sound)
  c.width = CH * TW / (lo ? 4 : 1); c.height = (CH * TH + HMAX * TH) / (lo ? 4 : 1);
  const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; if (lo) g.scale(.25, .25);
  const P = (x, y) => { const p = iso(x, y); return [p.x + ox, p.y + oy - hAt(x, y) * TH]; };
  g.beginPath(); g.moveTo(...P(x0, y0));
  for (let i = 1; i <= CH; i++) g.lineTo(...P(x0 + i, y0));
  for (let i = 1; i <= CH; i++) g.lineTo(...P(x0 + CH, y0 + i));
  for (let i = CH - 1; i >= 0; i--) g.lineTo(...P(x0 + i, y0 + CH));
  for (let i = CH - 1; i >= 0; i--) g.lineTo(...P(x0, y0 + i));
  g.closePath(); g.clip();
  const isoM = new DOMMatrix().translate(ox, oy).scale(1, .5).rotate(45);
  const pat = (img, fb, scale) => { if (!img) return fb; const p = g.createPattern(img, 'repeat'); p.setTransform(isoM.scale(scale)); return p; };
  const sandP = pat(IMG.sand, '#dcb979', 0.35), grassP = pat(IMG.grass, '#6f9a3c', 0.3), rockP = pat(IMG.rocktex, '#a0764a', 0.32);
  const diaP = (x, y, s = 1, grow = 0) => { g.moveTo(...P(x - grow, y - grow)); g.lineTo(...P(x + s + grow, y - grow)); g.lineTo(...P(x + s + grow, y + s + grow)); g.lineTo(...P(x - grow, y + s + grow)); g.closePath(); };
  const dia = (x, y, s = 1, grow = 0) => { g.beginPath(); diaP(x, y, s, grow); };
  const BAT = new Map(), addB = (st, x, y, grow) => { let a = BAT.get(st); if (!a) BAT.set(st, a = []); a.push(x, y, grow); };   // many tiles of the same colour in one fill call
  const flush = () => { for (const [st, a] of BAT) { g.fillStyle = st; g.beginPath(); for (let i = 0; i < a.length; i += 3) diaP(a[i], a[i + 1], 1, a[i + 2]); g.fill(); } BAT.clear(); };
  g.fillStyle = sandP; g.fillRect(0, 0, CH * TW, CH * TH + HMAX * TH);
  for (let i = 0; i < (GFX.ground ? 16 : 0); i++) {   // soft light and dark patches (detailed ground only)
    const x = x0 - 2 + hs(cx * 31 + i, cy * 17) * (CH + 4), y = y0 - 2 + hs(cx * 13, cy * 29 + i) * (CH + 4), [px, py] = P(x, y);
    g.fillStyle = hs(i, cx + cy) < .5 ? 'rgba(120,70,20,0.06)' : 'rgba(255,240,200,0.07)';
    g.beginPath(); g.ellipse(px, py, 40 + hs(i, cx) * 120, 14 + hs(cy, i) * 36, 0, 0, 7); g.fill();
  }
  const xs = x0 - 1, xe = x0 + CH, ys = y0 - 1, ye = y0 + CH;
  const tt = []; for (let y = ys; y <= ye; y++) for (let x = xs; x <= xe; x++) tt.push([x, y, terrainAt(x, y)]);
  g.fillStyle = grassP; g.globalAlpha = .45;
  for (const [x, y, t] of tt) if (t === GRASS || t === WATER) { dia(x, y, 1, .3); g.fill(); }
  g.globalAlpha = 1;
  g.beginPath(); for (const [x, y, t] of tt) if (t === GRASS || t === WATER) diaP(x, y, 1, .02); g.fill();
  for (const [x, y, t] of tt) {
    if (t === STONE) { g.fillStyle = 'rgba(150,135,110,.6)'; dia(x, y, 1, .15); g.fill(); }
    if (t === IRON) { g.fillStyle = 'rgba(120,55,35,.55)'; dia(x, y, 1, .15); g.fill(); }
    if (t === PITCH) {   // tar pit: dark irregular pool with an oily sheen
      const [px, py] = P(x + .5, y + .5), j = (a, b) => (hs(x * a, y * b) - .5);
      g.fillStyle = 'rgba(70,48,28,.28)'; g.beginPath(); g.ellipse(px + j(5, 3) * 10, py + j(3, 5) * 5, 44, 21, j(7, 2) * .5, 0, 7); g.fill();   // stained sand around it
      g.fillStyle = 'rgb(26,20,16)';   // two big soft-edged blobs per tile melt into one irregular tar pool
      for (let i = 0; i < 2; i++) { g.beginPath(); g.ellipse(px + j(i + 2, 5) * 22, py + j(5, i + 2) * 11, 26 + hs(i, x * 3) * 10, 12 + hs(y * 3, i) * 6, j(i + 1, 3) * .6, 0, 7); g.fill(); }
      if (hs(x * 9, y * 4) < .5) { g.strokeStyle = 'rgba(150,160,180,.3)'; g.lineWidth = 1.2; g.beginPath(); g.ellipse(px + j(4, 4) * 16, py + j(6, 6) * 6, 6, 2, -.2, 3.5, 5.7); g.stroke(); }
    }
  }
  for (const [x, y, t] of tt) if (t === WATER) { g.fillStyle = '#c9b27a'; dia(x, y, 1, .12); g.fill(); }
  for (const [x, y, t] of tt) if (t === WATER) {
    const [px, py] = P(x + .5, y + .5), gr = g.createRadialGradient(px, py, 2, px, py, 60);
    gr.addColorStop(0, '#2f8fa0'); gr.addColorStop(1, '#3fa7b0'); g.fillStyle = gr; dia(x, y, 1, .02); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1.2;
    if (hs(x, y) < .6) { const [qx, qy] = P(x + .2 + hs(y, x) * .6, y + .3 + hs(x * 2, y) * .5); g.beginPath(); g.moveTo(qx - 6, qy); g.quadraticCurveTo(qx, qy - 3, qx + 6, qy); g.stroke(); }
  }
  if (IMG.shrub) for (const [x, y, t] of tt) if (t === SAND && hs(x * 5, y * 3) < .035 && !(inb(x, y) && G.occ[y * N + x])) {
    const [px, py] = P(x + .5, y + .5), w = 18 + hs(x, y * 7) * 12;
    g.drawImage(IMG.shrub, px - w / 2, py - w * .7, w, w * IMG.shrub.height / IMG.shrub.width);
  }
  // small natural details: pebbles and dry tufts on the sand, trodden paths where people walk
  if (GFX.ground) for (const [x, y, t] of tt) {
    if (t !== SAND || (inb(x, y) && G.occ[y * N + x])) continue;
    const r = hs(x * 7 + 3, y * 11);
    if (r < .07) { const [px, py] = P(x + .3 + hs(y, x) * .4, y + .3 + hs(x, y * 3) * .4); for (let i = 0; i < 3 + (r * 60 | 0) % 4; i++) { const a = hs(i, x + y) * 6.28, d = hs(x + i, y) * 7; g.fillStyle = i % 2 ? 'rgba(120,100,80,.55)' : 'rgba(170,150,120,.6)'; g.beginPath(); g.ellipse(px + Math.cos(a) * d, py + Math.sin(a) * d * .5, 1.6 + hs(i, y) * 1.8, 1 + hs(y, i), 0, 0, 7); g.fill(); } }
    else if (r < .13) { const [px, py] = P(x + .5, y + .5); g.strokeStyle = 'rgba(140,120,60,.55)'; g.lineWidth = 1; for (let i = 0; i < 6; i++) { const a = -1.9 + i * .3 + hs(i, x) * .2; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a) * 6, py + Math.sin(a) * 7); g.stroke(); } }
  }
  if (G.wear) for (const [x, y] of tt) { if (!inb(x, y)) continue; const w = G.wear[y * N + x]; if (w < .12) continue; const [px, py] = P(x + .5, y + .5); g.fillStyle = `rgba(150,105,60,${(Math.min(1, w) * .3).toFixed(3)})`; g.beginPath(); g.ellipse(px, py, 26, 12, 0, 0, 7); g.fill(); }
  // mountains: rocky ground, drawn back to front
  const rocks = tt.filter(a => a[2] === ROCK).sort((a, b) => a[0] + a[1] - b[0] - b[1]);
  g.fillStyle = rockP; g.globalAlpha = .55; for (const [x, y] of rocks) { dia(x, y, 1, .35); g.fill(); }
  g.globalAlpha = 1; if (rocks.length) { g.beginPath(); for (const [x, y] of rocks) diaP(x, y, 1, .04); g.fill(); }
  // hillshade (sun from the north-west) gives the relief its depth
  for (let y = y0; y < y0 + CH; y++) for (let x = x0; x < x0 + CH; x++) {
    const a = hC(x, y), b = hC(x + 1, y), c2 = hC(x, y + 1), d = hC(x + 1, y + 1);
    const out = !inb(x, y), sx = (b + d - a - c2) / 2, sy = (c2 + d - a - b) / 2, l = (-sx * 1.05 - sy * .55) * (terrainAt(x, y) === ROCK ? (out ? 2.4 : 1.35) : 1);
    if (out) { const hh = (a + b + c2 + d) / 4; addB(`rgba(40,22,8,${Math.max(0, .22 - hh * .06).toFixed(2)})`, x, y, .012); }   // valleys at the foot lie in shadow
  }
  flush();
  for (let y = y0; y < y0 + CH; y++) for (let x = x0; x < x0 + CH; x++) {
    const a = hC(x, y), b = hC(x + 1, y), c2 = hC(x, y + 1), d = hC(x + 1, y + 1);
    const out = !inb(x, y), sx = (b + d - a - c2) / 2, sy = (c2 + d - a - b) / 2, l = (-sx * 1.05 - sy * .55) * (terrainAt(x, y) === ROCK ? (out ? 2.4 : 1.35) : 1);
    if (Math.abs(l) < .025) continue;
    addB(l > 0 ? `rgba(255,236,190,${Math.min(out ? .3 : .16, l * .22).toFixed(2)})` : `rgba(45,25,8,${Math.min(out ? .7 : .55, -l * .55).toFixed(2)})`, x, y, .012);
  }
  flush();
  // the map is finite: the land fades softly into dusk beyond the border
  for (let y = y0; y < y0 + CH; y++) for (let x = x0; x < x0 + CH; x++) {
    const d = Math.max(-x, -y, x - N + 1, y - N + 1, 0);
    if (d <= 5) continue;
    addB(`rgba(28,18,10,${Math.min(.94, (d - 5) / 9).toFixed(2)})`, x, y, .02);
  }
  flush();
  c.__v = (c.__v || 0) + 1; CA.set(key, c); chunkMs += performance.now() - paintT0; chunkN++;
  return c;
}
// The ground under the whole screen is put together once into one picture and only rebuilt when the view moves or a
// piece of ground changes: a still camera then costs one copy per frame instead of a dozen large blended pictures.
// per-frame drawing quality comes from the graphics settings (GFX.smooth); the one-off cached pictures (walls, stacks) use 'high'
let GL = null, TPAINT = 0, chunkMs = 0, chunkN = 0, chunkLim = 3; const GLM = 220;   // GLM: border painted around the screen, so scrolling only shifts the picture
function drawTerrain(r) {
  chunkBudget = TCACHE.size < 8 ? 40 : 6; chunkLim = TCACHE.size < 8 ? 120 : 3; chunkMs = 0; chunkN = 0;
  if (G.wearDirty && G.wearDirty.size && (G.wearT = (G.wearT || 0) - 1) <= 0) { G.wearT = 240; for (const k of G.wearDirty) { TSTALE.add(k); TSTALE.add('l' + k); } G.wearDirty.clear(); }
  const z = cam.z, M = GLM, cw = Math.round((W + 2 * M) * DPR), chh = Math.round((H + 2 * M) * DPR);
  if (GLR.on) {   // WebGL: no combined ground picture needed – the visible pieces are textures already
    let vis = 0; ctx.fillStyle = sandTone(); ctx.fillRect(0, 0, W, H);
    for (let cy = Math.floor(r.miny / CH); cy <= Math.floor((r.maxy + 8) / CH); cy++) for (let cx = Math.floor(r.minx / CH); cx <= Math.floor((r.maxx + 8) / CH); cx++) {
      const x0 = cx * CH, y0 = cy * CH, L = toScreenFlat(x0, y0 + CH), Tp = toScreenFlat(x0, y0), R = toScreenFlat(x0 + CH, y0), Bt = toScreenFlat(x0 + CH, y0 + CH);
      if (R.x < 0 || L.x > W || Bt.y < 0 || Tp.y - HMAX * TH * z > H) continue;
      vis++; const c = chunkCanvas(cx, cy, z < .3) || (z >= .3 && LOCACHE.get(cx + ',' + cy));
      if (c) ctx.drawImage(c, L.x - .5, Tp.y - HMAX * TH * z - .5, CH * TW * z + 1, (CH + HMAX) * TH * z + 1);
      else { ctx.fillStyle = sandTone(); ctx.beginPath(); ctx.moveTo(Tp.x, Tp.y); ctx.lineTo(R.x, R.y); ctx.lineTo(Bt.x, Bt.y); ctx.lineTo(L.x, L.y); ctx.closePath(); ctx.fill(); }
    }
    tcCap = Math.max(40, Math.ceil(vis * 1.6) + 6);
  } else {
  if (!GL || GL.c.width !== cw || GL.c.height !== chh) { const c = GL ? GL.c : document.createElement('canvas'); c.width = cw; c.height = chh; GL = { c, g: c.getContext('2d'), key: '', miss: true }; }
  const view = z + ',' + W + ',' + H + ',' + DPR, sx = (GL.cx - cam.x) * z, sy = (GL.cy - cam.y) * z;   // how far the view moved since the picture was made
  if (GL.miss || GL.key !== view || GL.tp !== TPAINT || Math.abs(sx) > M - 4 || Math.abs(sy) > M - 4) {
    const g = GL.g; let vis = 0, miss = false;
    g.setTransform(DPR, 0, 0, DPR, M * DPR, M * DPR); g.imageSmoothingQuality = GFX.smooth || 'medium'; g.fillStyle = sandTone(); g.fillRect(-M, -M, W + 2 * M, H + 2 * M);
    const ec = [toWorldFlat(-M, -M), toWorldFlat(W + M, -M), toWorldFlat(-M, H + M), toWorldFlat(W + M, H + M)];
    const ex0 = Math.floor(Math.min(...ec.map(c => c.x))) - 2, ex1 = Math.ceil(Math.max(...ec.map(c => c.x))) + 3, ey0 = Math.floor(Math.min(...ec.map(c => c.y))) - 2, ey1 = Math.ceil(Math.max(...ec.map(c => c.y))) + 3;
    for (let cy = Math.floor(ey0 / CH); cy <= Math.floor((ey1 + 8) / CH); cy++) for (let cx = Math.floor(ex0 / CH); cx <= Math.floor((ex1 + 8) / CH); cx++) {
      const x0 = cx * CH, y0 = cy * CH;
      const L = toScreenFlat(x0, y0 + CH), Tp = toScreenFlat(x0, y0), R = toScreenFlat(x0 + CH, y0), Bt = toScreenFlat(x0 + CH, y0 + CH);
      if (R.x < -M || L.x > W + M || Bt.y < -M || Tp.y - HMAX * TH * z > H + M) continue;
      vis++;
      const lo = z < .3, own = chunkCanvas(cx, cy, lo), c = own || (z >= .3 && LOCACHE.get(cx + ',' + cy));   // a blurry far-zoom picture beats an empty diamond
      if (!own || TSTALE.has(lo ? 'l' + cx + ',' + cy : cx + ',' + cy)) miss = true;   // not final yet: build the picture again next frame
      if (c) g.drawImage(c, L.x - .5, Tp.y - HMAX * TH * z - .5, CH * TW * z + 1, (CH + HMAX) * TH * z + 1);
      else { g.fillStyle = sandTone(); g.beginPath(); g.moveTo(Tp.x, Tp.y); g.lineTo(R.x, R.y); g.lineTo(Bt.x, Bt.y); g.lineTo(L.x, L.y); g.closePath(); g.fill(); }
    }
    tcCap = Math.max(40, Math.ceil(vis * 1.6) + 6);   // each piece of ground is a 1024-pixel picture (~2.7 MB): keep what the screen and its border need, not twice that
    GL.key = view; GL.tp = TPAINT; GL.miss = miss; GL.cx = cam.x; GL.cy = cam.y;
  }
  const ox = (GL.cx - cam.x) * z - M, oy = (GL.cy - cam.y) * z - M;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(GL.c, Math.round(ox * DPR), Math.round(oy * DPR)); ctx.restore();
  }
  const tp0 = TPAINT;
  if (chunkBudget > 0 && chunkMs < chunkLim) {   // spare time this frame: paint the ring just outside the screen, so scrolling and zooming find it ready
    const m = CH, lo = z < .3;
    for (let cy = Math.floor((r.miny - m) / CH); cy <= Math.floor((r.maxy + 8 + m) / CH) && chunkBudget > 0; cy++) for (let cx = Math.floor((r.minx - m) / CH); cx <= Math.floor((r.maxx + 8 + m) / CH) && chunkBudget > 0 && chunkMs < chunkLim; cx++) {
      if (cx < -1 || cy < -1 || cx > N / CH + 1 || cy > N / CH + 1) continue;
      const key = cx + ',' + cy, CA = lo ? LOCACHE : TCACHE; if (!CA.has(key) && CA.size < (lo ? 400 : tcCap)) chunkCanvas(cx, cy, lo);   // only into free room: painting ahead must never push out what is on screen
    }
  }
  TPAINT = tp0;   // the ring lies off screen: painting it does not change the picture   // the cache always holds a whole screen, so zooming out never thrashes it
}
function drawImg(name, cx, by, w, alpha = 1, reveal = 1, flip) {
  const im = IMG[name];
  if (!im) { ctx.fillStyle = '#8a6a44'; ctx.fillRect(cx - w / 3, by - w / 2, w / 1.5, w / 2); return w / 2; }
  const h = w * im.height / im.width;
  if (alpha !== 1) ctx.globalAlpha = alpha;
  if (flip) { ctx.save(); ctx.translate(cx, 0); ctx.scale(-1, 1); cx = 0; }
  if (reveal >= 1) ctx.drawImage(im, cx - w / 2, by - h, w, h);
  else { const sh = im.height * reveal; ctx.drawImage(im, 0, im.height - sh, im.width, sh, cx - w / 2, by - h * reveal, w, h * reveal); }
  if (flip) ctx.restore();
  ctx.globalAlpha = 1;
  return h;
}
const FIRE_FR = 16;
function smokePlume(x, y, s, seed, dark = .55, n = 7, height = 70) {   // soft rising smoke made of blurred puffs that drift with the wind
  if (GFX.fx < 2) { const n2 = Math.max(2, Math.round(n * (GFX.fx === 1 ? .6 : 1 / 3))); dark *= Math.min(1.6, Math.sqrt(n / n2)); n = n2; }   // fewer puffs, each a little denser
  const wind = windAt(G.t, seed, 0);
  for (let i = 0; i < n; i++) {
    const k = (G.t * .22 + i / n + hs(seed, i) * .3) % 1, r = (9 + k * 30) * s, a = Math.min(.8, dark * (1 - k * .85) * Math.min(1, k * 5));
    const px = x + (k * k * 40 * wind + Math.sin(k * 5 + i + seed) * 4) * s, py = y - k * height * s;
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, `rgba(34,30,27,${a.toFixed(3)})`); g.addColorStop(.55, `rgba(58,53,48,${(a * .6).toFixed(3)})`); g.addColorStop(1, 'rgba(80,74,68,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill();
  }
}
function drawFlames(x, y, s, seed, scale = 1, smoke = true, alpha = .9) {
  const t = G.t, fl = .85 + Math.sin(t * 17 + seed) * .08 + Math.sin(t * 7.3 + seed * 2) * .07;
  if (smoke) smokePlume(x, y - 18 * s * scale, s * scale, seed, .5);
  ctx.globalCompositeOperation = 'lighter';
  if (GFX.fx >= 1) {   // glow on the ground
    const R = 30 * s * scale, gr = ctx.createRadialGradient(x, y, 0, x, y, R);
    gr.addColorStop(0, `rgba(255,140,50,${(.26 * fl).toFixed(3)})`); gr.addColorStop(.5, `rgba(255,90,20,${(.09 * fl).toFixed(3)})`); gr.addColorStop(1, 'rgba(255,60,10,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(x, y, R, R * .5, 0, 0, 7); ctx.fill();
  }
  const im = IMG.fire_sheet;
  if (im) {
    const fw = im.width / FIRE_FR, fh = im.height, h = 56 * s * scale * (.92 + fl * .1), w = h * fw / fh * 1.35;
    const fr = Math.floor(t * 15 + seed * 5.3) % FIRE_FR;
    ctx.globalAlpha = alpha; ctx.drawImage(im, fr * fw, 0, fw, fh, x - w / 2, y - h * .94, w, h);
    if (GFX.fx >= 1) { const fr2 = (fr + 7) % FIRE_FR, h2 = h * .7;   // a second, offset tongue makes the blaze less repetitive
      ctx.globalAlpha = alpha * .6; ctx.drawImage(im, fr2 * fw, 0, fw, fh, x - w * .35 + Math.sin(seed) * 6 * s, y - h2 * .94, w * .7, h2); }
    ctx.globalAlpha = 1;
  } else {
    for (let i = 0; i < 3; i++) { const fx = x + Math.sin(seed * 7 + i * 2.1) * 8 * s, h = (14 + Math.sin(t * 13 + i + seed) * 4) * s * scale; const g2 = ctx.createLinearGradient(fx, y, fx, y - h); g2.addColorStop(0, 'rgba(255,200,60,.9)'); g2.addColorStop(1, 'rgba(200,30,10,0)'); ctx.fillStyle = g2; ctx.beginPath(); ctx.moveTo(fx - 6 * s, y); ctx.quadraticCurveTo(fx, y - h * 1.4, fx + 6 * s, y); ctx.fill(); }
  }
  for (let i = 0, ns = [0, 2, 5][GFX.fx] ?? 5; i < ns; i++) {   // sparks
    const k = (t * .9 + hs(i, seed)) % 1, px = x + (hs(seed, i) - .5) * 26 * s * scale + Math.sin(t * 3 + i) * 5 * s * k, py = y - (10 + k * 70) * s * scale;
    ctx.fillStyle = `rgba(255,${180 - k * 80 | 0},60,${(1 - k) * .9})`; ctx.fillRect(px, py, 1.6 * s, 1.6 * s);
  }
  ctx.globalCompositeOperation = 'source-over';
}
const SLOT_OF = { stockpile: 9, granary: 9, armory: 9 };
function slotCap(type) { return CAP[type] / (SLOT_OF[type] || 9); }
function ensureBSlots(b) { if (!b.slots || b.slots.length !== (SLOT_OF[b.type] || 9)) b.slots = Array.from({ length: SLOT_OF[b.type] || 9 }, (_, i) => (b.slots && b.slots[i]) || null); return b.slots; }
function addToSlots(b, r, n) {   // put n of r into this building, same goods first, then empty cells; returns what did not fit
  const sl = ensureBSlots(b), per = slotCap(b.type);
  for (let pass = 0; pass < 2 && n > 0; pass++) for (let i = 0; i < sl.length && n > 0; i++) {
    const s = sl[i]; if (pass === 0 ? !(s && s.r === r && s.n < per) : s) continue;
    if (!s) sl[i] = { r, n: 0 };
    const q = Math.min(n, per - sl[i].n); sl[i].n += q; n -= q; sl[i].t = G.t;
  }
  return n;
}
function syncSlots(team) {   // keep the visible cells in step with the real stock (spending, trading, theft ...)
  const tm = G.teams[team]; if (!tm) return;
  for (const type of Object.keys(SLOT_OF)) {
    const bs = G.buildings.filter(b => b.team === team && b.type === type && b.built >= 1).sort((a, b) => a.id - b.id);
    if (!bs.length) continue;
    const have = {};
    for (const b of bs) for (const s of ensureBSlots(b)) if (s) have[s.r] = (have[s.r] || 0) + s.n;
    for (const r of RES) if (STORE_OF[r] === type) {
      let diff = Math.floor(tm.res[r] || 0) - (have[r] || 0);
      if (diff > 0) for (const b of bs) { diff = addToSlots(b, r, diff); if (diff <= 0) break; }
      if (diff < 0) {
        let take = -diff;
        const cells = []; for (const b of bs) b.slots.forEach((s, i) => { if (s && s.r === r) cells.push([b, i, s]); });
        cells.sort((a, b) => a[2].n - b[2].n);
        for (const [b, i, s] of cells) { const q = Math.min(take, s.n); s.n -= q; take -= q; if (s.n <= 0) b.slots[i] = null; if (take <= 0) break; }
      }
    }
  }
}
function slotPos(b, i) { return { x: b.x + .5 + (i % 3), y: b.y + .5 + Math.floor(i / 3) }; }
function stackSlots(team, type) {
  // deterministic mapping of real stock to 9 slots per building, in building order
  const bs = G.buildings.filter(b => b.team === team && b.type === type && b.built >= 1).sort((a, b) => a.id - b.id), per = CAP[type] / 9, res = G.teams[team].res, out = new Map();
  let bi = 0, si = 0;
  for (const r of RES) if (STORE_OF[r] === type) {
    let a = Math.floor(res[r] || 0);
    while (a > 0 && bi < bs.length) { const q = Math.min(a, per); if (!out.has(bs[bi].id)) out.set(bs[bi].id, []); out.get(bs[bi].id).push([r, q / per]); a -= q; if (++si >= 9) { si = 0; bi++; } }
  }
  return out;
}
let stackCache = { t: -1, m: new Map() };
function drawStockpilePad(b, ghost, alpha = 1) {
  const z = cam.z, x0 = b.x, y0 = b.y, s = 3, P = (x, y) => toScreen(x, y);
  ctx.globalAlpha = (alpha ?? 1) * (ghost ? .65 : .35 + .65 * Math.min(1, b.built ?? 1));
  const c = [P(x0, y0), P(x0 + s, y0), P(x0 + s, y0 + s), P(x0, y0 + s)];
  ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y); for (const q of c.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath();
  ctx.fillStyle = 'rgba(128,92,52,.42)'; ctx.fill();
  ctx.strokeStyle = 'rgba(70,44,18,.5)'; ctx.lineWidth = 1.2 * z;
  for (let i = 1; i < s; i++) { let a = P(x0 + i, y0), e = P(x0 + i, y0 + s); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.stroke(); a = P(x0, y0 + i); e = P(x0 + s, y0 + i); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.stroke(); }
  ctx.strokeStyle = '#5e4020'; ctx.lineWidth = 2.6 * z; ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y); for (const q of c.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath(); ctx.stroke();
  for (const [px, py] of [[0, 0], [1.5, 0], [3, 0], [3, 1.5], [3, 3], [1.5, 3], [0, 3], [0, 1.5]]) {
    const q = P(x0 + px, y0 + py); ctx.fillStyle = '#4a3016'; ctx.fillRect(q.x - 1.6 * z, q.y - 11 * z, 3.2 * z, 11 * z); ctx.fillStyle = '#7a5530'; ctx.fillRect(q.x - 1.6 * z, q.y - 11 * z, 1.4 * z, 11 * z);
  }
  if (!ghost && G.teams[b.team]) { const q = P(x0 + .2, y0 + .2); ctx.fillStyle = '#3a2410'; ctx.fillRect(q.x - 1, q.y - 30 * z, 2, 30 * z); ctx.fillStyle = myTeamCol(b.team); const wv = Math.sin(G.t * 6 + b.id) * 2 * z; ctx.beginPath(); ctx.moveTo(q.x + 1, q.y - 30 * z); ctx.quadraticCurveTo(q.x + 8 * z, q.y - 28 * z + wv, q.x + 15 * z, q.y - 26 * z); ctx.lineTo(q.x + 1, q.y - 20 * z); ctx.fill(); }
  ctx.globalAlpha = 1;
  if ((G.selB === b || G.hoverObj === b) && !ghost) { ctx.strokeStyle = 'rgba(255,230,140,.9)'; ctx.lineWidth = 2 * z; ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y); for (const q of c.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath(); ctx.stroke(); }
}
// Each cell holds gx×gy pieces per layer, L layers; every piece stands for cap/(gx·gy·L) units.
// alt: odd layers are turned 90° (crosswise log piles). size: piece width as fraction of a tile, lh: layer height (px at zoom 1).
const STACK = {
  wood: { gx: 4, gy: 1, L: 5, size: .62, lh: 4.2, alt: 1 }, stone: { gx: 3, gy: 3, L: 4, size: .34, lh: 6.5 }, iron: { gx: 4, gy: 2, L: 3, size: .42, lh: 4, alt: 1 },
  wheat: { gx: 3, gy: 3, L: 2, size: .36, lh: 11 }, flour: { gx: 3, gy: 3, L: 3, size: .34, lh: 7 }, hops: { gx: 3, gy: 3, L: 2, size: .34, lh: 8 }, ale: { gx: 3, gy: 2, L: 3, size: .36, lh: 7, alt: 1 },
  apples: { gx: 2, gy: 2, L: 3, size: .34, lh: 6.4 }, meat: { gx: 3, gy: 3, L: 2, size: .27, lh: 4.8 }, cheese: { gx: 3, gy: 3, L: 4, size: .26, lh: 3.6 }, bread: { gx: 3, gy: 3, L: 3, size: .24, lh: 3.6 },   // food 20 % smaller than v107 – closer to real size
  pitch: { gx: 3, gy: 3, L: 3, size: .3, lh: 7 }, bows: { gx: 4, gy: 1, L: 4, size: .8, lh: 2.6, alt: 1 }, crossbows: { gx: 2, gy: 2, L: 4, size: .46, lh: 4 }, spears: { gx: 5, gy: 1, L: 3, size: 1, lh: 2.2, alt: 1 }, pikes: { gx: 5, gy: 1, L: 3, size: 1.1, lh: 2.2, alt: 1 },
  swords: { gx: 4, gy: 1, L: 4, size: .7, lh: 2.2, alt: 1 }, maces: { gx: 3, gy: 3, L: 2, size: .34, lh: 4.5 }, leather: { gx: 2, gy: 2, L: 4, size: .46, lh: 5 }, armor: { gx: 2, gy: 2, L: 4, size: .46, lh: 6 },
};
const SPOS = {};
function stackPositions(gx, gy) { const k = gx + 'x' + gy; if (SPOS[k]) return SPOS[k]; const a = []; for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) a.push([.1 + .8 * (i + .5) / gx, .1 + .8 * (j + .5) / gy]); a.sort((p, q) => (p[0] + p[1]) - (q[0] + q[1])); return (SPOS[k] = a); }
const STKC = new Map();   // a full stack of goods drawn once into a small picture, per good, count and zoom step
function stackSprite(r, cnt, zq) {
  const key = r + '|' + cnt + '|' + zq + '|' + DPR; let o = STKC.get(key); if (o) return o;
  const S = STACK[r], im = IMG['it_' + r], per = S.gx * S.gy, w = TW * zq * S.size, h = w * im.height / im.width, L = [];
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let k = 0; k < cnt; k++) {
    const layer = Math.floor(k / per), turn = S.alt && layer % 2 === 1, pos = stackPositions(turn ? S.gy : S.gx, turn ? S.gx : S.gy)[k % per];
    const px = pos[0] - .5, py = pos[1] - .5, x = (px - py) * TW / 2 * zq, y = (px + py) * TH / 2 * zq + 3 * zq - layer * S.lh * zq;
    L.push([x, y, turn]); x0 = Math.min(x0, x - w / 2); x1 = Math.max(x1, x + w / 2); y0 = Math.min(y0, y - h); y1 = Math.max(y1, y);
  }
  const c = document.createElement('canvas'); c.width = Math.ceil((x1 - x0) * DPR) + 2; c.height = Math.ceil((y1 - y0) * DPR) + 2;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.setTransform(DPR, 0, 0, DPR, (1 - x0 * DPR), (1 - y0 * DPR));
  for (const [x, y, turn] of L) { if (turn) { g.save(); g.translate(x, 0); g.scale(-1, 1); g.drawImage(im, -w / 2, y - h, w, h); g.restore(); } else g.drawImage(im, x - w / 2, y - h, w, h); }
  o = { c, x0: x0 - 1 / DPR, y0: y0 - 1 / DPR };
  if (STKC.size > 300) STKC.clear(); STKC.set(key, o); return o;
}
function drawItemStack(tx, ty, r, n, cap, tNew) {
  const S = STACK[r], im = IMG['it_' + r]; if (!S || !im) return false;
  const per = S.gx * S.gy, total = per * S.L, unit = cap / total, cnt = Math.min(total, Math.ceil(n / unit - 1e-9)), z = cam.z;
  const fresh = tNew != null && G.t - tNew < .3 ? 1 - (G.t - tNew) / .3 : 0;
  if (!fresh && !FLK && cnt > 0 && im.width) {   // the usual case: one picture instead of one per crate
    const zq = Math.round(z * 20) / 20 || .05, f = z / zq, o = stackSprite(r, cnt, zq), a = toScreen(tx + .5, ty + .5);
    ctx.drawImage(o.c, a.x + o.x0 * f, a.y + o.y0 * f, o.c.width / DPR * f, o.c.height / DPR * f); return true;
  }
  for (let k = 0; k < cnt; k++) {
    const layer = Math.floor(k / per), turn = S.alt && layer % 2 === 1, pos = stackPositions(turn ? S.gy : S.gx, turn ? S.gx : S.gy)[k % per];
    const q = toScreen(tx + pos[0], ty + pos[1]), drop = k === cnt - 1 ? fresh * 14 * z : 0;
    drawImg('it_' + r, q.x, q.y + 3 * z - layer * S.lh * z * (1 - FLK * .8) - drop, TW * z * S.size, 1, 1, turn);
  }
  return true;
}
function drawPile(b, i) {
  const s = b.slots && b.slots[i]; if (!s || s.n <= 0) return;
  const per = slotCap(b.type), p = slotPos(b, i), q = toScreen(p.x, p.y + .05), f = Math.min(1, s.n / per);
  if (drawItemStack(p.x - .5, p.y - .5, s.r, s.n, per, s.t)) return;
  if (IMG['good_' + s.r]) { const pop = s.t != null && G.t - s.t < .25 ? 1 + (1 - (G.t - s.t) / .25) * .08 : 1; drawImg('good_' + s.r, q.x, q.y + 8 * cam.z, TW * cam.z * .98 * pop, 1, .3 + .7 * f); }
}
// cows in the dairy yard: they graze, take a few calm steps, stand – each on its own rhythm (render only, never touches the simulation)
const YARD = { x0: .35, x1: 1.85, y0: 1.35, y1: 2.65 };
function drawHerd(b) {
  const now = G.t, dt = clamp(now - (b.cowT ?? now), 0, .2); b.cowT = now;
  if (!b.cows) b.cows = [0, 1, 2].map(i => ({ x: YARD.x0 + .3 + i * .5, y: YARD.y0 + .3 + (i % 2) * .6, st: 'graze', t: 1 + hs(b.id, i) * 4, face: i % 2 ? 1 : -1, ph: hs(i, b.id) * 8 }));
  for (const c of b.cows) {
    c.t -= dt;
    if (c.st === 'walk') {
      const dx = c.tx - c.x, dy = c.ty - c.y, d = Math.hypot(dx, dy), sp = .3 * dt;
      if (d <= sp) { c.x = c.tx; c.y = c.ty; c.st = Math.random() < .7 ? 'graze' : 'stand'; c.t = 3 + Math.random() * 6; }
      else { c.x += dx / d * sp; c.y += dy / d * sp; c.ph += dt * (IMG.cow_walk ? 9 : 6); }
    } else {
      c.ph += dt * (c.st === 'graze' ? 1.4 : 0);
      if (c.t <= 0) {   // pick a spot in the yard that is free of the other cows
        for (let k = 0; k < 8; k++) {
          const tx = YARD.x0 + Math.random() * (YARD.x1 - YARD.x0), ty = YARD.y0 + Math.random() * (YARD.y1 - YARD.y0);
          if (Math.hypot(tx - c.x, ty - c.y) < .45 || b.cows.some(o => o !== c && Math.hypot(tx - (o.tx ?? o.x), ty - (o.ty ?? o.y)) < .5)) continue;
          c.tx = tx; c.ty = ty; c.st = 'walk'; c.face = (tx - ty) - (c.x - c.y) >= 0 ? 1 : -1; break;
        }
        if (c.st !== 'walk') c.t = 1.5;
      }
    }
  }
  const z = cam.z, W0 = 30 * z;
  for (const c of b.cows.slice().sort((p, q) => (p.x + p.y) - (q.x + q.y))) {
    const p = toScreen(b.x + c.x, b.y + c.y);
    ctx.fillStyle = 'rgba(40,20,5,.25)'; ctx.beginPath(); ctx.ellipse(p.x + 2 * z, p.y + 1 * z, 13 * z, 4.5 * z, 0, 0, 7); ctx.fill();
    const sh = c.st === 'walk' ? IMG.cow_walk : c.st === 'graze' ? IMG.cow_graze : null;
    ctx.save(); ctx.translate(p.x, p.y + 2 * z); if (c.face < 0) ctx.scale(-1, 1);
    if (sh) { const fw = sh.width / 8, fh = sh.height, f = Math.floor(c.ph) % 8, h = W0 * fh / fw; ctx.drawImage(sh, f * fw, 0, fw, fh, -W0 / 2, -h, W0, h); }
    else if (IMG.cow) {   // no frames yet: a calm sway while walking, the head dips while grazing
      const h = W0 * .92 * IMG.cow.height / IMG.cow.width;
      if (c.st === 'walk') { ctx.translate(0, -Math.abs(Math.sin(c.ph * .9)) * 1.4 * z); ctx.rotate(Math.sin(c.ph * .9) * .035); }
      else if (c.st === 'graze') { ctx.translate(W0 * .3, 0); ctx.rotate(.05 + Math.sin(c.ph * 1.3) * .035); ctx.translate(-W0 * .3, 0); }
      ctx.drawImage(IMG.cow, -W0 * .46, -h, W0 * .92, h);
    }
    ctx.restore();
  }
}
function drawStacks(b) {
  const sl = b.slots; if (!sl) return;
  const per = slotCap(b.type), order = sl.map((s, i) => i).sort((a, c) => (a % 3 + Math.floor(a / 3)) - (c % 3 + Math.floor(c / 3)));
  for (const i of order) {
    const s = sl[i]; if (!s || s.n <= 0) continue;
    const im = IMG['good_' + s.r], p = slotPos(b, i), q = toScreen(p.x, p.y + .05), f = Math.min(1, s.n / per);
    if (drawItemStack(p.x - .5, p.y - .5, s.r, s.n, per, s.t)) continue;
    if (im) {
      const w = TW * cam.z * 1.02, pop = s.t != null && G.t - s.t < .25 ? 1 + (1 - (G.t - s.t) / .25) * .08 : 1;
      drawImg('good_' + s.r, q.x, q.y + 8 * cam.z, w * pop, 1, .3 + .7 * f);
    } else {
      const ic = IMG['icon_' + s.r]; if (!ic) continue; const w = 20 * cam.z, lv = Math.max(1, Math.ceil(f * 3));
      for (let k = 0; k < lv; k++) ctx.drawImage(ic, q.x - w / 2, q.y - w * .8 - k * 7 * cam.z, w, w);
    }
  }
}
function drawFlat(b, ghost, alpha = 1) {
  const kind = B[b.type].flat, z = cam.z;
  if (kind === 'tunnel') return;   // drawn with its tunnel
  if (!ghost && kind === 'pit' && hostile(b.team, ME)) return;
  ctx.globalAlpha = (alpha ?? 1) * (ghost ? .7 : .35 + .65 * Math.min(1, b.built));
  if (kind === 'moat' && !ghost && b.built < 1) {   // marked: pegged outline, the dug earth darkens as the work goes on
    ctx.globalAlpha = alpha ?? 1;
    tileDiamond(b.x + .04, b.y + .04, .92, 'rgba(120,85,45,' + (.2 + .5 * b.built).toFixed(2) + ')', null);
    if (b.built > .05) tileDiamond(b.x + .5 - .42 * b.built, b.y + .5 - .42 * b.built, .84 * b.built, 'rgba(62,42,20,.8)', null);
    const c = [toScreen(b.x + .06, b.y + .06), toScreen(b.x + .94, b.y + .06), toScreen(b.x + .94, b.y + .94), toScreen(b.x + .06, b.y + .94)];
    ctx.setLineDash([4 * z, 3 * z]); ctx.strokeStyle = 'rgba(40,150,170,.95)'; ctx.lineWidth = 1.6 * z; ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y); for (const q of c.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
    ctx.globalAlpha = 1; return;
  }
  if (kind === 'moat') {
    const body = () => { tileDiamond(b.x - .02, b.y - .02, 1.04, '#2f8c99', null); tileDiamond(b.x + .1, b.y + .1, .8, '#2a7f8d', null); };
    const m = toScreen(b.x + .5, b.y + .5), w = Math.sin(G.t * 2 + b.x + b.y) * 2 * z;
    if (!ghost && alpha === 1 && b.built >= 1 && !G.edit && (ctx === MAINCTX || ctx === GLX)) {   // the water is drawn once per zoom step, only the ripple moves
      const zq = Math.round(z * 20) / 20 || .05, sig = zq + '|' + DPR; let e = MOATC.get(b.id);
      if (!e || e.sig !== sig) e = tileBake(MOATC, b, zq, sig, body, 2);
      if (e) { const A = toScreen(b.x + .5, b.y + .5, 0), f = z / zq; e.used = frame.at || 0; ctx.drawImage(e.c, A.x + e.ox * f, A.y + e.oy * f, e.w * f, e.h * f); }
      else body();
      const wq = Math.round(w / zq * 2) / 2, c = vsprite('r' + zq + ',' + wq, 20 * zq + 4, 10 * zq + 4, 10 * zq + 2, 6 * zq + 2, g => { g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-8 * zq, wq * zq * .3); g.quadraticCurveTo(0, -3 * zq + wq * zq, 8 * zq, 0); g.stroke(); });
      const f = z / zq; ctx.drawImage(c, m.x - c.ox * f, m.y - c.oy * f, c.cw * f, c.ch * f);
    } else {
      body();
      ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(m.x - 8 * z, m.y + w * .3); ctx.quadraticCurveTo(m.x, m.y - 3 * z + w, m.x + 8 * z, m.y); ctx.stroke();
    }
    if (b.hp < b.maxhp) { tileDiamond(b.x + .5 - .5 * (1 - b.hp / b.maxhp), b.y + .5 - .5 * (1 - b.hp / b.maxhp), 1 - b.hp / b.maxhp, 'rgba(150,110,60,.85)', null); }
  } else if (kind === 'bridge') {
    tileDiamond(b.x - .02, b.y - .02, 1.04, '#2f8c99', null);
    const m = toScreen(b.x + .5, b.y + .5);
    if (!b.up) {   // plank deck per tile; chains only where the bridge meets a gate or the wall
      const c = [toScreen(b.x + .04, b.y + .04, .12), toScreen(b.x + .96, b.y + .04, .12), toScreen(b.x + .96, b.y + .96, .12), toScreen(b.x + .04, b.y + .96, .12)];
      ctx.fillStyle = '#6b4526'; ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y); for (const q of c.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(30,16,6,.75)'; ctx.lineWidth = 1.4 * z; ctx.stroke();
      const nb = (dx, dy) => { const o = inb(b.x + dx, b.y + dy) && G.occ[(b.y + dy) * N + b.x + dx]; return o && o.type === 'drawbridge'; }, alongX = nb(1, 0) || nb(-1, 0) || bridgeHinge(b)[0] !== 0;
      if (IMG.wood_planks) { const W = IMG.wood_planks.width, P = (a, c) => toScreen(b.x + a, b.y + c, .12); if (alongX) texQuad(IMG.wood_planks, 0, 0, W, W, P(.04, .04), P(.96, .04), P(.04, .96)); else texQuad(IMG.wood_planks, 0, 0, W, W, P(.04, .04), P(.04, .96), P(.96, .04)); }
      ctx.strokeStyle = 'rgba(35,20,8,.6)'; ctx.lineWidth = 1 * z;
      for (let i = 1; i < 5; i++) { const f = i / 5, a = alongX ? toScreen(b.x + .04, b.y + f, .12) : toScreen(b.x + f, b.y + .04, .12), e = alongX ? toScreen(b.x + .96, b.y + f, .12) : toScreen(b.x + f, b.y + .96, .12); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.stroke(); }
      ctx.fillStyle = '#3a3a3a'; for (const f of [.2, .8]) { const a = alongX ? toScreen(b.x + .1, b.y + f, .2) : toScreen(b.x + f, b.y + .1, .2), e = alongX ? toScreen(b.x + .9, b.y + f, .2) : toScreen(b.x + f, b.y + .9, .2); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.lineWidth = 1.6 * z; ctx.strokeStyle = '#4a4a4a'; ctx.stroke(); }
    } else {   // raised: the deck stands upright on the edge towards the gate – whichever way the bridge faces
      const [hx, hy] = bridgeHinge(b), e0 = hx > 0 ? [1, 0] : hx < 0 ? [0, 0] : hy > 0 ? [0, 1] : [0, 0], e1 = hx > 0 ? [1, 1] : hx < 0 ? [0, 1] : hy > 0 ? [1, 1] : [1, 0];
      const A = toScreen(b.x + e0[0], b.y + e0[1], .1), Bq = toScreen(b.x + e1[0], b.y + e1[1], .1), A2 = toScreen(b.x + e0[0], b.y + e0[1], 1.9), B2 = toScreen(b.x + e1[0], b.y + e1[1], 1.9);
      if (IMG.wood_planks) { const W = IMG.wood_planks.width; texQuad(IMG.wood_planks, 0, 0, W, W, A2, B2, A); } else polyFill([A2, B2, Bq, A], '#6b4526');
      polyFill([A2, B2, Bq, A], hx > 0 || hy < 0 ? 'rgba(20,10,0,.28)' : 'rgba(20,10,0,.12)');
      ctx.strokeStyle = 'rgba(25,14,6,.9)'; ctx.lineWidth = 1.3 * z; ctx.beginPath(); ctx.moveTo(A2.x, A2.y); ctx.lineTo(B2.x, B2.y); ctx.lineTo(Bq.x, Bq.y); ctx.lineTo(A.x, A.y); ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = '#3c3c3c'; ctx.lineWidth = 1.5 * z; ctx.setLineDash([2.5 * z, 1.5 * z]);   // chains up to the gatehouse
      for (const [p, q] of [[A2, [e0[0] + hx * .4, e0[1] + hy * .4]], [B2, [e1[0] + hx * .4, e1[1] + hy * .4]]]) { const g = toScreen(b.x + q[0], b.y + q[1], 2.6); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(g.x, g.y); ctx.stroke(); }
      ctx.setLineDash([]);
    }
  } else if (kind === 'pitch') {
    tileDiamond(b.x + .05, b.y + .05, .9, 'rgba(22,18,14,.9)', null);
    const m = toScreen(b.x + .4, b.y + .4); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.beginPath(); ctx.ellipse(m.x, m.y, 8 * z, 3 * z, 0, 0, 7); ctx.fill();
  } else if (kind === 'pit') {
    tileDiamond(b.x + .15, b.y + .15, .7, 'rgba(70,45,20,.75)', 'rgba(40,20,5,.8)');
    const m = toScreen(b.x + .5, b.y + .5); ctx.strokeStyle = '#d8c9a8'; ctx.lineWidth = 1.5 * z;
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(m.x + i * 5 * z, m.y + 3 * z); ctx.lineTo(m.x + i * 5 * z + 1, m.y - 6 * z); ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
}
function bridgeHinge(b) {   // the side where the bridge meets gatehouse or wall
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const o = inb(b.x + dx, b.y + dy) && G.occ[(b.y + dy) * N + b.x + dx]; if (o && o.kind === 'b' && o.type !== 'drawbridge' && (WALK_Z[o.type] != null || GATES.includes(o.type))) return [dx, dy]; }
  return [0, -1];
}
function drawLadder(l) {   // two rails from the ground to the top edge of the wall face, leaning out a little
  const o = G.occ[l.wy * N + l.wx], zt = (o && WALK_Z[o.type] || 2) * FL(), z = cam.z;
  let dx = Math.sign(l.wx - l.x), dy = Math.sign(l.wy - l.y); if (dx && dy) dy = 0;
  const tx = dy ? 1 : 0, ty = dx ? 1 : 0, off = (hs(l.x * 3, l.y * 5) - .5) * .3;
  const ex = l.x + .5 + dx * .5 + tx * off, ey = l.y + .5 + dy * .5 + ty * off;   // where the ladder touches the wall
  const rail = s => [toScreen(ex - dx * .55 + tx * s, ey - dy * .55 + ty * s, 0), toScreen(ex + dx * .04 + tx * s, ey + dy * .04 + ty * s, zt + .18)];
  const [a0, b0] = rail(-.14), [a1, b1] = rail(.14);
  ctx.save(); ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 2 * z; const s0 = toScreen(ex - dx * .55, ey - dy * .55, 0), s1 = toScreen(ex + dx * .3 + .35, ey + dy * .3 + .2, 0); ctx.beginPath(); ctx.moveTo(s0.x, s0.y); ctx.lineTo(s1.x, s1.y); ctx.stroke();
  const n = Math.max(5, Math.round(zt * 3.2));
  ctx.strokeStyle = '#5e3f20'; ctx.lineWidth = 1.6 * z;
  for (let i = 1; i < n; i++) { const k = i / n; ctx.beginPath(); ctx.moveTo(a0.x + (b0.x - a0.x) * k, a0.y + (b0.y - a0.y) * k); ctx.lineTo(a1.x + (b1.x - a1.x) * k, a1.y + (b1.y - a1.y) * k); ctx.stroke(); }
  for (const [a, b] of [[a0, b0], [a1, b1]]) { ctx.strokeStyle = '#3e2810'; ctx.lineWidth = 3 * z; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 1.6 * z; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  ctx.fillStyle = myTeamCol(l.team); ctx.beginPath(); ctx.moveTo(b0.x, b0.y - 2 * z); ctx.lineTo(b0.x + 7 * z, b0.y + 1 * z); ctx.lineTo(b0.x, b0.y + 3 * z); ctx.fill();
  ctx.restore();
}
function spriteOf(b, ghost) {   // crop fields show their growth stage: bare → sprouts → green → ripe
  if (b.type === 'bearpit') return 'bearplace';
  if (b.type === 'kennel' && IMG.cage) return !ghost && IMG.cage_open && (b.dogs === 0 || G.units.some(u => u.type === 'dog' && u.team === b.team && Math.abs(u.x - b.x) + Math.abs(u.y - b.y) < 30)) ? 'cage_open' : 'cage';
  if (B[b.type] && B[b.type].spr) return B[b.type].spr;
  if (ghost || !FARMS[b.type] || b.built < 1) return b.type;
  const g = b.grow || 0, st = g < .28 ? 0 : g < .58 ? 1 : g < .88 ? 2 : 3, n = b.type + '_' + st;
  return st < 3 && IMG[n] ? n : b.type;
}
function drawGroundPlan(b, k) {   // flat view: every building becomes a low block on its footprint with a small emblem
  const d = B[b.type], z = cam.z, castle = WALK_Z[b.type] != null, hh = (castle ? 9 : 4) * z;
  const P = (x, y) => toScreen(x, y), c = [P(b.x, b.y), P(b.x + b.s, b.y), P(b.x + b.s, b.y + b.s), P(b.x, b.y + b.s)];
  const top = castle ? ['#c9b493', '#a8916d', '#8a7454'] : d.wood ? ['#a8794a', '#86592f', '#6a4422'] : ['#d2b98d', '#b0956a', '#8f764f'];
  ctx.globalAlpha = k;
  ctx.fillStyle = top[2]; ctx.beginPath(); ctx.moveTo(c[3].x, c[3].y); ctx.lineTo(c[2].x, c[2].y); ctx.lineTo(c[2].x, c[2].y - hh); ctx.lineTo(c[3].x, c[3].y - hh); ctx.closePath(); ctx.fill();
  ctx.fillStyle = top[1]; ctx.beginPath(); ctx.moveTo(c[1].x, c[1].y); ctx.lineTo(c[2].x, c[2].y); ctx.lineTo(c[2].x, c[2].y - hh); ctx.lineTo(c[1].x, c[1].y - hh); ctx.closePath(); ctx.fill();
  ctx.fillStyle = top[0]; ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y - hh); for (const q of c.slice(1)) ctx.lineTo(q.x, q.y - hh); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = b.team === ME ? 'rgba(40,24,8,.75)' : myTeamCol(b.team); ctx.lineWidth = 1.2 * z; ctx.stroke();
  if (castle && b.type === 'wall') { ctx.fillStyle = 'rgba(90,70,45,.5)'; const m = P(b.x + .5, b.y + .5); ctx.fillRect(m.x - 3 * z, m.y - hh - 1.5 * z, 6 * z, 2 * z); }
  if (b.s >= 2 && IMG[b.type]) { const m = P(b.x + b.s / 2, b.y + b.s / 2), iw = b.s * TW * z * .42; ctx.globalAlpha = k * .9; drawImg(b.type, m.x, m.y - hh + iw * .28, iw, k * .9); }
  if (b.burn > 0 && !castle) { const m = P(b.x + b.s / 2, b.y + b.s / 2); drawFlames(m.x, m.y - hh, z * .8, b.id); }
  ctx.globalAlpha = 1;
}
function drawTether(b, ghost, alpha = 1) {   // a tethering post with rope and iron ring, a heap of hay and a small water trough
  const z = cam.z, c = toScreen(b.x + b.s / 2, b.y + b.s / 2), a0 = (alpha ?? 1) * (ghost ? .7 : .35 + .65 * Math.min(1, b.built ?? 1));
  ctx.globalAlpha = a0;
  ctx.fillStyle = 'rgba(140,100,60,.35)'; ctx.beginPath(); ctx.ellipse(c.x, c.y + 2 * z, 26 * z, 12 * z, 0, 0, 7); ctx.fill();   // trodden ground
  // hay heap (back left)
  const hx = c.x - 13 * z, hy = c.y - 2 * z;
  ctx.fillStyle = 'rgba(60,40,10,.25)'; ctx.beginPath(); ctx.ellipse(hx + 2 * z, hy + 2 * z, 10 * z, 4 * z, 0, 0, 7); ctx.fill();
  for (const [dx, dy, rx, ry, col] of [[0, -3, 9, 6, '#c99a36'], [-3, -5, 6, 4.5, '#d9b34a'], [3, -6, 5.5, 4, '#e2c25c'], [0, -8, 4, 3, '#ecd27a']]) { ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(hx + dx * z, hy + dy * z, rx * z, ry * z, 0, 0, 7); ctx.fill(); }
  ctx.strokeStyle = 'rgba(150,110,30,.8)'; ctx.lineWidth = .8 * z; for (let i = 0; i < 7; i++) { const a = -2.6 + i * .35; ctx.beginPath(); ctx.moveTo(hx + Math.cos(a) * 3 * z, hy - 5 * z + Math.sin(a) * 2 * z); ctx.lineTo(hx + Math.cos(a) * 9 * z, hy - 4 * z + Math.sin(a) * 5 * z); ctx.stroke(); }
  // water trough (front right)
  const tx = c.x + 9 * z, ty = c.y + 5 * z, tw = 10 * z, td = 4 * z, th = 4 * z;
  ctx.fillStyle = '#4b3018'; ctx.beginPath(); ctx.moveTo(tx - tw, ty); ctx.lineTo(tx, ty + td); ctx.lineTo(tx, ty + td - th); ctx.lineTo(tx - tw, ty - th); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#6b4526'; ctx.beginPath(); ctx.moveTo(tx, ty + td); ctx.lineTo(tx + tw, ty); ctx.lineTo(tx + tw, ty - th); ctx.lineTo(tx, ty + td - th); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#8a6036'; ctx.beginPath(); ctx.moveTo(tx - tw, ty - th); ctx.lineTo(tx, ty + td - th); ctx.lineTo(tx + tw, ty - th); ctx.lineTo(tx, ty - td - th); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#4fa3c7'; ctx.beginPath(); ctx.moveTo(tx - tw * .75, ty - th); ctx.lineTo(tx, ty + td * .75 - th); ctx.lineTo(tx + tw * .75, ty - th); ctx.lineTo(tx, ty - td * .75 - th); ctx.closePath(); ctx.fill();
  // the post with an iron ring and a rope
  const px = c.x + 1 * z, py = c.y - 1 * z, ph = 24 * z;
  ctx.fillStyle = 'rgba(40,20,5,.3)'; ctx.beginPath(); ctx.ellipse(px + 4 * z, py + 1 * z, 5 * z, 2 * z, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#5a3a1e'; ctx.fillRect(px - 2.2 * z, py - ph, 2.2 * z, ph); ctx.fillStyle = '#3e2712'; ctx.fillRect(px, py - ph, 2 * z, ph);
  ctx.fillStyle = '#7a5530'; ctx.beginPath(); ctx.ellipse(px, py - ph, 2.3 * z, 1.1 * z, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#2d2d2d'; ctx.lineWidth = 1.2 * z; ctx.beginPath(); ctx.arc(px + 2.6 * z, py - ph * .62, 1.8 * z, 0, 7); ctx.stroke();
  const ox = (G.oxen || []).find(o => o.tether === b.id), home = ox && !ox.moving && Math.hypot(ox.x - b.x - .5, ox.y - b.y - .5) < 2.6;
  ctx.strokeStyle = '#a07a46'; ctx.lineWidth = 1.1 * z; ctx.beginPath(); ctx.moveTo(px + 2.6 * z, py - ph * .62);
  if (home) { const q = toScreen(ox.x, ox.y); ctx.quadraticCurveTo((px + q.x) / 2, Math.max(py, q.y) - 2 * z, q.x + 10 * z * ((ox.oface ?? 1) > 0 ? 1 : -1), q.y - 12 * z); }
  else ctx.quadraticCurveTo(px + 7 * z, py - ph * .2, px + 5 * z, py + 1 * z);
  ctx.stroke();
  if (!ghost && b.built >= 1) { const wv = Math.sin(G.t * 4 + b.id) * 1.5 * z; ctx.fillStyle = myTeamCol(b.team); ctx.beginPath(); ctx.moveTo(px - .2 * z, py - ph - 1 * z); ctx.lineTo(px + 8 * z, py - ph + 1.5 * z + wv); ctx.lineTo(px - .2 * z, py - ph + 4 * z); ctx.fill(); }
  ctx.globalAlpha = 1;
  if (!ghost && (b.hp < b.maxhp || G.selB === b || G.hoverObj === b)) hpBar(c.x, c.y - 34 * z, 30, b.hp / b.maxhp, b.team);
}
const WALL_NB = (X, Y) => { const o = inb(X, Y) && G.occ[Y * N + X]; if (o && o.kind === 'b' && WALK_Z[o.type] != null && o.type !== 'stairs') return o; const gw = G.ghostW && G.ghostW.get(X + ',' + Y); return gw || null; };
const IS_WALL = o => o && (o.type === 'wall' || o.type === 'lowwall');
function texQuad(im, sx, sy, sw, sh, P0, P1, P3) {   // map an image rectangle onto the parallelogram P0 (top-left), P1 (top-right), P3 (bottom-left)
  ctx.save(); ctx.transform(P1.x - P0.x, P1.y - P0.y, P3.x - P0.x, P3.y - P0.y, P0.x, P0.y); ctx.drawImage(im, sx, sy, sw, sh, 0, 0, 1.004, 1.004); ctx.restore();
}
function polyFill(pts, col) { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.closePath(); ctx.fill(); }
const WALLC = new Map(), STAIRC = new Map(), MOATC = new Map(); var WTRK = null, WSCR = null;   // var: toScreen reads WTRK and may run before this line
// Small shapes drawn once into a picture (shadows, flags): copying a picture costs far less than filling a shape every frame
const VSC = new Map();
function vsprite(key, w, h, ox, oy, draw) {
  const k = key + '|' + DPR; let c = VSC.get(k);
  if (!c) { c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w * DPR)); c.height = Math.max(1, Math.ceil(h * DPR)); const g = c.getContext('2d'); g.setTransform(DPR, 0, 0, DPR, ox * DPR, oy * DPR); draw(g); c.ox = ox; c.oy = oy; c.cw = c.width / DPR; c.ch = c.height / DPR; if (VSC.size > 1500) VSC.clear(); VSC.set(k, c); }
  return c;
}
function shadowEll(x, y, rx, ry, col) {   // a soft ground shadow, sizes in half pixels
  const qx = Math.max(.5, Math.round(rx * 2) / 2), qy = Math.max(.5, Math.round(ry * 2) / 2);
  const c = vsprite('e' + qx + ',' + qy + col, qx * 2 + 4, qy * 2 + 4, qx + 2, qy + 2, g => { g.fillStyle = col; g.beginPath(); g.ellipse(0, 0, qx, qy, 0, 0, 7); g.fill(); });
  ctx.drawImage(c, x - c.ox, y - c.oy, c.cw, c.ch);
}
function flagSprite(px, py, col, z, wv) {   // the team pennant on a building: pole and flag, the wave in half-pixel steps
  const zq = Math.round(z * 20) / 20 || .05, wq = Math.round(wv / zq * 2) / 2, f = z / zq;
  const c = vsprite('f' + col + zq + ',' + wq, 16 * zq, 26 * zq, 2 * zq, 9 * zq, g => {
    g.strokeStyle = '#3b2716'; g.lineWidth = 1.5 * zq; g.beginPath(); g.moveTo(0, 14 * zq); g.lineTo(0, -6 * zq); g.stroke();
    g.fillStyle = col; g.beginPath(); g.moveTo(0, -6 * zq); g.lineTo(12 * zq, -3 * zq + wq * zq); g.lineTo(0, 1 * zq); g.fill(); });
  ctx.drawImage(c, px - c.ox * f, py - c.oy * f, c.cw * f, c.ch * f);
}
function wallSig(b, zq) {
  let s = zq + '|' + DPR + '|' + b.type + '|' + Math.round((b.maxhp ? 1 - b.hp / b.maxhp : 0) * 20) + '|';
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) { const o = WALL_NB(b.x + dx, b.y + dy); s += o ? o.type + (o.built >= 1 ? 1 : 0) + ',' : '-,'; }
  const tm = G.teams[b.team]; return s + (tm && tm.keep ? tm.keep.id + ':' + tm.keep.x + ':' + tm.keep.y : 0);
}
function drawWallBlock(b, alpha) {   // a finished wall tile is drawn once into a small picture per zoom step and then only copied
  if (alpha !== 1 || FLK || b.built < 1 || G.edit || (G.ghostW && G.ghostW.size) || (ctx !== MAINCTX && ctx !== GLX)) return wallBlock0(b, alpha);
  const z = cam.z, zq = Math.round(z * 20) / 20 || .05; let e = WALLC.get(b.id);
  if (!e || e.zq !== zq || e.bv !== G.bver || e.hp !== b.hp || e.dpr !== DPR) {   // something may have changed: compare the full description
    const sig = wallSig(b, zq); if (!e || e.sig !== sig) { e = tileBake(WALLC, b, zq, sig, () => wallBlock0(b, 1)); if (!e) return wallBlock0(b, alpha); }
    e.zq = zq; e.bv = G.bver; e.hp = b.hp; e.dpr = DPR;
  }
  const A = toScreen(b.x + .5, b.y + .5, 0), f = z / zq; e.used = frame.at || 0;
  ctx.drawImage(e.c, A.x + e.ox * f, A.y + e.oy * f, e.w * f, e.h * f);
}
function tileBake(cache, b, zq, sig, drawFn, padPx) {   // padPx: room around the shape (walls need some for their cracks)
  const zs = cam.z, ctx0 = ctx; let e = null;
  try {
    cam.z = zq;
    const A = toScreen(b.x + .5, b.y + .5, 0), sw = Math.ceil(6 * TW * zq), sh = Math.ceil(16 * TH * zq), ax = sw / 2, ay = sh * .72;
    if (!WSCR) { WSCR = document.createElement('canvas'); WSCR.g = WSCR.getContext('2d'); }
    if (WSCR.width < sw * DPR || WSCR.height < sh * DPR) { WSCR.width = Math.max(WSCR.width, Math.ceil(sw * DPR)); WSCR.height = Math.max(WSCR.height, Math.ceil(sh * DPR)); }
    const g = WSCR.g; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, WSCR.width, WSCR.height);
    g.setTransform(DPR, 0, 0, DPR, (ax - A.x) * DPR, (ay - A.y) * DPR); g.imageSmoothingQuality = 'high'; g.globalAlpha = 1;
    WTRK = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }; ctx = g;
    drawFn();
    const T = WTRK, pad = padPx ?? 3 + 18 * zq;
    if (!(T.x1 > T.x0)) return null;
    const x0 = Math.max(T.x0 - pad - A.x + ax, 0), y0 = Math.max(T.y0 - pad - A.y + ay, 0), x1 = Math.min(T.x1 + pad - A.x + ax, sw), y1 = Math.min(T.y1 + pad - A.y + ay, sh);
    const c = (cache.get(b.id) || {}).c || document.createElement('canvas'), w = x1 - x0, h = y1 - y0;
    c.width = Math.ceil(w * DPR); c.height = Math.ceil(h * DPR);
    c.__v = (c.__v || 0) + 1; const cg = c.getContext('2d'); cg.drawImage(WSCR, Math.floor(x0 * DPR), Math.floor(y0 * DPR), c.width, c.height, 0, 0, c.width, c.height);
    e = { c, sig, ox: Math.floor(x0 * DPR) / DPR - ax, oy: Math.floor(y0 * DPR) / DPR - ay, w: c.width / DPR, h: c.height / DPR };
    if (cache.size > 2500) cache.clear(); cache.set(b.id, e);
  } catch (er) { reportErr('wall cache', er); e = null; }
  finally { ctx = ctx0; WTRK = null; cam.z = zs; }
  return e;
}
function wallBlock0(b, alpha) {   // one tile of wall as part of a solid body: closed where no equal wall continues; towers and gates get a short joining piece
  const x = b.x, y = b.y, hz = WALK_Z[b.type] || 2, low = b.type === 'lowwall', S0 = IMG.wall_stone, S1 = IMG.wall_top;
  const done = b.built >= 1, P = (a, c, z) => { const q = toScreen(a, c, z); if (WTRK) { if (q.x < WTRK.x0) WTRK.x0 = q.x; if (q.x > WTRK.x1) WTRK.x1 = q.x; if (q.y < WTRK.y0) WTRK.y0 = q.y; if (q.y > WTRK.y1) WTRK.y1 = q.y; } return q; }, dmg = b.maxhp && done ? 1 - b.hp / b.maxhp : 0, hsh = (k) => hs(x * 3.1 + k, y * 1.7 - k), zf = cam.z;
  ctx.save(); ctx.globalAlpha *= alpha;
  const nb = [WALL_NB(x, y - 1), WALL_NB(x + 1, y), WALL_NB(x, y + 1), WALL_NB(x - 1, y)];   // N E S W
  const flush = nb.map(o => IS_WALL(o) && (WALK_Z[o.type] || 2) >= hz - .01 && (o.built >= 1) === done);
  const join = nb.map(o => o && !IS_WALL(o) && !GATES.includes(o.type) ? .26 : 0);   // round tower, keep: reach into it so no gap shows; gates are square and cover the joint
  const gside = nb.map(o => !!(o && GATES.includes(o.type)));
  const x0 = x - join[3], x1 = x + 1 + join[1], y0 = y - join[0], y1 = y + 1 + join[2];
  const b10 = P(x1, y0, 0), b11 = P(x1, y1, 0), b01 = P(x0, y1, 0), t00 = P(x0, y0, hz), t10 = P(x1, y0, hz), t11 = P(x1, y1, hz), t01 = P(x0, y1, hz);
  // ground: cast shadow to the lower right (same sun as the houses) and a narrow contact shadow on the lit side
  if (FLK < .5) {
    if (!flush[1] && !join[1]) { const L = low ? .6 : 1.15, s0 = P(x1, y0, 0), s1 = P(x1 + L, y0 + L * .35, 0), s2 = P(x1 + L, y1 + L * .35, 0), s3 = P(x1, y1, 0); polyFill([s0, s1, s2, s3], 'rgba(55,28,6,.30)'); }
    if (!flush[2] && !join[2]) { const c0 = P(x0, y1, 0), c1 = P(x1, y1, 0), c2 = P(x1 + .1, y1 + .16, 0), c3 = P(x0 + .1, y1 + .16, 0); polyFill([c0, c1, c2, c3], 'rgba(55,28,6,.24)'); }
  }
  const face = (T0, T1, B0, u0, shade) => {   // stone courses follow the world position, so long walls read as one surface
    const B1 = { x: T1.x + B0.x - T0.x, y: T1.y + B0.y - T0.y };
    if (S0) { const sw = S0.width / 2, sh = Math.min(S0.height, sw * hz * .9); texQuad(S0, (u0 & 1) * sw, (S0.height - sh) * (low ? .3 : 0), sw, sh, T0, T1, B0); }
    else polyFill([T0, T1, B1, B0], '#c9a46a');
    polyFill([T0, T1, B1, B0], shade);
    const gr = ctx.createLinearGradient(0, T0.y, 0, B0.y); gr.addColorStop(0, 'rgba(255,236,200,.14)'); gr.addColorStop(.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(55,30,8,.38)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(T0.x, T0.y); ctx.lineTo(T1.x, T1.y); ctx.lineTo(B1.x, B1.y); ctx.lineTo(B0.x, B0.y); ctx.closePath(); ctx.fill();
    const k = .12, M0 = { x: B0.x + (T0.x - B0.x) * k, y: B0.y + (T0.y - B0.y) * k }, M1 = { x: B1.x + (T1.x - B1.x) * k, y: B1.y + (T1.y - B1.y) * k };
    polyFill([M0, M1, B1, B0], 'rgba(70,42,14,.22)');   // coarser footing course
    ctx.strokeStyle = 'rgba(70,42,14,.28)'; ctx.lineWidth = Math.max(.6, .8 * zf); ctx.beginPath(); ctx.moveTo(M0.x, M0.y); ctx.lineTo(M1.x, M1.y); ctx.stroke();
    if (dmg > .4) {   // cracks
      ctx.strokeStyle = 'rgba(40,25,12,.75)'; ctx.lineWidth = Math.max(1, 1.4 * zf); ctx.beginPath();
      for (let k = 0; k < (dmg > .7 ? 3 : 1); k++) { const u = .2 + hsh(k + u0) * .6; let px = T0.x + (T1.x - T0.x) * u, py = T0.y + (T1.y - T0.y) * u; ctx.moveTo(px, py); for (let s = 0; s < 4; s++) { px += (hsh(k * 7 + s) - .5) * 8 * zf; py += (B0.y - T0.y) * .22; ctx.lineTo(px, py); } }
      ctx.stroke();
    }
  };
  if (!flush[2]) face(t01, t11, b01, x, 'rgba(40,20,0,.04)');   // sunny side
  if (!flush[1]) face(t10, t11, b10, y, 'rgba(35,16,0,.40)');   // shadow side
  if (S1) { const sw = S1.width / 2; texQuad(S1, (x & 1) * sw, (y & 1) * sw, sw, sw, t00, t10, t01); } else polyFill([t00, t10, t11, t01], '#d8b77c');
  polyFill([t00, t10, t11, t01], 'rgba(255,240,210,.08)');
  ctx.lineWidth = Math.max(1, 1.3 * zf); ctx.beginPath(); ctx.strokeStyle = 'rgba(255,244,214,.55)';   // a clear light edge on top where the wall ends
  if (!flush[2] && !join[2]) { ctx.moveTo(t01.x, t01.y); ctx.lineTo(t11.x, t11.y); } if (!flush[1] && !join[1]) { ctx.moveTo(t10.x, t10.y + .5); ctx.lineTo(t11.x, t11.y + .5); } ctx.stroke();
  // battlements on the outer side (away from the own keep) and on wall ends; inside a low parapet
  const tone = (c, k) => { const v = 1 + (hsh(k) - .5) * .09; return `rgb(${Math.round(c[0] * v)},${Math.round(c[1] * v)},${Math.round(c[2] * v)})`; };
  const merlon = (cx, cy, dx, dy, nx, ny, mh, w, dep, kk) => {   // block standing on (cx,cy), long along (dx,dy), deep along (nx,ny)
    const c = [[cx - dx * w, cy - dy * w], [cx + dx * w, cy + dy * w], [cx + dx * w + nx * dep, cy + dy * w + ny * dep], [cx - dx * w + nx * dep, cy - dy * w + ny * dep]];
    const top = c.map(([a, e]) => P(a, e, hz + mh)), bot = c.map(([a, e]) => P(a, e, hz)), mx0 = (c[0][0] + c[2][0]) / 2, my0 = (c[0][1] + c[2][1]) / 2;
    for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
      const ex = (c[i][0] + c[j][0]) / 2 - mx0, ey = (c[i][1] + c[j][1]) / 2 - my0; if (ex + ey <= 0) continue;   // only faces turned to the viewer
      const sunny = ey > ex;   // faces looking along +y get the sun
      polyFill([top[i], top[j], bot[j], bot[i]], sunny ? tone([190, 152, 98], kk) : tone([150, 116, 72], kk));
    }
    polyFill(top, tone([222, 190, 132], kk + 3));
    ctx.strokeStyle = 'rgba(70,45,20,.35)'; ctx.lineWidth = .8; ctx.beginPath(); ctx.moveTo(top[0].x, top[0].y); for (const q of top.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath(); ctx.stroke();
  };
  const parapet = (ax, ay, dx, dy, nx, ny, L) => {
    const dep = .1, hh = .16, c = [[ax, ay], [ax + dx * L, ay + dy * L], [ax + dx * L + nx * dep, ay + dy * L + ny * dep], [ax + nx * dep, ay + ny * dep]];
    const top = c.map(([a, e]) => P(a, e, hz + hh)), bot = c.map(([a, e]) => P(a, e, hz));
    if (nx + ny < 0) polyFill([top[0], top[1], bot[1], bot[0]], Math.abs(dy) > Math.abs(dx) ? '#9a7748' : '#b48d58');
    else polyFill([top[3], top[2], bot[2], bot[3]], Math.abs(dy) > Math.abs(dx) ? '#9a7748' : '#b48d58');
    polyFill(top, '#d2ae74');
  };
  const tm = G.teams[b.team], kc = tm && tm.keep ? bCenter(tm.keep) : null, vx = kc ? x + .5 - kc.x : 0, vy = kc ? y + .5 - kc.y : 0, vl = Math.hypot(vx, vy) || 1;
  const edges = [[x0, y0, 1, 0, 0, 1, x1 - x0, 0], [x0, y0, 0, 1, 1, 0, y1 - y0, 0], [x1, y0, 0, 1, -1, 0, y1 - y0, 1], [x0, y1, 1, 0, 0, -1, x1 - x0, 1]];
  const side = [0, 3, 1, 2], mh = low ? .35 : .5, out = [], isOut = [];
  for (let i = 0; i < 4; i++) { const sd = side[i], [, , , , nx, ny] = edges[i]; isOut[i] = !flush[sd] && !join[sd] && !gside[sd] && (!kc || (-nx * vx - ny * vy) > -.3 * vl); }
  // shared corner stones where two battlement edges meet; the merlons next to the corner step back
  const corners = [[0, 1, x0, y0], [0, 2, x1, y0], [3, 1, x0, y1], [3, 2, x1, y1]].filter(([a, c]) => isOut[a] && isOut[c]);
  const nearCorner = (i, u, L) => corners.some(([a, c, cx, cy]) => (a === i || c === i) && (() => { const [ex, ey, dx, dy] = edges[i], px = ex + dx * u * L, py = ey + dy * u * L; return Math.abs(px - cx) + Math.abs(py - cy) < .3; })());
  for (let i = 0; i < 4; i++) {
    const sd = side[i]; if (flush[sd] || join[sd] || gside[sd]) continue;
    const [ex, ey, dx, dy, nx, ny, L, front] = edges[i];
    out.push([front, () => {
      if (!isOut[i]) return parapet(ex, ey, dx, dy, nx, ny, L);
      const xs = []; for (let u = (Math.round((dx ? ex : ey) * 2) % 2 ? .25 : .25); u < L; u += .5) xs.push(u);   // the same rhythm along the whole section (every half tile)
      for (const u of xs) { if (nearCorner(i, u / L, L)) continue; if (dmg > .55 && hsh(u * 9 + ex + ey) < dmg - .4) continue; merlon(ex + dx * u + nx * .08, ey + dy * u + ny * .08, dx, dy, nx, ny, mh, .16, .14, ex * 7 + ey * 3 + u * 11); }
    }]);
  }
  for (const [ai, ci, cx, cy] of corners) {   // corner stone sits on the outer corner
    const front = ai === 3 || ci === 2 ? 1 : 0, ix = cx === x0 ? 1 : -1, iy = cy === y0 ? 1 : -1;
    out.push([front + .5, () => { if (dmg > .55 && hsh(cx * 5 + cy) < dmg - .4) return; merlon(cx + ix * .2, cy + iy * .06, 1, 0, 0, iy, mh * 1.08, .16, .18, cx * 13 + cy); }]);
  }
  for (const [, f] of out.sort((a, c) => a[0] - c[0])) f();
  ctx.restore();
}
function stoneBox(x0, y0, x1, y1, h, k, riser) {   // one step block: light tread on top, darker riser toward the climber, side in shadow
  const P = (a, c, z) => toScreen(a, c, z), v = 1 + (hs(k * 3.7, k) - .5) * .06, c = (r, g, b) => `rgb(${Math.round(r * v)},${Math.round(g * v)},${Math.round(b * v)})`;
  const t00 = P(x0, y0, h), t10 = P(x1, y0, h), t01 = P(x0, y1, h), t11 = P(x1, y1, h), b10 = P(x1, y0, 0), b01 = P(x0, y1, 0), b11 = P(x1, y1, 0);
  polyFill([t01, t11, b11, b01], riser === 's' ? c(150, 112, 70) : c(196, 160, 108));   // south face
  polyFill([t10, t11, b11, b10], riser === 'e' ? c(128, 94, 58) : c(150, 116, 74));    // east face
  polyFill([t00, t10, t11, t01], c(232, 204, 150));                                     // tread
  ctx.strokeStyle = 'rgba(255,246,220,.75)'; ctx.lineWidth = Math.max(.8, cam.z * .9); ctx.beginPath();
  if (riser === 's') { ctx.moveTo(t01.x, t01.y); ctx.lineTo(t11.x, t11.y); } else if (riser === 'e') { ctx.moveTo(t10.x, t10.y); ctx.lineTo(t11.x, t11.y); } else { ctx.moveTo(t00.x, t00.y); ctx.lineTo(t10.x, t10.y); ctx.moveTo(t00.x, t00.y); ctx.lineTo(t01.x, t01.y); }
  ctx.stroke(); ctx.strokeStyle = 'rgba(60,36,12,.35)'; ctx.lineWidth = .8; ctx.beginPath(); ctx.moveTo(b01.x, b01.y); ctx.lineTo(b11.x, b11.y); ctx.lineTo(b10.x, b10.y); ctx.stroke();
}
function drawStairs(b, alpha) {   // a finished flight of steps is drawn once per zoom step and then copied (like the walls)
  if (alpha === 1 && !FLK && b.built >= 1 && !G.edit && (ctx === MAINCTX || ctx === GLX)) {
    const z = cam.z, zq = Math.round(z * 20) / 20 || .05, nbk = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => { const o = inb(b.x + dx, b.y + dy) && G.occ[(b.y + dy) * N + b.x + dx]; return o && o.kind === 'b' ? o.type + (WALK_Z[o.type] ?? '') : '-'; }).join(','), sig = zq + '|' + DPR + '|' + nbk;
    let e = STAIRC.get(b.id); if (!e || e.sig !== sig) e = tileBake(STAIRC, b, zq, sig, () => drawStairs0(b, 1, true), 3);
    if (e) { const A = toScreen(b.x + .5, b.y + .5, 0), f = z / zq; e.used = frame.at || 0; ctx.drawImage(e.c, A.x + e.ox * f, A.y + e.oy * f, e.w * f, e.h * f); stairsBar(b); return; }
  }
  drawStairs0(b, alpha);
}
function stairsBar(b) { if (b.hp < b.maxhp || G.selB === b || G.hoverObj === b) { const c = toScreen(b.x + .5, b.y + .5, stairsTop(b)); hpBar(c.x, c.y - 10 * cam.z, 26, b.hp / b.maxhp, b.team); } }
function stairsTop(b) { const x = b.x, y = b.y, nb = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => { const o = inb(x + dx, y + dy) && G.occ[(y + dy) * N + x + dx]; return o && o.kind === 'b' && o.type !== 'stairs' && WALK_Z[o.type] != null ? { dx, dy, z: WALK_Z[o.type] } : null; }).filter(Boolean); const to = nb.sort((a, c) => c.z - a.z)[0] || { dx: 0, dy: -1, z: 2 }; return Math.min(to.z > 2.3 ? 2 : to.z, 2.4); }
function drawStairs0(b, alpha, noBar) {   // steps of wall stone rising toward the wall they serve; the top step meets the walkway
  const x = b.x, y = b.y, nb = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => { const o = inb(x + dx, y + dy) && G.occ[(y + dy) * N + x + dx]; return o && o.kind === 'b' && o.type !== 'stairs' && WALK_Z[o.type] != null ? { dx, dy, z: WALK_Z[o.type] } : null; }).filter(Boolean);
  const to = nb.sort((a, c) => c.z - a.z)[0] || { dx: 0, dy: -1, z: 2 }, top = Math.min(to.z > 2.3 ? 2 : to.z, 2.4), n = 6;
  ctx.save(); ctx.globalAlpha *= alpha;
  if (FLK < .5) { const P = (a, c) => toScreen(a, c, 0); polyFill([P(x + 1, y), P(x + 1.7, y + .25), P(x + 1.7, y + 1.25), P(x + 1, y + 1)], 'rgba(55,28,6,.22)'); }
  const steps = [];
  for (let k = 0; k < n; k++) {   // step k: from the far edge toward the wall, each one higher
    const a0 = k / n, a1 = (k + 1) / n, h = top * (k + 1) / n;
    let x0 = x, x1 = x + 1, y0 = y, y1 = y + 1;
    if (to.dx === 1) { x0 = x + a0 * 0; x1 = x + a1; x0 = x + a0; } else if (to.dx === -1) { x1 = x + 1 - a0; x0 = x + 1 - a1; } else if (to.dy === 1) { y0 = y + a0; y1 = y + a1; } else { y1 = y + 1 - a0; y0 = y + 1 - a1; }
    // each step is a full block down to the ground (the stair body), so no gaps show underneath
    steps.push([x0, y0, x1, y1, h, k]);
  }
  steps.sort((p, q) => (p[0] + p[1] + p[2] + p[3]) - (q[0] + q[1] + q[2] + q[3]));
  for (const [x0, y0, x1, y1, h, k] of steps) stoneBox(x0, y0, x1, y1, h, x + y + k, to.dy === -1 ? 's' : to.dx === -1 ? 'e' : null);
  ctx.restore();
  if (!noBar && (b.hp < b.maxhp || G.selB === b || G.hoverObj === b)) { const c = toScreen(x + .5, y + .5, top); hpBar(c.x, c.y - 10 * cam.z, 26, b.hp / b.maxhp, b.team); }
}
function wallUnderGate(b) {   // a wall piece touching a gatehouse is painted just before it, so the gate's facade and towers stay whole
  if (b.type !== 'wall' && b.type !== 'lowwall') return null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const o = inb(b.x + dx, b.y + dy) && G.occ[(b.y + dy) * N + b.x + dx]; if (o && o.kind === 'b' && GATES.includes(o.type)) return Math.min(b.x + b.y + .8, o.x + o.y + 2 * o.s - 1.2 - .02); }
  return null;
}
function drawPlateRect(name, b, alpha, flip) {   // a building picture spread over a (possibly long) footprint
  const [bw, bh] = bWH(b), L = toScreen(b.x, b.y + bh), R = toScreen(b.x + bw, b.y), F = toScreen(b.x + bw, b.y + bh);
  const w = (bw + bh) * TW / 2 * cam.z * (B[b.type].k || 1);
  return drawImg(name, (L.x + R.x) / 2, F.y + (bw + bh) * TH * cam.z * .03, w, alpha, 1, flip);
}
function sheetFrame(im, n, f, x, y, hgt, flip, alpha = 1) { const fw = im.width / n, fh = im.height, w = hgt * fw / fh; ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); if (flip) ctx.scale(-1, 1); ctx.drawImage(im, (f % n) * fw, 0, fw, fh, -w / 2, -hgt, w, hgt); ctx.restore(); }
function drawShow(b) {   // what happens on the place during a performance – derived only from the start time
  const d = B[b.type], t = b.showS >= 0 ? G.t - b.showS : -1, dur = d.show[0], z = cam.z * US, [bw, bh] = bWH(b);
  const cx = b.x + bw / 2, cy = b.y + bh / 2;
  if (b.type === 'bearpit') {   // the bear rests in the shade, and dances when the drum calls
    const im = IMG.bear_dance; if (!im) return; const p = toScreen(cx - .1, cy + .25), f = t >= 0 ? Math.min(15, Math.floor(t / dur * 16)) : 0;
    sheetFrame(im, 16, f, p.x, p.y, 46 * z, false); return;
  }
  if (t < 0) return;
  if (b.type === 'tilt') {   // two riders, ochre and teal, pass each other once on either side of the rail
    const long = b.rot ? bh : bw, sw = b.showV, kn = SHEET.knight;
    for (const k of [0, 1]) {
      const st = k === 0 ? 0 : (b.showV ? .35 : 0), tt = clamp((t - 2 - st) / 8, 0, 1), s = tt < .3 ? tt * tt / .6 : tt - .15, u = clamp(s / .85, 0, 1);
      const along = k === 0 ? .3 + u * (long - .6) : long - .3 - u * (long - .6), lane = k === 0 ? 1.25 : 2.75;
      const wx = b.rot ? b.x + lane : b.x + along, wy = b.rot ? b.y + along : b.y + lane;
      const fade = t < 2 ? t / 2 : tt >= 1 ? Math.max(0, 1 - (t - 10 - st) / 1) : 1; if (fade <= 0) continue;
      const fwd = k === 0, im = kn && (fwd === !b.rot ? kn.walk_se : kn.walk_ne);   // moving +x shows the south-east walk, moving -y the north-east walk
      const col = (k === 0) !== !!sw ? 2 : 0, sh = im && (im[col] || im[4]);
      const p = toScreen(wx, wy), moving = t >= 2 + st && tt < 1;
      if (moving && Math.random() < .25 && FLK < .5) G.fx.push({ type: 'dust', x: wx + rnd(-.2, .2), y: wy + rnd(-.2, .2), z: .1, t: 0, life: .9, r: 7 });   // render-only dust
      if (sh) sheetFrame(sh, 8, moving ? Math.floor(G.t * 16 + k * 3) : 0, p.x, p.y + 2 * z, U.knight.h * z, b.rot ? fwd : !fwd, fade);
    }
    if (t > 5.5 && t < 6.5 && b.cheered !== b.showS) { b.cheered = b.showS; sfx('cheer', cx, cy, .3); }
    return;
  }
  if (b.type === 'maypole') {   // village children walk in, each takes a ribbon, they dance round the pole and walk off again
    const S = SHEET.peasant, crown = toScreen(cx, cy, 3.1), n = 4, dir = b.showV ? -1 : 1, hh = U.peasant.h * z * .74;
    const pos = (i, tt) => {   // where child i is at show time tt (tiles)
      const a0 = i * Math.PI / 2 + .4, R = 1.2, far = 3.2;
      if (tt < 2.4) { const k = clamp(tt / 2.4, 0, 1), r = far - (far - R) * k; return [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r]; }   // walk in
      const spin = Math.min(tt, dur - 2.4) - 2.4, a = a0 + dir * spin * .95;
      if (tt <= dur - 2.4) return [cx + Math.cos(a) * R, cy + Math.sin(a) * R];
      const k = clamp((tt - (dur - 2.4)) / 2.4, 0, 1), r = R + (far - R) * k; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];   // walk off
    };
    const kids = [];
    for (let i = 0; i < n; i++) {
      const tt = t - i * .25; if (tt <= 0 || tt >= dur) continue;
      const [wx, wy] = pos(i, tt), [px2, py2] = pos(i, Math.max(0, tt - .08)), mx = wx - px2, my = wy - py2;
      const fade = Math.min(1, tt / .7, (dur - tt) / .7);
      kids.push({ i, wx, wy, mx, my, fade, dance: tt > 2.4 && tt < dur - 2.4 });
    }
    kids.sort((a, c) => a.wx + a.wy - c.wx - c.wy);
    for (const k of kids) {
      const p = toScreen(k.wx, k.wy), sx = k.mx - k.my, sy = k.mx + k.my, up = sy < 0, im = S && (up ? S.walk_ne : S.walk_se), sh = im && (im[0] || im[4]);
      const hop = k.dance ? Math.abs(Math.sin(G.t * 7 + k.i)) * 2.5 * z : 0;
      if (k.dance) { ctx.strokeStyle = ['#c0392b', '#e8b923', '#2e6fbd', '#3c9a3f'][k.i]; ctx.lineWidth = 2.4 * cam.z; ctx.globalAlpha = k.fade; ctx.beginPath(); ctx.moveTo(crown.x, crown.y); ctx.quadraticCurveTo((crown.x + p.x) / 2, (crown.y + p.y - hh * .62) / 2 + 6 * z, p.x, p.y - hh * .62 - hop); ctx.stroke(); ctx.globalAlpha = 1; }
      ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.globalAlpha = k.fade; ctx.beginPath(); ctx.ellipse(p.x, p.y + 1 * z, 7 * z, 2.6 * z, 0, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      if (sh) sheetFrame(sh, 8, Math.floor(G.t * 12 + k.i * 2), p.x, p.y + 2 * z - hop, hh, sx < 0, k.fade);
    }
    return;
  }
  if (b.type === 'stage') {   // a juggler steps out from behind the curtain, juggles, bows and goes off again
    const im = IMG.juggler_juggle; if (!im) return;
    const out = clamp(t / 1.5, 0, 1), back = clamp((t - 13) / 1.5, 0, 1), k = out - back;
    const p = toScreen(cx - .55 + k * .55, cy - .55 + k * .55, .35), juggling = t > 1.5 && t < 12.5;
    sheetFrame(im, 12, juggling ? Math.floor(G.t * 9) : 0, p.x, p.y, 42 * z, false, Math.min(1, k * 2.5));
  }
}
function drawBuilding(b, ghost, alpha) {
  const d = B[b.type];
  if (d.show) { if (FLK > .5) return drawGroundPlan(b, FLK); const nm = b.type === 'bearpit' ? 'bearplace' : b.type; if (!IMG[nm]) { /* fall back to a plain sign */ } drawPlateRect(nm, b, (alpha ?? 1) * (ghost ? .65 : b.built < 1 ? .35 + b.built * .65 : 1), d.ext && b.rot); if (!ghost && b.built >= 1) drawShow(b); return; }
  if (b.type === 'stairs' && FLK < .5 && IMG.wall_stone) { if (!ghost && FLK > .02) drawGroundPlan(b, FLK); drawStairs(b, (alpha ?? 1) * (ghost ? .65 : b.built < 1 ? .35 + b.built * .65 : 1)); return; }
  if ((b.type === 'wall' || b.type === 'lowwall') && FLK < .5 && (IMG.wall_stone || true)) { if (!ghost && FLK > .02) drawGroundPlan(b, FLK); drawWallBlock(b, (alpha ?? 1) * (ghost ? .65 : b.built < 1 ? .35 + b.built * .65 : 1)); return; }
  if (d.flat) return drawFlat(b, ghost, alpha);
  if (b.type === 'stockpile') return drawStockpilePad(b, ghost, alpha);
  const host = b.on ? G.occ[b.y * N + b.x] : null, hz = host && host.kind === 'b' ? (WALK_Z[host.type] || 2) * FL() : 0;
  const front = toScreen(b.x + b.s, b.y + b.s, hz), mid = toScreen(b.x + b.s / 2, b.y + b.s / 2, hz);
  const w = b.s * TW * cam.z * d.k;
  const bottom = front.y + b.s * TH * cam.z * 0.06;
  if (!ghost && FLK > .02) drawGroundPlan(b, FLK);
  if (!ghost && b.type !== 'wall' && b.type !== 'stairs' && FLK < .5) {
    shadowEll(mid.x + 6 * cam.z, mid.y + 2 * cam.z, w * .46, w * .24, 'rgba(60,30,5,.22)');
  }
  const built = ghost ? 1 : b.built;
  const reveal = built < 1 && !ghost ? .15 + built * .85 : 1;
  if (!ghost && FLK > 0) alpha = (alpha ?? 1) * (1 - FLK);
  const peek = !ghost && built >= 1 && b.type === 'armory' && (G.hoverObj === b || G.selB === b) && !hostile(b.team, ME);
  if (peek) { const c = [toScreen(b.x, b.y), toScreen(b.x + b.s, b.y), toScreen(b.x + b.s, b.y + b.s), toScreen(b.x, b.y + b.s)]; ctx.fillStyle = 'rgba(120,85,45,.55)'; ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y); for (const q of c.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath(); ctx.fill(); }
  let spr = spriteOf(b, ghost); const flip = !!b.rot;
  if (!ghost && b.maxhp && b.hp < b.maxhp * .45 && IMG[b.type + '_dmg']) spr = b.type + '_dmg';
  let h;
  if (GATES.includes(b.type) && !ghost && built >= 1 && IMG[b.type + '_open']) {   // gates swing open and shut smoothly (render only)
    const now = performance.now() / 1000, dtg = Math.min(.1, now - (b.okT || now)); b.okT = now;
    b.openK = clamp((b.openK ?? (b.open ? 1 : 0)) + (b.open ? 1 : -1) * dtg * 2.6, 0, 1);
    const a0 = alpha ?? 1;
    h = drawImg(spr === b.type + '_dmg' ? spr : b.type, mid.x, bottom, w, a0 * (1 - b.openK * .999), reveal, flip);
    if (b.openK > .01) drawImg(b.type + '_open', mid.x, bottom, w, a0 * b.openK, reveal, flip);
  } else h = drawImg(GATES.includes(b.type) && spr === spriteOf(b, ghost) ? b.type : spr, mid.x, bottom, w, peek ? .22 : (alpha ?? 1), reveal, flip);
  if (GATES.includes(b.type) && b.lock && !ghost && b.team === ME && FLK < .5) {   // locked: a small padlock over the arch
    const lx = mid.x, ly = bottom - h * .45, z = cam.z; ctx.fillStyle = 'rgba(30,18,6,.85)'; ctx.beginPath(); ctx.roundRect(lx - 7 * z, ly - 6 * z, 14 * z, 11 * z, 2 * z); ctx.fill();
    ctx.strokeStyle = '#e8c766'; ctx.lineWidth = 2 * z; ctx.beginPath(); ctx.arc(lx, ly - 6 * z, 4.2 * z, Math.PI, 0); ctx.stroke(); ctx.fillStyle = '#e8c766'; ctx.fillRect(lx - 1.2 * z, ly - 3 * z, 2.4 * z, 4.5 * z);
  }
  if (!ghost && built < 1) {
    ctx.strokeStyle = 'rgba(110,75,40,.9)'; ctx.lineWidth = 2 * cam.z;
    const top = bottom - h * reveal;
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(mid.x + i * w * .18, bottom - 6 * cam.z); ctx.lineTo(mid.x + i * w * .18, top - 6 * cam.z); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(mid.x - w * .38, top); ctx.lineTo(mid.x + w * .38, top); ctx.stroke();
  }
  if (peek || (b.type === 'granary' && built >= 1 && !ghost && FLK < .5)) drawStacks(b);
  if (b.type === 'siegetent' && !ghost && b.eng) {
    const e = U[b.eng], pr = b.prog || 0, ep = toScreen(b.x + b.s - .15, b.y + b.s - .15), ew = e.w * cam.z * .62;
    if (pr > 0) {
      const eh = drawImg(b.eng, ep.x, ep.y + 2 * cam.z, ew, .55 + pr * .45, Math.max(.06, pr));
      ctx.strokeStyle = 'rgba(110,75,40,.95)'; ctx.lineWidth = 1.6 * cam.z;
      if (pr < 1) for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(ep.x + i * ew * .3, ep.y); ctx.lineTo(ep.x + i * ew * .3, ep.y - eh * Math.max(.2, pr) - 6 * cam.z); ctx.stroke(); }
    }
    if (!hostile(b.team, ME)) {
      const ws = b.nWorkers ?? 0;
      hpBar(mid.x, bottom - h * .92, Math.max(30, w * .45), pr, b.team);
      bubble(mid.x, bottom - h * .92 - 8 * cam.z, e.name + ' ' + Math.floor(pr * 100) + '%' + (ws < (b.need || 1) ? ' · Ingenieure ' + ws + '/' + b.need : ''));
    }
  }
  if (b.type === 'brazier' && built >= 1 && FLK < .5) drawFlames(mid.x, bottom - h * .78, cam.z * .7, b.id, .55, false, .8);
  if ((b.type === 'quarry' || b.type === 'ironmine') && b.pile > 0 && FLK < .5) drawItemStack(b.x + b.s - 1, b.y + b.s - 1, b.pileR || 'stone', b.pile, PILE_MAX, null);
  if (b.type === 'dairy' && built >= 1 && FLK < .5) drawHerd(b);
  if (b.flash > 0) { ctx.globalCompositeOperation = 'lighter'; drawImg(spr, mid.x, bottom, w, b.flash * 2); ctx.globalCompositeOperation = 'source-over'; }
  if (ghost) return;
  if (FLK < .5) drawSmoke(b, mid, bottom, w, h);
  if (b.burn > 0) {
    const fl = .5 + Math.sin(G.t * 11 + b.id) * .25 + Math.sin(G.t * 23 + b.id * 3) * .15;
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = .18 * fl; drawImg(spr, mid.x, bottom, w, .18 * fl); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    smokePlume(mid.x, bottom - h * .75, cam.z * (b.s > 1 ? 2 : 1.5), b.id, 1, 14, 150);
    const n = 1 + Math.ceil(b.s * 1.5);
    for (let i = 0; i < n; i++) drawFlames(mid.x + (hs(b.id, i) - .5) * w * .66, bottom - h * (.2 + hs(i, b.id) * .5), cam.z, b.id + i * 3.7, (b.s > 1 ? 1.25 : 1) * (.7 + hs(i * 3, b.id) * .5), false, .72);
  }
  if (!['wall', 'stairs', 'well', 'oilpot', 'lowwall', 'brazier', 'lookout'].includes(b.type) && built >= 1 && FLK < .5) {
    const px = mid.x + w * 0.2, py = bottom - h * 0.92;
    flagSprite(px, py, myTeamCol(b.team), cam.z, Math.sin(G.t * 4 + b.id) * 2 * cam.z);
  }
  if (b.team === ME && built >= 1 && b.type !== 'siegetent' && FLK < .5) {
    const nw = b.nWorkers ?? b.workers.length;
    if ((B[b.type].workers || 0) > nw) { noWorkerSign(mid.x, bottom - h - 16 * cam.z, Math.max(1.15, cam.z * 1.4)); if (G.hoverObj === b || G.selB === b) bubble(mid.x, bottom - h - 24 * cam.z, 'Kein Arbeiter – es fehlen freie Bauern'); }
    else {
      if (b.workers.some(isAsleep)) sleepSign(mid.x + w * .12, bottom - h - 2 * cam.z, Math.max(.8, cam.z), b.id);
      if (b.warn) bubble(mid.x, bottom - h - 4 * cam.z, b.warn);
    }
  }
  if ((b.hp < b.maxhp || G.selB === b || G.hoverObj === b) && b.type !== 'keep') hpBar(mid.x, bottom - h - 14 * cam.z, Math.max(30, w * .4), b.hp / b.maxhp, b.team);
}
function noWorkerSign(x, y, s) {   // a red no-worker sign, spinning about its upright axis (double-sided, thin metal rim)
  const img = IMG['ui/noworker'];
  if (img) {
    const r = 13 * s, a = G.t * 2.1, c = Math.cos(a), sn = Math.sin(a), w = Math.max(.06, Math.abs(c)), th = 2.2 * s * Math.abs(sn), yy = y + Math.sin(G.t * 2.6) * 1.4 * s;
    ctx.save(); ctx.translate(x, yy);
    ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.ellipse(0, r + 7 * s, r * .7 * Math.max(.35, w), 2.2 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#7d7f88'; ctx.beginPath(); ctx.ellipse(-Math.sign(c * sn) * th, 0, r * w + .6, r + .3, 0, 0, 7); ctx.fill();   // the rim seen edge-on
    ctx.scale(w, 1); ctx.drawImage(img, -r, -r, 2 * r, 2 * r);
    const gl = ctx.createLinearGradient(-r, 0, r, 0), k = (sn + 1) / 2;   // light sweeps across while it turns
    gl.addColorStop(Math.max(0, k - .25), 'rgba(255,255,255,0)'); gl.addColorStop(k, 'rgba(255,255,255,.28)'); gl.addColorStop(Math.min(1, k + .25), 'rgba(255,255,255,0)');
    ctx.beginPath(); ctx.arc(0, 0, r * .97, 0, 7); ctx.clip(); ctx.fillStyle = gl; ctx.fillRect(-r, -r, 2 * r, 2 * r);
    ctx.restore(); return;
  }
  const r = 9 * s, a = G.t * 1.6;
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(a) * .35);
  ctx.fillStyle = 'rgba(255,245,230,.85)'; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(40,10,5,.6)'; ctx.lineWidth = 4.6 * s; ctx.beginPath(); ctx.arc(0, 0, r - 1.5 * s, 0, 7); ctx.stroke();
  ctx.strokeStyle = '#d6201a'; ctx.lineWidth = 3 * s; ctx.beginPath(); ctx.arc(0, 0, r - 1.5 * s, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-r * .62, -r * .62); ctx.lineTo(r * .62, r * .62); ctx.stroke();
  ctx.fillStyle = '#3a2412'; ctx.beginPath(); ctx.arc(-1 * s, -3.4 * s, 2.1 * s, 0, 7); ctx.fill(); ctx.fillRect(-2.8 * s, -1.4 * s, 3.6 * s, 5 * s);   // little peasant
  ctx.restore();
}
function sleepSign(x, y, s, seed) {   // three Zs drifting up
  ctx.font = `800 ${Math.round(11 * s)}px "Alegreya Sans",sans-serif`; ctx.textAlign = 'center';
  for (let i = 0; i < 3; i++) { const k = (G.t * .45 + i / 3 + seed * .13) % 1; ctx.globalAlpha = Math.min(1, k * 4) * (1 - k); ctx.fillStyle = '#2a3a6a'; ctx.strokeStyle = 'rgba(255,250,235,.9)'; ctx.lineWidth = 2.4;
    const px = x + Math.sin(k * 6 + i) * 4 * s + k * 9 * s, py = y - k * 22 * s, f = (.6 + k * .7); ctx.font = `800 ${Math.round(11 * s * f)}px "Alegreya Sans",sans-serif`; ctx.strokeText('z', px, py); ctx.fillText('z', px, py); }
  ctx.globalAlpha = 1;
}
const isAsleep = w => w && !w.dead && (w.st === 'wait' || w.st === 'deliverWait' || ((w.wst || 'idle') === 'idle' && w.job && JOBS[w.job.type] && JOBS[w.job.type].mode === 'water') || ((w.hst || 'idle') === 'idle' && w.job && w.job.type === 'apothecary'));
function bubble(x, y, t) {
  ctx.font = `700 ${Math.round(11 * Math.max(.85, cam.z))}px "Alegreya Sans",sans-serif`;
  const w = ctx.measureText(t).width + 12;
  ctx.fillStyle = 'rgba(255,245,220,.94)'; ctx.strokeStyle = '#7a3b1a'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - 18, w, 16, 5); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#7a1b10'; ctx.textAlign = 'center'; ctx.fillText(t, x, y - 6);
}
function hpBar(x, y, w, f, team) {
  ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 5);
  ctx.fillStyle = f > .5 ? (hostile(team, ME) ? '#e9c23a' : '#6fd04f') : f > .25 ? '#e98a2a' : '#e03a2a';
  ctx.fillRect(x - w / 2, y, w * clamp(f, 0, 1), 3);
}
const windAt = (t, x, y) => .45 + .3 * Math.sin(t * .13) + .15 * Math.sin(t * .41 + 1) + Math.max(0, Math.sin(t * .8 - (x + y) * .09)) ** 4 * .7;
function drawTree(t) {
  const v = treeVar(t), p = toScreen(t.x + .5 + v.ox, t.y + .5 + v.oy);
  const w = TW * .92 * cam.z * v.sc, wv = windAt(G.t, t.x, t.y);   // a palm is about two storeys high – lower than a tower, a little above a house
  const sk = -(wv * .055 + Math.sin(G.t * 2.2 + t.x * 1.7 + t.y * .9) * .028 * (.6 + wv) + Math.sin(G.t * 5.3 + t.x) * .006 * wv);
  shadowEll(p.x + (9 - sk * 45) * cam.z, p.y + 2 * cam.z, 15 * cam.z, 5.5 * cam.z, 'rgba(60,30,5,.2)');
  ctx.save(); ctx.translate(p.x, p.y + 6 * cam.z); ctx.transform(1, 0, sk, 1, 0, 0);
  drawImg('palm', 0, 0, w, (G.fadeTrees.has(t) ? .4 : 1) * (1 - FLK * .85));
  ctx.restore();
  if (FLK > .02) { ctx.globalAlpha = FLK * .8; ctx.fillStyle = '#4f6a2a'; ctx.beginPath(); ctx.ellipse(p.x, p.y, 10 * cam.z, 5 * cam.z, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#6b8a38'; ctx.beginPath(); ctx.ellipse(p.x - 2 * cam.z, p.y - 1.5 * cam.z, 6 * cam.z, 3 * cam.z, 0, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
}
// ---- living landscape: drifting cloud shadows, glittering water, blowing sand
let ambT = 0, ambLast = 0;
const DUST = [], CLOUDS = [];
function drawAmbientGround(raw) {
  const now = performance.now() / 1000, dt = Math.min(.1, now - (ambLast || now)); ambLast = now; ambT += dt;
  if (!GFX.amb) return;   // cloud shadows and water glitter off
  const wv = windAt(ambT, 0, 0);
  // water glitter
  if (!G.waterList) { G.waterList = []; for (let i = 0; i < NN; i++) if (G.T[i] === WATER && hs(i % N, i / N | 0) < .22) G.waterList.push(i); }
  for (const i of G.waterList) {
    const x = i % N, y = (i / N) | 0; if (x < raw.minx - 1 || x > raw.maxx + 1 || y < raw.miny - 1 || y > raw.maxy + 1) continue;
    const ph = hs(x * 3, y * 5) * 6.28, a = Math.max(0, Math.sin(ambT * 2.1 + ph)) ** 6; if (a < .05) continue;
    const p = toScreen(x + .3 + hs(y, x) * .4 + Math.sin(ambT * .7 + ph) * .08, y + .5);
    ctx.fillStyle = `rgba(255,255,240,${(a * .75).toFixed(2)})`; ctx.beginPath(); ctx.ellipse(p.x, p.y, 5 * cam.z, 1.3 * cam.z, 0, 0, 7); ctx.fill();
  }
  // cloud shadows sweeping over the land with the wind
  while (CLOUDS.length < 4) CLOUDS.push({ x: rnd(-20, N + 20), y: rnd(-20, N + 20), r: rnd(9, 16), s: rnd(.7, 1.2) });
  for (const c of CLOUDS) {
    c.x += dt * (.55 + wv * .5) * c.s; c.y -= dt * (.3 + wv * .3) * c.s;
    if (c.x > N + 30 || c.y < -30) { c.x = rnd(-30, -10); c.y = rnd(10, N + 30); c.r = rnd(9, 16); }
    const p = toScreen(c.x, c.y), R = c.r * TW * .5 * cam.z;
    if (p.x < -R * 2 || p.x > W + R * 2 || p.y < -R || p.y > H + R) continue;
    const g = ctx.createRadialGradient(p.x, p.y, R * .1, p.x, p.y, R);
    g.addColorStop(0, 'rgba(40,25,10,.16)'); g.addColorStop(.6, 'rgba(40,25,10,.09)'); g.addColorStop(1, 'rgba(40,25,10,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(p.x, p.y, R * 1.6, R * .8, 0, 0, 7); ctx.fill();
  }
}
function drawAnimal(a) {
  const z = cam.z * US, p = toScreen(a.x, a.y);
  if (a.st === 'dead') { ctx.globalAlpha = clamp((a.rot ?? 150) / 20, 0, 1); drawImg('gazelle_dead', p.x, p.y + 3 * z, 40 * z, 1, 1, a.face < 0); ctx.globalAlpha = 1; return; }
  ctx.fillStyle = 'rgba(40,20,5,.25)'; ctx.beginPath(); ctx.ellipse(p.x + 1 * z, p.y, 9 * z, 3.5 * z, 0, 0, 7); ctx.fill();
  const moving = a.st !== 'graze', im = IMG[moving ? 'gazelle_walk' : 'gazelle_graze'] || IMG.gazelle_walk;
  if (!im) { ctx.fillStyle = '#b48a55'; ctx.beginPath(); ctx.ellipse(p.x, p.y - 7 * z, 8 * z, 4 * z, 0, 0, 7); ctx.fill(); return; }
  const fw = im.width / 8, fh = im.height, h = 36 * z, w = h * fw / fh;
  const fr = moving ? Math.floor(G.t * (a.st === 'flee' ? 18 : 8) + a.id) % 8 : Math.floor(G.t * 4 + a.id * 3) % 8;
  ctx.save(); ctx.translate(p.x, p.y + 2 * z); if (a.face < 0) ctx.scale(-1, 1);
  ctx.drawImage(im, fr * fw, 0, fw, fh, -w / 2, -h, w, h); ctx.restore();
}
// ---------------------------------------------------------------- cosmetic life (render-only, never touches the simulation)
const SMOKE = { bakery: [.22, .88], blacksmith: [.18, .92], armourer: [.22, .95], brewery: [.2, .85], inn: [.16, .9], tanner: [.0, .8], hovel: [.15, .85], keep: [-.1, .98] };
function drawSmoke(b, mid, bottom, w, h) {
  const o = SMOKE[b.type]; if (!o || b.built < 1) return;
  const busy = b.type === 'hovel' || b.type === 'keep' || (b.workers || []).some(u => u.working) || (b.nWorkers && Math.sin(G.t * .3 + b.id) > -.3);
  if (!busy) return;
  const x0 = mid.x + o[0] * w, y0 = bottom - o[1] * h, z = cam.z, wind = windAt(G.t, b.x, b.y);
  for (let i = 0, n = [2, 4, 6][GFX.fx] ?? 6; i < n; i++) {
    const k = ((G.t * .35 + i / n + b.id * .13) % 1), r = (3 + k * 9) * z;
    ctx.fillStyle = `rgba(${b.type === 'hovel' ? '200,190,175' : '120,110,100'},${(1 - k) * (b.type === 'hovel' ? .22 : .35)})`;
    ctx.beginPath(); ctx.arc(x0 + k * 26 * z * wind + Math.sin(k * 6 + i) * 3 * z, y0 - k * 44 * z, r, 0, 7); ctx.fill();
  }
}
const BIRDS = [];
let vultureSnd = 0;
function drawBirdsAndVultures(raw) {
  const z = cam.z;
  // ground birds: small flocks that peck and take off when someone comes near
  if (BIRDS.length < 5 && Math.random() < .02) { const x = rnd(raw.minx + 4, raw.maxx - 4), y = rnd(raw.miny + 4, raw.maxy - 4); if (inb(Math.floor(x), Math.floor(y)) && G.T[Math.floor(y) * N + Math.floor(x)] === GRASS && !G.occ[Math.floor(y) * N + Math.floor(x)]) BIRDS.push({ x, y, fly: 0, n: 4 + Math.floor(Math.random() * 4), dx: 0, dy: 0, t: 0 }); }
  for (let i = BIRDS.length - 1; i >= 0; i--) {
    const f = BIRDS[i];
    if (!f.fly && G.units.some(u => Math.abs(u.x - f.x) + Math.abs(u.y - f.y) < 3)) { f.fly = 1; const a = Math.random() * 6.28; f.dx = Math.cos(a); f.dy = Math.sin(a); }
    if (f.fly) { f.t += 1 / 60; f.x += f.dx * .12; f.y += f.dy * .12; if (f.t > 6) { BIRDS.splice(i, 1); continue; } }
    for (let k = 0; k < f.n; k++) {
      const ox = hs(k, f.n) - .5, oy = hs(f.n, k) - .5;
      if (!f.fly) { const hop = Math.max(0, Math.sin(G.t * 6 + k * 2.3)) * 1.5 * z, p = toScreen(f.x + ox * 1.2, f.y + oy * 1.2); ctx.fillStyle = '#5a4a3a'; ctx.beginPath(); ctx.ellipse(p.x, p.y - hop - 1.5 * z, 2 * z, 1.3 * z, 0, 0, 7); ctx.fill(); }
      else { const p = toScreen(f.x + ox * 2, f.y + oy * 2, Math.min(6, f.t * 3) + k * .1), fl = Math.sin(G.t * 20 + k) * 2.5 * z; ctx.strokeStyle = '#3a2e22'; ctx.lineWidth = 1.2 * z; ctx.beginPath(); ctx.moveTo(p.x - 3 * z, p.y - fl); ctx.lineTo(p.x, p.y); ctx.lineTo(p.x + 3 * z, p.y - fl); ctx.stroke(); }
    }
  }
  // vultures circle over recent battlefields
  const spots = []; for (const f of G.fx) if (f.type === 'corpse' && !spots.some(s => dist(s.x, s.y, f.x, f.y) < 6)) spots.push(f);
  for (const s of spots.slice(0, 3)) {
    for (let k = 0; k < 3; k++) {
      const a = G.t * (.35 + k * .07) + k * 2.1 + s.x, r = 2 + k * .8, x = s.x + Math.cos(a) * r, y = s.y + Math.sin(a) * r, p = toScreen(x, y, 9 + k), sh = toScreen(x, y), fl = Math.sin(G.t * 3 + k) * 1.5 * z;
      ctx.fillStyle = 'rgba(30,15,5,.12)'; ctx.beginPath(); ctx.ellipse(sh.x, sh.y, 6 * z, 2 * z, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = '#1e1610'; ctx.lineWidth = 2 * z; ctx.beginPath(); ctx.moveTo(p.x - 9 * z, p.y - 2 * z - fl); ctx.quadraticCurveTo(p.x - 4 * z, p.y - 4 * z, p.x, p.y); ctx.quadraticCurveTo(p.x + 4 * z, p.y - 4 * z, p.x + 9 * z, p.y - 2 * z - fl); ctx.stroke();
    }
    if (performance.now() - vultureSnd > 25000) { vultureSnd = performance.now(); sfx('vulture', s.x, s.y, .5); }
  }
}
function drawWindDust() {
  const storm = G.storm > 0 ? Math.min(1, G.storm / 4, (28 - G.storm) / 3) : 0, wv = windAt(ambT, 0, 0) + storm * 1.6, want = Math.round((26 + wv * 40) * ([.35, .7, 1][GFX.fx] ?? 1));
  if (storm > 0) { ctx.fillStyle = `rgba(214,160,90,${(storm * .32).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
  if (storm <= 0) { DUST.length = 0; return; }
  while (DUST.length < want) DUST.push({ x: Math.random() * W, y: TOP_H + Math.random() * (H - TOP_H - PANEL_H), l: rnd(.5, 1), v: rnd(.6, 1.4), ph: Math.random() * 6 });
  if (DUST.length > want + 10) DUST.length = want;
  ctx.lineCap = 'round';
  for (const d of DUST) {
    d.x += (90 + wv * 260) * d.v * .016; d.y += Math.sin(ambT * 2 + d.ph) * .4;
    if (d.x > W + 40) { d.x = -40; d.y = TOP_H + Math.random() * (H - TOP_H - PANEL_H); }
    const len = (14 + wv * 26) * d.l * cam.z, a = (.08 + wv * .14) * d.l;
    ctx.strokeStyle = `rgba(245,222,170,${a.toFixed(3)})`; ctx.lineWidth = 1.4 * d.l;
    ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - len, d.y + len * .05); ctx.stroke();
  }
}
const CLIFFS = ['cliff1', 'cliff2', 'cliff3', 'cliff4'], CLIFF_TINT = {};
function cliffImg(name, lv) {   // pre-darkened copies so distant massifs sink into the haze like the ground below them
  const key = name + lv; if (CLIFF_TINT[key]) return CLIFF_TINT[key];
  const im = IMG[name]; if (!im) return null; if (!lv) return (CLIFF_TINT[key] = im);
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d');
  g.drawImage(im, 0, 0); g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgba(28,18,10,${[0, .35, .62][lv]})`; g.fillRect(0, 0, c.width, c.height);
  return (CLIFF_TINT[key] = c);
}
function drawCliff(x, y, dd) {
  const h = hs(x * 13, y * 7), name = CLIFFS[Math.floor(hs(y * 5, x * 11) * CLIFFS.length) % CLIFFS.length];
  const im = cliffImg(name, dd > 9 ? 2 : dd > 6 ? 1 : 0); if (!im) return;
  const front = x >= N || y >= N, cx = x + 2 + (hs(x, y * 3) - .5) * 1.6, cy = y + 2 + (hs(y, x * 3) - .5) * 1.6, p = toScreen(cx, cy), w = TW * cam.z * (4.2 + h * 2.4) * (front ? .8 : 1);
  const hh = w * im.height / im.width;
  let fade = 1;
  if (front) { const m = { x: input.mx, y: input.my }; if (Math.abs(m.x - p.x) < w * .55 && m.y > p.y - hh && m.y < p.y + 20 * cam.z) fade = .3; for (const u of G.selUnits) { const q = toScreen(u.x, u.y); if (Math.abs(q.x - p.x) < w * .5 && q.y > p.y - hh && q.y < p.y) fade = .35; } }
  ctx.globalAlpha = fade;
  shadowEll(p.x + w * .08, p.y - hh * .02, w * .45, w * .18, 'rgba(30,15,5,.22)');
  ctx.save(); ctx.translate(p.x, 0); if (hs(x * 3, y * 3) < .5) ctx.scale(-1, 1); ctx.drawImage(im, -w / 2, p.y - hh * .9, w, hh); ctx.restore(); ctx.globalAlpha = 1;
}
function drawMassif(x, y) {   // a mountain the map maker placed: same art as the frame, standing on its rock footprint
  const im = IMG[CLIFFS[Math.floor(hs(y * 5, x * 11) * CLIFFS.length) % CLIFFS.length]]; if (!im) return;
  const p = toScreen(x + .5, y + .5), w = TW * cam.z * (4.2 + hs(x * 13, y * 7) * 1.2), hh = w * im.height / im.width;
  let fade = 1; const m = { x: input.mx, y: input.my };
  if (!G.edit && Math.abs(m.x - p.x) < w * .5 && m.y > p.y - hh * .9 && m.y < p.y - hh * .1) fade = .45;
  for (const u of G.selUnits) { const q = toScreen(u.x, u.y); if (u.x + u.y < x + y && Math.abs(q.x - p.x) < w * .45 && q.y > p.y - hh * .9 && q.y < p.y) fade = .35; }
  ctx.globalAlpha = fade;
  const by = p.y + TH * cam.z * 1.9;   // foot of the rock at the front of its rounded 5×5 footprint
  ctx.save(); ctx.translate(p.x, 0); if (hs(x * 3, y * 3) < .5) ctx.scale(-1, 1); ctx.drawImage(im, -w / 2, by - hh * .96, w, hh); ctx.restore(); ctx.globalAlpha = 1;
}
function nearWall(x, y) { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const o = inb(x + dx, y + dy) && G.occ[(y + dy) * N + x + dx]; if (o && o.kind === 'b' && WALK_Z[o.type] != null) return true; } return false; }
function drawDeposit(x, y) {
  const s = hs(x, y);
  if (s > 0.55) return;
  const p = toScreen(x + .5 + (s - .3) * .4, y + .5);
  drawImg(terrainAt(x, y) === IRON ? 'ironrock' : 'rock', p.x, p.y + 6 * cam.z, TW * cam.z * (0.8 + s * .6));
}
const SHEET_FIX = { 'arabarcher_attack_se': [1.073,1.0,0.984],'archer_attack_se': [1.07,1.0,0.975],'assassin_attack_se': [0.925,0.988,0.981],'assassin_walk_ne': [0.94,0.972,0.981],'crossbowman_walk_ne': [1.03,0.972,0.994],'desertwarrior_attack_se': [1.079,1.0,0.966],'desertwarrior_walk_ne': [0.968,0.994,0.966],'firestarter_attack_se': [1.38,0.856,0.978],'firestarter_walk_ne': [1.017,0.956,0.978],'firethrower_attack_se': [1.142,0.903,0.966],'firethrower_walk_ne': [1.082,0.984,0.966],'horsearcher_attack_se': [1.024,1.0,0.959],'knight_attack_se': [1.138,0.919,0.984],'lord_attack_se': [1.091,1.0,0.963],'maceman_attack_se': [1.156,0.906,0.978],'monk_attack_se': [1.079,0.969,0.972],'peasant_work_se': [1.039,0.969,0.934],'peasant_walk_ne': [0.93,0.994,0.934],'pikeman_attack_se': [1.114,0.953,1.0],'pikeman_walk_ne': [1.041,0.969,1.0],'saracen_attack_se': [1.185,0.95,0.978],'slinger_attack_se': [1.07,0.988,0.984],'slinger_walk_ne': [1.037,0.947,0.984],'spearman_attack_se': [1.103,0.944,0.975],'swordsman_attack_se': [1.108,1.0,0.956],'templar_attack_se': [1.101,1.0,0.969],'templar_walk_ne': [0.977,0.994,0.969],'tunneler_work_se': [0.954,1.0,0.947],'tunneler_walk_ne': [0.951,0.981,0.947]};   // [body scale, foot line of this sheet, foot line of the walk sheet] – measured from the pictures
const RELOAD_T = 1.7, RELOAD_N = 12;   // crossbow: kneel, crank, rise
function unitSheet(u) {
  const S = SHEET[u.type]; if (!S) return null;
  const team = colIdx(u.team);
  let anim, frame;
  if (u.atkT > 0) u._shot = G.t - (ATK_DUR - u.atkT);   // when the last shot started (render side, so clients see it too)
  const rl = S.reload_se && S.reload_se[team] && u._shot != null && !u.moving ? (G.t - u._shot - ATK_DUR) / RELOAD_T : -1;
  if (u.atkT > 0 && S.attack_se && S.attack_se[team]) { anim = 'attack_se'; frame = Math.floor((1 - u.atkT / ATK_DUR) * 8); }
  else if (rl >= 0 && rl < 1) { anim = 'reload_se'; frame = Math.floor(rl * RELOAD_N);
    if (u._rlS !== u._shot) { u._rlS = u._shot; sfx('crank', u.x, u.y, .5); } }
  else if (u.working && S.work_se && S.work_se[team]) { anim = 'work_se'; frame = Math.floor(G.t * 9 + u.id) % 8; }
  else { anim = u.up ? 'walk_ne' : 'walk_se'; frame = u.moving ? Math.floor(u.anim) % 8 : 0; }
  const im = (S[anim] && S[anim][team]) || (S.walk_se && (S.walk_se[team] || S.walk_se[AI_TEAM])) || (S.attack_se && S.attack_se[team]);
  return im ? { im, n: anim === 'reload_se' ? RELOAD_N : 8, frame: clamp(frame, 0, anim === 'reload_se' ? RELOAD_N - 1 : 7), fix: S[anim] && S[anim][team] === im ? SHEET_FIX[u.type + '_' + anim] : null } : null;
}
function inDragBox(u, p) {
  if (!input.drag || G.build || u.team !== ME || u.type === 'peasant') return false;
  const py = p.y - U[u.type].h * .4 * cam.z * US;
  return p.x >= Math.min(input.sx, input.mx) && p.x <= Math.max(input.sx, input.mx) && py >= Math.min(input.sy, input.my) && py <= Math.max(input.sy, input.my);
}
function selRing(x, y, rx, ry, col, dark) {   // ground ring: dark rim with a bright line, like a painted marker under the feet
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 7);
  ctx.lineWidth = 3.4; ctx.strokeStyle = dark; ctx.stroke(); ctx.lineWidth = 1.6; ctx.strokeStyle = col; ctx.stroke();
}
function gateClip(b) {   // the arch in the gatehouse's front facade on screen – a unit in the tunnel is seen only through it
  const [aw, sp, ap, ins] = GATE_ARCH[b.type] || GATE_ARCH.gate, m = gateMid(b), f = (b.rot ? b.x : b.y) + b.s - ins, T = TH * cam.z;
  const [p, q] = (b.rot ? [[f, m + aw], [f, m - aw]] : [[m - aw, f], [m + aw, f]]).map(([x, y]) => toScreen(x, y)), mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
  ctx.beginPath(); ctx.moveTo(p.x, p.y + 8 * cam.z); ctx.lineTo(q.x, q.y + 8 * cam.z); ctx.lineTo(q.x, q.y - sp * T);
  ctx.quadraticCurveTo(mx + (q.x - mx) * .55, my - ap * T * 1.08, mx, my - ap * T); ctx.quadraticCurveTo(mx + (p.x - mx) * .55, my - ap * T * 1.08, p.x, p.y - sp * T); ctx.closePath(); ctx.clip();
}
const GATE_ARCH = { gate: [.37, 1.25, 1.55, .5, .2], biggate: [.82, 1.45, 2.25, .55, .36] };   // half width, spring and apex height (tile heights), set-back of the facade, sideways offset of the painted arch
function drawDog(u, p, z) {   // a lean desert hound: painted animation if present, else drawn by hand
  const dRun = IMG.wardog_run || IMG.dog_walk, bite = IMG.wardog_attack || IMG.dog_attack, sh = u.atkT > 0 && bite ? bite : dRun;
  if (sh) {
    const fw = sh.width / 8, fh = sh.height, hgt = 27 * z, w = hgt * fw / fh;
    const fr = sh === bite ? Math.min(7, Math.floor((1 - u.atkT / ATK_DUR) * 8)) : u.moving ? Math.floor(G.t * 14 + u.id) % 8 : 0;
    ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 1 * z, 9 * z, 3 * z, 0, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(p.x, p.y + 2 * z); if (u.face < 0) ctx.scale(-1, 1); ctx.drawImage(sh, fr * fw, 0, fw, fh, -w / 2, -hgt, w, hgt); ctx.restore();
    ctx.fillStyle = myTeamCol(u.team); ctx.beginPath(); ctx.arc(p.x, p.y - hgt - 3 * z, 2.6 * z, 0, 7); ctx.fill();
    return;
  }
  const t = G.t * 10 + u.id, run = u.moving ? Math.sin(t) : 0, f = u.face < 0 ? -1 : 1;
  ctx.save(); ctx.translate(p.x, p.y); ctx.scale(f * z * 1.45, z * 1.45);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(0, 1, 8, 2.5, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#4a3220'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
  for (const [x, ph] of [[-5, 0], [-3, Math.PI], [4, Math.PI], [6, 0]]) { ctx.beginPath(); ctx.moveTo(x, -6); ctx.lineTo(x + Math.sin(t + ph) * 2 * (u.moving ? 1 : 0), 0); ctx.stroke(); }
  ctx.fillStyle = '#7a4e2a'; ctx.beginPath(); ctx.ellipse(0, -8 + run * .4, 7.5, 3.4, 0, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.ellipse(8, -11 + run * .4, 3.2, 2.6, -.3, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(10, -12); ctx.lineTo(13, -11); ctx.lineTo(10.5, -9.5); ctx.fill();
  ctx.fillStyle = '#5a3a20'; ctx.beginPath(); ctx.moveTo(7, -13); ctx.lineTo(7.5, -16); ctx.lineTo(9, -13); ctx.fill();
  ctx.strokeStyle = '#7a4e2a'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(-7, -9); ctx.quadraticCurveTo(-11, -13 - run, -12, -10); ctx.stroke();
  ctx.fillStyle = myTeamCol(u.team); ctx.fillRect(4, -10.5 + run * .4, 2, 3);
  ctx.restore();
}
const ENG_INV = { mantlet: 1, trebuchet_e: 1, trebuchet_up: 1, mangonel: 1 };
const ENG_ALIAS = { mangonel: { '': 'mangonel_se', '_up': 'mangonel' } };   // the mangonel's first picture shows it from behind   // pictures drawn facing the other way round
const ENG_VIEW = [['_e', 0], ['', 0], ['_s', 0], ['', 1], ['_e', 1], ['_up', 1], ['_n', 0], ['_up', 0]];   // per screen direction: picture and mirror
function engineView(u) {   // eight directions; the old four (front/back, mirrored) when a picture is missing
  const t = u.type, o = u.oct;
  if (o != null) { const [sfx, fl] = ENG_VIEW[o], nm = (ENG_ALIAS[t] && ENG_ALIAS[t][sfx]) || t + sfx; if (IMG[nm]) return [nm, !fl !== !ENG_INV[nm]]; }
  const bk = u.up && IMG[t + '_up'], nm = bk ? t + '_up' : t; return [nm, (u.face < 0) !== !!ENG_INV[nm]];
}
function drawUnit(u) {
  if (u.under || u.inKeep > 0) return;
  if ((u.sink > 0 || u.working) && u.pitX != null && !u._sk) {   // going down into the pit: back edge under him, front lip over his legs
    const t = (G.tunnels || []).find(q => q.uid === u.id), lip = toScreen(u.pitX, u.pitY).y + (IMG.tunnel_pit ? TW * cam.z * PIT_W * IMG.tunnel_pit.height / IMG.tunnel_pit.width * (PIT_LIP - PIT_HY) : 3 * cam.z);
    u._sk = 1; ctx.save(); ctx.beginPath(); ctx.rect(-1e4, -1e4, 2e4, lip + 1e4); ctx.clip(); ctx.translate(0, (u.sink || 0) * U[u.type].h * cam.z * US * 1.05); drawUnit(u); ctx.restore(); u._sk = 0;
    if (t) drawPitFront(t, cam.z, t.ph === 'open' ? clamp(t.t / TUN.open, 0, 1) : 1); return;
  }
  if (u.inGate && G.buildings.includes(u.inGate) && FLK < .5) { const g0 = u.inGate; u.inGate = null; ctx.save(); gateClip(g0); drawUnit(u); ctx.restore(); u.inGate = g0; return; }
  const onGT = u.L === 1 && (G.occ[Math.floor(u.y) * N + Math.floor(u.x)] || {}).type === 'greattower';   // the painted platform of the great tower lies a little lower than its walking height
  const z = cam.z * US, p = toScreen(u.x, u.y, (u.z - (onGT ? .8 : 0)) * FL()), d = U[u.type];
  const sel = isSel(u) || G.selPeasant === u, hov = G.hoverObj === u, box = !sel && inDragBox(u, p), rk = d.crew ? d.w / 60 : 1;
  if (sel) selRing(p.x, p.y, 11 * z * rk, 5.5 * z * rk, '#f6df8e', 'rgba(30,16,4,.7)');
  else if (box || (hov && u.team === ME)) selRing(p.x, p.y, 11 * z * rk, 5.5 * z * rk, 'rgba(255,245,210,.75)', 'rgba(30,16,4,.35)');
  else if (hostile(u.team, ME) && u.type !== 'peasant') { ctx.strokeStyle = hov ? 'rgba(255,60,40,1)' : 'rgba(220,40,30,.55)'; ctx.lineWidth = hov ? 2.5 : 1.2; ctx.beginPath(); ctx.ellipse(p.x, p.y, (hov ? 13 : 9) * z, (hov ? 6.5 : 4.5) * z, 0, 0, 7); ctx.stroke(); }
  const big = d.crew ? d.w / 112 : 0;
  if (GFX.shadows) shadowEll(p.x + 2 * z, p.y, (big ? 22 * big : 8) * z, (big ? 9 * big : 3.4) * z, 'rgba(40,20,5,.32)');
  const hgt = d.h * z;
  if (u.climb && FLK < .5) {   // rope from the hook on the battlements down to the climber
    const top = toScreen(Math.floor(u.x) + .5, Math.floor(u.y) + .25, u.climb * FL()), z0 = cam.z;
    ctx.strokeStyle = 'rgba(70,50,30,.95)'; ctx.lineWidth = 1.4 * z0; ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.quadraticCurveTo(top.x + 3 * z0, (top.y + p.y) / 2, p.x + 2 * z0, p.y - hgt * .7); ctx.stroke();
    ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 1.8 * z0; ctx.beginPath(); ctx.arc(top.x, top.y + 2 * z0, 3 * z0, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); ctx.beginPath(); ctx.arc(top.x, top.y + 2 * z0, 3 * z0, Math.PI * .1 + Math.PI, Math.PI * .9 + Math.PI, true); ctx.stroke();
  }
  if (d.crew) {
    const ph = u.atkT > 0 ? Math.sin((1 - u.atkT / ATK_DUR) * Math.PI) : 0, kick = ph * 4 * z, push = d.ram ? ph * 6 * z * u.face : 0;
    const rock = u.moving ? Math.sin(G.t * 9 + u.id) * 1.2 * z : 0;
    { const [nm, flip] = engineView(u), wk = IMG[nm] && IMG[u.type] ? (IMG[nm].width / IMG[nm].height) / (IMG[u.type].width / IMG[u.type].height) : 1;   // every view at the same height
      drawImg(nm, p.x + push, p.y + 4 * z - (d.siege ? kick : 0) + rock - (d.ram && u.up ? ph * 3 * z : 0), d.w * z * wk, 1, 1, flip); }
    ctx.fillStyle = myTeamCol(u.team); ctx.fillRect(p.x - 4 * z, p.y - hgt + 6 * z, 8 * z, 5 * z);
    const cr = u.crew ?? d.crew;
    if (cr < d.crew && !hostile(u.team, ME)) bubble(p.x, p.y - hgt - 10 * z, 'Unbemannt ' + cr + ' / ' + d.crew);
  } else {
    const sh = d.dog ? null : unitSheet(u);
    if (d.dog) drawDog(u, p, z);
    else if (sh) {
      const fw = sh.im.width / (sh.n || 8), fh = sh.im.height, w = hgt * fw / fh;
      ctx.save(); ctx.translate(p.x, p.y + 2 * z); if (u.face < 0) ctx.scale(-1, 1);
      if (u.drunk > 0) { const w = Math.sin(G.t * 2.1 + u.id) * .16 + Math.sin(G.t * 5.3 + u.id * 2) * .05; ctx.translate(Math.sin(G.t * 1.7 + u.id) * 2.5 * z, 0); ctx.rotate(w); }
      if (u.bow > 0) { const k = clamp((1.6 - u.bow - .45) / .9, 0, 1), b = Math.sin(k * Math.PI); ctx.rotate(b * .32); ctx.scale(1, 1 - b * .05); if (u.emerge > 0) ctx.globalAlpha = 1 - u.emerge / .5; }
      if (sh.fix) { const [k, fa, fw0] = sh.fix, h2 = hgt * Math.min(1.25, k), w2 = h2 * fw / fh; ctx.drawImage(sh.im, sh.frame * fw, 0, fw, fh, -w2 / 2, -hgt * (1 - fw0) - fa * h2, w2, h2); }
      else ctx.drawImage(sh.im, sh.frame * fw, 0, fw, fh, -w / 2, -hgt, w, hgt);
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }
  if (d.arson && !d.crew && GFX.fx >= 1) {   // the burning torch: flicker and warm light around the hand
    const tx = p.x + (u.face < 0 ? -1 : 1) * hgt * .3, ty = p.y - hgt * .86, fl = .75 + Math.sin(G.t * 17 + u.id) * .15 + Math.sin(G.t * 31 + u.id * 2) * .1;
    ctx.globalCompositeOperation = 'lighter'; const gr = ctx.createRadialGradient(tx, ty, 0, tx, ty, 26 * z * fl); gr.addColorStop(0, 'rgba(255,170,60,.42)'); gr.addColorStop(1, 'rgba(255,120,30,0)'); ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(tx, ty, 26 * z * fl, 0, 7); ctx.fill(); ctx.globalCompositeOperation = 'source-over';
    drawFlames(tx, ty + 4 * z, z * .45, u.id, .5, false, .85);
  }
  if (u.sick > 0) { ctx.fillStyle = 'rgba(120,200,60,.35)'; ctx.beginPath(); ctx.arc(p.x, p.y - hgt * .6, 7 * z, 0, 7); ctx.fill(); }
  if (u.flash > 0) { ctx.fillStyle = 'rgba(255,50,30,.35)'; ctx.beginPath(); ctx.ellipse(p.x, p.y - hgt * .5, 8 * z, hgt * .45, 0, 0, 7); ctx.fill(); }
  if (u.carry) { const gi = IMG['it_' + u.carry] || IMG['good_' + u.carry], ic = gi || IMG['icon_' + u.carry]; if (ic) { const s = gi ? 22 : 14; ctx.drawImage(ic, p.x - s / 2 * z, p.y - hgt - (s - 1) * z, s * z, s * z); } }
  if (u.bucket) { ctx.fillStyle = '#6b4a2a'; ctx.fillRect(p.x + 4 * z, p.y - hgt * .45, 7 * z, 7 * z); ctx.fillStyle = '#5fb7d8'; ctx.fillRect(p.x + 4.8 * z, p.y - hgt * .45, 5.4 * z, 2 * z); }
  if (u.hp < u.maxhp || sel || hov || box) hpBar(p.x, p.y - hgt - 6 * z, 20 * z, u.hp / u.maxhp, u.team);
}
function drawCampfire(c) {
  const p = toScreen(c.x, c.y), z = cam.z;
  ctx.fillStyle = 'rgba(30,20,12,.35)'; ctx.beginPath(); ctx.ellipse(p.x, p.y, 13 * z, 6 * z, 0, 0, 7); ctx.fill();
  for (let i = 0; i < 7; i++) { const a = i / 7 * 6.28; ctx.fillStyle = i % 2 ? '#7d7366' : '#958a7a'; ctx.beginPath(); ctx.ellipse(p.x + Math.cos(a) * 11 * z, p.y + Math.sin(a) * 5 * z, 3 * z, 2 * z, 0, 0, 7); ctx.fill(); }
  ctx.strokeStyle = '#3d2814'; ctx.lineWidth = 2.6 * z; ctx.beginPath(); ctx.moveTo(p.x - 7 * z, p.y + 1 * z); ctx.lineTo(p.x + 6 * z, p.y - 2 * z); ctx.moveTo(p.x - 6 * z, p.y - 2 * z); ctx.lineTo(p.x + 7 * z, p.y + 1 * z); ctx.stroke();
  drawFlames(p.x, p.y, z, 3, .38, false);
  smokePlume(p.x, p.y - 12 * z, z * .6, 7, .22, 5, 60);
}
function drawFx(f) {
  const k = f.t / f.life;
  if (f.type === 'rubble') return;
  if (f.type === 'dust') {
    const p = toScreen(f.x, f.y, (f.z || 0) + k * .8);
    ctx.fillStyle = `rgba(190,160,110,${.5 * (1 - k)})`; ctx.beginPath(); ctx.arc(p.x, p.y, f.r * cam.z * (1 + k), 0, 7); ctx.fill();
  } else if (f.type === 'drop') {
    if (f.team != null && f.team !== ME && G.visFn && !G.visFn(Math.floor(f.x), Math.floor(f.y))) return;
    const e = k * k, x = f.sx + (f.x - f.sx) * k, y = f.sy + (f.y - f.sy) * k, p = toScreen(x, y, 1.1 * (1 - e) + Math.sin(k * Math.PI) * .6);
    const im = IMG['it_' + f.r] || IMG['good_' + f.r] || IMG['icon_' + f.r]; if (im) { const s = (22 - k * 6) * cam.z; ctx.drawImage(im, p.x - s / 2, p.y - s, s, s); }
  } else if (f.type === 'text') {
    if (f.team != null && f.team !== ME) return;
    const p = toScreen(f.x, f.y, (f.z || 0) + k * .8);
    ctx.font = `800 ${Math.round(12 * cam.z)}px "Alegreya Sans",sans-serif`; ctx.textAlign = 'center';
    ctx.fillStyle = `rgba(30,20,5,${1 - k})`; ctx.fillText(f.txt, p.x + 1, p.y + 1);
    ctx.fillStyle = `rgba(255,236,170,${1 - k})`; ctx.fillText(f.txt, p.x, p.y);
  } else if (f.type === 'ping') {   // a flag with rings, seen by the allies who were pinged
    const p = toScreen(f.x, f.y, 0), z0 = cam.z;
    for (let i = 0; i < 3; i++) { const q = ((G.t * .8 + i / 3) % 1); ctx.strokeStyle = f.col; ctx.globalAlpha = (1 - q) * (1 - k * .6); ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(p.x, p.y, (10 + q * 40) * z0, (5 + q * 20) * z0, 0, 0, 7); ctx.stroke(); }
    ctx.globalAlpha = 1 - k * k; ctx.strokeStyle = '#2a1a0c'; ctx.lineWidth = 2 * z0; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - 34 * z0); ctx.stroke();
    if (IMG['ui/ping_flag']) { const s0 = 44 * z0; ctx.drawImage(IMG['ui/ping_flag'], p.x - s0 / 2, p.y - s0 * .95, s0, s0); }
    else { ctx.fillStyle = f.col; ctx.beginPath(); ctx.moveTo(p.x, p.y - 34 * z0); ctx.lineTo(p.x + 16 * z0, p.y - 29 * z0); ctx.lineTo(p.x, p.y - 23 * z0); ctx.fill(); }
    ctx.font = '700 ' + Math.round(11 * Math.max(.8, z0)) + 'px "Alegreya Sans"'; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(f.who || '', p.x, p.y - 38 * z0); ctx.globalAlpha = 1;
  } else if (f.type === 'emark') {
    const v = (G.umap && G.umap.get(f.uid)) || f.u; if (v && !v.dead) { f.x = v.x; f.y = v.y; f.z = v.z; }
    const p = toScreen(f.x, f.y, f.z || 0), q = (G.t * 1.4 + f.uid * .13) % 1, a = Math.min(1, (f.life - f.t) / 1.2), z = cam.z;
    ctx.lineWidth = 2.6; ctx.strokeStyle = '#ff2a1a'; ctx.globalAlpha = a;
    ctx.beginPath(); ctx.ellipse(p.x, p.y, 15 * z, 7.5 * z, 0, 0, 7); ctx.stroke();
    ctx.globalAlpha = a * (1 - q); ctx.beginPath(); ctx.ellipse(p.x, p.y, 15 * z * (1 + q * 1.4), 7.5 * z * (1 + q * 1.4), 0, 0, 7); ctx.stroke();
    ctx.globalAlpha = a; ctx.fillStyle = '#ff2a1a'; const ty = p.y - 52 * z - Math.sin(G.t * 6) * 3 * z;
    ctx.beginPath(); ctx.moveTo(p.x - 8 * z, ty - 11 * z); ctx.lineTo(p.x + 8 * z, ty - 11 * z); ctx.lineTo(p.x, ty); ctx.closePath(); ctx.fill(); ctx.strokeStyle = '#2a0500'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.globalAlpha = 1;
  } else if (f.type === 'mark') {
    const p = toScreen(f.x, f.y, f.z || 0);
    ctx.strokeStyle = f.col; ctx.globalAlpha = 1 - k; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(p.x, p.y, 16 * cam.z * (1 - k * .5), 8 * cam.z * (1 - k * .5), 0, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
  } else if (f.type === 'rain' || f.type === 'rockrain' || f.type === 'heal') {
    const n = f.type === 'heal' ? 0 : 26;
    for (let i = 0; i < n; i++) {
      const a = hs(i, f.x) * 6.28, rr = Math.sqrt(hs(f.y, i)) * f.r, ph = (k * 1.4 + hs(i, 3)) % 1;
      const gx = f.x + Math.cos(a) * rr, gy = f.y + Math.sin(a) * rr, p = toScreen(gx, gy, (1 - ph) * 7);
      if (f.type === 'rain') { ctx.strokeStyle = 'rgba(40,25,10,.8)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(p.x, p.y - 8 * cam.z); ctx.lineTo(p.x, p.y); ctx.stroke(); }
      else { ctx.fillStyle = '#8a8070'; ctx.beginPath(); ctx.arc(p.x, p.y, 4 * cam.z, 0, 7); ctx.fill(); }
    }
    if (f.type === 'heal') { const p = toScreen(f.x, f.y); ctx.fillStyle = `rgba(120,255,140,${.35 * (1 - k)})`; ctx.beginPath(); ctx.ellipse(p.x, p.y, f.r * TW / 2 * cam.z * 1.4 * (0.6 + k * .4), f.r * TH / 2 * cam.z * 1.4 * (0.6 + k * .4), 0, 0, 7); ctx.fill(); }
  } else if (f.type === 'arrowfly') {
    const x = f.sx + (f.tx - f.sx) * k, y = f.sy + (f.ty - f.sy) * k, p = toScreen(x, y, .8 + Math.sin(k * Math.PI) * 1.2), q = toScreen(f.tx, f.ty, .8), d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    ctx.strokeStyle = '#2a1b0e'; ctx.lineWidth = 1.4 * cam.z; ctx.beginPath(); ctx.moveTo(p.x - (q.x - p.x) / d * 7 * cam.z, p.y - (q.y - p.y) / d * 7 * cam.z); ctx.lineTo(p.x, p.y); ctx.stroke();
  } else if (f.type === 'arrow') {
    const p = toScreen(f.x, f.y); ctx.globalAlpha = 1 - Math.max(0, k - .7) / .3;
    ctx.strokeStyle = '#3b2716'; ctx.lineWidth = 1.2 * cam.z; ctx.beginPath(); ctx.moveTo(p.x - 5 * cam.z, p.y - 2 * cam.z); ctx.lineTo(p.x + 3 * cam.z, p.y - 6 * cam.z); ctx.stroke(); ctx.globalAlpha = 1;
  }
}
function drawCorpse(f) {
  const p = toScreen(f.x, f.y, (f.z || 0) * FL()), z = cam.z * US, a = 1 - Math.max(0, (f.t - f.life + 2) / 2);
  ctx.globalAlpha = a;
  ctx.fillStyle = 'rgba(110,20,10,.35)'; ctx.beginPath(); ctx.ellipse(p.x, p.y, 12 * z, 4.5 * z, 0, 0, 7); ctx.fill();
  if (U[f.utype] && U[f.utype].crew) { drawImg(f.utype, p.x, p.y + 4 * z, U[f.utype].w * .7 * z, a * .5); ctx.globalAlpha = 1; return; }
  const S = SHEET[f.utype], ci = colIdx(f.team), im = S && ((S.walk_se && (S.walk_se[ci] || S.walk_se[AI_TEAM])) || (S.attack_se && S.attack_se[ci]));
  const fall = Math.min(1, f.t / .35);
  if (im) {
    const fw = im.width / 8, fh = im.height, hgt = U[f.utype].h * z, w = hgt * fw / fh;
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(f.face, 1); ctx.rotate(-Math.PI / 2 * fall * .92);
    ctx.drawImage(im, 0, 0, fw, fh, -w / 2, -hgt, w, hgt); ctx.restore();
  }
  ctx.globalAlpha = 1;
}
function drawProj(p) {
  if (p.t < 0) return;
  const a = toScreen(p.x, p.y, p.z), s = cam.z;
  if (p.kind !== 'arrow') {
    const sm = p.small ? (p.kind === 'fire' ? .3 : .42) : 1;
    ctx.fillStyle = 'rgba(40,20,5,.2)'; const gsh = toScreen(p.x, p.y); ctx.beginPath(); ctx.ellipse(gsh.x, gsh.y, 6 * s * sm, 3 * s * sm, 0, 0, 7); ctx.fill();
    if (p.kind === 'cow' && IMG.cow) { ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(p.rot); ctx.drawImage(IMG.cow, -15 * s, -12 * s, 30 * s, 30 * s * IMG.cow.height / IMG.cow.width); ctx.restore(); return; }
    ctx.fillStyle = p.kind === 'stone' ? '#9b9184' : p.kind === 'fire' ? '#6b3a1a' : '#1e1a16';
    ctx.beginPath(); ctx.arc(a.x, a.y, 6 * s * sm, 0, 7); ctx.fill();
    if (p.kind !== 'stone') { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = 'rgba(255,140,30,.7)'; ctx.beginPath(); ctx.arc(a.x, a.y - 3 * s * sm, ((p.small ? 2.6 : 4) * s + Math.sin(G.t * 30) * 1 * s) * sm, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(255,230,150,.85)'; ctx.beginPath(); ctx.arc(a.x, a.y - 3 * s * sm, (p.small ? 1.1 : 1.8) * s * sm, 0, 7); ctx.fill(); ctx.globalCompositeOperation = 'source-over'; }
    return;
  }
  const q = { ...p, t: Math.min(p.dur, p.t + p.dur * .05) }; projPos(q);
  const b = toScreen(q.x, q.y, q.z);
  let dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
  if (p.stone) { ctx.fillStyle = '#5a5046'; ctx.beginPath(); ctx.arc(a.x, a.y, 3.2 * s, 0, 7); ctx.fill(); ctx.fillStyle = '#a89a88'; ctx.beginPath(); ctx.arc(a.x - .9 * s, a.y - .9 * s, 1.2 * s, 0, 7); ctx.fill(); return; }
  const L = (p.bolt ? 8 : 10) * s, px = -dy, py = dx, tl = { x: a.x - dx * L * .7, y: a.y - dy * L * .7 }, tip = { x: a.x + dx * L * .3, y: a.y + dy * L * .3 };
  ctx.save(); ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,250,235,.16)'; ctx.lineWidth = .9 * s; ctx.beginPath(); ctx.moveTo(tl.x - dx * 7 * s, tl.y - dy * 7 * s); ctx.lineTo(tl.x, tl.y); ctx.stroke();   // a faint streak in the air
  ctx.strokeStyle = '#2a1b0e'; ctx.lineWidth = (p.bolt ? 2 : 1.5) * s; ctx.beginPath(); ctx.moveTo(tl.x, tl.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
  ctx.strokeStyle = p.bolt ? '#6e5236' : '#9a7448'; ctx.lineWidth = (p.bolt ? 1.1 : .8) * s; ctx.beginPath(); ctx.moveTo(tl.x, tl.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
  const hb = { x: tip.x - dx * 2 * s, y: tip.y - dy * 2 * s }, hw = (p.bolt ? 1.2 : .95) * s;
  ctx.fillStyle = '#c9ccd0'; ctx.strokeStyle = 'rgba(20,20,25,.7)'; ctx.lineWidth = .5 * s; ctx.beginPath(); ctx.moveTo(tip.x + dx * .6 * s, tip.y + dy * .6 * s); ctx.lineTo(hb.x + px * hw, hb.y + py * hw); ctx.lineTo(hb.x - px * hw, hb.y - py * hw); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = p.bolt ? '#4a3626' : '#efe6d2'; ctx.lineWidth = .8 * s;   // fletching
  for (const sg of [1, -1]) { ctx.beginPath(); ctx.moveTo(tl.x + dx * 2.4 * s, tl.y + dy * 2.4 * s); ctx.lineTo(tl.x - dx * .3 * s + px * sg * 1.2 * s, tl.y - dy * .3 * s + py * sg * 1.2 * s); ctx.stroke(); }
  if (p.fire) {   // a small flame at the tip
    ctx.globalCompositeOperation = 'lighter'; const fl = 1.25 + Math.sin(G.t * 40 + p.sx) * .35;
    ctx.fillStyle = 'rgba(255,140,40,.75)'; ctx.beginPath(); ctx.ellipse(tip.x - dx * 1.2 * s, tip.y - dy * 1.2 * s - .6 * s, fl * 1.1 * s, fl * .8 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,235,150,.9)'; ctx.beginPath(); ctx.arc(tip.x - dx * 1.2 * s, tip.y - dy * 1.2 * s - .5 * s, fl * .45 * s, 0, 7); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}
function drawHazards() {
  for (const f of G.fires) {
    const p = toScreen(f.x, f.y), s = cam.z;
    { const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, f.r * TW / 2 * s); g.addColorStop(0, 'rgba(25,14,8,.55)'); g.addColorStop(1, 'rgba(40,24,12,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(p.x, p.y, f.r * TW / 2 * s, f.r * TH / 2 * s, 0, 0, 7); ctx.fill(); }
    const n = Math.ceil(f.r * 3);
    for (let i = 0; i < n; i++) { const a = i / n * 6.28 + f.x, rr = (i % 2 ? .5 : .2) * f.r; const q = toScreen(f.x + Math.cos(a) * rr, f.y + Math.sin(a) * rr); drawFlames(q.x, q.y, s * (f.r < 1.2 ? .42 : .75), i + f.x * 3, .85, i === 0, .75); }   // small fires from pots and arrows stay small
  }
  for (const c of G.clouds) {
    const fade = Math.min(1, (c.life - c.t) / 3);
    for (let i = 0; i < 5; i++) {
      const a = G.t * .3 + i * 1.3, q = toScreen(c.x + Math.cos(a) * c.r * .4, c.y + Math.sin(a) * c.r * .4, .6 + Math.sin(G.t + i) * .2);
      ctx.fillStyle = `rgba(130,170,60,${.18 * fade})`; ctx.beginPath(); ctx.arc(q.x, q.y, c.r * 18 * cam.z, 0, 7); ctx.fill();
    }
  }
}
// where would the selected troops stand? (same spot search as the order command – render only)
let FORM_C = null;
function formSpots(sx, sy, n) {
  const w = toWorld(sx, sy), tx = clamp(Math.floor(w.x), 0, N - 1), ty = clamp(Math.floor(w.y), 0, N - 1);
  const ob = pickBuildingBySprite(sx, sy) || G.occ[ty * N + tx];
  const wall = ob && ob.kind === 'b' && ob.team === ME && WALK_Z[ob.type] != null && ob.built >= 1;
  const key = tx + ',' + ty + ',' + n + ',' + (wall ? ob.id : 0) + ',' + G.bver;
  if (FORM_C && FORM_C.key === key) return FORM_C;
  const spots = wall ? tilesAround(clamp(tx, ob.x, ob.x + ob.s - 1), clamp(ty, ob.y, ob.y + ob.s - 1), 1, n * 2, ME) : tilesAround(tx, ty, 0, n * 2, ME);
  return (FORM_C = { key, spots: spots.slice(0, n), z: wall ? WALK_Z[ob.type] : 0 });
}
function destTile(x, y, z, fill, edge, a, inset = .16) {   // a ring on the ground where one soldier will stand
  const c = toScreen(x + .5, y + .5, z), s = cam.z * US, rx = 11 * s * (1 - inset * .6), ry = 5.5 * s * (1 - inset * .6);
  ctx.globalAlpha = a;
  ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, ry, 0, 0, 7); ctx.fill();
  ctx.lineWidth = 3.4; ctx.strokeStyle = 'rgba(25,14,4,.6)'; ctx.stroke(); ctx.lineWidth = 1.7; ctx.strokeStyle = edge; ctx.stroke();
  ctx.globalAlpha = 1;
}
function drawOrderMarks(high) {   // high=false: rings on the ground (before buildings), high=true: rings up on walls/towers (after them)
  const now = performance.now() / 1000, pick = z => high ? z > 0 : !(z > 0);
  // blinking destination tiles of the last orders; each stays (faint) until a soldier has arrived
  // just after an order the rings blink; afterwards every selected soldier still on his way shows where he is going
  if (!high) G.dest = (G.dest || []).filter(d => now - d.t0 < 1.3);
  const selSet = new Set(G.selUnits);
  for (const d of G.dest) if (pick(d.z) && d.units.some(u => selSet.has(u))) { const blink = Math.floor((now - d.t0) * 7) % 2 ? .3 : 1; for (const [x, y] of d.spots) destTile(x, y, d.z, d.fill, d.edge, blink); }
  if (!G.dest.length) for (const u of G.selUnits) {
    if (u.team !== ME || u.dead || !u.path || u.pi >= u.path.length) continue;
    const [gx, gy, gl] = u.path[u.path.length - 1], o = gl === 1 ? G.occ[gy * N + gx] : null, z = o && o.kind === 'b' ? (WALK_Z[o.type] || 0) * FL() : 0;
    if (pick(z)) destTile(gx, gy, z, u.st === 'amove' ? 'rgba(255,140,50,.3)' : 'rgba(130,220,70,.28)', u.st === 'amove' ? '#ffc080' : '#dcffa8', .85);
  }
  // footprint preview under the cursor while troops are selected
  const sel = G.selUnits.filter(u => u.team === ME && !u.dead && !U[u.type].fixed);
  if (!sel.length || G.build || input.drag || input.pan || (input.mode && input.mode !== 'amove') || input.my < TOP_H || input.my > H - PANEL_H) return;
  if (G.hoverObj && (hostile(G.hoverObj.team, ME) || (G.hoverObj.kind !== 'b' && G.hoverObj.team === ME))) return;
  const ob = G.hoverObj; if (ob && ob.kind === 'b' && ob.team === ME && WALK_Z[ob.type] == null) return;
  const F = formSpots(input.mx, input.my, sel.length), pulse = .72 + .22 * Math.sin(now * 5), am = input.mode === 'amove';
  if (pick(F.z)) for (const [x, y] of F.spots) destTile(x, y, F.z, am ? 'rgba(255,150,60,.34)' : 'rgba(255,236,150,.3)', am ? '#ffb070' : '#ffe9a0', pulse, .2);
}
function markDest(sx, sy, ids, amove) {
  const F = formSpots(sx, sy, ids.length), units = G.units.filter(u => ids.includes(u.id));
  (G.dest = G.dest || []).push({ spots: F.spots.slice(), z: F.z, t0: performance.now() / 1000, units, fill: amove ? 'rgba(255,140,50,.5)' : 'rgba(130,220,70,.5)', edge: amove ? '#ffc080' : '#dcffa8' });
  if (G.dest.length > 6) G.dest.shift();
}
function tileDiamond(x, y, s, fill, stroke, z = 0) {
  const a = toScreen(x, y, z), b = toScreen(x + s, y, z), c = toScreen(x + s, y + s, z), d = toScreen(x, y + s, z);
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
}
function label(x, y, t, col = '#fbe9c0') {
  ctx.font = `700 13px "Alegreya Sans",sans-serif`; ctx.textAlign = 'center';
  const w = ctx.measureText(t).width + 12;
  ctx.fillStyle = 'rgba(25,15,6,.88)'; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 16, w, 20, 4); ctx.fill();
  ctx.fillStyle = col; ctx.fillText(t, x, y - 2);
}

const input = { mx: 0, my: 0, wx: -1, wy: -1, keys: {}, down: false, sx: 0, sy: 0, drag: false, pan: null, wallStart: null, hover: { x: 0, y: 0 }, mode: null, paint: null };
function buildOrigin(type) { const d = B[type], r = G.buildRot & 1, w = d.ext && !r ? d.s + d.ext : d.s, h = d.ext && r ? d.s + d.ext : d.s; return { x: input.hover.x - Math.floor((w - 1) / 2), y: input.hover.y - Math.floor((h - 1) / 2) }; }
// ================================================================ WebGL drawing (test setting)
// A front end that understands the same drawing commands as the normal canvas, so the game's drawing code stays as it is.
// Pictures, shapes, lines and gradients become triangles in one buffer and go to the graphics chip in a few large
// batches, in exactly the order they were drawn. Text is laid over the picture on the normal canvas.
const GLR = { ok: false, failed: false, gl: null, cv: null, on: false, prog: null, units: 8, white: null, texs: new WeakMap(), stats: { calls: 0, tris: 0, uploads: 0 } };
const GLV_MAX = 6 * 12000;   // vertices per batch
const GLV = { f: new Float32Array(GLV_MAX * 6), u: null, n: 0 };
GLV.u = new Uint32Array(GLV.f.buffer);
const GLB = { slots: [], blend: 0 };   // textures bound in this batch, blend mode (0 normal, 1 lighter)
function glInit() {
  if (GLR.ok) return true; if (GLR.failed) return false;
  try {
    const c = document.createElement('canvas'); c.id = 'glv'; c.style.cssText = 'position:fixed;inset:0;display:block;pointer-events:none';
    const gl = c.getContext('webgl2', { alpha: false, antialias: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) throw new Error('kein WebGL2');
    const units = Math.min(16, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) || 8);
    let pick = ''; for (let i = 0; i < units; i++) pick += (i ? ' else ' : '') + `if (t == ${i}) s = texture(uT[${i}], vUV);`;
    const vs = `#version 300 es
      in vec2 aPos; in vec2 aUV; in float aTex; in vec4 aCol; uniform vec2 uRes; out vec2 vUV; out float vTex; out vec4 vCol;
      void main() { vUV = aUV; vTex = aTex; vCol = aCol; gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0); }`;
    const fs = `#version 300 es
      precision mediump float; in vec2 vUV; in float vTex; in vec4 vCol; uniform sampler2D uT[${units}]; out vec4 o;
      void main() { int t = int(vTex + 0.5); vec4 s = vec4(1.0); ${pick} o = s * vCol; }`;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, GLV.f.byteLength, gl.DYNAMIC_DRAW);
    const at = n => gl.getAttribLocation(p, n), S = 24;
    gl.enableVertexAttribArray(at('aPos')); gl.vertexAttribPointer(at('aPos'), 2, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(at('aUV')); gl.vertexAttribPointer(at('aUV'), 2, gl.FLOAT, false, S, 8);
    gl.enableVertexAttribArray(at('aTex')); gl.vertexAttribPointer(at('aTex'), 1, gl.FLOAT, false, S, 16);
    gl.enableVertexAttribArray(at('aCol')); gl.vertexAttribPointer(at('aCol'), 4, gl.UNSIGNED_BYTE, true, S, 20);
    gl.uniform1iv(gl.getUniformLocation(p, 'uT'), Array.from({ length: units }, (_, i) => i));
    GLR.uRes = gl.getUniformLocation(p, 'uRes');
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    const w = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, w); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    c.addEventListener('webglcontextlost', e => { e.preventDefault(); GLR.ok = false; GLR.failed = true; GLR.on = false; c.style.display = 'none'; try { msg('WebGL ist ausgefallen – es wird wieder normal gezeichnet.', 1); } catch (er) { } });
    cv.parentNode.insertBefore(c, cv);
    Object.assign(GLR, { ok: true, gl, cv: c, prog: p, units, white: w });
    return true;
  } catch (e) { GLR.failed = true; reportErr('webgl', e); try { msg('WebGL ist auf diesem Rechner nicht verfügbar – es wird normal gezeichnet.', 1); } catch (er) { } return false; }
}
function glTex(src) {   // texture of a picture or canvas; a canvas that was repainted (src.__v changed) is uploaded again
  const gl = GLR.gl; let e = GLR.texs.get(src); const v = src.__v || 0;
  if (e && e.v === v) return e.t;
  if (!(src.width > 0 && src.height > 0)) return null;
  if (src instanceof HTMLImageElement && !src.complete) return null;
  if (!e) { e = { t: gl.createTexture(), v: -1 }; GLR.texs.set(src, e); }
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, e.t);   // the batch's textures are bound again at each flush
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  const mip = GFX.smooth !== 'low';
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  e.v = v; GLR.stats.uploads++; return e.t;
}
function glFlush() {
  const gl = GLR.gl; if (!GLV.n) return;
  for (let i = 0; i < GLB.slots.length; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, GLB.slots[i]); }
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, GLV.f, 0, GLV.n * 6);
  gl.drawArrays(gl.TRIANGLES, 0, GLV.n);
  GLR.stats.calls++; GLR.stats.tris += GLV.n / 3; GLV.n = 0;   // the slots stay: the next batch may use the same textures
}
function glSlot(t) {   // slot of texture t in this batch (slot 0 is always white)
  const s = GLB.slots; if (!s.length) s.push(GLR.white);
  if (t === GLR.white) return 0;
  let i = s.indexOf(t); if (i >= 0) return i;
  if (s.length >= GLR.units) { glFlush(); s.length = 0; s.push(GLR.white); }
  s.push(t); return s.length - 1;
}
function glBlend(mode) { if (GLB.blend === mode) return; glFlush(); GLB.blend = mode; const gl = GLR.gl; if (mode === 1) gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
function glRoom(n) { if (GLV.n + n > GLV_MAX) glFlush(); }
function glV(x, y, u, v, slot, col) { const i = GLV.n * 6, f = GLV.f; f[i] = x; f[i + 1] = y; f[i + 2] = u; f[i + 3] = v; f[i + 4] = slot; GLV.u[i + 5] = col; GLV.n++; }
// colours: any CSS colour, parsed once; packed premultiplied RGBA (little endian: r is the lowest byte)
const GLCOL = new Map(); let glColCtx = null;
function glParse(c) {
  let r = GLCOL.get(c); if (r) return r;
  let m = /^#([0-9a-f]{3,8})$/i.exec(c), out;
  if (m) { let h = m[1]; if (h.length === 3) h = h.split('').map(x => x + x).join(''); out = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1]; }
  else if ((m = /^rgba?\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*(?:,\s*([-\d.]+)\s*)?\)$/i.exec(c))) out = [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]];
  else { if (!glColCtx) glColCtx = document.createElement('canvas').getContext('2d'); glColCtx.fillStyle = '#000'; glColCtx.fillStyle = c; const n = glColCtx.fillStyle; out = n === c ? [0, 0, 0, 1] : glParse(n); }
  if (GLCOL.size > 4000) GLCOL.clear(); GLCOL.set(c, out); return out;
}
function glPack(r, g, b, a) { a = a < 0 ? 0 : a > 1 ? 1 : a; return ((Math.round(a * 255) << 24) | (Math.round(b * a) << 16) | (Math.round(g * a) << 8) | Math.round(r * a)) >>> 0; }
class GLGrad {
  constructor(t, a) { this.t = t; this.a = a; this.s = []; }
  addColorStop(o, c) { this.s.push([o, glParse(c)]); this.s.sort((p, q) => p[0] - q[0]); }
  at(x, y) {   // colour at user-space point
    const a = this.a; let t;
    if (this.t === 'l') { const dx = a[2] - a[0], dy = a[3] - a[1], L = dx * dx + dy * dy || 1; t = ((x - a[0]) * dx + (y - a[1]) * dy) / L; }
    else { const d = Math.hypot(x - a[3], y - a[4]); t = (d - a[2]) / ((a[5] - a[2]) || 1); }
    const s = this.s; if (!s.length) return [0, 0, 0, 0];
    if (t <= s[0][0]) return s[0][1]; if (t >= s[s.length - 1][0]) return s[s.length - 1][1];
    for (let i = 1; i < s.length; i++) if (t <= s[i][0]) { const p = s[i - 1], q = s[i], k = (t - p[0]) / ((q[0] - p[0]) || 1); return [p[1][0] + (q[1][0] - p[1][0]) * k, p[1][1] + (q[1][1] - p[1][1]) * k, p[1][2] + (q[1][2] - p[1][2]) * k, p[1][3] + (q[1][3] - p[1][3]) * k]; }
    return s[s.length - 1][1];
  }
}
// ear clipping of one closed outline (device coordinates, flat [x,y,x,y,…]) into triangles (flat)
function glEar(p, out) {
  const n = p.length >> 1; if (n < 3) return;
  if (n === 3) { out.push(p[0], p[1], p[2], p[3], p[4], p[5]); return; }
  let area = 0; for (let i = 0, j = n - 1; i < n; j = i++) area += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  const idx = []; for (let i = 0; i < n; i++) idx.push(area > 0 ? i : n - 1 - i);
  const X = i => p[i * 2], Y = i => p[i * 2 + 1];
  let guard = 0, k = 0;
  while (idx.length > 3 && guard++ < n * n) {
    const m = idx.length, a = idx[(k + m - 1) % m], b = idx[k % m], c = idx[(k + 1) % m];
    const cr = (X(b) - X(a)) * (Y(c) - Y(a)) - (Y(b) - Y(a)) * (X(c) - X(a));
    let ear = cr > 0;
    if (ear) for (const q of idx) { if (q === a || q === b || q === c) continue; const px = X(q), py = Y(q);
      const d1 = (X(b) - X(a)) * (py - Y(a)) - (Y(b) - Y(a)) * (px - X(a)), d2 = (X(c) - X(b)) * (py - Y(b)) - (Y(c) - Y(b)) * (px - X(b)), d3 = (X(a) - X(c)) * (py - Y(c)) - (Y(a) - Y(c)) * (px - X(c));
      if (d1 >= 0 && d2 >= 0 && d3 >= 0) { ear = false; break; } }
    if (ear) { out.push(X(a), Y(a), X(b), Y(b), X(c), Y(c)); idx.splice(k % m, 1); k = Math.max(0, (k % m) - 1); }
    else k++;
    if (k > idx.length * 2) { // degenerate outline: fan the rest
      for (let i = 1; i + 1 < idx.length; i++) out.push(X(idx[0]), Y(idx[0]), X(idx[i]), Y(idx[i]), X(idx[i + 1]), Y(idx[i + 1]));
      return;
    }
  }
  if (idx.length === 3) out.push(X(idx[0]), Y(idx[0]), X(idx[1]), Y(idx[1]), X(idx[2]), Y(idx[2]));
}
const GLT = [];   // scratch triangles
// the canvas-like drawing context
const GLX = {
  t: [1, 0, 0, 1, 0, 0], globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
  font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', imageSmoothingEnabled: true, imageSmoothingQuality: 'medium', lineDashOffset: 0,
  _dash: [], _st: [], _clip: [], _p: [], _cur: null, _shape: null,
  get canvas() { return cv; },
  save() { this._st.push([this.t.slice(), this.globalAlpha, this.globalCompositeOperation, this.fillStyle, this.strokeStyle, this.lineWidth, this.lineCap, this.lineJoin, this.font, this.textAlign, this.textBaseline, this._dash, this._clip.length, this.lineDashOffset]); },
  restore() {
    const s = this._st.pop(); if (!s) return;
    [this.t, this.globalAlpha, this.globalCompositeOperation, this.fillStyle, this.strokeStyle, this.lineWidth, this.lineCap, this.lineJoin, this.font, this.textAlign, this.textBaseline, this._dash] = s; this.lineDashOffset = s[13];
    while (this._clip.length > s[12]) glUnclip(this._clip.pop());
  },
  setTransform(a, b, c, d, e, f) { if (typeof a === 'object' && a) { ({ a, b, c, d, e, f } = a); } this.t = [a, b, c, d, e, f]; },
  resetTransform() { this.t = [1, 0, 0, 1, 0, 0]; },
  transform(a, b, c, d, e, f) { const t = this.t; this.t = [t[0] * a + t[2] * b, t[1] * a + t[3] * b, t[0] * c + t[2] * d, t[1] * c + t[3] * d, t[0] * e + t[2] * f + t[4], t[1] * e + t[3] * f + t[5]]; },
  translate(x, y) { const t = this.t; t[4] += t[0] * x + t[2] * y; t[5] += t[1] * x + t[3] * y; },
  scale(x, y) { const t = this.t; t[0] *= x; t[1] *= x; t[2] *= y; t[3] *= y; },
  rotate(a) { const c = Math.cos(a), s = Math.sin(a); this.transform(c, s, -s, c, 0, 0); },
  getTransform() { const t = this.t; return new DOMMatrix([t[0], t[1], t[2], t[3], t[4], t[5]]); },
  setLineDash(d) { this._dash = d && d.length ? d.slice() : []; }, getLineDash() { return this._dash.slice(); },
  // ---- paths (kept in device coordinates, like the canvas does)
  beginPath() { this._p = []; this._cur = null; this._shape = null; },
  _pt(x, y) { const t = this.t; return [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]; },
  moveTo(x, y) { const [a, b] = this._pt(x, y); this._cur = [a, b]; this._p.push(this._cur); this._shape = this._p.length === 1 ? this._shape : null; },
  lineTo(x, y) { if (!this._cur) return this.moveTo(x, y); const [a, b] = this._pt(x, y); this._cur.push(a, b); this._shape = null; },
  closePath() { if (this._cur) this._cur.closed = true; },
  rect(x, y, w, h) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); this._shape = null; },
  roundRect(x, y, w, h, r = 0) { r = Math.min(typeof r === 'number' ? r : (r[0] || 0), Math.abs(w) / 2, Math.abs(h) / 2); if (r <= 0) return this.rect(x, y, w, h); this.moveTo(x + r, y); this.lineTo(x + w - r, y); this.quadraticCurveTo(x + w, y, x + w, y + r); this.lineTo(x + w, y + h - r); this.quadraticCurveTo(x + w, y + h, x + w - r, y + h); this.lineTo(x + r, y + h); this.quadraticCurveTo(x, y + h, x, y + h - r); this.lineTo(x, y + r); this.quadraticCurveTo(x, y, x + r, y); this.closePath(); },
  quadraticCurveTo(cx, cy, x, y) {
    if (!this._cur) this.moveTo(cx, cy); const p = this._cur, x0 = p[p.length - 2], y0 = p[p.length - 1], [qx, qy] = this._pt(cx, cy), [ex, ey] = this._pt(x, y);
    const n = Math.max(4, Math.min(24, Math.ceil((Math.hypot(qx - x0, qy - y0) + Math.hypot(ex - qx, ey - qy)) / 6)));
    for (let i = 1; i <= n; i++) { const k = i / n, u = 1 - k; p.push(u * u * x0 + 2 * u * k * qx + k * k * ex, u * u * y0 + 2 * u * k * qy + k * k * ey); } this._shape = null;
  },
  bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
    if (!this._cur) this.moveTo(c1x, c1y); const p = this._cur, x0 = p[p.length - 2], y0 = p[p.length - 1], [ax, ay] = this._pt(c1x, c1y), [bx, by] = this._pt(c2x, c2y), [ex, ey] = this._pt(x, y);
    const n = 16; for (let i = 1; i <= n; i++) { const k = i / n, u = 1 - k; p.push(u * u * u * x0 + 3 * u * u * k * ax + 3 * u * k * k * bx + k * k * k * ex, u * u * u * y0 + 3 * u * u * k * ay + 3 * u * k * k * by + k * k * k * ey); } this._shape = null;
  },
  ellipse(x, y, rx, ry, rot, a0, a1, ccw) {
    rx = Math.abs(rx); ry = Math.abs(ry); let sweep = a1 - a0; if (ccw) { if (sweep > 0) sweep -= Math.PI * 2 * Math.ceil(sweep / (Math.PI * 2)); } else if (sweep < 0) sweep += Math.PI * 2 * Math.ceil(-sweep / (Math.PI * 2));
    if (Math.abs(sweep) > Math.PI * 2) sweep = Math.sign(sweep) * Math.PI * 2;
    const t = this.t, sc = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2])), n = Math.max(8, Math.min(96, Math.ceil(Math.abs(sweep) * Math.max(rx, ry) * sc / 4)));
    const cr = Math.cos(rot || 0), sr = Math.sin(rot || 0), first = this._p.length === 0 || !this._cur;
    for (let i = 0; i <= n; i++) {
      const a = a0 + sweep * i / n, ex = Math.cos(a) * rx, ey = Math.sin(a) * ry, ux = x + ex * cr - ey * sr, uy = y + ex * sr + ey * cr;
      if (i === 0) { if (this._cur) this.lineTo(ux, uy); else this.moveTo(ux, uy); } else { const [a2, b2] = this._pt(ux, uy); this._cur.push(a2, b2); }
    }
    this._shape = first && Math.abs(Math.abs(sweep) - Math.PI * 2) < 1e-3 && this._p.length === 1 ? { x, y, rx, ry, rot: rot || 0 } : null;   // a whole ellipse: gradients get a ring mesh
  },
  arc(x, y, r, a0, a1, ccw) { this.ellipse(x, y, r, r, 0, a0, a1, ccw); },
  // ---- drawing
  _col(style) { const c = glParse(style); return glPack(c[0], c[1], c[2], c[3] * this.globalAlpha); },
  _mode() { glBlend(this.globalCompositeOperation === 'lighter' ? 1 : 0); },
  fill() {
    if (!this._p.length) return; this._mode();
    const st = this.fillStyle;
    if (st instanceof GLGrad) return this._gradFill(st);
    if (typeof st !== 'string') return;
    const col = this._col(st); if (!(col >>> 24)) return;
    const tris = GLT; tris.length = 0;
    for (const sp of this._p) glEar(sp, tris);
    glRoom(tris.length / 2); const w = glSlot(GLR.white);
    for (let i = 0; i < tris.length; i += 2) glV(tris[i], tris[i + 1], 0, 0, w, col);
  },
  _inv() { const t = this.t, d = t[0] * t[3] - t[1] * t[2] || 1e-9; return [t[3] / d, -t[1] / d, -t[2] / d, t[0] / d, (t[2] * t[5] - t[3] * t[4]) / d, (t[1] * t[4] - t[0] * t[5]) / d]; },
  _gradFill(g) {   // gradient: colour worked out per vertex in user space; whole ellipses get rings, the rest is subdivided
    const iv = this._inv(), A = this.globalAlpha, w = glSlot(GLR.white);
    const colAt = (dx, dy) => { const ux = iv[0] * dx + iv[2] * dy + iv[4], uy = iv[1] * dx + iv[3] * dy + iv[5], c = g.at(ux, uy); return glPack(c[0], c[1], c[2], c[3] * A); };
    const sh = this._shape;
    if (sh && g.t === 'r') {
      const R = 24, rings = [0]; for (const s of g.s) { const rr = (g.a[2] + s[0] * (g.a[5] - g.a[2])) / Math.max(sh.rx, sh.ry); if (rr > 0 && rr < 1) rings.push(rr); } rings.push(.25, .5, .75, 1); rings.sort((a, b) => a - b);
      const ring = k => { const out = []; for (let i = 0; i <= R; i++) { const a = i / R * Math.PI * 2, ex = Math.cos(a) * sh.rx * k, ey = Math.sin(a) * sh.ry * k; out.push(this._pt(sh.x + ex * Math.cos(sh.rot) - ey * Math.sin(sh.rot), sh.y + ex * Math.sin(sh.rot) + ey * Math.cos(sh.rot))); } return out; };
      glRoom(rings.length * R * 6);
      let prev = ring(rings[0]);
      for (let r = 1; r < rings.length; r++) { if (rings[r] - rings[r - 1] < 1e-4) continue; const cur = ring(rings[r]);
        for (let i = 0; i < R; i++) { const a = prev[i], b = prev[i + 1], c = cur[i], d = cur[i + 1], ca = colAt(a[0], a[1]), cb = colAt(b[0], b[1]), cc = colAt(c[0], c[1]), cd = colAt(d[0], d[1]);
          glV(a[0], a[1], 0, 0, w, ca); glV(c[0], c[1], 0, 0, w, cc); glV(d[0], d[1], 0, 0, w, cd); glV(a[0], a[1], 0, 0, w, ca); glV(d[0], d[1], 0, 0, w, cd); glV(b[0], b[1], 0, 0, w, cb); }
        prev = cur; }
      return;
    }
    const tris = GLT; tris.length = 0; for (const sp of this._p) glEar(sp, tris);
    const MAXE = 28;   // device pixels per edge before splitting
    const emit = (ax, ay, bx, by, cx, cy, depth) => {
      const lab = Math.hypot(bx - ax, by - ay), lbc = Math.hypot(cx - bx, cy - by), lca = Math.hypot(ax - cx, ay - cy), m = Math.max(lab, lbc, lca);
      if (m > MAXE && depth < 6) {
        if (m === lab) { const mx = (ax + bx) / 2, my = (ay + by) / 2; emit(ax, ay, mx, my, cx, cy, depth + 1); emit(mx, my, bx, by, cx, cy, depth + 1); }
        else if (m === lbc) { const mx = (bx + cx) / 2, my = (by + cy) / 2; emit(ax, ay, bx, by, mx, my, depth + 1); emit(ax, ay, mx, my, cx, cy, depth + 1); }
        else { const mx = (cx + ax) / 2, my = (cy + ay) / 2; emit(ax, ay, bx, by, mx, my, depth + 1); emit(mx, my, bx, by, cx, cy, depth + 1); }
        return;
      }
      glRoom(3); glV(ax, ay, 0, 0, w, colAt(ax, ay)); glV(bx, by, 0, 0, w, colAt(bx, by)); glV(cx, cy, 0, 0, w, colAt(cx, cy));
    };
    for (let i = 0; i < tris.length; i += 6) emit(tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5], 0);
  },
  stroke() {
    if (!this._p.length) return; this._mode();
    const st = this.strokeStyle; if (typeof st !== 'string') return;
    const col = this._col(st); if (!(col >>> 24)) return;
    const t = this.t, sc = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2])) || 1, hw = Math.max(.5, this.lineWidth * sc) / 2, w = glSlot(GLR.white);
    const dash = this._dash.length ? this._dash.map(d => d * sc) : null;
    for (const sp of this._p) {
      const pts = sp.closed ? sp.concat(sp[0], sp[1]) : sp;
      let dI = 0, dLeft = dash ? dash[0] : 0, on = true;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        let x0 = pts[i], y0 = pts[i + 1]; const x1 = pts[i + 2], y1 = pts[i + 3], L = Math.hypot(x1 - x0, y1 - y0); if (L < 1e-6) continue;
        const nx = -(y1 - y0) / L * hw, ny = (x1 - x0) / L * hw, seg = (ax, ay, bx, by) => { glRoom(6); glV(ax + nx, ay + ny, 0, 0, w, col); glV(bx + nx, by + ny, 0, 0, w, col); glV(bx - nx, by - ny, 0, 0, w, col); glV(ax + nx, ay + ny, 0, 0, w, col); glV(bx - nx, by - ny, 0, 0, w, col); glV(ax - nx, ay - ny, 0, 0, w, col); };
        if (!dash) { seg(x0, y0, x1, y1); continue; }
        let done = 0; while (done < L) { const step = Math.min(dLeft, L - done), k0 = done / L, k1 = (done + step) / L; if (on) seg(x0 + (x1 - x0) * k0, y0 + (y1 - y0) * k0, x0 + (x1 - x0) * k1, y0 + (y1 - y0) * k1); done += step; dLeft -= step; if (dLeft <= 1e-6) { dI = (dI + 1) % dash.length; dLeft = dash[dI]; on = !on; } }
      }
    }
  },
  fillRect(x, y, w, h) {
    this._mode(); const st = this.fillStyle;
    if (st instanceof GLGrad) {   // gradient rectangle (the vignette): a grid of cells with colours per corner
      const p = this._p, sh = this._shape, n = 16; this._shape = null;
      const iv = this._inv(), A = this.globalAlpha, ws = glSlot(GLR.white); glRoom(n * n * 6);
      const P = (i, j) => this._pt(x + w * i / n, y + h * j / n), C = (q) => { const ux = iv[0] * q[0] + iv[2] * q[1] + iv[4], uy = iv[1] * q[0] + iv[3] * q[1] + iv[5], c = st.at(ux, uy); return glPack(c[0], c[1], c[2], c[3] * A); };
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1), ca = C(a), cb = C(b), cc = C(c), cd = C(d); glV(a[0], a[1], 0, 0, ws, ca); glV(b[0], b[1], 0, 0, ws, cb); glV(c[0], c[1], 0, 0, ws, cc); glV(a[0], a[1], 0, 0, ws, ca); glV(c[0], c[1], 0, 0, ws, cc); glV(d[0], d[1], 0, 0, ws, cd); }
      this._p = p; this._shape = sh; return;
    }
    if (typeof st !== 'string') return; const col = this._col(st); if (!(col >>> 24)) return;
    const a = this._pt(x, y), b = this._pt(x + w, y), c = this._pt(x + w, y + h), d = this._pt(x, y + h), s = glSlot(GLR.white); glRoom(6);
    glV(a[0], a[1], 0, 0, s, col); glV(b[0], b[1], 0, 0, s, col); glV(c[0], c[1], 0, 0, s, col); glV(a[0], a[1], 0, 0, s, col); glV(c[0], c[1], 0, 0, s, col); glV(d[0], d[1], 0, 0, s, col);
  },
  strokeRect(x, y, w, h) { const p = this._p, c = this._cur, sh = this._shape; this.beginPath(); this.rect(x, y, w, h); this.stroke(); this._p = p; this._cur = c; this._shape = sh; },
  clearRect() { },
  drawImage(im, a, b, c, d, e, f, g, h) {
    if (!im) return; let sx = 0, sy = 0, sw = im.width, sh = im.height, dx, dy, dw, dh;
    if (e === undefined) { dx = a; dy = b; dw = c === undefined ? sw : c; dh = d === undefined ? sh : d; } else { sx = a; sy = b; sw = c; sh = d; dx = e; dy = f; dw = g; dh = h; }
    if (!(im.width > 0)) return; const tex = glTex(im); if (!tex) return;
    this._mode(); const A = this.globalAlpha; if (A <= 0) return;
    const col = glPack(255, 255, 255, A), s = glSlot(tex), iw = im.width, ih = im.height;
    const u0 = sx / iw, v0 = sy / ih, u1 = (sx + sw) / iw, v1 = (sy + sh) / ih, t = this.t, x1 = dx + dw, y1 = dy + dh;
    const ax = t[0] * dx + t[2] * dy + t[4], ay = t[1] * dx + t[3] * dy + t[5], bx = t[0] * x1 + t[2] * dy + t[4], by = t[1] * x1 + t[3] * dy + t[5];
    const cx = t[0] * x1 + t[2] * y1 + t[4], cy = t[1] * x1 + t[3] * y1 + t[5], ex = t[0] * dx + t[2] * y1 + t[4], ey = t[1] * dx + t[3] * y1 + t[5];
    glRoom(6); glV(ax, ay, u0, v0, s, col); glV(bx, by, u1, v0, s, col); glV(cx, cy, u1, v1, s, col); glV(ax, ay, u0, v0, s, col); glV(cx, cy, u1, v1, s, col); glV(ex, ey, u0, v1, s, col);
  },
  createRadialGradient(x0, y0, r0, x1, y1, r1) { return new GLGrad('r', [x0, y0, r0, x1, y1, r1]); },
  createLinearGradient(x0, y0, x1, y1) { return new GLGrad('l', [x0, y0, x1, y1]); },
  createPattern() { return null; },
  // ---- text goes onto the normal canvas lying above the picture
  _txt() { const o = MAINCTX, t = this.t; o.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]); o.globalAlpha = this.globalAlpha; o.globalCompositeOperation = this.globalCompositeOperation; o.font = this.font; o.textAlign = this.textAlign; o.textBaseline = this.textBaseline; o.lineWidth = this.lineWidth; o.lineJoin = this.lineJoin;
    o.fillStyle = typeof this.fillStyle === 'string' ? this.fillStyle : '#000'; o.strokeStyle = typeof this.strokeStyle === 'string' ? this.strokeStyle : '#000'; return o; },
  fillText(s, x, y, mw) { const o = this._txt(); mw === undefined ? o.fillText(s, x, y) : o.fillText(s, x, y, mw); },
  strokeText(s, x, y, mw) { const o = this._txt(); mw === undefined ? o.strokeText(s, x, y) : o.strokeText(s, x, y, mw); },
  measureText(s) { MAINCTX.font = this.font; return MAINCTX.measureText(s); },
  clip() {   // the current path becomes a stencil mask until restore
    const gl = GLR.gl, tris = []; for (const sp of this._p) glEar(sp, tris); glFlush();
    const lvl = this._clip.length; gl.enable(gl.STENCIL_TEST); gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.EQUAL, lvl, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    const w = glSlot(GLR.white); glRoom(tris.length / 2); for (let i = 0; i < tris.length; i += 2) glV(tris[i], tris[i + 1], 0, 0, w, 0xffffffff); glFlush();
    gl.colorMask(true, true, true, true); this._clip.push(tris); gl.stencilFunc(gl.EQUAL, lvl + 1, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  },
};
function glUnclip(tris) {
  const gl = GLR.gl; glFlush(); const lvl = GLX._clip.length + 1;
  gl.colorMask(false, false, false, false); gl.stencilFunc(gl.EQUAL, lvl, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.DECR);
  const w = glSlot(GLR.white); glRoom(tris.length / 2); for (let i = 0; i < tris.length; i += 2) glV(tris[i], tris[i + 1], 0, 0, w, 0xffffffff); glFlush();
  gl.colorMask(true, true, true, true);
  if (lvl - 1 > 0) { gl.stencilFunc(gl.EQUAL, lvl - 1, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP); } else gl.disable(gl.STENCIL_TEST);
}
function glBegin() {   // start a frame on the graphics chip; false = draw normally
  if (!glInit()) return false;
  const gl = GLR.gl, c = GLR.cv;
  if (c.width !== cv.width || c.height !== cv.height) { c.width = cv.width; c.height = cv.height; }
  c.style.width = cv.style.width; c.style.height = cv.style.height; c.style.display = 'block';
  gl.viewport(0, 0, c.width, c.height); gl.uniform2f(GLR.uRes, c.width, c.height);
  gl.disable(gl.STENCIL_TEST); gl.clearColor(0, 0, 0, 1); gl.clearStencil(0); gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
  GLB.blend = 0; gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); GLB.slots.length = 0; GLV.n = 0;
  Object.assign(GLX, { t: [1, 0, 0, 1, 0, 0], globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, _dash: [], _st: [], _clip: [], _p: [], _cur: null, _shape: null });
  MAINCTX.setTransform(1, 0, 0, 1, 0, 0); MAINCTX.globalAlpha = 1; MAINCTX.globalCompositeOperation = 'source-over'; MAINCTX.clearRect(0, 0, cv.width, cv.height);
  GLR.stats.calls = 0; GLR.stats.tris = 0; GLR.on = true;
  return true;
}
function glEnd() { glFlush(); const gl = GLR.gl; gl.disable(gl.STENCIL_TEST); MAINCTX.setTransform(1, 0, 0, 1, 0, 0); MAINCTX.globalAlpha = 1; GLR.on = false; }
function glOff() { if (GLR.cv) GLR.cv.style.display = 'none'; }

function render() {   // WebGL (test setting) when chosen and available, otherwise the normal canvas
  const gl = GFX.engine === 'webgl' && glBegin();
  if (!gl) { glOff(); return render0(); }
  ctx = GLX;
  try { render0(); } finally { glEnd(); ctx = MAINCTX; }
}
function render0() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#20150b'; ctx.fillRect(0, 0, W, H);
  if (!terrainCanvas || !G) return;
  SELSET = G.selUnits && G.selUnits.length > 4 ? new Set(G.selUnits) : null;   // many selected: a quick lookup per unit
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = GFX.smooth || 'medium';   // 'high' (bicubic) made the graphics chip sample 16 pixels per pixel for every sprite – several times slower; 'medium' uses mipmaps and looks the same
  const corners = [toWorld(0, 0), toWorld(W, 0), toWorld(0, H), toWorld(W, H)];
  const raw = { minx: Math.floor(Math.min(...corners.map(c => c.x))) - 2, maxx: Math.ceil(Math.max(...corners.map(c => c.x))) + 3, miny: Math.floor(Math.min(...corners.map(c => c.y))) - 2, maxy: Math.ceil(Math.max(...corners.map(c => c.y))) + 3 };
  flatStep();
  drawTerrain(raw);
  drawAmbientGround(raw);
  const minx = Math.max(0, Math.floor(Math.min(...corners.map(c => c.x))) - 4), maxx = Math.min(N - 1, Math.ceil(Math.max(...corners.map(c => c.x))) + 4);
  const miny = Math.max(0, Math.floor(Math.min(...corners.map(c => c.y))) - 4), maxy = Math.min(N - 1, Math.ceil(Math.max(...corners.map(c => c.y))) + 4);
  const vis = (x, y) => x >= minx && x <= maxx && y >= miny && y <= maxy; G.visFn = vis;
  const hv = input.hover, me = T();
  let cursorInfo = null;
  if (G.build && me && (input.onCv !== false || input.wallStart)) {
    const d = B[G.build];
    if (LINE_TYPES.includes(G.build) && input.wallStart) {
      const pts = thickLine(wallLine(input.wallStart.x, input.wallStart.y, hv.x, hv.y, input.keys.shift), G.build);
      let ok = 0; for (const [x, y] of pts) { const good = !canPlace(G.build, x, y, ME); if (good) ok++; tileDiamond(x, y, 1, good ? 'rgba(90,220,90,.35)' : 'rgba(220,50,30,.55)', good ? null : '#ff5a3c'); }
      if ((G.build === 'wall' || G.build === 'lowwall') && FLK < .5) {   // the finished silhouette: corners, ends, height
        const gs = pts.filter(([x, y]) => !canPlace(G.build, x, y, ME)).map(([x, y]) => ({ kind: 'b', type: G.build, x, y, s: 1, team: ME, built: 1, hp: 1, maxhp: 1 }));
        G.ghostW = new Map(gs.map(g => [g.x + ',' + g.y, g])); gs.sort((a, c) => a.x + a.y - c.x - c.y);
        for (const g of gs) drawWallBlock(g, .6);
        G.ghostW = null;
      }
      const okM = G.build === 'pitch' ? Math.ceil(ok / 2) : ok; cursorInfo = [ok + ' × ' + d.name + ' · ' + costStr(Object.fromEntries(Object.entries(d.cost).map(([k, v]) => [k, v * okM]))) + (!affordable(d.cost, me.res, okM) ? ' – zu wenig!' : '') + (G.build === 'moat' ? ' · danach von Truppen ausheben lassen' : ''), '#fbe9c0'];
    } else {
      const bo = buildOrigin(G.build);
      const why = canPlace(G.build, bo.x, bo.y, ME) || (!affordable(d.cost, me.res) ? 'Zu wenig: ' + costStr(d.cost) : null);
      tileDiamond(bo.x, bo.y, d.s, why ? 'rgba(220,50,30,.35)' : 'rgba(90,220,90,.28)', why ? '#f66' : '#8f8');
      if (why) cursorInfo = [why, '#ffb0a0'];
    }
    if (['quarry', 'ironmine', 'pitchrig', 'orchard', 'wheatfarm', 'hopfarm'].includes(G.build)) {
      const want = G.build === 'quarry' ? STONE : G.build === 'ironmine' ? IRON : G.build === 'pitchrig' ? PITCH : GRASS;
      for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) if (G.T[y * N + x] === want && !(G.occ[y * N + x] && G.occ[y * N + x].kind === 'b')) tileDiamond(x, y, 1, 'rgba(255,230,120,.22)');
    }
  }
  if (input.mode === 'demolish' && input.demStart) { for (const b of demBox(input.demStart, input.hover)) tileDiamond(b.x, b.y, b.s, 'rgba(220,40,20,.35)', '#f55'); const a = input.demStart, h = input.hover, x0 = Math.min(a.x, h.x), y0 = Math.min(a.y, h.y); ctx.save(); ctx.setLineDash([6, 4]); tileRect(x0, y0, Math.abs(h.x - a.x) + 1, Math.abs(h.y - a.y) + 1, '#ff8a6a'); ctx.restore(); }
  else if (input.mode === 'demolish' && G.hoverObj && G.hoverObj.kind === 'b' && G.hoverObj.team === ME && G.hoverObj.type !== 'keep') tileDiamond(G.hoverObj.x, G.hoverObj.y, G.hoverObj.s, 'rgba(220,40,20,.35)', '#f55');
  drawRally();
  if (G.gapMark && G.t - G.gapMark.t < 12) { const p = toScreen(G.gapMark.x, G.gapMark.y), z = cam.z, a = .55 + .45 * Math.sin(G.t * 6); ctx.save(); ctx.strokeStyle = `rgba(255,60,40,${a})`; ctx.lineWidth = 3 * z; ctx.beginPath(); ctx.ellipse(p.x, p.y, 26 * z, 13 * z, 0, 0, 7); ctx.stroke(); ctx.restore(); label(p.x, p.y - 30 * z, 'Lücke', '#ff9a80'); }
  { const seen = new Set(); for (const u of G.selUnits) if (u.team === ME && u.target && u.target.kind === 'g') { const k = u.target.x.toFixed(1) + ',' + u.target.y.toFixed(1); if (seen.has(k)) continue; seen.add(k); const p = toScreen(u.target.x, u.target.y); groundMark(p.x, p.y, .75); } }
  if (G.edit) KFEditor.isoDraw();
  if (IMG.rubble) for (const f of G.fx) if (f.type === 'rubble' && vis(f.x, f.y) && !(G.occ[Math.floor(f.y) * N + Math.floor(f.x)] && G.occ[Math.floor(f.y) * N + Math.floor(f.x)].kind === 'b')) { const p = toScreen(f.x, f.y + .35), w = TW * cam.z * 1.05; ctx.globalAlpha = Math.min(1, (f.life - f.t) / 8); drawImg('rubble', p.x, p.y + 6 * cam.z, w, ctx.globalAlpha, 1, f.seed & 1); ctx.globalAlpha = 1; }
  for (const b of G.buildings) if (B[b.type].flat && vis(b.x, b.y)) drawFlat(b); else if (b.type === 'stockpile' && (vis(b.x, b.y) || vis(b.x + 3, b.y + 3))) drawStockpilePad(b);
  drawHazards();
  drawTunnels(vis);
  const list = [];
  for (const b of G.buildings) if (!B[b.type].flat && b.type !== 'stockpile') { const [bw, bh] = bWH(b); if (vis(b.x, b.y) || vis(b.x + bw, b.y + bh) || vis(b.x + bw, b.y) || vis(b.x, b.y + bh)) list.push([wallUnderGate(b) ?? (b.x + b.y + bw + bh - 1.2 + (b.on ? .06 : 0)), 0, b]); }
  for (const j of G.jesters || []) if (vis(Math.floor(j.x), Math.floor(j.y))) list.push([j.x + j.y, 11, j]);
  for (const z of G.drunks || []) if (vis(Math.floor(z.x), Math.floor(z.y))) list.push([z.x + z.y, 14, z]);
  for (const o of G.oxen || []) if (vis(Math.floor(o.x), Math.floor(o.y))) list.push([o.x + o.y, 10, o]);
  for (const b of G.buildings) if (b.type === 'stockpile' && b.slots && (vis(b.x, b.y) || vis(b.x + 3, b.y + 3))) b.slots.forEach((s, i) => { if (s) { const p = slotPos(b, i); list.push([p.x + p.y + .2, 7, b, i]); } });
  for (const l of G.ladders || []) if (vis(l.x, l.y)) list.push([Math.max(l.x + l.y + 1, l.wx + l.wy + .95), 6, l]);
  for (const t of G.trees) if (vis(t.x, t.y)) list.push([t.x + t.y + 1, 1, t]);
  // endless desert beyond the map edge: palms and rocks for decoration
  for (let y = raw.miny; y <= raw.maxy + 4; y++) for (let x = raw.minx; x <= raw.maxx + 4; x++) {
    if (inb(x, y)) { x = Math.max(x, N - 1); continue; }
    const dd = Math.max(-x, -y, x - N + 1, y - N + 1); if (dd > 9) continue;
    const t = terrainAt(x, y), h = hs(x * 7, y * 3);
    if ((t === GRASS && h < .3) || (t === SAND && dd <= 2 && h < .05)) list.push([x + y + 1, 1, { kind: 'tree', x, y, deco: 1 }]);
    const front = x >= N || y >= N;   // the near (bottom) edges must never hide playable ground
    if (dd >= (front ? 6 : 3) && ((x % 4) + 4) % 4 === 0 && ((y % 4) + 4) % 4 === 0 && hs(x * 13, y * 7) < .8) list.push([x + y + 2.5, 9, x, y, dd]);   // rock massifs frame the map
  }
  { const m = mapMts(); if (m) for (let i = 0; i + 1 < m.length; i += 2) if (m[i] >= minx - 4 && m[i] <= maxx + 4 && m[i + 1] >= miny - 4 && m[i + 1] <= maxy + 4) list.push([m[i] + m[i + 1] + 1.6, 12, m[i], m[i + 1]]); }
  for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) { const t = G.T[y * N + x]; if (((t === STONE || t === IRON) || (t === ROCK && hs(x * 3, y * 7) < .07)) && !(G.occ[y * N + x] && G.occ[y * N + x].kind === 'b') && !nearWall(x, y)) list.push([x + y + .9, 2, x, y]); }
  for (const u of G.units) {
    if (!vis(Math.floor(u.x), Math.floor(u.y))) continue;
    let dep = u.x + u.y;
    if (u.L === 1 || u.z > .3) { const ob = G.occ[Math.floor(u.y) * N + Math.floor(u.x)]; if (ob && ob.kind === 'b') dep = Math.max(dep, ob.x + ob.y + 2 * ob.s - 1.15 + (u.x + u.y) * .001); }
    else { const ob = gateOf(u.x, u.y); if (ob && ob.built >= 1) { u.inGate = archDepth(ob, u.x, u.y) < 0 ? ob : null; dep = ob.x + ob.y + 2 * ob.s - 1.2 + .01 + (u.x + u.y - ob.x - ob.y) * .001; } else u.inGate = null; }   // in the passage: drawn after the gatehouse but only inside its arch – it vanishes into the tunnel and steps out of the far side
    list.push([dep, 3, u]);
  }
  for (const f of G.fx) if (f.type === 'corpse') list.push([f.x + f.y - .5, 4, f]);
  for (const a of G.animals || []) if (vis(Math.floor(a.x), Math.floor(a.y))) list.push([a.x + a.y - (a.st === 'dead' ? .4 : 0), 8, a]);
  for (const t of G.teams) if (t && t.campfire && t.alive) list.push([t.campfire.x + t.campfire.y, 5, t.campfire]);
  list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  G.fadeTrees = new Set();
  for (const u of G.selUnits) for (const [dx, dy] of [[1, 1], [1, 0], [0, 1], [2, 2], [2, 1], [1, 2]]) {
    const x = Math.floor(u.x) + dx, y = Math.floor(u.y) + dy;
    if (inb(x, y)) { const t = G.occ[y * N + x]; if (t && t.kind === 'tree') G.fadeTrees.add(t); }
  }
  drawOrderMarks(false);
  for (const it of list) {
    switch (it[1]) {
      case 0: drawBuilding(it[2]); break;
      case 1: drawTree(it[2]); break;
      case 2: drawDeposit(it[2], it[3]); break;
      case 3: drawUnit(it[2]); break;
      case 4: drawCorpse(it[2]); break;
      case 5: drawCampfire(it[2]); break;
      case 6: drawLadder(it[2]); break;
      case 7: drawPile(it[2], it[3]); break;
      case 8: drawAnimal(it[2]); break;
      case 9: drawCliff(it[2], it[3], it[4]); break;
      case 12: drawMassif(it[2], it[3]); break;
      case 11: drawJester(it[2]); break;
      case 14: drawZecher(it[2]); break;
      case 10: drawOx(it[2]); break;
    }
  }
  drawOrderMarks(true);
  for (const p of G.proj) drawProj(p);
  for (const f of G.fx) if (f.type !== 'corpse') drawFx(f);
  drawWindDust();   // birds/vultures removed on request; sand streaks only during a sandstorm
  if (G.build && input.onCv !== false && !(LINE_TYPES.includes(G.build) && input.wallStart)) {
    const d = B[G.build], bo = buildOrigin(G.build);
    const host = G.build === 'brazier' && G.occ[bo.y * N + bo.x], onW = host && host.kind === 'b' && host.team === ME && BRAZIER_ON.includes(host.type);
    drawBuilding({ type: G.build, x: bo.x, y: bo.y, s: d.s, team: ME, id: 0, built: 1, on: onW ? host.id : undefined, rot: GATES.includes(G.build) ? (G.buildRot ?? gateRot(bo.x, bo.y, d.s, ME)) : d.ext ? G.buildRot & 1 : 0 }, true, .65);
  }
  if (G.selB) tileDiamond(G.selB.x, G.selB.y, G.selB.s, null, '#ffe680');
  if (input.drag && !G.build) {
    const x = Math.round(Math.min(input.sx, input.mx)) + .5, y = Math.round(Math.min(input.sy, input.my)) + .5, w = Math.round(Math.abs(input.mx - input.sx)), h = Math.round(Math.abs(input.my - input.sy));
    ctx.fillStyle = 'rgba(255,226,140,.07)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(30,16,4,.75)'; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(246,223,142,.9)'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
    const c = Math.min(14, w / 3, h / 3);
    ctx.lineWidth = 3; ctx.strokeStyle = '#f6df8e'; ctx.lineCap = 'square'; ctx.beginPath();
    for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) { ctx.moveTo(px + dx * c, py); ctx.lineTo(px, py); ctx.lineTo(px, py + dy * c); }
    ctx.stroke(); ctx.lineCap = 'butt';
  }
  if (FLK < .5) drawRangeUI();
  if (input.mode === 'ground') { }   // the range preview carries its own hints
  else if (cursorInfo && input.onCv !== false) label(input.mx, input.my - 20, cursorInfo[0], cursorInfo[1]);
  else if (input.mode === 'tdig') label(input.mx, input.my - 18, 'Graben – Startpunkt anklicken', '#f3d9a4');
  else if (input.mode === 'amove') label(input.mx, input.my - 18, 'Angriffsbewegung – Ziel anklicken', '#ffb38a');
  else if (input.mode && input.mode.startsWith('tac:')) { if (input.onCv !== false) drawTacPreview(); }
  else if (input.mode === 'demolish') label(input.mx, input.my - 18, input.demStart ? 'Loslassen: ' + demBox(input.demStart, input.hover).length + ' Gebäude abreißen' : 'Abreißen – anklicken oder Rahmen ziehen für mehrere', '#ffb38a');
  else if (!G.build && G.hoverObj && !input.drag) {
    const ob = G.hoverObj, enemy = hostile(ob.team, ME);
    const nm = ob.kind === 'b' ? B[ob.type].name : U[ob.type].name;
    const owner = G.teams[ob.team] && ob.team !== ME ? ' (' + G.teams[ob.team].name + ')' : '';
    label(input.mx, input.my - 16, (enemy && G.selUnits.length ? '⚔ Angreifen: ' : '') + nm + owner, enemy ? '#ffb0a0' : '#fbe9c0');
  }
  if (FL() < 1) label(W / 2, TOP_H + 34, G.flat ? 'Flache Ansicht – Leertaste zum Zurückschalten' : 'Blick hinter Mauern (V)', '#cfe8ff');
  if (GFX.vig) {   // the gradient is made once per window size
    if (!render.vg || render.vgW !== W || render.vgH !== H || render.vgC !== ctx) { render.vgC = ctx; const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .45, W / 2, H / 2, Math.max(W, H) * .75); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(30,15,0,.35)'); render.vg = vg; render.vgW = W; render.vgH = H; }
    ctx.fillStyle = render.vg; ctx.fillRect(0, 0, W, H);
  }
  SELSET = null;
}
function miniTerrain() {
  const c = document.createElement('canvas'); c.width = N; c.height = N;
  const g = c.getContext('2d'), im = g.createImageData(N, N);
  const cols = [[217, 182, 121], [111, 154, 60], [58, 154, 168], [168, 154, 130], [138, 74, 50], [118, 98, 74], [34, 28, 24]];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const t = G.T[y * N + x], c0 = cols[t] || cols[0], a = hC(x, y), b = hC(x + 1, y), c2 = hC(x, y + 1), d = hC(x + 1, y + 1);
    const l = 1 + clamp(-((b + d - a - c2) / 2) * .9 - ((c2 + d - a - b) / 2) * .3, -.45, .35) + (a - 1) * .03, i = (y * N + x) * 4;
    im.data[i] = clamp(c0[0] * l, 0, 255); im.data[i + 1] = clamp(c0[1] * l, 0, 255); im.data[i + 2] = clamp(c0[2] * l, 0, 255); im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0); return c;
}
function renderMini() {
  if (!G || !G.T) return;
  const S = 178, k = S / N / 1.414;
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.fillStyle = '#120c06'; mctx.fillRect(0, 0, S, S);
  mctx.setTransform(k * 0.707, k * 0.707, -k * 0.707, k * 0.707, S / 2, 0);
  if (!G.miniBg) G.miniBg = miniTerrain();
  mctx.imageSmoothingEnabled = false; mctx.drawImage(G.miniBg, 0, 0);
  mctx.fillStyle = '#3d6a2a'; for (const t of G.trees) mctx.fillRect(t.x, t.y, 1, 1);
  for (const b of G.buildings) { mctx.fillStyle = myTeamCol(b.team); mctx.fillRect(b.x, b.y, b.s, b.s); }
  for (const u of G.units) { if (u.type === 'peasant') continue; mctx.fillStyle = u.team === ME ? '#fff' : hostile(u.team, ME) ? '#ff7060' : '#bfe0ff'; mctx.fillRect(u.x - .7, u.y - .7, 1.4, 1.4); }
  for (const f of G.fx) if (f.type === 'emark') { mctx.strokeStyle = '#ff3020'; mctx.lineWidth = 1.6 / k; mctx.beginPath(); mctx.arc(f.x, f.y, 2.5 + ((G.t * 1.5) % 1) * 3.5, 0, 7); mctx.stroke(); }
  for (const f of G.fx) if (f.type === 'ping') { const q = (G.t * 1.5) % 1; mctx.strokeStyle = f.col; mctx.lineWidth = 1.5 / k; mctx.beginPath(); mctx.arc(f.x, f.y, 2 + q * 7, 0, 7); mctx.stroke(); mctx.fillStyle = f.col; mctx.fillRect(f.x - 1.5, f.y - 1.5, 3, 3); }
  const c = [toWorld(0, TOP_H), toWorld(W, TOP_H), toWorld(W, H - PANEL_H), toWorld(0, H - PANEL_H)];
  mctx.strokeStyle = '#fff'; mctx.lineWidth = 1 / k;
  mctx.beginPath(); mctx.moveTo(c[0].x, c[0].y); for (const p of c.slice(1)) mctx.lineTo(p.x, p.y); mctx.closePath(); mctx.stroke();
}

// ================================================================ UI
// messages: only the newest one is shown in a single line; the scroll button / hovering opens the list of earlier ones
const MSGLOG = []; let msgUnread = 0, msgTimer = null;
function msgJump(pos) { if (pos) { centerOn(pos.x, pos.y); click(500); markEnemies(pos, 12, true); } }
function markEnemies(pos, r, quiet) {   // F: red rings round every enemy in one's own lands (or near a reported place) for a few seconds
  const me = T(); if (!me || !G.units) return 0;
  const mine = G.buildings.filter(b => b.team === ME && !B[b.type].flat), kp = me.keep;
  const inArea = u => pos ? dist(u.x, u.y, pos.x, pos.y) <= r : (kp && dist(u.x, u.y, kp.x + kp.s / 2, kp.y + kp.s / 2) < 28) || mine.some(b => dist(u.x, u.y, b.x + b.s / 2, b.y + b.s / 2) < b.s / 2 + 7);
  const es = G.units.filter(u => !u.dead && !u.under && hostile(u.team, ME) && inArea(u));
  G.fx = G.fx.filter(f => f.type !== 'emark');
  for (const u of es) G.fx.push({ type: 'emark', uid: u.id, u, x: u.x, y: u.y, z: u.z, t: 0, life: 6 });
  if (quiet) return es.length;
  if (!es.length) { msg('Keine Feinde in Eurem Gebiet zu sehen.'); click(300); return 0; }
  const groups = []; for (const u of es) { const g = groups.find(q => dist(q.x, q.y, u.x, u.y) < 7); if (g) g.n++; else groups.push({ x: u.x, y: u.y, n: 1 }); }
  groups.sort((a, b) => b.n - a.n);
  const now = performance.now() / 1000; G.efI = now - (G.efT || -99) > 8 ? 0 : ((G.efI || 0) + 1) % groups.length; G.efT = now;
  const g = groups[G.efI]; centerOn(g.x, g.y); click(500);
  msg(es.length + (es.length > 1 ? ' Feinde' : ' Feind') + ' in Eurem Gebiet' + (groups.length > 1 ? ' – ' + groups.length + ' Gruppen, F erneut zeigt die nächste' : '') + '.', 1, { x: g.x, y: g.y });
  return es.length;
}
function msgInit() {
  const log = $('#log'); if (!log || log.dataset.ok) return; log.dataset.ok = 1;
  log.innerHTML = `<button id="logBtn" class="tex-parch" title="Frühere Meldungen"><img src="assets/ui/icon_scroll.png" alt="" onerror="this.replaceWith(document.createTextNode('☰'))"><b id="logN"></b></button><div id="logCur" class="tex-parch hidden"></div><div id="logList" class="tex-parch hidden"></div>`;
  const list = $('#logList'), open = v => { list.classList.toggle('hidden', !v); if (v) { msgUnread = 0; $('#logN').textContent = ''; renderMsgList(); } };
  $('#logBtn').onclick = e => { e.stopPropagation(); open(list.classList.contains('hidden')); };
  log.onmouseenter = () => { if (MSGLOG.length) open(true); }; log.onmouseleave = () => open(false);
}
function renderMsgList() {
  const list = $('#logList'); if (!list) return;
  list.innerHTML = MSGLOG.length ? MSGLOG.slice().reverse().map((m, i) => `<div class="${m.warn ? 'warn' : ''} ${m.pos ? 'go' : ''}" data-i="${MSGLOG.length - 1 - i}"><small>${m.time}</small> ${escH(m.t)}${m.n > 1 ? ` <i>×${m.n}</i>` : ''}${m.pos ? ' ➜' : ''}</div>`).join('') : '<div class="m">Keine Meldungen</div>';
  for (const d of list.querySelectorAll('div[data-i]')) d.onclick = () => msgJump(MSGLOG[+d.dataset.i].pos);
}
function msg(t, warn, pos) {
  msgInit();
  const last = MSGLOG[MSGLOG.length - 1], mm = G && G.t != null ? Math.floor(G.t / 60) + ':' + String(Math.floor(G.t % 60)).padStart(2, '0') : '';
  if (last && last.t === t) { last.n++; last.time = mm; last.pos = pos || last.pos; }
  else { MSGLOG.push({ t, warn: !!warn, pos, n: 1, time: mm }); if (MSGLOG.length > 40) MSGLOG.shift(); }
  const cur = $('#logCur'), list = $('#logList');
  if (list && !list.classList.contains('hidden')) renderMsgList(); else { msgUnread++; const n = $('#logN'); if (n) n.textContent = msgUnread > 1 ? msgUnread : ''; }
  if (!cur) return;
  const e = MSGLOG[MSGLOG.length - 1];
  cur.textContent = t + (e.n > 1 ? '  ×' + e.n : '') + (pos ? '  ➜' : ''); cur.className = 'tex-parch' + (warn ? ' warn' : '') + (pos ? ' go' : '');
  cur.onclick = pos ? () => msgJump(pos) : null; cur.title = pos ? 'Klicken springt zum Ort' : '';
  cur.style.animation = 'none'; void cur.offsetWidth; cur.style.animation = '';
  clearTimeout(msgTimer); msgTimer = setTimeout(() => cur.classList.add('hidden'), warn ? 6000 : 4200);
}
function buildCats() {
  if (G.edit && window.KFEditor) return KFEditor.isoCats();
  const c = $('#cats'); c.innerHTML = '';
  CATS.forEach(([name, ic], i) => {
    const b = document.createElement('div'); b.className = 'cat' + (i === G.tab ? ' on' : '');
    b.innerHTML = `<img src="assets/${ic}.png" alt=""><span>${name}</span>`; b.title = name;
    b.onclick = () => { G.tab = i; click(440); buildCats(); };
    c.appendChild(b);
  });
  const tools = document.createElement('div'); tools.id = 'tools';
  const client = NET.mode === 'client';
  tools.innerHTML = `
    <div class="tool tex-wood" id="tKeep" data-tip="Bergfried betreten (K)"><img src="assets/keep.png" alt=""><span>Bergfried</span></div>
    <div class="tool tex-wood ${input.mode === 'demolish' ? 'on' : ''}" id="tDem" data-tip="Abreißen: eigenes Gebäude anklicken oder mit gedrückter Maustaste einen Rahmen über mehrere ziehen (halbe Kosten zurück)"><i>⚒</i><span>Abreißen</span></div>
    <div class="tool tex-wood ${G.speed === 0 ? 'on' : ''} ${client ? 'dis' : ''}" data-speed="0" data-tip="Pause (Leertaste)">❚❚</div>
    <div class="tool tex-wood ${G.speed === 1 ? 'on' : ''} ${client ? 'dis' : ''}" data-speed="1">1×</div>
    <div class="tool tex-wood ${G.speed === 2 ? 'on' : ''} ${client ? 'dis' : ''}" data-speed="2">2×</div>
    <div class="tool tex-wood ${G.speed === 3 ? 'on' : ''} ${client ? 'dis' : ''}" data-speed="3">3×</div>
    <div class="tool tex-wood" id="tSet" data-tip="Einstellungen: Lautstärke, Steuerung">⚙</div>
    <div class="tool tex-wood" id="tHelp" data-tip="Anleitung und Steuerung">?</div>`;
  c.appendChild(tools);
  $('#tKeep').onclick = openHall;
  $('#tDem').onclick = () => { input.mode = input.mode === 'demolish' ? null : 'demolish'; G.build = null; buildCats(); };
  $('#tHelp').onclick = () => openGuide(4);
  $('#tSet').onclick = () => $('#settings').classList.remove('hidden');
  tools.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => setSpeed(+b.dataset.speed));
  bindTips(tools);
  const box = $('#btns'); box.innerHTML = '';
  for (const t of CATS[G.tab][2]) {
    const d = B[t];
    const el = document.createElement('div'); el.className = 'bb' + (G.build === t ? ' sel' : ''); el.dataset.t = t;
    el.innerHTML = `<img src="${imgSrc(t)}" alt=""><b>${bbName(d.name)}</b><div class="c">${costHtml(d.cost)}</div>`;
    el.onclick = () => { G.build = G.build === t ? null : t; input.mode = null; G.selB = null; G.selUnits = []; input.wallStart = null; click(600); buildCats(); refreshInfo(); };
    el.onmouseenter = () => { $('#hint').textContent = `${d.name} — ${d.desc || ''}${d.workers ? ' · Arbeiter: ' + d.workers : ''}`; };
    el.onmouseleave = () => { $('#hint').textContent = ''; };
    box.appendChild(el);
    const nb = el.querySelector('b'); if (nb && nb.offsetHeight > 16) el.classList.add('two');   // the name took two lines: smaller picture, so the costs stay visible
  }
  updateAffordable();
}
const bbName = n => n.length > 9 && !/[ -]/.test(n) ? n.replace(/(speicher|kammer|schmied|gilde|zelt|posten|bühne|platz|gespann|werkstatt|hütte|haus|turm|farm|mauer|graben|brücke|stand|garten|händler|macher|drechsler|brauerei|bäckerei|mühle|lager|fäller|bruch|becken|sieder)$/i, '\u00AD$1').replace(/^(Tunnel|Belagerungs)(?=\S{9})/, '$1\u00AD') : n;   // long compound names break at a sensible joint with a hyphen
function updateAffordable() { const me = T(); if (!me || G.edit) return; for (const el of $$('.bb')) if (B[el.dataset.t]) el.classList.toggle('no', !affordable(B[el.dataset.t].cost, me.res)); }
function bindTips(root) {
  root.querySelectorAll('[data-tip]').forEach(el => {
    el.onmouseenter = () => { const t = $('#tip'); t.textContent = el.dataset.tip; t.style.display = 'block'; const r = el.getBoundingClientRect(); t.style.left = Math.min(innerWidth - 290, r.left) + 'px'; t.style.top = (r.top < 100 ? r.bottom + 6 : r.top - t.offsetHeight - 6) + 'px'; };
    el.onmouseleave = () => { $('#tip').style.display = 'none'; };
  });
}
function stats(team = ME) {
  const t = G.teams[team]; if (!t) return { peas: 0, idle: 0, housing: 10, fx: {} };
  if (NET.mode === 'client') return { peas: t.peas || 0, idle: t.idle || 0, housing: t.housing || 10, fx: t.fx || {} };
  const ps = peasants(team);
  return { peas: ps.length, idle: ps.filter(p => !p.job).length, housing: housing(team), fx: popEffects(team) };
}
let infoKey = '';
function refreshInfo() { infoKey = ''; updateInfo(); }
function stockHtml(keys) { const r = T().res; return `<div class="stockgrid">${keys.map(k => `<div class="stock"><img src="${icon(k)}" alt=""><div>${Math.floor(r[k])}<small>${RES_NAMES[k]}</small></div></div>`).join('')}</div>`; }
function unitImg(t) { return U[t] && U[t].crew ? `assets/${t}.png` : `assets/units/${t}_icon.png`; }
const USED_BY = { bows: ['archer'], crossbows: ['crossbowman'], spears: ['spearman'], pikes: ['pikeman'], swords: ['swordsman', 'knight', 'templar'], maces: ['maceman'], leather: ['maceman', 'crossbowman'], armor: ['pikeman', 'swordsman', 'knight', 'templar'] };
function extraPanel(b) {
  const me = T(), res = me.res;
  if (GATES.includes(b.type)) return `<div class="row"><b>Tor:</b><button class="btn ${!b.lock ? 'on' : ''}" onclick="gateUI(false)">Offen für Eure Leute</button><button class="btn ${b.lock ? 'on' : ''}" onclick="gateUI(true)">Verriegelt</button></div><div class="m">${b.open ? 'Das Tor steht gerade offen.' : 'Das Tor ist geschlossen.'} Feinde kommen nie hindurch, solange es steht.</div>`;
  if (B[b.type].show && b.built >= 1) { const nx = b.showS >= 0 ? 0 : Math.max(0, Math.ceil((b.showN ?? G.t) - G.t)); return `<div class="row"><b>${b.showS >= 0 ? '🎭 Die Vorstellung läuft!' : (b.showN == null ? 'Bald gibt es wieder eine Vorstellung' : 'Nächste Vorstellung in etwa ' + (nx > 60 ? Math.round(nx / 60) + ' Min.' : nx + ' s'))}</b></div>${b.team === ME && b.showS < 0 ? '<div class="row"><button class="btn" onclick="showUI()">Vorstellung ansagen</button></div>' : ''}<div class="m">${B[b.type].desc}</div>`; }
  if (b.type === 'drawbridge') return `<div class="row"><b>Zugbrücke:</b><button class="btn ${!b.up ? 'on' : ''}" onclick="bridgeUI(false)">Herablassen</button><button class="btn ${b.up ? 'on' : ''}" onclick="bridgeUI(true)">Hochziehen</button></div><div class="m">${b.up ? 'Hochgezogen: niemand kommt über den Graben.' : 'Unten: auch der Feind kann hinüber!'}</div>`;
  if (b.type === 'greattower') {
    const eng = G.units.find(u => U[u.type].tw && u.team === ME && u.L === 1 && u.x >= b.x && u.x < b.x + b.s && u.y >= b.y && u.y < b.y + b.s);
    if (eng) return `<div class="m">Auf dem Turm: <b>${U[eng.type].name}</b> – ${(eng.crew ?? 1) >= 1 ? 'bemannt' : 'unbemannt (Ingenieur wählen, dann aufs Geschütz klicken)'} · Bogenschützen können weiterhin auf den Turm.</div><div class="row"><button class="btn" onclick="issue({k:'towerengdel',id:${eng.id}});setTimeout(refreshInfo,150)">Geschütz abbauen (½ Gold zurück)</button></div>`;
    return `<div style="margin-top:4px"><b>Turmgeschütz aufstellen</b><div class="unitrow" style="margin-top:3px">${TOWER_ENG.map(t => `<div class="uchip rec" style="${affordable(U[t].cost, res) && b.built >= 1 ? '' : 'opacity:.45'}" onclick="towerEngUI('${t}')"><img src="assets/${t}.png" alt=""><b>${U[t].name}</b><span class="m">${U[t].cost.gold} Gold · ${t === 'ballista' ? 'gegen Belagerungsgeräte, weit' : 'Steinhagel gegen Truppen'}</span></div>`).join('')}</div></div>`;
  }
  if (['church', 'church2', 'cathedral'].includes(b.type)) { const R = religionOf(ME), nxt = b.type === 'church' ? 'church2' : b.type === 'church2' ? 'cathedral' : null; return `<div class="m">Religion: <b>${Math.round(R.cov * 100)}%</b> des Volkes gesegnet · Beliebtheit <b>+${R.bonus}</b>${nxt ? ` · nächste Stufe: ${B[nxt].name} (${costStr(B[nxt].cost)})` : ' · höchste Stufe erreicht'}</div>${recruitRow(['monk'], b)}`; }
  if (b.type === 'well') return `<div class="m">${b.workers[0] && b.workers[0].wst && b.workers[0].wst !== 'idle' ? 'Der Wasserträger löscht gerade ein Feuer.' : 'Der Wasserträger wartet am Brunnen.'}</div>`;
  if (b.type === 'apothecary') return `<div class="m">Kranke Bauern: <b>${peasants(ME).filter(p => p.sick > 0).length}</b></div>`;
  if ((b.type === 'quarry' || b.type === 'ironmine')) return `<div class="m">${hasOx(ME) ? `Haufen am Betrieb: <b>${b.pile || 0} / ${PILE_MAX}</b> – die Ochsen holen ihn ab.` : 'Ohne Ochsengespann tragen die Arbeiter alles selbst zum Lager.'}</div>`;
  const P = PRODUCTS[b.type], J = jobOf(b);
  const goods = P ? Object.keys(P) : J && J.out && USED_BY[J.out] ? [J.out] : [];
  const users = [...new Set(goods.flatMap(g => USED_BY[g] || []))];
  return users.length ? `<div style="margin-top:4px"><b>Wird gebraucht von</b> <span class="m">(anklicken: in der Kaserne ausbilden)</span>${recruitRow(users, null)}</div>` : '';
}
function recruitRow(types, at) {
  const me = T(), idle = stats().idle;
  return `<div class="unitrow" style="margin-top:3px">${types.map(t => { const where = at || G.buildings.find(q => q.team === ME && q.type === recruitAt(t) && q.built >= 1), ok = where && affordable(U[t].cost, me.res) && idle > 0;
    return `<div class="uchip rec" style="${ok ? '' : 'opacity:.5'}" title="${U[t].name}: ${costStr(U[t].cost)} + 1 Bauer${where ? '' : ' – ' + B[recruitAt(t)].name + ' fehlt'}" onclick="recruitHere('${t}',${where ? where.id : -1})"><img src="${unitImg(t)}" alt="" onerror="this.style.display='none'"><b>${U[t].name}</b><span class="m">${costStr(U[t].cost)}</span></div>`; }).join('')}</div>`;
}
window.selTypeUI = (t, e) => {   // in a mixed selection: keep only this kind (Shift: drop this kind)
  const keep = e && e.shiftKey ? G.selUnits.filter(u => u.type !== t) : G.selUnits.filter(u => u.type === t);
  if (!keep.length || keep.length === G.selUnits.length) return;
  G.selUnits = keep; click(560); say(Math.random() < .5 ? 'sol_sel1' : 'sol_sel2', 3); refreshInfo();
};
window.towallUI = () => { const ids = G.selUnits.filter(u => u.team === ME).map(u => u.id); if (!ids.length) return; issue({ k: 'towall', ids }); say('sol_yes1', 2); click(560); G.destT0 = performance.now() / 1000; };
window.repairUI = () => { if (!G.selB) return; issue({ k: 'repair', id: G.selB.id }); G.selB.repair = true; click(380); setTimeout(refreshInfo, 150); };
window.disbandUI = () => { const ids = G.selUnits.filter(u => u.team === ME).map(u => u.id); if (!ids.length) return; issue({ k: 'disband', ids }); G.selUnits = []; click(300); refreshInfo(); };
window.gateUI = v => { if (!G.selB) return; issue({ k: 'gate', id: G.selB.id, v }); G.selB.lock = v; refreshInfo(); };
window.bridgeUI = v => { if (!G.selB) return; issue({ k: 'bridge', id: G.selB.id, v }); G.selB.up = v; refreshInfo(); };
window.towerEngUI = t => { if (!G.selB) return; issue({ k: 'towereng', id: G.selB.id, eng: t }); click(380); setTimeout(refreshInfo, 150); };
window.flagUI = (type, keep) => {   // start placing a flag for: this kind here / this building / all troops
  const b = G.selB, me = T(); if (!b || !me || !RECRUIT[b.type]) return;
  const scope = type ? 'b' : (G.flagScope || 'all'), bid = scope === 'b' ? b.id : null;
  if (!type && keep == null) { const ex = (me.rass || []).filter(a => scope === 'all' ? a.bid != null : a.bid === b.id && a.type).length; if (ex) { G.flagAsk = ex; refreshInfo(); return; } keep = 1; }
  G.flagAsk = 0; G.flagPlace = { bid, type: type || null, keep: !!keep }; input.mode = 'flag'; G.build = null;
  msg('Fahne setzen: Linksklick auf die Karte oder auf eine vorhandene Fahne · Rechtsklick/Esc bricht ab.'); click(420); refreshInfo();
};
window.recruitHere = (t, id) => { if (id < 0) { msg('Dafür braucht Ihr erst: ' + B[recruitAt(t)].name, 1); uiSnd && uiSnd('ui_error'); return; } issue({ k: 'recruit', type: t, bid: id, n: 1 }); click(380); setTimeout(refreshInfo, 150); };
function updateInfo() {
  if (G.edit && window.KFEditor) return KFEditor.isoInfo();
  const el = $('#info'), me = T(); if (!me) return;
  const b = G.selB, sel = G.selUnits, st = stats(), res = me.res;
  let key, html;
  const recruitBox = (types, needPeasant, flags) => `<div class="unitrow" style="margin-top:6px">${types.map((t, i) => {
    const ok = n => affordable(U[t].cost, res, n) && (!needPeasant || st.idle >= n) && b.built >= 1;
    const own = flags && (me.rass || []).some(a => a.bid === b.id && a.type === t);
    return `<div class="uchip rec" style="position:relative" title="${U[t].name}: ${costStr(U[t].cost)} + 1 Bauer">${flags ? `<button class="flagb ${own ? 'on' : ''}" onclick="event.stopPropagation();flagUI('${t}')" title="Eigene Sammelfahne für ${U[t].name} aus diesem Gebäude${i < 7 ? ' (Taste ' + (i + 1) + ')' : ''}">⚑</button>` : ''}<img src="${unitImg(t)}" alt="" onerror="this.style.display='none'"><b>${U[t].name}</b><span class="m">${costStr(U[t].cost)}</span>
      <div class="rb"><button class="btn sm" ${ok(1) ? '' : 'disabled'} onclick="recruitUI('${t}',1)">1</button><button class="btn sm" ${ok(5) ? '' : 'disabled'} onclick="recruitUI('${t}',5)">5</button><button class="btn sm" ${ok(20) ? '' : 'disabled'} onclick="recruitUI('${t}',20)">20</button></div></div>`;
  }).join('')}</div>`;
  const pz = G.selPeasant && !G.selPeasant.dead && G.units.includes(G.selPeasant) ? G.selPeasant : null;
  if (G.selFlag && !(me.flags || []).some(f => f.id === G.selFlag.id)) G.selFlag = null;
  const tacT = input.mode && input.mode.startsWith('tac:') ? TACTICS.find(q => 'tac:' + q.id === input.mode) : null;
  if (tacT && me.alive) {
    const c0 = Math.floor(me.charge || 0);
    key = 'tac' + tacT.id + c0;
    html = `<h3>${tacT.name} <span class="m" style="font:600 13px 'Alegreya Sans'">${TAC_GROUPS.find(g => g[0] === tacT.g)[1]}</span></h3><div>${tacT.desc}</div>
      <div class="m" style="margin-top:4px">Kosten <b>${tacT.cost}</b> · Guthaben <b>${c0}</b> → <b>${Math.max(0, c0 - tacT.cost)}</b></div>
      <div class="m" style="margin-top:4px">Ziel auf der Karte anklicken · andere Aktion wählen wechselt kostenlos · Rechtsklick/Esc bricht ab${sel.length ? ' · Eure Truppenauswahl bleibt erhalten' : ''}</div>`;
  }
  else if (!me.alive) { key = 'dead'; html = '<h3>Besiegt</h3><div class="m">Du schaust dem Spiel zu.</div>'; }
  else if (G.selFlag && !b && !sel.length && !G.build) {
    const f = G.selFlag, as = (me.rass || []).filter(a => a.fid === f.id), gt = ghostTypes().get(f.id) || [];
    const bName = id => { const bb = bById(id); if (!bb) return '?'; const same = recruitBuildings(ME).filter(q => q.type === bb.type); return B[bb.type].name + (same.length > 1 ? ' ' + (same.indexOf(bb) + 1) : ''); };
    key = 'flag' + f.id + JSON.stringify(as) + gt.join() + input.mode + f.x + f.y;
    html = `<h3>⚑ Sammelfahne</h3><div class="m">${f.L ? 'Auf dem Wehrgang' : 'Am Boden'} · neue Rekruten laufen hierher, schon aufgestellte Truppen behalten ihre Befehle.</div>
      <table>${as.map(a => `<tr><td>${a.bid == null ? '<b>Alle Truppen</b>' : bName(a.bid) + ': ' + (a.type ? U[a.type].name : 'alle Typen')}</td><td><button class="btn sm" onclick="issue({k:'unflag',fid:${f.id}${a.bid != null ? ',bid:' + a.bid : ''}${a.type ? ",type:'" + a.type + "'" : ''}});setTimeout(refreshInfo,150)">Zuordnung lösen</button></td></tr>`).join('')}</table>
      <div class="m">Kommen hierher: ${gt.length ? gt.map(t => U[t].name).join(', ') : '– (derzeit greift eine engere Fahne)'}</div>
      <div class="row"><button class="btn ${input.mode === 'flagmove' ? 'on' : ''}" onclick="input.mode='flagmove';refreshInfo()">Verschieben</button></div>`;
  }
  else if (pz && !G.build && !b && !sel.length) {
    const job = pz.job ? B[pz.job.type].name : null, st = pz.carry ? 'Trägt ' + RES_NAMES[pz.carry] + ' zum Lager' : pz.working ? 'Arbeitet' : pz.st === 'wait' || pz.st === 'deliverWait' ? 'Wartet: ' + ((pz.job && pz.job.warn) || 'Engpass') : pz.moving ? (job ? 'Unterwegs zur Arbeit' : 'Schlendert umher') : (job ? 'Bereit' : 'Wartet am Lagerfeuer auf Arbeit');
    key = 'pea' + pz.id + st + job;
    html = `<h3><img src="assets/units/peasant_icon.png" alt="" onerror="this.style.display='none'">Bauer</h3><div><b>${job ? 'Arbeitsplatz: ' + job : 'Ohne Arbeit'}</b></div><div class="m">${st}</div><div class="m">Freie Bauern werden automatisch auf Gebäude mit fehlenden Arbeitern verteilt.</div>`;
  }
  else if (G.build) {
    const d = B[G.build];
    key = 'build' + G.build + affordable(d.cost, res) + (G.buildEng || '') + (G.wallW || 1) + (d.req ? canPlace(G.build, -9, -9, ME) : '');
    html = `<h3><img src="${imgSrc(G.build)}" alt="">${G.build === 'siegetent' ? 'Belagerungszelt: ' + U[G.buildEng].name : d.name}</h3><div>${G.build === 'siegetent' ? 'Benötigt ' + U[G.buildEng].crew + ' Ingenieur(e). Ausgewählte Ingenieure gehen sofort ans Werk, weitere freie Ingenieure in der Nähe helfen mit.' : d.desc || ''}</div>
      <div class="row" style="margin-top:6px"><b>Kosten:</b> ${costStr(d.cost)}</div>
      <div class="m">Linksklick setzt · Rechtsklick/Esc beendet${LINE_TYPES.includes(G.build) ? ' · Ziehen = Linie, Shift = Rechteck' : ''}${GATES.includes(G.build) ? ' · <b>R</b> dreht das Tor (richtet sich sonst selbst nach der Mauer)' : ''}</div>${['wall', 'lowwall', 'moat'].includes(G.build) ? `<div class="row"><b>Stärke:</b>${[1, 2, 3].map(n => `<button class="btn ${(G.wallW || 1) === n ? 'on' : ''}" onclick="G.wallW=${n};refreshInfo()">${n} Reihe${n > 1 ? 'n' : ''}</button>`).join('')}</div>` : ''}`;
  } else if (b && b.type === 'keep' && b.team === ME) {
    key = 'keepinfo' + Math.round(me.pop) + st.peas;
    html = `<h3><img src="assets/keep.png" alt="">Bergfried</h3><div class="m">Sitz deines Burgherrn.</div>
      <div class="row"><button class="btn" onclick="openHall()">Den Bergfried betreten (K)</button></div>${popSummary()}`;
  } else if (b && b.type === 'siegetent') {
    const e = U[b.eng] || U.catapult, ws = b.nWorkers ?? 0;
    key = 'tent' + b.id + Math.floor((b.prog || 0) * 100) + ws + Math.ceil(b.hp);
    html = `<h3><img src="assets/siegetent.png" alt="">Belagerungszelt: ${e.name}</h3><div class="m">Fortschritt: <b>${Math.floor((b.prog || 0) * 100)}%</b> · Ingenieure am Zelt: <b>${ws} / ${b.need}</b></div>
      <div class="m">Zustand: ${Math.ceil(b.hp)} / ${b.maxhp}</div><div class="m">Weitere Ingenieure auswählen und auf das Zelt klicken, damit sie mitbauen. Ist das Gerät fertig, steigen die Ingenieure als Besatzung ein.</div>
      ${b.team === ME ? '<div class="row"><button class="btn red" onclick="demolishUI()">Abbrechen</button></div>' : ''}`;
  } else if (b && RECRUIT[b.type] && b.team === ME) {
    const types = RECRUIT[b.type];
    key = 'bar' + b.id + RES.map(r => res[r]).join() + st.idle + b.built;
    const scope = G.flagScope || 'all', exN = (me.rass || []).filter(a => scope === 'all' ? a.bid != null : a.bid === b.id && a.type).length;
    key += scope + (G.flagAsk || 0) + input.mode + JSON.stringify(me.rass || []);
    const flagRow = `<div class="row flagrow"><b>⚑ Sammelfahne:</b><span class="seg"><button class="${scope === 'all' ? 'on' : ''}" onclick="G.flagScope='all';G.flagAsk=0;refreshInfo()" title="Gilt für alle Kasernen, Söldnerlager und Ausbildungsstätten – auch spätere">Alle Truppen</button><button class="${scope === 'b' ? 'on' : ''}" onclick="G.flagScope='b';G.flagAsk=0;refreshInfo()" title="Gilt nur für dieses Gebäude">Dieses Gebäude</button></span><button class="btn sm ${input.mode === 'flag' && G.flagPlace && !G.flagPlace.type ? 'on' : ''}" onclick="flagUI(null)">Fahne setzen</button></div>`
      + (G.flagAsk ? `<div class="row"><span class="m">${G.flagAsk} Ausnahme${G.flagAsk > 1 ? 'n' : ''} vorhanden:</span><button class="btn sm" onclick="flagUI(null,1)">Ausnahmen übernehmen</button><button class="btn sm" onclick="flagUI(null,0)">Alle zum selben Ziel</button></div>` : '')
      + `<div class="m">${scope === 'b' ? 'Das ⚑ an einer Karte (oder Taste 1–' + Math.min(7, types.length) + ') setzt eine eigene Fahne nur für diesen Typ.' : 'Neue Rekruten laufen selbstständig zur Fahne. Rechtsklick/Esc bricht das Setzen ab.'}</div>`;
    html = `<h3><img src="assets/${b.type}.png" alt="">${B[b.type].name}</h3><div class="m">${b.type === 'mercpost' ? 'Söldner brauchen keine Waffen – nur Gold und einen freien Bauern. ' : ''}Freie Bauern: <b>${st.idle}</b></div>${flagRow}${recruitBox(types, true, scope === 'b')}`;
  } else if (b && b.type === 'market' && b.team === ME) {
    key = 'mkt' + RES.map(r => res[r]).join();
    const q = G.tradeQty || 5, cats = [['Rohstoffe', ['wood', 'stone', 'iron', 'pitch', 'wheat', 'flour', 'hops', 'ale']], ['Nahrung', ['apples', 'meat', 'cheese', 'bread']], ['Waffen', [...WEAPONS, 'horses', 'cows']]], tab = G.tradeTab || 0;
    key = 'mkt' + RES.map(r => res[r]).join() + q + tab + G.buildings.length;
    html = `<h3><img src="assets/market.png" alt="">Markt <span class="m" style="font:600 13px 'Alegreya Sans'">Gold: ${Math.floor(res.gold)}</span></h3>
      <div class="row">${cats.map((c, i) => `<button class="btn ${i === tab ? 'on' : ''}" onclick="G.tradeTab=${i};refreshInfo()">${c[0]}</button>`).join('')}<span style="flex:1"></span>Menge:${[1, 5, 10, 25, 50, 75].map(n => `<button class="btn ${n === q ? 'on' : ''}" onclick="G.tradeQty=${n};refreshInfo()">${n}</button>`).join('')}</div><table>` +
      cats[tab][1].filter(r => PRICES[r]).map(r => { const free = storeFree(ME, r), buyWhy = res.gold < PRICES[r][0] * q ? 'Zu wenig Gold' : free < q ? (B[STORE_OF[r]] ? B[STORE_OF[r]].name + ' voll' : 'Kein Lager') : '', sellWhy = res[r] < q ? 'Zu wenig auf Lager' : '';
        return `<tr><td><img src="${icon(r)}" style="width:18px;vertical-align:middle" alt=""> ${RES_NAMES[r]}</td><td><b>${Math.floor(res[r])}</b></td>
      <td><button class="btn" ${buyWhy ? 'disabled title="' + buyWhy + '"' : ''} onclick="tradeUI('${r}',1)">Kauf ${q} · ${PRICES[r][0] * q}</button></td>
      <td><button class="btn" ${sellWhy ? 'disabled title="' + sellWhy + '"' : ''} onclick="tradeUI('${r}',-1)">Verk. ${q} · ${PRICES[r][1] * q}</button></td></tr>`; }).join('') + '</table>';
  } else if (b && b.team === ME && ['stockpile', 'granary', 'armory', 'dairy'].includes(b.type)) {
    const keys = b.type === 'stockpile' ? ['wood', 'stone', 'iron', 'pitch', 'wheat', 'flour', 'hops', 'ale'] : b.type === 'granary' ? FOODS : b.type === 'dairy' ? ['cheese', 'cows'] : [...WEAPONS, 'horses'];
    key = 'store' + b.id + keys.map(r => res[r]).join() + me.ration;
    html = `<h3><img src="assets/${b.type}.png" alt="">${B[b.type].name}</h3>${CAP[b.type] ? `<div class="m">Belegt: <b>${Math.floor(storeUsed(ME, b.type))} / ${storeCap(ME, b.type)}</b>${b.type === 'stockpile' ? ' · weitere Lager direkt daneben bauen' : ''}</div>` : ''}${stockHtml(keys)}
      ${b.type === 'granary' ? `<div style="margin-top:8px"><b>Rationen</b><div class="seg" style="margin-top:3px">${RATIONS.map((r, i) => `<button class="${i === me.ration ? 'on' : ''}" onclick="setRation(${i})">${r[0]}</button>`).join('')}</div></div>` : ''}
      <div class="row"><button class="btn red" onclick="demolishUI()">Abreißen</button></div>`;
  } else if (b) {
    const d = B[b.type], J = jobOf(b), nw = b.nWorkers ?? b.workers.length, owner = G.teams[b.team];
    key = 'b' + b.id + Math.round(b.hp) + nw + (b.warn || '') + b.built + b.burn + (b.product || '') + ffOf(ME) + (me.aleCov || 0) + (b.lock ? 'L' : '') + (b.up ? 'U' : '') + (b.repair ? 'R' : '') + (canRepair(b) ? Math.round(b.hp / b.maxhp * 50) : '') + (b.pile || 0) + Math.floor(res.gold / 50) + G.units.length + peasants(ME).length;
    const P = PRODUCTS[b.type];
    html = `<h3><img src="${imgSrc(b.type)}" alt="">${d.name}${b.team !== ME ? ' (' + (owner ? escH(owner.name) : '?') + ')' : ''}</h3><div>${d.desc || ''}</div>
      ${b.built < 1 ? '<div class="m"><b>Im Bau …</b></div>' : ''}${b.burn > 0 ? '<div class="neg">Brennt!</div>' : ''}
      <div class="m">Zustand: ${b.type === 'keep' ? 'unzerstörbar' : Math.ceil(b.hp) + ' / ' + b.maxhp}</div>
      ${d.workers ? `<div class="m">Arbeiter: ${nw} / ${d.workers}</div>` : ''}
      ${P && b.team === ME ? `<div class="row"><b>Herstellen:</b>${Object.keys(P).map(k => `<button class="btn ${(b.product || Object.keys(P)[0]) === k ? 'on' : ''}" onclick="productUI('${k}')">${RES_NAMES[k]}</button>`).join('')}</div>` : ''}
      ${J && J.out ? `<div class="m">Produziert ${J.n} ${RES_NAMES[J.out]} je Zyklus${J.in ? ' aus ' + J.inN + ' ' + RES_NAMES[J.in] : ''}</div>` : ''}
      ${b.type === 'inn' && b.team === ME ? `<div class="m">Versorgt: <b>${Math.round((me.aleCov || 0) * 100)}%</b> der Bauern · Bier im Lager: ${res.ale}</div>` : ''}
      ${(d.good || d.bad) && b.team === ME ? `<div class="m">Furcht-Faktor: <b>${ffOf(ME) > 0 ? '+' : ''}${ffOf(ME)}</b> · Arbeitstempo ${Math.round(-ffOf(ME) * 8)}% · Kampfkraft ${ffOf(ME) > 0 ? '+' : ''}${Math.round(ffOf(ME) * 4)}%</div>` : ''}
      ${b.warn ? `<div class="neg">${b.warn}</div>` : ''}
      ${b.team === ME ? extraPanel(b) : ''}
      ${b.team === ME && canRepair(b) ? `<div class="row"><button class="ibtn wide" onclick="repairUI()" title="Reparieren"><img src="assets/ui/cmd_repair.png" alt=""><span>Reparieren · ${costStr(repairCost(b))}</span></button></div>` : b.repair ? '<div class="m">Wird repariert …</div>' : ''}
      ${b.team === ME && b.type !== 'keep' ? `<div class="row"><button class="btn red" onclick="demolishUI()">Abreißen (Entf)</button></div>` : ''}`;
  } else if (sel.length) {
    const c = {}; for (const u of sel) c[u.type] = (c[u.type] || 0) + 1;
    const onWall = sel.filter(u => u.L === 1).length, cats = sel.filter(u => U[u.type].siege), stance = sel[0].stance || 'def';
    const engs = sel.filter(u => U[u.type].crew), crewTxt = engs.map(u => (u.crew ?? U[u.type].crew) + '/' + U[u.type].crew).join(' ');
    key = 'u' + JSON.stringify(c) + input.mode + onWall + (cats[0] ? cats[0].ammo + res.cows + res.stone + cats.map(u => u.shots).join() : '') + stance + crewTxt + (c.engineer ? Math.floor(res.gold / 5) : '');
    const engRow = c.engineer ? `<div style="margin-top:4px"><b>Belagerungsgerät errichten</b> <span class="m">(Zelt aufstellen – die Ingenieure bauen es und steigen danach ein)</span><div class="unitrow" style="margin-top:3px;gap:3px">${ENGINES.map(t => `<div class="uchip" style="width:66px;cursor:pointer;${affordable(U[t].cost, res) ? '' : 'opacity:.45'}" onclick="tentUI('${t}')" title="${U[t].name}: ${costStr(U[t].cost)}, ${U[t].crew} Ingenieur${U[t].crew > 1 ? 'e' : ''}"><img src="assets/${t}.png" alt="" style="height:30px"><b style="font-size:10px;line-height:1.05;text-align:center">${U[t].name}</b><span class="m" style="font-size:10px">${U[t].cost.gold}g · ${U[t].crew}×</span></div>`).join('')}</div></div>` : '';
    const twSel = sel.filter(u => U[u.type].tw && u.team === ME), twRow = twSel.length ? `<div class="row"><button class="btn" onclick="for(const u of G.selUnits.filter(v=>U[v.type].tw&&v.team===ME))issue({k:'towerengdel',id:u.id});setTimeout(refreshInfo,150)">Geschütz abbauen (½ Gold zurück)</button></div>` : '';
    const crewRow = engs.length ? `<div class="row"><b>Besatzung:</b> ${engs.map(u => { const cr = u.crew ?? U[u.type].crew; return `<span class="${cr < U[u.type].crew ? 'neg' : ''}">${U[u.type].name} ${cr}/${U[u.type].crew}</span>`; }).join(' · ')}<button class="btn" ${engs.some(u => (u.crew ?? U[u.type].crew) > 0) ? '' : 'disabled'} onclick="issue({k:'unman',ids:G.selUnits.map(u=>u.id)});setTimeout(refreshInfo,150)">Besatzung aussteigen</button></div>` : '';
    html = `<h3>${sel.length} Einheit${sel.length > 1 ? 'en' : ''}</h3>${c.engineer ? engRow : ''}<div class="unitrow">` + Object.entries(c).map(([t, n]) => `<div class="uchip sel" onclick="selTypeUI('${t}',event)" title="${Object.keys(c).length > 1 ? 'Klick: nur ' + U[t].name + ' auswählen · Shift+Klick: abwählen' : U[t].name}"><img src="${unitImg(t)}" alt="" onerror="this.style.display='none'"><span><b>${n}×</b> ${U[t].name}</span></div>`).join('') +
      `</div>${crewRow}${twRow}${cats.length ? `<div class="row"><b>Geschosse:</b> ${cats.reduce((a, u) => a + (u.shots ?? 20), 0)} / ${cats.length * 20}<button class="btn" ${res.stone >= 10 && cats.some(u => (u.shots ?? 20) < 20) ? '' : 'disabled'} onclick="issue({k:'reload',ids:G.selUnits.map(u=>u.id)});setTimeout(refreshInfo,150)">Nachladen (10 Stein je Gerät)</button></div>` : ''}${cats.length ? `<div class="row"><b>Munition:</b>${Object.entries(AMMO).map(([k, n]) => `<button class="btn ${cats[0].ammo === k ? 'on' : ''}" onclick="ammoUI('${k}')">${n}${k === 'cow' ? ' (' + res.cows + ')' : ''}</button>`).join('')}</div>` : ''}
      <div class="cmdbar">${[['hold', 'st_hold', 'Stellung halten – bleiben stehen, schießen nur in Reichweite'], ['def', 'st_def', 'Verteidigen – greifen Feinde in der Nähe an und kehren zurück'], ['aggr', 'st_aggr', 'Angriffslustig – verfolgen jeden Feind in Sichtweite']].map(([k, ic, tt]) => `<button class="ibtn ${stance === k ? 'on' : ''}" onclick="stanceUI('${k}')" title="${tt}"><img src="assets/ui/${ic}.png" alt=""></button>`).join('')}<i class="sep"></i>${sel.length > 1 ? `<span class="forms">${Object.entries(FORMS).map(([k, n]) => `<button class="btn sm fbtn ${(G.form || 'clump') === k ? 'on' : ''}" onclick="formUI('${k}')" title="${{ clump: 'Haufen – alle eng um den Zielpunkt', line: 'Reihe – eine breite Linie quer zur Marschrichtung', wall: 'Schildwall – dichter Block, Nahkämpfer vorn, Schützen dahinter; im Stand −30 % Pfeilschaden', loose: 'Locker – weit auseinander, im Stand −15 % Pfeilschaden' }[k]}"><img src="assets/ui/form_${k}.png" alt="" onerror="this.remove()">${n}</button>`).join('')}</span><i class="sep"></i>` : ''}
        <button class="ibtn" onclick="stopUI()" title="Anhalten (X)"><img src="assets/ui/cmd_stop.png" alt=""></button><button class="ibtn ${input.mode === 'amove' ? 'on' : ''}" onclick="input.mode='amove';refreshInfo()" title="Angriffsbewegung (T) – greifen unterwegs alles an"><img src="assets/ui/cmd_amove.png" alt=""></button>${c.tunneler ? `<button class="ibtn ${input.mode === 'tdig' ? 'on' : ''}" onclick="input.mode='tdig';refreshInfo()" title="Graben – Wähle die Stelle, an der der Tunnel beginnen soll."><img src="assets/ui/cmd_dig.png" alt="" onerror="this.src='assets/ui/cur_dig.png'"></button>` : ''}${sel.some(canShootGround) ? `<button class="ibtn ${input.mode === 'ground' ? 'on' : ''}" onclick="input.mode='ground';refreshInfo()" title="Stelle beschießen (A) – Schützen und Geräte schießen auf einen frei gewählten Punkt, bis Ihr einen neuen Befehl gebt"><img src="assets/ui/cmd_ground.png" alt="" onerror="this.replaceWith('◎')"></button>` : ''}<button class="ibtn" ${sel.some(u => u.type !== 'lord' && !U[u.type].crew) ? '' : 'disabled'} onclick="disbandUI()" title="Auflösen – werden wieder Bauern, Waffen zurück in die Waffenkammer"><img src="assets/ui/cmd_disband.png" alt=""></button>${sel.some(u => u.type === 'lord') ? '<button class="btn" onclick="openHall()">Bergfried (K)</button>' : ''}</div>
      <div class="m">Haltung: <b>${{ hold: 'Stellung halten', def: 'Verteidigen', aggr: 'Angriffslustig' }[stance]}</b></div>
      <div class="m">${sel.some(canShootGround) ? '<b>A</b>: Stelle beschießen · ' : ''}<b>Linksklick</b> auf Boden: marschieren · auf Feind: angreifen · auf eigene Mauer: hinaufsteigen${sel.some(u => digRate(u.type) > 0) && G.buildings.some(b => b.type === 'moat' && b.team === ME && b.built < 1) ? ' · <b>Abgesteckten Graben anklicken (Schaufel) = ausheben</b>' : ''}${c.ladderman ? ' · <b>Leiterträger: auf feindliche Mauer klicken</b>' : ''}${c.tunneler ? ' · <b>Tunnelgräber: „Graben“ drücken und den Startpunkt am Boden anklicken</b>' : ''}${c.siegetower ? ' · <b>Belagerungsturm: auf feindliche Mauer klicken</b>' : ''}${c.engineer ? ' · <b>Ingenieure: auf eigenes Gerät klicken = einsteigen, auf Zelt = mitbauen</b>' : ''}${c.trebuchet ? ' · Triboke sind ortsfest' : ''}${c.assassin ? ' · Assassinen klettern über Mauern' : ''} · <b>Rechtsklick</b>: Auswahl aufheben${onWall ? ' · <b>' + onWall + ' auf dem Wehrgang</b>' : ''}</div>`;
  } else {
    key = 'def' + Math.round(me.pop) + st.peas + st.housing + Object.values(st.fx).join();
    const enc = T().enclosed, wn = G.buildings.some(b => b.team === ME && (b.type === 'wall' || b.type === 'lowwall'));
    key += '|' + enc + wn;
    html = `<h3>Dein Volk</h3>${popSummary()}${wn ? `<div class="row"><span class="${enc ? '' : 'neg'}"><b>Burg:</b> ${enc ? 'geschlossen ✓' : 'noch offen'}</span>${enc ? '' : '<button class="btn sm" onclick="showGap()">Lücke zeigen</button>'}</div>` : ''}<div class="row"><button class="btn" onclick="openHall()">Bergfried betreten (K)</button></div>`;
  }
  if (key !== infoKey) { infoKey = key; el.innerHTML = html; }
}
function scoutHtml() {   // what scouts report about enemy lords – limited, readable information (full AI log with ?aidebug)
  const dbg = typeof location !== 'undefined' && /aidebug/.test(location.search);
  const ais = G.teams.filter(t => t && t.ai && t.alive && hostile(t.id, ME)); if (!ais.length) return '';
  return `<h4 style="margin-top:12px">Späherbericht</h4>` + ais.map(t => {
    const bs = G.buildings.filter(b => b.team === t.id && B[b.type].workers).length, sol = G.units.filter(u => u.team === t.id && u.type !== 'peasant' && u.type !== 'lord').length, pe = peasants(t.id).length;
    const est = n => n < 5 ? 'kaum' : n < 15 ? 'einige' : n < 40 ? 'viele' : 'gewaltig viele';
    return `<div class="lordrow" style="margin-left:0"><img src="assets/ui/por_${t.lk}.jpg" alt=""><div><b>${escH(t.name)}</b><small>${escH(PS(t).trait)} · Steuern: ${TAXES[t.tax][0]} · Volk ${t.pop >= 65 ? 'zufrieden' : t.pop >= 50 ? 'ruhig' : 'murrt'}<br>Werkstätten und Höfe: ${est(bs)} · Bauern: ${est(pe)} · Soldaten: ${est(sol)}${t.aiS && t.aiS.state ? ' · zuletzt gesehen: ' + escH(t.aiS.state) : ''}</small>${dbg ? `<small style="font-family:monospace">Gold ${Math.floor(t.res.gold)} · Beliebtheit ${Math.round(t.pop)} · ${bs} Betriebe · ${pe} Bauern · ${sol} Soldaten<br>${(t.aiS.log || []).slice(-6).map(x => x[0] + 's ' + escH(x[1])).join('<br>')}</small>` : ''}</div></div>`;
  }).join('');
}
function ledgerHtml(me) {
  const L = me.ledger; if (!L) return '';
  const tr = inTransit(me.id), src = Object.keys(L.cur).length ? L.cur : L.prev;
  const rows = RES.filter(r => (me.res[r] || 0) || tr[r] || src[r]).map(r => {
    const c = src[r] || {}, plus = Object.values(c).filter(v => v > 0).reduce((a, b) => a + b, 0), minus = Object.values(c).filter(v => v < 0).reduce((a, b) => a + b, 0);
    const top = Object.entries(c).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3).map(([k, v]) => `${escH(k)} ${v > 0 ? '+' : ''}${Math.round(v)}`).join(' · ');
    return `<tr><td><img src="${icon(r)}" style="width:16px;vertical-align:middle" alt=""> ${RES_NAMES[r]}</td><td><b>${Math.floor(me.res[r] || 0)}</b></td><td>${tr[r] ? Math.round(tr[r]) : '–'}</td><td class="pos">${plus ? '+' + Math.round(plus) : ''}</td><td class="neg">${minus ? Math.round(minus) : ''}</td><td style="text-align:left;font-size:11px">${top}</td></tr>`;
  }).join('');
  const bad = ledgerCheck(me);
  return `<h4>Kassenbuch ${Object.keys(L.cur).length ? '(laufender Monat)' : '(letzter Monat)'}</h4><table class="ledger"><tr><th style="text-align:left">Ware</th><th>Bestand</th><th>unterwegs</th><th>Zugang</th><th>Abgang</th><th style="text-align:left">Ursachen</th></tr>${rows}</table>
    <div class="m">${bad.length ? '<span class="neg">Abweichung: ' + bad.join(', ') + '</span>' : 'Bilanz geprüft: Startbestand + alle Buchungen = aktueller Bestand.'}</div>`;
}
function popSummary() {
  const me = T(), st = stats(), sum = Object.values(st.fx).reduce((a, b) => a + b, 0);
  return `<div class="row" style="gap:12px;flex-wrap:nowrap;white-space:nowrap"><div><div class="m">Beliebtheit</div><div class="big-num ${me.pop >= 50 ? 'pos' : 'neg'}">${Math.round(me.pop)}</div></div>
    <div><div class="m">Trend/Monat</div><div class="big-num ${sum > 0 ? 'pos' : sum < 0 ? 'neg' : ''}">${sum > 0 ? '+' : ''}${sum}</div></div>
    <div><div class="m">Bauern</div><div class="big-num">${st.peas}<span style="font-size:15px">/${st.housing}</span></div></div>
    <div><div class="m">Frei</div><div class="big-num">${st.idle}</div></div>${me.stats && me.stats.peasants ? `<div><div class="m">Getötet</div><div class="big-num neg">${me.stats.peasants}</div></div>` : ''}</div>`;
}
function popTable(fx) {
  const sum = Object.values(fx).reduce((a, b) => a + b, 0);
  return `<table>${Object.entries(fx).map(([k, v]) => `<tr><td>${k}</td><td class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${v}</td></tr>`).join('')}
    <tr><td><b>Gesamt pro Monat</b></td><td class="${sum > 0 ? 'pos' : sum < 0 ? 'neg' : ''}"><b>${sum > 0 ? '+' : ''}${sum}</b></td></tr></table>`;
}
let hallKey = '';
const TEAM_RES = ['gold', 'wood', 'stone', 'iron', 'pitch', 'apples', 'meat', 'cheese', 'bread', 'wheat', 'flour', 'hops', 'ale', 'bows', 'spears', 'maces', 'crossbows', 'pikes', 'swords', 'leather', 'armor', 'horses'];
const alliesOf = id => G.teams.filter(t => t && t.id !== id && t.alive && !hostile(t.id, id));
let teamKey = '';
const othersOf = id => G.teams.filter(t => t && t.id !== id && t.alive);
function openTeam() { if (!T()) return; if (!othersOf(ME).length) { msg('Keine anderen Burgherren im Spiel.', 1); return; } $('#team').classList.remove('hidden'); teamKey = ''; updateTeam(); uiSnd('ui_page') || click(330); }
function closeTeam() { $('#team').classList.add('hidden'); }
function updateTeam() {
  const btn = $('#teamBtn');
  if (btn && T()) { const al = othersOf(ME).length, inc = (G.reqs || []).filter(q => q.to === ME).length; btn.style.display = al ? '' : 'none'; btn.textContent = 'Diplomatie' + (inc ? ' ✉' + inc : ''); btn.classList.toggle('soon', !!inc); }
  if (!$('#team') || $('#team').classList.contains('hidden') || !T()) return;
  const al = alliesOf(ME), me = T(), qty = G.giftQty || 10, reqs = G.reqs || [];
  const foes = othersOf(ME).filter(t => hostile(t.id, ME));
  const key = [me.per, qty, JSON.stringify(reqs), JSON.stringify(G.pacts || []), Math.floor(G.t / 5), G.tribR || 'gold', al.map(t => TEAM_RES.map(r => Math.floor(t.res[r] || 0)).join()).join('|'), TEAM_RES.map(r => Math.floor(me.res[r] || 0)).join()].join('#');
  if (key === teamKey) return; teamKey = key;
  const nm = id => { const t = G.teams[id]; return `<b style="color:${(t && t.color) || '#4a1a0c'}">${t ? t.name : '?'}</b>`; };
  const inc = reqs.filter(q => q.to === ME), out = reqs.filter(q => q.from === ME);
  $('#teamBody').innerHTML = `
    ${inc.length ? `<h4>Anfragen an Euch</h4>${inc.map(q => `<div class="row treq">${q.kind === 'pact' ? `${nm(q.from)} bietet einen <b>Nichtangriffspakt für ${q.n} Minuten</b> an` : `${nm(q.from)} bittet um <b>${q.n} ${RES_NAMES[q.r]}</b> <small>(Ihr habt ${Math.floor(me.res[q.r] || 0)})</small>`}<span class="sp"></span><button class="btn" onclick="askAnsUI(${q.id},true)">${q.kind === 'pact' ? 'Annehmen ✓' : 'Schicken ✓'}</button><button class="btn red" onclick="askAnsUI(${q.id},false)">Ablehnen ✕</button></div>`).join('')}` : ''}
    ${inc.filter(q => q.kind === 'pact').length ? '' : ''}
    ${out.length ? `<h4>Eure offenen Anfragen</h4>${out.map(q => `<div class="row treq">An ${nm(q.to)}: <b>${q.kind === 'pact' ? 'Pakt ' + q.n + ' Min.' : q.n + ' ' + RES_NAMES[q.r]}</b> – wartet auf Antwort<span class="sp"></span><button class="btn" onclick="askAnsUI(${q.id},false)">Zurückziehen</button></div>`).join('')}` : ''}
    <h4>Eure Figur</h4><div class="row perrow">${Object.entries(LORDS).map(([k, L]) => `<button class="per ${me.per === k ? 'on' : ''}" onclick="issue({k:'persona',v:'${k}'});teamKey='';setTimeout(updateTeam,150)" title="${L.name}"><img src="assets/ui/por_${k}.jpg" alt=""><small>${L.name.split(' ')[1]}</small></button>`).join('')}</div>
    ${foes.some(t => t.human) ? `<div class="row"><b>Botschaft an Gegner:</b>${[['wave', 'Drohen'], ['mock', 'Spotten'], ['intro', 'Grüßen'], ['win', 'Triumph']].map(([v, n]) => `<button class="btn sm" onclick="issue({k:'taunt',v:'${v}'})">${n}</button>`).join('')}</div>` : ''}
    ${foes.length ? `<h4>Gegner – Tribut und Nichtangriffspakt</h4>
    <div class="m" style="margin-bottom:6px">Tribut: Ihr schickt Waren oder Gold. Ein Computer-Gegner zieht dafür sein Heer zurück und greift später an. Pakt: so lange greift keiner den anderen an.</div>
    ${foes.map(t => { const pa = pactOf(ME, t.id); return `<div class="row treq">${nm(t.id)}${t.human ? '' : ' <small>(KI)</small>'} ${pa ? `<b class="pos">🤝 Pakt noch ${Math.ceil((pa.until - G.t) / 60)} Min.</b>` : ''}<span class="sp"></span>
      <button class="btn" title="${qty} ${RES_NAMES[G.tribR || 'gold']} als Tribut" onclick="tributeUI(${t.id})"><img class="dico" src="assets/ui/dip_tribute.png" alt="" onerror="this.remove()">Tribut: ${qty} ${RES_NAMES[G.tribR || 'gold']}</button>
      ${pa ? '' : [5, 10, 20].map(m => `<button class="btn" onclick="pactUI(${t.id},${m})" title="${t.ai ? 'Kostet ' + pactPrice(t.id, m) + ' Gold' : 'Angebot – der andere muss zustimmen'}"><img class="dico" src="assets/ui/dip_pact.png" alt="" onerror="this.remove()">Pakt ${m} Min.${t.ai ? ' (' + pactPrice(t.id, m) + ' G)' : ''}</button>`).join('')}</div>`; }).join('')}
    <div class="row">Tribut in: <select onchange="G.tribR=this.value;teamKey='';updateTeam()">${TEAM_RES.map(r => `<option value="${r}" ${(G.tribR || 'gold') === r ? 'selected' : ''}>${RES_NAMES[r]}</option>`).join('')}</select> · Menge wie unten gewählt</div>` : ''}
    ${al.length ? '<h4>Waren teilen</h4>' : ''}
    <div class="row">Menge: <div class="seg" style="flex:1">${[5, 10, 25, 50, 100, 250].map(n => `<button class="${n === qty ? 'on' : ''}" onclick="G.giftQty=${n};teamKey='';updateTeam()">${n}</button>`).join('')}</div></div>
    <div class="m" style="margin:4px 0 8px">➜ schickt die Menge an den Verbündeten · ✉ bittet ihn darum – er kann annehmen oder ablehnen. Computer-Verbündete antworten selbst.</div>
    ${al.length ? '' : '<!--'}<table class="tteam"><tr><th></th><th>Ihr</th>${al.map(t => `<th>${nm(t.id)}${t.human ? '' : ' <small>(KI)</small>'}</th>`).join('')}</tr>
    ${TEAM_RES.map(r => `<tr><td><img src="${icon(r)}" alt=""> ${RES_NAMES[r]}</td><td><b>${Math.floor(me.res[r] || 0)}</b></td>${al.map(t => `<td><b>${Math.floor(t.res[r] || 0)}</b> <button class="btn sm" title="${qty} ${RES_NAMES[r]} an ${t.name} schicken" ${me.res[r] >= 1 ? '' : 'disabled'} onclick="giftUI(${t.id},'${r}')">➜</button><button class="btn sm" title="${t.name} um ${qty} ${RES_NAMES[r]} bitten" onclick="askUI(${t.id},'${r}')">✉</button></td>`).join('')}</tr>`).join('')}</table>${al.length ? '' : '-->'}`;
}
window.giftUI = (to, r) => { issue({ k: 'gift', to, r, n: G.giftQty || 10 }); click(700); teamKey = ''; setTimeout(updateTeam, 200); };
window.askUI = (to, r) => { issue({ k: 'ask', to, r, n: G.giftQty || 10 }); click(330); teamKey = ''; setTimeout(updateTeam, 200); };
window.askAnsUI = (id, v) => { issue({ k: 'askans', id, v }); click(v ? 700 : 200); teamKey = ''; setTimeout(updateTeam, 200); };
window.showUI = () => { if (!G.selB) return; issue({ k: 'show', id: G.selB.id }); click(400); msg('Die Vorstellung wird angesagt …'); };
window.tributeUI = to => { issue({ k: 'tribute', to, r: G.tribR || 'gold', n: G.giftQty || 10 }); click(700); teamKey = ''; setTimeout(updateTeam, 200); };
window.pactUI = (to, min) => { issue({ k: 'pact', to, min }); click(330); teamKey = ''; setTimeout(updateTeam, 200); };
window.openTeam = openTeam; window.closeTeam = closeTeam;
function openHall() { if (!T()) return; const was = !$('#hall').classList.contains('hidden'); $('#hall').classList.remove('hidden'); hallKey = ''; for (const b of document.querySelectorAll('#hallTabs button')) b.classList.toggle('on', b.dataset.t === (G.hallTab || 'admin')); updateHall(); if (!was && performance.now() - uiLast > 120) uiSnd('ui_page') || click(330); }
function closeHall() { $('#hall').classList.add('hidden'); }
const TROOP_SPECIAL = ['engineer', 'tunneler', 'ladderman', 'dog', 'firestarter', 'assassin'];
function troopCat(t) { const d = U[t]; return d.crew || d.tw ? 'Belagerungsgeräte' : TROOP_SPECIAL.includes(t) ? 'Spezialtruppen' : d.mounted ? 'Reiter' : d.ranged || d.firepot ? 'Fernkämpfer' : 'Nahkämpfer'; }
function troopStats(team) {   // the army of one side, type by type
  const by = {}, sum = { n: 0, wall: 0, hurt: 0, fight: 0, eng: 0, hp: 0, maxhp: 0 };
  for (const u of G.units) {
    if (u.team !== team || u.dead || u.type === 'peasant' || u.type === 'lord' || u.type === 'ox' || !U[u.type]) continue;
    const d = U[u.type], r = by[u.type] || (by[u.type] = { n: 0, wall: 0, hurt: 0, fight: 0, crew: 0, need: 0 });
    const fight = u.atkT > 0 || !!(u.target && u.target.team != null && hostile(u.target.team, team));
    r.n++; if (u.L === 1) r.wall++; if (u.hp < d.hp * .6) r.hurt++; if (fight) r.fight++; if (d.crew) { r.crew += Math.min(d.crew, u.crew ?? d.crew); r.need += d.crew; }
    if (d.crew || d.tw) sum.eng++; else { sum.n++; if (u.L === 1) sum.wall++; if (u.hp < d.hp * .6) sum.hurt++; if (fight) sum.fight++; sum.hp += u.hp; sum.maxhp += d.hp; }
  }
  return { by, sum };
}
function troopsHtml(team) {
  const { by, sum } = troopStats(team), lord = G.teams[team].lord, cats = ['Nahkämpfer', 'Fernkämpfer', 'Reiter', 'Spezialtruppen', 'Belagerungsgeräte'];
  const max = Math.max(1, ...Object.values(by).map(r => r.n)), res = G.teams[team].res;
  const card = (n, l, cls = '') => `<div class="tcard ${cls}"><b>${n}</b><span>${l}</span></div>`;
  let h = `<div style="grid-column:1/-1"><div class="tcards">${card(sum.n, 'Soldaten')}${card(sum.eng, 'Belagerungsgeräte')}${card(sum.wall, 'auf Mauern & Türmen')}${card(sum.fight, 'gerade im Kampf', sum.fight ? 'neg' : '')}${card(sum.hurt, 'schwer verwundet', sum.hurt ? 'neg' : '')}${card(sum.maxhp ? Math.round(sum.hp / sum.maxhp * 100) + '%' : '–', 'Gesundheit der Truppe')}</div>`;
  if (lord && !lord.dead) h += `<div class="m" style="margin:2px 0 10px">Euer Burgherr: <b>${Math.round(lord.hp)} / ${U.lord.hp}</b> Lebenspunkte${lord.L === 1 ? ' · auf dem Wehrgang' : ''} · Kampfkraft durch Furcht-Faktor ${ffOf(team) > 0 ? '+' : ''}${Math.round(ffOf(team) * 4)}% · Einheiten auf der Karte ${G.units.length} / ${UNIT_CAP}</div>`;
  if (!sum.n && !sum.eng) h += `<div class="m" style="padding:18px 0">Ihr habt noch keine Truppen. Bildet sie in der Kaserne oder im Söldnerlager aus – Waffen kommen aus der Waffenkammer.</div>`;
  for (const c of cats) {
    const ts = Object.keys(by).filter(t => troopCat(t) === c).sort((a, b) => by[b].n - by[a].n); if (!ts.length) continue;
    h += `<h4>${c} <small class="m">(${ts.reduce((s, t) => s + by[t].n, 0)})</small></h4><table class="ttab">` + ts.map(t => { const r = by[t];
      return `<tr><td class="ti"><img src="${unitImg(t)}" alt="" onerror="this.style.visibility='hidden'"></td><td class="tn">${U[t].name}</td><td class="tb"><div class="bar"><i style="width:${r.n / max * 100}%"></i></div></td><td class="tc"><b>${r.n}</b></td>
        <td class="m">${U[t].crew ? 'besetzt ' + r.crew + ' / ' + r.need : [r.wall ? r.wall + ' auf der Mauer' : '', r.fight ? '<span class="neg">' + r.fight + ' im Kampf</span>' : '', r.hurt ? '<span class="neg">' + r.hurt + ' verwundet</span>' : ''].filter(Boolean).join(' · ') || 'bereit'}</td>
        <td><button class="btn" onclick="hallSelect('${t}')" title="Alle ${U[t].name} auswählen und hinsehen">Auswählen</button></td></tr>`; }).join('') + `</table>`;
  }
  h += `<h4 style="margin-top:12px">Waffen in der Waffenkammer</h4>${stockHtml(WEAPONS)}<div class="m" style="margin-top:4px">Gold für Söldner: <b>${Math.floor(res.gold)}</b></div></div>`;
  return h;
}
window.hallTab = v => { G.hallTab = v; hallKey = ''; for (const b of document.querySelectorAll('#hallTabs button')) b.classList.toggle('on', b.dataset.t === v); updateHall(); uiSnd('ui_page') || click(330); };
window.hallSelect = t => {
  const us = G.units.filter(u => u.team === ME && !u.dead && u.type === t); if (!us.length) return;
  G.selUnits = us; G.selB = null; G.selPeasant = null; closeHall();
  const cx = us.reduce((s, u) => s + u.x, 0) / us.length, cy = us.reduce((s, u) => s + u.y, 0) / us.length, near = us.reduce((a, u) => dist(u.x, u.y, cx, cy) < dist(a.x, a.y, cx, cy) ? u : a);
  centerOn(near.x, near.y); refreshInfo(); say('sol_yes1', 2);
};
function updateHall() {
  if ($('#hall').classList.contains('hidden') || !T()) return;
  if (G.hallTab === 'troops') { const s = troopStats(ME), k = 'T|' + JSON.stringify(s) + '|' + WEAPONS.map(w => Math.floor(T().res[w])).join() + '|' + Math.floor(T().res.gold); if (k === hallKey) return; hallKey = k; $('#hallBody').innerHTML = troopsHtml(ME); return; }
  const me = T(), st = stats(), res = me.res;
  const need = Math.ceil(st.peas * RATIONS[me.ration][2]), food = foodTotal(res);
  const months = need ? Math.floor(food / need) : '∞';
  const taxG = Math.round(st.peas * TAXES[me.tax][2]);
  const key = [me.ration, me.tax, st.peas, food, Math.round(me.pop), RES.map(r => Math.floor(res[r])).join(), JSON.stringify(st.fx), st.housing, me.month].join('|');
  if (key === hallKey) return; hallKey = key;
  $('#hallBody').innerHTML = `
    <div>
      <h4>Rationen</h4>
      <div class="seg">${RATIONS.map((r, i) => `<button class="${i === me.ration ? 'on' : ''}" onclick="setRation(${i})">${r[0]}<br><small>${r[1] > 0 ? '+' : ''}${r[1]}</small></button>`).join('')}</div>
      <div class="m" style="margin:5px 0 12px">Verbrauch ${need} Nahrung/Monat · Vorrat ${food} · reicht ca. <b>${months}</b> Monat(e) · ${FOODS.filter(f => res[f] > 0).length} Nahrungssorte(n)</div>
      <h4>Steuern</h4>
      <div class="seg">${TAXES.map((r, i) => `<button class="${i === me.tax ? 'on' : ''}" onclick="setTax(${i})">${r[0]}<br><small>${r[1] > 0 ? '+' : ''}${r[1]}</small></button>`).join('')}</div>
      <div class="m" style="margin:5px 0 12px">${taxG >= 0 ? 'Einnahmen' : 'Ausgaben'}: <b>${Math.abs(taxG)} Gold</b> pro Monat</div>
      <h4>Vorräte</h4>${stockHtml(RES)}
    </div>
    <div>
      <h4>Beliebtheit</h4>
      <div class="row"><span class="big-num ${me.pop >= 50 ? 'pos' : 'neg'}">${Math.round(me.pop)}</span><div class="bar" style="flex:1"><i style="width:${me.pop}%"></i></div></div>
      <div class="m" style="margin-bottom:6px">${me.pop >= 50 ? (st.peas < st.housing ? 'Neue Bauern ziehen zu.' : 'Kein Wohnraum mehr – baue Hütten.') : me.pop < 40 ? 'Bauern verlassen die Burg!' : 'Niemand zieht zu.'}</div>
      ${popTable(st.fx)}
      <div class="m" style="margin-top:4px">Furcht-Faktor ${ffOf(ME) > 0 ? '+' : ''}${ffOf(ME)}: Arbeitstempo ${Math.round(-ffOf(ME) * 8)}%, Kampfkraft ${ffOf(ME) > 0 ? '+' : ''}${Math.round(ffOf(ME) * 4)}%. Gärten (+) und Pranger (−) findest du unter „Stadt“. Bier aus der Schenke: ${Math.round((me.aleCov || 0) * 100)}% versorgt.</div>
      <h4 style="margin-top:12px">Bevölkerung</h4>
      <table><tr><td>Bauern</td><td><b>${st.peas}</b></td></tr><tr><td>Wohnraum</td><td><b>${st.housing}</b></td></tr><tr><td>Freie Bauern</td><td><b>${st.idle}</b></td></tr>
      <tr><td>Soldaten</td><td><b>${G.units.filter(u => u.team === ME && u.type !== 'peasant' && u.type !== 'lord').length}</b></td></tr>
      <tr><td>Monat</td><td><b>${me.month}</b></td></tr>
      <tr><td>Religion</td><td><b>${Math.round(religionOf(ME).cov * 100)}%</b> ${['–', 'Kapelle', 'Kirche', 'Kathedrale'][religionOf(ME).tier]}</td></tr>
      <tr><td>Burg</td><td><b class="${me.enclosed ? 'pos' : 'neg'}">${me.enclosed ? 'geschlossen' : 'offen'}</b></td></tr></table>
    </div>
    <div style="grid-column:1/-1">${ledgerHtml(me)}${scoutHtml()}</div>`;
}
window.setRation = i => { issue({ k: 'ration', v: i }); T().ration = i; click(); hallKey = ''; updateHall(); refreshInfo(); };
window.setTax = i => { issue({ k: 'tax', v: i }); T().tax = i; click(); hallKey = ''; updateHall(); refreshInfo(); };
window.tradeUI = (r, dir) => { issue({ k: 'trade', r, dir, n: G.tradeQty || 5 }); click(700); setTimeout(refreshInfo, 150); };
window.demolishUI = (b = G.selB) => { if (!b || b.team !== ME || b.type === 'keep') return; issue({ k: 'demolish', id: b.id }); G.selB = null; refreshInfo(); click(200); };
window.recruitUI = (type, n) => { if (!G.selB) return; issue({ k: 'recruit', type, bid: G.selB.id, n }); click(380); setTimeout(refreshInfo, 150); };
window.stopUI = () => { issue({ k: 'stop', ids: G.selUnits.map(u => u.id) }); say('sol_yes2', 2); };
window.productUI = v => { if (!G.selB) return; issue({ k: 'product', id: G.selB.id, v }); G.selB.product = v; click(); refreshInfo(); };
window.formUI = v => { G.form = v; click(); refreshInfo(); msg('Formation: ' + FORMS[v] + ' – gilt für den nächsten Marschbefehl.'); };
window.stanceUI = v => { issue({ k: 'stance', ids: G.selUnits.map(u => u.id), v }); for (const u of G.selUnits) u.stance = v; say('sol_yes1', 2); refreshInfo(); };
window.ammoUI = a => { issue({ k: 'ammo', ids: G.selUnits.map(u => u.id), ammo: a }); for (const u of G.selUnits) if (U[u.type].siege) u.ammo = a; refreshInfo(); };
window.tentUI = t => { if (!ENGINES.includes(t)) return; if (!affordable(U[t].cost, T().res)) { msg('Nicht genug Gold: ' + costStr(U[t].cost), 1); say('adv_gold', 8); return; } B.siegetent.cost = U[t].cost; G.build = 'siegetent'; G.buildEng = t; input.mode = null; click(420); refreshInfo(); msg('Belagerungszelt für ' + U[t].name + ' aufstellen – Linksklick auf freien Boden.'); };
window.openHall = openHall; window.input = input;

let scribeKey = '';
function updateScribe() {
  const el = $('#scribe'); if (!el || !T()) return;
  const me = T(), st = stats(), sum = Object.values(st.fx).reduce((a, b) => a + b, 0), pop = Math.round(me.pop);
  const mood = pop < 50 || sum <= -4 ? 'angry' : pop >= 70 || sum >= 3 ? 'happy' : 'neutral';
  const key = [mood, pop, sum, st.peas, st.housing, Math.floor(me.res.gold), me.month].join('|'); if (key === scribeKey) return; scribeKey = key;
  const img = $('#scribeImg'); if (img.dataset.m !== mood) { img.dataset.m = mood; img.src = 'assets/ui/scribe_' + mood + '.png'; }
  $('#scribePop').textContent = pop; $('#scribePop').className = 'sc-pop ' + (pop >= 50 ? 'pos' : 'neg');
  $('#scribeTrend').textContent = (sum > 0 ? '+' : '') + sum; $('#scribeTrend').className = sum > 0 ? 'pos' : sum < 0 ? 'neg' : '';
  $('#scribePeas').textContent = st.peas + '/' + st.housing; $('#scribeGold').textContent = Math.floor(me.res.gold);
  el.title = 'Beliebtheit ' + pop + ' – nächster Monat ' + (sum > 0 ? '+' : '') + sum + '. Klicken: Bericht im Bergfried';
}
function updateHUD() {
  updateScribe();
  const me = T(); if (!me) return;
  const r = me.res, set = (id, v) => { const e = $('#r-' + id); if (e) e.textContent = Math.floor(v); };
  for (const k of ['gold', 'wood', 'stone', 'iron', 'ale', 'cows']) set(k, r[k]);
  set('food', FOODS.reduce((a, f) => a + r[f], 0)); set('weapons', WEAPONS.reduce((a, f) => a + r[f], 0));
  const st = stats();
  $('#r-pop').textContent = st.peas + '/' + st.housing;
  const pe = $('#pop'); pe.textContent = Math.round(me.pop); pe.style.color = me.pop >= 50 ? '#b6f08f' : '#ff9a85';
  $('#month').textContent = 'Monat ' + me.month + ' · ' + Math.ceil(me.monthT) + 's';
  const a = $('#atk'), ais = G.teams.filter(t => t && t.ai && t.alive);
  if (CFG.mode === 'eco') { const w = wealthOf(me), lead = G.teams.filter(t => t && t.alive).sort((x, y) => wealthOf(y) - wealthOf(x))[0]; $('#month').textContent += ' · 💰 ' + w.toLocaleString('de') + ' / ' + CFG.ecoGoal.toLocaleString('de') + (lead && lead !== me ? ' (vorn: ' + lead.name + ' ' + wealthOf(lead).toLocaleString('de') + ')' : ' (Ihr führt)'); }
  if (inPeace()) { const pt = CFG.peace * 60 - G.t; a.textContent = '🕊 Friedenszeit noch ' + Math.floor(pt / 60) + ':' + String(Math.floor(pt % 60)).padStart(2, '0'); a.classList.toggle('soon', pt < 30); }
  else if (ais.length) {
    const wt = t => t.aiS ? t.aiS.waveT : t.aiWaveT, nx = ais.reduce((m, t) => wt(t) < wt(m) ? t : m), tt = Math.max(0, wt(nx));
    a.textContent = '⚔ ' + nx.name + ' greift an in ' + Math.floor(tt / 60) + ':' + String(Math.floor(tt % 60)).padStart(2, '0');
    a.classList.toggle('soon', tt < 30);
  } else a.textContent = G.teams.some(t => t && t.ai) ? 'Alle Computergegner besiegt' : (G.teams.filter(t => t && t.human).length > 1 ? G.teams.filter(t => t && t.human).map(t => t.name + (t.alive ? '' : ' †')).join(' · ') : 'Sandkasten');
  updateAffordable(); updateInfo(); updateHall(); updateTeam(); renderTactics();
  const danger = me.keep && G.units.some(u => hostile(u.team, ME) && u.type !== 'peasant' && u.L === 0 && dist(u.x, u.y, me.keep.x, me.keep.y) < 22);
  setMusic(danger ? 'war' : 'peace');
}

// ================================================================ input
function dynRes(ms, cpu) {   // the graphics chip cannot keep up (the frame takes long, the scripts little of it): fewer pixels; when there is room again, more
  const D = DYNR; if (!GFX.auto || !G || !G.teams || G.edit || document.hidden) { D.n = 0; return; }
  if (D.n < D.fr.length) { D.fr[D.n] = ms; D.cpu[D.n] = cpu; D.n++; }
  const now = performance.now(); if (!D.t) D.t = now; if (now - D.t < 1500 || D.n < 20) return;
  const med = a => { const t = D.tmp; for (let i = 0; i < D.n; i++) t[i] = a[i]; const v = t.subarray(0, D.n).sort(); return v[D.n >> 1]; };
  const mf = med(D.fr), mc = med(D.cpu); D.n = 0; D.t = now;
  const target = Math.max(frame.ref || 16.7, 1000 / (GFX.fps || 60));
  if (mf > target * 1.2 && mc < mf * .6 && D.s > .5) { D.bad[D.s] = now; D.s = Math.max(.5, D.s - .125); D.lock = now + 6000; resize(); if (typeof teleSend === 'function') teleSend('dynres'); }
  else if (mf < target * 1.06 && now > D.lock && D.s < 1) { const nx = Math.min(1, D.s + .125); if (!(D.bad[nx] && now - D.bad[nx] < 20000)) { D.s = nx; D.lock = now + 3000; resize(); } }
}
function resize() {
  W = innerWidth; H = innerHeight;
  const d = Math.max(.35, Math.min(GFX.res, Math.max(1, devicePixelRatio || 1)) * (GFX.auto ? DYNR.s : 1));   // the chosen sharpness, times the automatic step
  cv.width = Math.max(1, Math.round(W * d)); cv.height = Math.max(1, Math.round(H * d)); DPR = cv.width / W; cv.style.width = W + 'px'; cv.style.height = H + 'px';
}
addEventListener('resize', resize);
function unitAt(sx, sy, filter, radius = 22) {
  let best = null, bd = radius * Math.max(.8, cam.z);
  for (const u of G.units) {
    if (filter && !filter(u)) continue;
    const p = toScreen(u.x, u.y, u.z * FL());
    const d = dist(p.x, p.y - U[u.type].h * .45 * cam.z * US, sx, sy);
    if (d < bd) { bd = d; best = u; }
  }
  return best;
}
function pickBuildingBySprite(sx, sy) {
  let best = null, bestDepth = -1;
  for (const o of G.buildings) {
    if (B[o.type].flat) continue;
    const d = B[o.type], mid = toScreen(o.x + o.s / 2, o.y + o.s / 2), wpx = o.s * TW * cam.z * d.k, im = IMG[o.type];
    const hpx = (im ? wpx * im.height / im.width : wpx) * (1 - .9 * FLK) + 12 * cam.z * FLK;
    const bottom = toScreen(o.x + o.s, o.y + o.s).y;
    if (Math.abs(sx - mid.x) < wpx * .42 && sy > bottom - hpx * .95 && sy < bottom - 2) {
      const dep = o.x + o.y + 2 * o.s;
      if (dep > bestDepth) { bestDepth = dep; best = o; }
    }
  }
  return best;
}
const STORE_TYPES = { stockpile: 'Lager', granary: 'Kornspeicher', armory: 'Waffenkammer', stable: 'Stall' };
let storeTipKey = '';
function updateStoreTip() {
  const el = $('#storeTip'); if (!el) return;
  const b = G && G.hoverObj && G.hoverObj.kind === 'b' && STORE_TYPES[G.hoverObj.type] && G.hoverObj.built >= 1 && !hostile(G.hoverObj.team, ME) ? G.hoverObj : null;
  if (!b || input.wx < 0) { if (el.style.display !== 'none') el.style.display = 'none'; storeTipKey = ''; return; }
  const tm = G.teams[b.team], type = b.type, res = tm.res;
  const goods = RES.filter(r => STORE_OF[r] === type);
  const inThis = {}; for (const s of b.slots || []) if (s) inThis[s.r] = (inThis[s.r] || 0) + s.n;
  const used = storeUsed(b.team, type), cap = storeCap(b.team, type);
  const key = b.id + '|' + goods.map(r => Math.floor(res[r] || 0) + ':' + (inThis[r] || 0)).join(',') + '|' + Object.values(tm.incoming || {}).reduce((a, v) => a + v, 0);
  if (key !== storeTipKey) {
    storeTipKey = key;
    const inc = tm.incoming ? goods.reduce((a, r) => a + (tm.incoming[r] || 0), 0) : 0;
    el.innerHTML = `<div class="st-h">${STORE_TYPES[type]}${tm.id !== ME ? ' – ' + escH(tm.name) : ''}</div>`
      + `<div class="st-bar"><i style="width:${Math.min(100, used / Math.max(1, cap) * 100)}%"></i></div><div class="st-cap">${Math.floor(used)} / ${cap} belegt${type !== 'stable' ? ' · dieses Gebäude: ' + Object.values(inThis).reduce((a, v) => a + v, 0) : ''}</div>`
      + `<div class="st-grid">${goods.map(r => `<div class="${(res[r] || 0) > 0 ? '' : 'zero'}"><img src="${IMG['good_' + r] ? 'assets/goods/' + r + '.png' : icon(r)}"><span>${RES_NAMES[r]}</span><b>${Math.floor(res[r] || 0)}</b></div>`).join('')}</div>`
      + (inc > 0 ? `<div class="st-cap">Unterwegs vom Bergfried: ${inc}</div>` : '');
  }
  el.style.display = 'block';
  const x = Math.min(innerWidth - el.offsetWidth - 10, input.wx + 18), y = Math.min(innerHeight - el.offsetHeight - 10, input.wy + 18);
  el.style.left = x + 'px'; el.style.top = y + 'px';
}
function raisedTile(mx, my, team) {   // the own wall/tower top under the cursor, taking its height into account
  let best = null;
  for (const z of [...new Set(Object.values(WALK_Z))].sort((a, c) => c - a)) {
    const w = toWorld(mx, my + z * FL() * TH * cam.z), tx = Math.floor(w.x), ty = Math.floor(w.y), o = inb(tx, ty) && G.occ[ty * N + tx];
    if (o && o.kind === 'b' && o.team === team && o.type !== 'stairs' && WALK_Z[o.type] === z && o.built >= 1) { best = { x: w.x, y: w.y }; break; }
  }
  return best;
}
function flagZ(f) { const o = f.L ? G.occ[Math.floor(f.y) * N + Math.floor(f.x)] : null; return o && o.kind === 'b' ? (WALK_Z[o.type] || 2) * FL() : 0; }
function flagAt(mx, my) { const me = T(); if (!me || !me.flags) return null; for (const f of me.flags) { const p = toScreen(f.x, f.y, flagZ(f)); if (Math.abs(mx - p.x - 4 * cam.z) < 12 * cam.z + 4 && my < p.y + 6 && my > p.y - 40 * cam.z) return f; } return null; }
function ghostTypes() {   // flag id → kinds to preview there (only while a recruiting building or a flag is selected)
  const me = T(), map = new Map(); if (!me) return map;
  const add = (f, t) => { if (!f) return; if (!map.has(f.id)) map.set(f.id, []); const a = map.get(f.id); if (!a.includes(t)) a.push(t); };
  if (G.selB && G.selB.team === ME && RECRUIT[G.selB.type]) for (const t of RECRUIT[G.selB.type]) add(rallyFlagFor(me, G.selB.id, t), t);
  else if (G.selFlag) for (const b of recruitBuildings(ME)) for (const t of RECRUIT[b.type]) { const f = rallyFlagFor(me, b.id, t); if (f && f.id === G.selFlag.id) add(f, t); }
  const order = RALLY_TYPES(); for (const a of map.values()) a.sort((x, y) => order.indexOf(x) - order.indexOf(y));
  return map;
}
function drawFlagAt(x, y, z, sel, bad) {
  const p = toScreen(x, y, z), k = cam.z, wv = Math.sin(G.t * 5 + x) * 2 * k;
  if (sel) selRing(p.x, p.y, 12 * k, 6 * k, '#f6df8e', 'rgba(30,16,4,.7)');
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(p.x + 3 * k, p.y, 6 * k, 2.4 * k, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#4a2f14'; ctx.lineWidth = 2.2 * k; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - 36 * k); ctx.stroke();
  ctx.fillStyle = bad ? '#c0392b' : myTeamCol(ME); ctx.strokeStyle = 'rgba(30,16,4,.6)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(p.x + 1, p.y - 35 * k); ctx.quadraticCurveTo(p.x + 9 * k, p.y - 33 * k + wv, p.x + 17 * k, p.y - 30 * k + wv * 1.4); ctx.lineTo(p.x + 1, p.y - 23 * k); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#e8c766'; ctx.beginPath(); ctx.arc(p.x, p.y - 37 * k, 2.2 * k, 0, 7); ctx.fill();
}
function drawGhosts(x, y, z, types) {   // one see-through figure per assigned kind, beside the flag; no hit area, no collision
  const S2 = cam.z * US, ci = colIdx(ME);
  types.forEach((t, i) => {
    const col = i % 4, row = Math.floor(i / 4), wx = x + .55 + col * .5 - row * .25, wy = y + .25 + row * .55 - col * .12, p = toScreen(wx, wy, z);
    const S = SHEET[t], im = S && ((S.walk_se && (S.walk_se[ci] || S.walk_se[AI_TEAM])) || (S.attack_se && S.attack_se[ci]));
    const hgt = U[t].h * S2 * (1 + Math.sin(G.t * 2 + i) * .012);
    ctx.save(); ctx.globalAlpha = RALLY_A;
    if (im) { const fw = im.width / 8, fh = im.height, w = hgt * fw / fh; ctx.drawImage(im, 0, 0, fw, fh, p.x - w / 2, p.y + 2 * S2 - hgt, w, hgt); }
    else if (IMG[t]) drawImg(t, p.x, p.y, U[t].w * cam.z * .5, RALLY_A);
    ctx.restore();
  });
}
function drawRally() {
  const me = T(); if (!me || !me.alive) return;
  const gh = ghostTypes(), moving = input.mode === 'flagmove' && G.selFlag, hw = (input.mode === 'flag' || moving) && input.wx >= 0 ? (raisedTile(input.mx, input.my, ME) || toWorld(input.mx, input.my)) : null;
  for (const f of me.flags || []) {
    if (moving && G.selFlag.id === f.id && hw) continue;
    const z = flagZ(f); drawFlagAt(f.x, f.y, z, G.selFlag && G.selFlag.id === f.id); const ts = gh.get(f.id); if (ts) drawGhosts(f.x, f.y, z, ts);
  }
  if (hw) {   // the flag and its figures follow the cursor while placing or moving
    const tg = flagTarget(hw.x, hw.y, ME), x = tg ? tg.x : hw.x, y = tg ? tg.y : hw.y, f0 = tg ? { ...tg } : { x, y, L: 0 }, z = flagZ(f0);
    const types = moving ? (gh.get(G.selFlag.id) || []) : G.flagPlace ? scopeTypes(ME, G.flagPlace.bid, G.flagPlace.type) : [];
    drawFlagAt(x, y, z, false, !tg); drawGhosts(x, y, z, types);
  }
}
function worldRing(cx, cy, r) {   // a circle on the ground, as the isometric view shows it
  ctx.beginPath(); for (let i = 0; i <= 56; i++) { const a = i / 56 * Math.PI * 2, p = toScreen(cx + Math.cos(a) * r, cy + Math.sin(a) * r); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); } ctx.closePath();
}
const aimRadius = u => { const d = U[u.type]; return d.tw ? 2.3 : d.siege || d.firepot ? 2 : 1; };   // where the shots of this unit land around the chosen spot
function drawRangeUI() {   // reach of the selected shooters: always for siege engines, for everyone while aiming (A)
  const aim = input.mode === 'ground';
  const sh = G.selUnits.filter(u => u.team === ME && !u.dead && canShootGround(u) && (aim || U[u.type].siege || U[u.type].tw));
  if (!sh.length) return;
  const z = Math.max(.85, cam.z), ho = !aim && G.hoverObj && G.hoverObj !== true && hostile(G.hoverObj.team, ME) ? G.hoverObj : null;
  const w = aim && input.onCv !== false ? toWorld(input.mx, input.my) : ho ? (ho.kind === 'b' ? bCenter(ho) : { x: ho.x, y: ho.y }) : null;
  const dTo = u => !w ? 0 : ho && ho.kind === 'b' ? distToB(u.x, u.y, ho) : dist(u.x, u.y, w.x, w.y);
  const fits = u => { const dd = dTo(u), mr = U[u.type].minRange || 0; return dd <= rangeOf(u) && dd >= mr; };
  ctx.save(); ctx.lineJoin = 'round';
  const duo = (col, lw) => { ctx.lineWidth = lw + 2.4 * z; ctx.strokeStyle = 'rgba(35,18,6,.55)'; ctx.stroke(); ctx.lineWidth = lw; ctx.strokeStyle = col; ctx.stroke(); };   // dark edge under every line: readable on bright sand
  const shown = sh.slice(0, 12), one = new Set();
  for (const u of shown) {
    const r = rangeOf(u), mr = U[u.type].minRange || 0, key = Math.round(u.x) + ',' + Math.round(u.y) + ',' + r; if (one.has(key)) continue; one.add(key);
    const out = w && !fits(u);
    worldRing(u.x, u.y, r); ctx.fillStyle = aim ? 'rgba(40,150,140,.13)' : 'rgba(40,150,140,.07)'; ctx.fill();
    ctx.setLineDash(out ? [9 * z, 6 * z] : []); if (aim || out) duo(out ? '#ff4630' : '#ffd27a', 2.4 * z); else { ctx.lineWidth = 1.8 * z; ctx.strokeStyle = 'rgba(255,214,130,.8)'; ctx.stroke(); }
    if (mr) { worldRing(u.x, u.y, mr); ctx.setLineDash([4 * z, 4 * z]); duo('rgba(255,90,60,.85)', 1.4 * z); }
    ctx.setLineDash([]);
    if (shown.length <= 3) { const tp = toScreen(u.x - r * .7071, u.y - r * .7071); label(clamp(tp.x, 90, innerWidth - 90), clamp(tp.y + 16 * z, 90, innerHeight - 220), r + ' Felder Reichweite' + (mr ? ' (ab ' + mr + ')' : ''), out ? '#ff9a80' : '#f0c46e'); }
  }
  if (w) {
    let best = sh[0], bd = 1e9; for (const u of sh) { const dd = dTo(u); if (dd < bd) { bd = dd; best = u; } }
    const n = sh.filter(fits).length, p0 = toScreen(best.x, best.y), p1 = toScreen(w.x, w.y), ok = n === sh.length;
    ctx.setLineDash([6 * z, 5 * z]); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); duo('rgba(255,250,235,.95)', 1.6 * z); ctx.setLineDash([]);
    label((p0.x + p1.x) / 2, (p0.y + p1.y) / 2 - 8 * z, Math.round(bd) + ' Felder', '#fff4dc');
    if (aim) {
      const tr = Math.max(...sh.map(aimRadius)), col = n ? '#6fe0c8' : '#ff4630';
      worldRing(w.x, w.y, tr); ctx.fillStyle = n ? 'rgba(60,200,175,.35)' : 'rgba(200,30,20,.3)'; ctx.fill(); ctx.setLineDash(n ? [] : [7 * z, 5 * z]); duo(col, 2.6 * z); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(p1.x - 14 * z, p1.y); ctx.lineTo(p1.x - 5 * z, p1.y); ctx.moveTo(p1.x + 5 * z, p1.y); ctx.lineTo(p1.x + 14 * z, p1.y); ctx.moveTo(p1.x, p1.y - 8 * z); ctx.lineTo(p1.x, p1.y - 3 * z); ctx.moveTo(p1.x, p1.y + 3 * z); ctx.lineTo(p1.x, p1.y + 8 * z); duo(col, 2 * z);
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p1.x, p1.y, 2 * z, 0, 7); ctx.fill();
      const fixed = sh.filter(u => !fits(u) && U[u.type].fixed).length, tooClose = sh.filter(u => dTo(u) < (U[u.type].minRange || 0)).length;
      const txt = ok ? 'Hier angreifen – Linksklick' : !n && tooClose === sh.length ? 'Zu nah – Mindestabstand ' + Math.max(...sh.map(u => U[u.type].minRange || 0)) + ' Felder' : fixed === sh.length ? 'Außer Reichweite – fest stehende Geräte können nicht vorrücken' : n ? n + ' von ' + sh.length + ' in Reichweite – die übrigen rücken bis an ihre Reichweite vor' : 'Außer Reichweite – rücken nur bis an ihre Reichweite vor';
      label(input.mx, input.my - 30, txt, ok ? '#7fe8d2' : '#ff9a80'); label(input.mx, input.my + 40, 'Linksklick bestätigen · Esc abbrechen', '#e8dcc0');
    }
  }
  ctx.restore();
}
function groundMark(x, y, a) {   // a red target cross on the ground
  const z = cam.z; ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = '#ff5a3c'; ctx.lineWidth = 2.2 * z; ctx.beginPath(); ctx.ellipse(x, y, 16 * z, 8 * z, 0, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 20 * z, y); ctx.lineTo(x + 20 * z, y); ctx.moveTo(x, y - 10 * z); ctx.lineTo(x, y + 10 * z); ctx.stroke(); ctx.restore();
}
function demBox(a, h) { const x0 = Math.min(a.x, h.x), x1 = Math.max(a.x, h.x), y0 = Math.min(a.y, h.y), y1 = Math.max(a.y, h.y); return G.buildings.filter(b => b.team === ME && b.type !== 'keep' && b.x <= x1 && b.x + b.s - 1 >= x0 && b.y <= y1 && b.y + b.s - 1 >= y0); }
function tileRect(x, y, w, h, col) { const P = [toScreen(x, y), toScreen(x + w, y), toScreen(x + w, y + h), toScreen(x, y + h)]; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); for (const q of P.slice(1)) ctx.lineTo(q.x, q.y); ctx.closePath(); ctx.stroke(); }
function hoverTile() {
  const w = toWorld(input.mx, input.my); input.hover = { x: Math.floor(w.x), y: Math.floor(w.y) };
  if (!G || !G.T || !T()) return;
  const haveSel = G.selUnits.length > 0;
  const u = (haveSel ? unitAt(input.mx, input.my, v => hostile(v.team, ME), 30) : null) || unitAt(input.mx, input.my, v => v.type !== 'peasant' || v.team === ME);
  const h = input.hover, o = inb(h.x, h.y) ? G.occ[h.y * N + h.x] : null;
  G.hoverObj = u || pickBuildingBySprite(input.mx, input.my) || (o && o.kind === 'b' && !(B[o.type].hidden && hostile(o.team, ME)) ? o : null);
  const bad = G.build && input.hover && canPlace(G.build, buildOrigin(G.build).x, buildOrigin(G.build).y, ME);
  cv.style.cursor = CUR(input.pan ? 'grab' : input.mode === 'amove' ? 'target' : input.mode === 'tdig' ? 'dig' : input.mode === 'demolish' ? 'demolish' : input.mode && input.mode.startsWith('tac:') ? 'target' : G.build ? (bad ? 'no' : 'build') :
    (haveSel && undug(G.hoverObj, ME) && G.selUnits.some(u => u.team === ME && digRate(u.type) > 0)) ? 'dig' : (G.hoverObj && hostile(G.hoverObj.team, ME) && haveSel) ? 'sword' : (haveSel && G.hoverObj && G.hoverObj.kind === 'b' && G.hoverObj.team === ME && WALK_Z[G.hoverObj.type] != null && G.hoverObj.built >= 1 && G.selUnits.some(u => u.team === ME && !U[u.type].mounted && !U[u.type].crew)) ? 'wall' : G.hoverObj ? 'ptr' : haveSel ? 'move' : 'ptr');
  if (CUR_HI.dig && cv.style.cursor.includes('cur_dig.png')) cv.style.cursor = CUR_HI.dig;
}
// painted cursors (hotspot in px of the 32 px image); falls back to system cursors until the images exist
const CUR_DEF = { dig: [4, 4, 'crosshair'], wall: [16, 2, 'n-resize'], ptr: [1, 1, 'default'], move: [1, 1, 'default'], sword: [1, 1, 'crosshair'], target: [16, 16, 'crosshair'], build: [7, 7, 'cell'], demolish: [7, 5, 'not-allowed'], no: [16, 16, 'not-allowed'], grab: [16, 16, 'grabbing'] };
const CUR = k => { const d = CUR_DEF[k] || CUR_DEF.ptr; return `url(assets/ui/cur_${k}.png) ${d[0]} ${d[1]}, ${d[2]}`; };
const CUR_HI = { dig: 'image-set(url(assets/ui/cur_dig.png) 1x, url(assets/ui/cur_dig2x.png) 2x) 4 4, crosshair' };   // sharp on Retina where supported (else the plain one stays)
function sendOrder(sx, sy, amove) {
  const sel = G.selUnits.filter(u => !u.dead && u.team === ME);
  if (!sel.length) return false;
  const w = toWorld(sx, sy);
  const ev = unitAt(sx, sy, u => hostile(u.team, ME), 30);
  const ob = pickBuildingBySprite(sx, sy) || (inb(Math.floor(w.x), Math.floor(w.y)) ? G.occ[Math.floor(w.y) * N + Math.floor(w.x)] : null);
  if (!amove && !ev) { const mo = inb(Math.floor(w.x), Math.floor(w.y)) ? G.occ[Math.floor(w.y) * N + Math.floor(w.x)] : null, dg = undug(ob, ME) ? ob : undug(mo, ME) ? mo : null;
    if (dg && sel.some(u => digRate(u.type) > 0)) { issue({ k: 'dig', ids: sel.map(u => u.id), id: dg.id }); G.fx.push({ type: 'mark', x: dg.x + .5, y: dg.y + .5, t: 0, life: .6, col: '#c8a060' }); say('sol_yes1', 2); click(560); return true; } }
  const cmd = { k: 'order', ids: sel.map(u => u.id), x: w.x, y: w.y, amove: !!amove };
  if (G.form && G.form !== 'clump') cmd.form = G.form;
  if (ev && !amove) { cmd.tu = ev.id; G.fx.push({ type: 'mark', x: ev.x, y: ev.y, z: ev.z, t: 0, life: .6, col: '#ff5040' }); say(['sol_atk1', 'sol_atk2', 'sol_atk3'][Math.floor(Math.random() * 3)], 2); }
  else if (ob && ob.kind === 'b' && (hostile(ob.team, ME) || WALK_Z[ob.type] != null)) {
    cmd.tb = ob.id;
    if (hostile(ob.team, ME)) { G.fx.push({ type: 'mark', x: w.x, y: w.y, t: 0, life: .6, col: '#ff5040' }); say('sol_atk2', 2); }
    else { markDest(sx, sy, cmd.ids, false); say('sol_yes1', 2); }
  } else { markDest(sx, sy, cmd.ids.filter(id => { const u = G.units.find(v => v.id === id); return u && !U[u.type].fixed; }), amove); say(['sol_move1', 'sol_move2', 'sol_yes2', 'sol_yes3', 'sol_move3'][Math.floor(Math.random() * 5)], 2); }
  issue(cmd); click(560);
  return true;
}
addEventListener('mousemove', e => { input.wx = e.clientX; input.wy = e.clientY; input.onCv = e.target === cv; });
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('mousemove', e => {
  if (input.pan) {
    const dx = e.clientX - input.pan.x, dy = e.clientY - input.pan.y;
    if (Math.hypot(e.clientX - input.pan.sx, e.clientY - input.pan.sy) > 6) input.pan.moved = true;
    if (input.pan.moved) { cam.x -= dx / cam.z; cam.y -= dy / cam.z; }
    input.pan.x = e.clientX; input.pan.y = e.clientY;
  }
  input.mx = e.clientX; input.my = e.clientY; hoverTile();
  if (input.down && !G.build && (Math.abs(input.mx - input.sx) > 6 || Math.abs(input.my - input.sy) > 6)) input.drag = true;
  if (G.edit) KFEditor.isoMove();
  if (input.paint && G.build && !LINE_TYPES.includes(G.build)) { const bo = buildOrigin(G.build); if (bo.x !== input.paint.x || bo.y !== input.paint.y) { if (!canPlace(G.build, bo.x, bo.y, ME) && affordable(B[G.build].cost, T().res)) { issue({ k: 'build', type: G.build, x: bo.x, y: bo.y }); input.paint = bo; } } }
});
cv.addEventListener('mousedown', e => {
  if (!G || !T()) return;
  audioStart();
  input.mx = e.clientX; input.my = e.clientY; hoverTile();
  if (e.button === 1 || e.button === 2 || false) { input.pan = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, btn: e.button }; e.preventDefault(); return; }
  if (e.button !== 0) return;
  if (G.edit) { KFEditor.isoDown(e); return; }
  if (e.altKey) { const w = toWorld(e.clientX, e.clientY); issue({ k: 'ping', x: w.x, y: w.y }); return; }   // Alt+click: mark a spot for your allies
  if (input.mode === 'flag' || input.mode === 'flagmove') {
    const w = raisedTile(e.clientX, e.clientY, ME) || toWorld(e.clientX, e.clientY), onFlag = input.mode === 'flag' ? flagAt(e.clientX, e.clientY) : null;
    if (!onFlag && !flagTarget(w.x, w.y, ME)) { msg('Dort kann keine Fahne stehen.', 1); uiSnd('ui_error'); return; }
    if (input.mode === 'flag') { const p = G.flagPlace || {}; issue({ k: 'flag', x: w.x, y: w.y, ...(onFlag ? { fid: onFlag.id } : {}), ...(p.bid != null ? { bid: p.bid } : {}), ...(p.type ? { type: p.type } : {}), keep: !!p.keep }); }
    else issue({ k: 'flagMove', fid: G.selFlag.id, x: w.x, y: w.y });
    input.mode = null; G.flagPlace = null; click(420); setTimeout(refreshInfo, 150); return;
  }
  if (input.mode === 'tdig') { const w = toWorld(e.clientX, e.clientY), x = Math.floor(w.x), y = Math.floor(w.y), ids = G.selUnits.filter(u => u.team === ME && U[u.type].tunnel).map(u => u.id);
    if (!ids.length) { input.mode = null; refreshInfo(); return; }
    if (!digSpotOk(ME, x, y)) { msg('Hier kann nicht gegraben werden', true); return; }   // stay in the mode
    issue({ k: 'tdig', ids, x, y }); click(500); input.mode = null; refreshInfo(); return; }
  if (input.mode === 'ground') { const w = toWorld(e.clientX, e.clientY), ids = G.selUnits.filter(u => u.team === ME && canShootGround(u)).map(u => u.id); if (ids.length) { issue({ k: 'ground', ids, x: w.x, y: w.y }); G.fx.push({ type: 'mark', x: w.x, y: w.y, t: 0, life: .7, col: '#ff6a4a' }); say('sol_yes1', 2); click(560); } input.mode = null; refreshInfo(); return; }
  if (input.mode === 'amove') { sendOrder(e.clientX, e.clientY, true); input.mode = null; return; }
  if (input.mode && input.mode.startsWith('tac:')) { tacClick(e.clientX, e.clientY); return; }
  if (input.mode === 'demolish') { const eu = G.hoverObj && G.hoverObj.kind === 'u' && G.hoverObj.team === ME && U[G.hoverObj.type].tw ? G.hoverObj : null; if (eu) { issue({ k: 'towerengdel', id: eu.id }); click(400); return; } input.demStart = { ...input.hover }; return; }   // click: one building; drag: everything in the box
  if (G.build) {
    if (LINE_TYPES.includes(G.build)) { input.wallStart = { ...input.hover }; return; }
    const bo = buildOrigin(G.build), why = canPlace(G.build, bo.x, bo.y, ME, G.buildRot & 1);
    if (why) { msg(why, 1); uiSnd('ui_error'); say('adv_noplace', 8); return; }
    if (!affordable(B[G.build].cost, T().res)) { uiSnd('ui_error'); msg('Nicht genug Ressourcen: ' + costStr(B[G.build].cost), 1); say(needVoice(B[G.build].cost, T().res), 8); return; }
    if (G.build === 'siegetent') { issue({ k: 'tent', eng: G.buildEng, x: bo.x, y: bo.y, ids: G.selUnits.map(u => u.id) }); click(300); G.build = null; buildCats(); refreshInfo(); return; }
    issue({ k: 'build', type: G.build, x: bo.x, y: bo.y, ...((GATES.includes(G.build) || B[G.build].ext) && G.buildRot != null ? { rot: G.buildRot & 1 } : {}) }); uiSnd('ui_place') || click(300);
    if (['hovel', 'orchard', 'pit', 'garden', 'wheatfarm', 'hopfarm'].includes(G.build)) input.paint = bo;
    return;
  }
  input.down = true; input.sx = e.clientX; input.sy = e.clientY; input.drag = false;
});
addEventListener('mouseup', e => {
  if (!G || !T()) return;
  if (input.pan && e.button === input.pan.btn) {
    const p = input.pan; input.pan = null; hoverTile();
    if (p.btn === 2 && !p.moved) rightClick(e);
    return;
  }
  if (e.button !== 0) return;
  input.paint = null;
  if (G.edit) { KFEditor.isoUp(); return; }
  if (input.demStart) {
    const ds = input.demStart; input.demStart = null;
    if (ds.x === input.hover.x && ds.y === input.hover.y) { const o = G.hoverObj; if (o && o.kind === 'b' && o.team === ME && o.type !== 'keep') demolishUI(o); return; }
    const ids = demBox(ds, input.hover).map(b => b.id); if (ids.length) { issue({ k: 'demolishMany', ids }); click(200); uiSnd('ui_place'); } return;
  }
  if (LINE_TYPES.includes(G.build) && input.wallStart) {
    const pts = thickLine(wallLine(input.wallStart.x, input.wallStart.y, input.hover.x, input.hover.y, input.keys.shift), G.build);
    issue({ k: 'line', type: G.build, pts }); click(260);
    input.wallStart = null; return;
  }
  if (!input.down) return;
  input.down = false;
  if (input.drag) {
    const x0 = Math.min(input.sx, input.mx), x1 = Math.max(input.sx, input.mx), y0 = Math.min(input.sy, input.my), y1 = Math.max(input.sy, input.my);
    const inBox = G.units.filter(u => {
      if (u.team !== ME || u.type === 'peasant') return false;
      const p = toScreen(u.x, u.y, u.z * FL()), py = p.y - U[u.type].h * .4 * cam.z * US;
      return p.x >= x0 && p.x <= x1 && py >= y0 && py <= y1;
    });
    G.selUnits = e.shiftKey ? [...new Set([...G.selUnits, ...inBox])] : inBox;
    G.selB = null; G.selFlag = null; input.drag = false; if (inBox.length) { click(560); say(Math.random() < .5 ? 'sol_sel1' : 'sol_sel2', 3); } refreshInfo(); return;
  }
  const pea = !G.selUnits.length ? unitAt(input.mx, input.my, u => u.type === 'peasant' && u.team === ME, 14) : null;
  if (pea && !unitAt(input.mx, input.my, u => u.type !== 'peasant' && u.team === ME, 14)) { G.selPeasant = pea; G.selB = null; say('pea_' + (1 + Math.floor(Math.random() * 4)), 1.5); click(520); refreshInfo(); return; }
  G.selPeasant = null;
  { const fl = !G.selUnits.length ? flagAt(input.mx, input.my) : null; if (fl) { G.selFlag = fl; G.selB = null; click(480); refreshInfo(); return; } }
  G.selFlag = null;
  const own = unitAt(input.mx, input.my, u => u.type !== 'peasant' && u.team === ME);
  const hasSel = G.selUnits.some(u => u.team === ME);
  if (hasSel && G.selUnits.some(u => u.type === 'engineer')) {
    const ids = G.selUnits.filter(u => u.type === 'engineer').map(u => u.id);
    const eng = unitAt(input.mx, input.my, u => u.team === ME && U[u.type].crew, 30), tb = pickBuildingBySprite(input.mx, input.my);
    if (eng && (eng.crew ?? U[eng.type].crew) < U[eng.type].crew) { issue({ k: 'man', ids, id: eng.id }); G.fx.push({ type: 'mark', x: eng.x, y: eng.y, t: 0, life: .6, col: '#9fe07d' }); click(560); msg('Ingenieure steigen in ' + U[eng.type].name + ' ein.'); return; }
    if (tb && tb.type === 'siegetent' && tb.team === ME) { issue({ k: 'totent', ids, id: tb.id }); G.fx.push({ type: 'mark', x: tb.x + 1, y: tb.y + 1, t: 0, life: .6, col: '#9fe07d' }); click(560); msg('Ingenieure helfen am Belagerungszelt.'); return; }
  }
  if (hasSel && !e.shiftKey && !(own && !G.selUnits.includes(own))) {
    // classic control: left click with a selection = command
    const ob = pickBuildingBySprite(input.mx, input.my);
    const friendlyNonWalk = ob && ob.team === ME && WALK_Z[ob.type] == null;
    if (!friendlyNonWalk || unitAt(input.mx, input.my, u => hostile(u.team, ME), 30)) { sendOrder(input.mx, input.my, false); return; }
  }
  if (own) {
    if (e.detail >= 2) G.selUnits = G.units.filter(u => u.team === ME && u.type === own.type && onScreen(u));
    else if (e.shiftKey) G.selUnits = G.selUnits.includes(own) ? G.selUnits.filter(u => u !== own) : [...G.selUnits, own];
    else G.selUnits = [own];
    G.selB = null; click(560); say(Math.random() < .5 ? 'sol_sel1' : 'sol_sel2', 3); refreshInfo(); return;
  }
  const h = input.hover;
  const o = inb(h.x, h.y) ? G.occ[h.y * N + h.x] : null;
  G.selUnits = [];
  G.selB = pickBuildingBySprite(input.mx, input.my) || (o && o.kind === 'b' ? o : null);
  if (G.selB) { click(480); if (G.selB.team === ME && performance.now() - (G.bSndT || 0) > 900) { G.bSndT = performance.now(); sfx('b_' + G.selB.type, null, null, .8); } }
  if (G.selB && G.selB.type === 'keep' && G.selB.team === ME) openHall();
  refreshInfo();
});
function rightClick(e) {
  if (G.build || input.mode || input.wallStart) { G.build = null; G.buildRot = null; input.mode = null; input.wallStart = null; G.flagPlace = null; buildCats(); refreshInfo(); return; }
  if (G.selUnits.length || G.selB || G.selPeasant || G.selFlag) { G.selUnits = []; G.selB = null; G.selPeasant = null; G.selFlag = null; refreshInfo(); click(300); }
}
function onScreen(u) { const p = toScreen(u.x, u.y, u.z); return p.x > 0 && p.x < W && p.y > TOP_H && p.y < H - PANEL_H; }
cv.addEventListener('wheel', e => {
  e.preventDefault();
  if (!G) return;
  const trackpad = !e.ctrlKey && e.deltaMode === 0 && (Math.abs(e.deltaX) > 0.5 || Math.abs(e.deltaY) < 50);
  if (e.ctrlKey) zoomAt(Math.exp(-e.deltaY * .012), e.clientX, e.clientY);
  else if (OPT.wheelPan || trackpad) { cam.x += e.deltaX * (OPT.scroll || 1) / cam.z; cam.y += e.deltaY * (OPT.scroll || 1) / cam.z; }
  else zoomAt(e.deltaY < 0 ? 1 + .12 * (OPT.zoom || 1) : 1 / (1 + .12 * (OPT.zoom || 1)), e.clientX, e.clientY);
  hoverTile();
}, { passive: false });
cv.addEventListener('gesturestart', e => { e.preventDefault(); input.gs = cam.z; });
cv.addEventListener('gesturechange', e => { e.preventDefault(); zoomAt((input.gs * e.scale) / cam.z, e.clientX, e.clientY); });
mini.addEventListener('mousedown', e => {
  if (e.altKey && G && T()) { const r = mini.getBoundingClientRect(), S = 178, k = S / N / 1.414, a = k * .707, mx = (e.clientX - r.left) * (S / r.width) - S / 2, my = (e.clientY - r.top) * (S / r.height); issue({ k: 'ping', x: (mx / a + my / a) / 2, y: (my / a - mx / a) / 2 }); return; }
  const f = ev => {
    const r = mini.getBoundingClientRect(), S = 178, k = S / N / 1.414, a = k * .707;
    const mx = (ev.clientX - r.left) * (S / r.width) - S / 2, my = (ev.clientY - r.top) * (S / r.height);
    centerOn((mx / a + my / a) / 2, (my / a - mx / a) / 2);
  };
  f(e);
  const mv = ev => f(ev), up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
});
if ($('#zFoe')) $('#zFoe').onclick = () => markEnemies();
$('#zIn').onclick = () => zoomAt(1.2); $('#zOut').onclick = () => zoomAt(1 / 1.2);
let lastGroupKey = { k: null, t: 0 };
addEventListener('keydown', e => {
  if (!G || !T() || e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'u' && G.selUnits.some(u => u.team === ME) && !e.metaKey && !e.ctrlKey) { window.towallUI(); return; }
  if (k === 'r' && G.build && B[G.build].ext && !e.metaKey && !e.ctrlKey) { G.buildRot = 1 - (G.buildRot & 1); click(400); msg('Turnierplatz gedreht (R).'); refreshInfo(); return; }
  if (k === 'r' && G.build && GATES.includes(G.build) && !e.metaKey && !e.ctrlKey) { const bo = buildOrigin(G.build); G.buildRot = 1 - (G.buildRot ?? gateRot(bo.x, bo.y, B[G.build].s, ME)); click(400); msg('Tor gedreht (R).'); refreshInfo(); return; }
  input.keys[k] = true;
  if (G.edit) { if (k === 'r') KFEditor.isoKey('r'); if (e.key === 'Escape') KFEditor.isoKey('Escape'); else if ((e.ctrlKey || e.metaKey) && k === 'z') { KFEditor.isoKey('undo'); e.preventDefault(); } return; }
  if (e.key === 'Escape') { if (!$('#pause').classList.contains('hidden')) return closePause(); if (!$('#hall').classList.contains('hidden')) return closeHall(); if (!$('#team').classList.contains('hidden')) return closeTeam(); if (input.mode === 'ground' || input.mode === 'amove' || input.mode === 'tdig') { input.mode = null; refreshInfo(); return; }   // stop aiming, keep the selection
    if (input.mode === 'flag' || input.mode === 'flagmove' || (input.mode && input.mode.startsWith('tac:'))) { input.mode = null; G.flagPlace = null; G.flagAsk = 0; refreshInfo(); renderTactics(); return; }   // cancel placing, keep the selection
    if (!G.build && !input.mode && !input.wallStart && !G.selUnits.length && !G.selB && !G.selFlag) return openPause(); G.build = null; input.mode = null; input.wallStart = null; G.selB = null; G.selFlag = null; G.selUnits = []; buildCats(); refreshInfo(); }
  else if (e.key === ' ') { e.preventDefault(); if (!e.repeat) { G.flat = !G.flat; click(G.flat ? 380 : 300); } }
  else if (k === 'p') { setSpeed(G.speed ? 0 : (G.lastSpeed || 1)); }
  else if (e.key === 'Tab') { e.preventDefault(); togglePanel(); }
  else if (k === 'b') selectBuildingOf('barracks'); else if (k === 'n') selectBuildingOf('mercpost'); else if (k === 'm') selectBuildingOf('market'); else if (k === 'g') selectBuildingOf('granary');
  else if (e.key === '+' || e.key === '=') zoomAt(1.2);
  else if (e.key === '-') zoomAt(1 / 1.2);
  else if (/^[1-7]$/.test(e.key) && !e.ctrlKey && !e.metaKey && G.selB && G.selB.team === ME && RECRUIT[G.selB.type] && !G.selUnits.length) {   // recruit menu open: 1–7 = flag for that card
    const t = RECRUIT[G.selB.type][+e.key - 1]; if (t) { G.flagScope = 'b'; window.flagUI(t); }
  }
  else if (/^[1-9]$/.test(e.key)) {
    if (e.ctrlKey || e.metaKey) { G.groups[e.key] = G.selUnits.map(u => u.id); msg('Gruppe ' + e.key + ' gespeichert (' + G.selUnits.length + ').'); e.preventDefault(); }
    else {
      const g = (G.groups[e.key] || []).map(id => G.units.find(v => v.id === id)).filter(Boolean);
      if (g.length) {
        G.selUnits = g; G.selB = null; refreshInfo();
        if (lastGroupKey.k === e.key && performance.now() - lastGroupKey.t < 400) centerOn(g[0].x, g[0].y);
        lastGroupKey = { k: e.key, t: performance.now() };
      }
    }
  }
  else if (k === 't' && G.selUnits.length) input.mode = 'amove';
  else if (k === 'a' && G.selUnits.some(u => u.team === ME && canShootGround(u)) && !e.metaKey && !e.ctrlKey) { input.mode = 'ground'; refreshInfo(); }
  else if (k === 'x' && G.selUnits.length) stopUI();
  else if (k === 'c' && G.selUnits.length) centerOn(G.selUnits[0].x, G.selUnits[0].y);
  else if (k === 'f' && !e.metaKey && !e.ctrlKey) markEnemies();
  else if (k === 'k') openHall();
  else if (k === 'g' && input.hover) { const w = toWorld(input.mx, input.my); issue({ k: 'ping', x: w.x, y: w.y }); }
  else if (k === 'j') { if ($('#team').classList.contains('hidden')) openTeam(); else closeTeam(); }
  else if (k === 'h') { const l = T().lord || T().keep; if (l) centerOn(l.x, l.y); }
  else if (e.key === 'Delete' || e.key === 'Backspace') demolishUI();
});
addEventListener('keyup', e => {
  const k = e.key.toLowerCase(); input.keys[k] = false;
  if (false) { if (performance.now() - input.spaceT < 250 && NET.mode !== 'client' && G) setSpeed(G.speed ? 0 : (G.lastSpeed || 1)); input.spaceT = 0; }
});
addEventListener('blur', () => { input.keys = {}; });
function togglePanel() {
  const hide = !$('#panel').classList.contains('hidden');
  $('#panel').classList.toggle('hidden', hide); PANEL_H = hide ? 0 : 208;
}
function selectBuildingOf(type) {
  const b = G.buildings.find(o => o.team === ME && o.type === type); if (!b) return;
  G.selB = b; G.selUnits = []; centerOn(b.x + b.s / 2, b.y + b.s / 2); refreshInfo(); click(480);
}
let pausedSpeed = null;
function openPause() {
  renderSaves();
  const ni = $('#netInfo'); if (ni) ni.innerHTML = NET.mode !== 'single' && NET.code ? `<div class="m" style="text-align:left">Spiel-Code: <b class="code">${NET.code}</b><br>Fliegt jemand raus: Seite neu laden (die Adresse enthält den Code) – oder „Beitreten“ mit diesem Code und demselben Namen. Auch der Host kann neu laden; der Stand wird alle 15 Sekunden gesichert.</div><button class="btn" onclick="copyNetLink()">Link kopieren</button>` : '';
  $('#pause').classList.remove('hidden');
  if (NET.mode !== 'client' && G.speed) { pausedSpeed = G.speed; setSpeed(0); }
}
function closePause() { $('#pause').classList.add('hidden'); if (pausedSpeed) { setSpeed(pausedSpeed); pausedSpeed = null; } }
window.closePause = closePause;
window.surrender = () => { closePause(); if (NET.mode === 'client') issue({ k: 'surrender' }); else exec(ME, { k: 'surrender' }); };
function setSpeed(s) { if (NET.mode === 'client' || !G) return; if (G.speed) G.lastSpeed = G.speed; G.speed = s; $$('#tools [data-speed]').forEach(b => b.classList.toggle('on', +b.dataset.speed === G.speed)); }
$('#helpClose').onclick = () => $('#help').classList.add('hidden');
$('#hallClose').onclick = closeHall;
$('#hall').addEventListener('mousedown', e => { if (e.target.id === 'hall') closeHall(); });
$('#team').addEventListener('mousedown', e => { if (e.target.id === 'team') closeTeam(); });
$('#teamClose').onclick = closeTeam;
$('#setClose').onclick = () => $('#settings').classList.add('hidden');
for (const [id, key] of [['volMusic', 'music'], ['volAmb', 'amb'], ['volVoice', 'voice'], ['volSfx', 'sfx']]) $('#' + id).oninput = e => { AUD.vol[key] = e.target.value / 100; applyVolumes(); };
$('#optEdge').onchange = e => { OPT.edge = e.target.checked; saveOpt(); };
// ---- graphics menu
function gfxUI() {
  const set = (id, v, chk) => { const el = $(id); if (!el) return; if (chk) el.checked = !!v; else el.value = String(v); };
  set('#gfxPreset', GFX.preset); set('#gfxRes', GFX.res); set('#gfxAuto', GFX.auto, 1); set('#gfxFps', GFX.fps); set('#gfxSmooth', GFX.smooth);
  set('#gfxEngine', GFX.engine); set('#gfxFx', GFX.fx); set('#gfxGround', GFX.ground); set('#gfxShadows', GFX.shadows, 1); set('#gfxAmb', GFX.amb, 1); set('#gfxVig', GFX.vig, 1);
}
function gfxInfo() { const el = $('#gfxInfo'); if (el) el.textContent = 'Zeichenfläche ' + cv.width + ' × ' + cv.height + ' Bildpunkte' + (GFX.auto ? ' · Automatik ' + Math.round(DYNR.s * 100) + ' %' : '') + (GFX.engine === 'webgl' ? (GLR.ok ? ' · WebGL aktiv: ' + GLR.stats.calls + ' Pakete, ' + Math.round(GLR.stats.tris) + ' Dreiecke pro Bild' : GLR.failed ? ' · WebGL nicht verfügbar – normale Zeichnung' : '') : ''); }
function gfxChanged(e) {
  const ground0 = GFX.ground;
  if (e && e.target && e.target.id === 'gfxPreset') gfxPreset(e.target.value);
  else {
    const num = id => +$(id).value, chk = id => !!$(id).checked;
    if ($('#gfxEngine')) GFX.engine = $('#gfxEngine').value === 'webgl' ? 'webgl' : 'canvas';
    Object.assign(GFX, { res: num('#gfxRes'), auto: chk('#gfxAuto'), fps: num('#gfxFps'), smooth: $('#gfxSmooth').value, fx: num('#gfxFx'), ground: num('#gfxGround'), shadows: chk('#gfxShadows'), amb: chk('#gfxAmb'), vig: chk('#gfxVig') });
    GFX.preset = Object.keys(GFX_PRESETS).find(p => GFX_KEYS.every(k => GFX_PRESETS[p][k] === GFX[k])) || 'custom';   // a hand change is "custom" unless it matches a preset exactly
  }
  Object.assign(DYNR, { s: 1, lock: 0, bad: {}, n: 0, t: 0 }); frame.due = 0;
  saveOpt(); resize(); STKC.clear(); WALLC.clear(); STAIRC.clear(); MOATC.clear(); VSC.clear(); if (GFX.ground !== ground0) try { staleTerrain(); } catch (er) { }
  gfxUI(); gfxInfo();
}
for (const id of ['#gfxEngine', '#gfxPreset', '#gfxRes', '#gfxAuto', '#gfxFps', '#gfxSmooth', '#gfxFx', '#gfxGround', '#gfxShadows', '#gfxAmb', '#gfxVig']) if ($(id)) $(id).onchange = gfxChanged;
gfxUI();
if ($('#optTele')) { $('#optTele').checked = OPT.tele !== false; $('#optTele').onchange = e => { OPT.tele = e.target.checked; saveOpt(); }; }
if ($('#optPerf')) { $('#optPerf').checked = !!OPT.perf; $('#optPerf').onchange = e => { OPT.perf = e.target.checked; saveOpt(); perfUI(); }; }
function perfText(o, short) {
  const L = [], q = (v, good, bad) => v <= good ? 'gut' : v <= bad ? 'mäßig' : 'schlecht';
  if (short) {
    let t = `${o.fps} B/s`; if (o.client) t += ` · Ping ${o.client.ping} ms · Pakete ${o.client.pics}/s · Lücke max ${o.client.gapMax} ms`; if (o.players) t += ' · ' + o.players.map(p => `${p.name} ${p.ping} ms`).join(' · ');
    if (o.host) t += ` · Host ${o.host.fps} B/s`; return t;
  }
  L.push(`Version ${o.ver} · ${{ single: 'Einzelspieler', host: 'Host', client: 'Mitspieler' }[o.mode] || o.mode}`);
  L.push(`Bilder/s ${o.fps} (${q(1000 / Math.max(1, o.fps), 20, 40)}) · Ausreißer >50 ms: ${o.slowFrames} von 200`);
  L.push(`Zeit pro Bild: Spiel ${o.simMs} ms · Netz ${o.netMs} ms · Zeichnen ${o.drawMs} ms · Zeichenweg ${o.engine} · Schärfe ${o.dpr}×${o.dynres != null && o.dynres < 1 ? ' (automatisch auf ' + Math.round(o.dynres * 100) + ' %)' : ''} · Grafik ${o.gfx}`);
  L.push(`Einheiten ${o.units} · Gebäude ${o.buildings} · Hunde ${o.dogs}`);
  if (o.client) { const c = o.client; L.push(`Ping zum Host ${c.ping} ms (${q(c.ping, 80, 200)})`, `Datenpakete ${c.pics}/s (soll ${Math.round(1 / SNAP_IV)}) · Abstand Ø ${c.gapAvg} ms, 95 % ≤ ${c.gapP95} ms, max ${c.gapMax} ms`, `Verspätung 95 % ≤ ${c.late95} ms → Puffer ${c.delay} ms · ${c.kbs} KB/s, ${c.picKB} KB je Paket · Verarbeiten ${c.applyMs} ms`, `Schnellspur ${c.fast} · ${c.fastPs} Pakete/s · zuerst angekommen: ${c.fastWin} %`); }
  if (o.host) L.push(`Host: ${o.host.fps} Bilder/s · Spiel ${o.host.sim} ms · Netz ${o.host.net} ms · Ausreißer ${o.host.slow}`);
  if (o.players) { if (!o.players.length) L.push('Keine Mitspieler verbunden.'); for (const p of o.players) L.push(`${p.name}: Schnellspur ${p.fast} · gepackt ${p.packed} · Ping ${p.ping} ms · ${p.kbs} KB/s · Paket ${p.picKB} KB · übersprungen ${p.skipped} · Warteschlange ${p.queueKB} KB`); }
  const hints = [], jsMs = (o.simMs || 0) + (o.netMs || 0) + (o.drawMs || 0), frameMs = o.fps ? 1000 / o.fps : 0;
  if (o.fps && o.fps < 50 && jsMs < frameMs * .6) hints.push('Die Grafikkarte bremst (die Skripte brauchen nur ' + Math.round(jsMs) + ' von ' + Math.round(frameMs) + ' ms) – unter Grafik eine niedrigere Voreinstellung, weniger Auflösung oder den Bildfilter „Schnell“ wählen.');
  else if (o.fps && o.fps < 30) hints.push(o.drawMs > o.simMs ? 'Das Zeichnen bremst – unter Grafik eine niedrigere Voreinstellung wählen oder weiter herauszoomen.' : 'Die Spielberechnung bremst (viele Einheiten).');
  if (o.client && o.client.gapMax > 400) hints.push(o.client.fast === 'aktiv' ? 'Die sichere Leitung stockt zeitweise (verlorene Pakete im WLAN/Internet) – die Schnellspur überbrückt das bei den Bewegungen.' : 'Datenpakete kommen stoßweise – Netz des Hosts oder eigenes WLAN prüfen.');
  if (o.client && o.client.delay > 350) hints.push('Die Pakete schwanken stark, darum spielt das Bild etwas verzögert – Kabel statt WLAN hilft am meisten.');
  if (o.players && o.players.some(p => p.skipped > 20 || p.queueKB > 256)) hints.push('Die Leitung zu einem Mitspieler ist überlastet – der Host sollte möglichst per Kabel spielen.');
  if (hints.length) L.push('→ ' + hints.join(' '));
  return L.join('\n');
}
// ---- anonymous performance reports to our own Cloudflare program (no names; switch off in the settings)
const TELE_URL = TURN_URL + 'r';
const TELE = { sess: Math.random().toString(36).slice(2, 10), last: 0, lastBad: 0, dev: null, n: 0 };
function teleDev() {
  if (TELE.dev) return TELE.dev; let gpu = '';
  try { const c = document.createElement('canvas'), gl = c.getContext('webgl'), e = gl && gl.getExtension('WEBGL_debug_renderer_info'); gpu = e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl ? gl.getParameter(gl.RENDERER) : 'kein WebGL'; const lc = gl && gl.getExtension('WEBGL_lose_context'); if (lc) lc.loseContext(); } catch (e) { }
  return (TELE.dev = { ua: navigator.userAgent.slice(0, 180), cores: navigator.hardwareConcurrency || 0, mem: navigator.deviceMemory || 0, gpu: String(gpu).slice(0, 100), scr: screen.width + 'x' + screen.height, dprRaw: devicePixelRatio || 1 });
}
function teleSend(kind) {
  try {
    if (OPT.tele === false || typeof fetch !== 'function' || !G || !G.teams || G.edit) return;
    if (TELE.n++ > 400) return;   // a sane limit per page
    const o = perfSnap(); if (o.players) o.players = o.players.map((p, i) => Object.assign({}, p, { name: 'P' + (i + 1) }));
    const m = performance.memory, rep = Object.assign(o, { kind, sess: TELE.sess, match: NET.matchId || null, t: Math.round(G.t || 0), dev: teleDev(), heapMB: m ? Math.round(m.usedJSHeapSize / 1048576) : null, frameMax: PERF.fr.length ? Math.round(Math.max(...PERF.fr)) : 0, frameP99: Math.round(pct(PERF.fr, .99)), errs: ERRS.n, players: o.players, nPlayers: (NET.players || []).length || 1, hidden: document.hidden ? 1 : 0 });
    fetch(TELE_URL, { method: 'POST', body: JSON.stringify(rep), keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => { });
  } catch (e) { }
}
function teleTick() {   // in multiplayer a picture every minute, alone every three; and right away (at most every 45 s) when something runs badly
  if (!G || !G.teams || G.edit || G.over || document.hidden) return; const now = performance.now(), mp = NET.mode !== 'single';
  if (!TELE.last) TELE.last = now - (mp ? 45000 : 150000);
  if (now - TELE.last > (mp ? 60000 : 180000)) { TELE.last = now; teleSend('tick'); return; }
  if (PERF.fr.length < 100 || now - TELE.lastBad < 45000) return;
  const fps = 1000 / avg(PERF.fr), slow = PERF.fr.filter(v => v > 50).length, gap = PERF.cl.iv.length ? Math.max(...PERF.cl.iv) : 0;
  const bad = fps < 30 ? 'lowfps' : slow > 15 ? 'stutter' : (NET.mode === 'client' && gap > 600) ? 'netgap' : (NET.mode === 'host' && NET.conns.some(c => (c.pst && c.pst.skip > (c.pst.skip0 || 0) + 5))) ? 'hostskip' : null;
  for (const c of NET.conns || []) if (c.pst) c.pst.skip0 = c.pst.skip;
  if (bad) { TELE.lastBad = now; teleSend(bad); }
}
function cachePurge() {   // every 10 s: drop drawing helpers nobody has used for a while (memory on long matches)
  const now = performance.now(); if (now - (cachePurge.t || 0) < 10000) return; cachePurge.t = now;
  for (const C of [WALLC, STAIRC, MOATC]) for (const [id, e] of C) if (now - (e.used || 0) > 30000) C.delete(id);
  if (G && G.drunks) { const live = new Set(G.drunks.map(z => z.id)); for (const id in ZECHER) if (!live.has(+id)) delete ZECHER[id]; }
}
function perfUI() {
  cachePurge();
  if (NET.mode === 'client') perfTick();
  teleTick();
  const vis = $('#settings') && !$('#settings').classList.contains('hidden'), ing = G && G.teams && $('#start') && getComputedStyle($('#start')).display === 'none';
  if (vis && $('#perfBox')) $('#perfBox').textContent = ing ? perfText(perfSnap()) : 'Startet ein Spiel, dann erscheinen hier die Messwerte.';
  if ($('#verLine')) $('#verLine').textContent = 'Kreuzfeste Version ' + GAME_VER;
  if (vis) gfxInfo();
  let hud = document.getElementById('perfHud');
  if (OPT.perf && ing) { if (!hud) { hud = document.createElement('div'); hud.id = 'perfHud'; document.body.appendChild(hud); } hud.textContent = perfText(perfSnap(), true); } else if (hud) hud.remove();
}
if (typeof setInterval === 'function') setInterval(() => { try { perfUI(); } catch (e) { } }, 500);
if ($('#perfCopy')) $('#perfCopy').onclick = () => { const t = JSON.stringify({ at: new Date().toISOString(), ...perfSnap(), ua: navigator.userAgent }, null, 1); const ok = () => { $('#perfMsg').textContent = 'Kopiert – einfach im Chat einfügen.'; }; try { navigator.clipboard.writeText(t).then(ok, () => { prompt('Bericht:', t); }); } catch (e) { prompt('Bericht:', t); } };
// ---- start page: version and whether the services the game needs are reachable
function statusBar() {
  const el = $('#statusBar'); if (!el) return; const st = { peer: null, relay: null };
  const draw = () => { const dot = v => `<i style="background:${v == null ? '#b9a78a' : v ? '#4fc24a' : '#e0402e'}"></i>`;
    el.innerHTML = `<span>Version ${GAME_VER}</span><span title="Server, über den sich Host und Mitspieler finden">${dot(st.peer)}Online-Vermittlung</span><span title="Cloudflare-Relais für Netze ohne Direktverbindung">${dot(st.relay)}Relais</span><span title="Grafiken">${dot(imagesLoaded || null)}Grafiken${imagesLoaded ? '' : ' ' + (LOADP.total ? Math.floor(LOADP.done / LOADP.total * 100) : 0) + ' %'}</span>`; };
  draw(); const iv = setInterval(() => { draw(); if (imagesLoaded && st.peer != null && st.relay != null) clearInterval(iv); }, 500);
  if (typeof fetch === 'function') fetch('https://0.peerjs.com/peerjs/id?ts=' + Date.now(), { cache: 'no-store' }).then(r => { st.peer = r.ok; }, () => { st.peer = false; }).finally(draw);
  setTimeout(() => { (TURN_LIVE ? Promise.resolve(TURN_LIVE) : fetchTurn()).then(v => { st.relay = !!(v && v.length); draw(); }); }, 1500);
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('load', statusBar);
$('#optWheelPan').onchange = e => { OPT.wheelPan = e.target.checked; saveOpt(); };
if ($('#optScroll')) { $('#optEdge').checked = OPT.edge; $('#optWheelPan').checked = OPT.wheelPan; $('#optScroll').value = Math.round(OPT.scroll * 100); $('#optZoom').value = Math.round(OPT.zoom * 100);
  $('#optScroll').oninput = e => { OPT.scroll = e.target.value / 100; saveOpt(); }; $('#optZoom').oninput = e => { OPT.zoom = e.target.value / 100; saveOpt(); }; }
$('#endWatch').onclick = () => $('#end').classList.add('hidden');

function scrollCam(dt) {
  const k = input.keys, sp = 800 * (OPT.scroll || 1) * dt / cam.z;
  let dx = 0, dy = 0;
  if (k.arrowleft || k.a) dx -= 1; if (k.arrowright || k.d) dx += 1; if (k.arrowup || k.w) dy -= 1; if (k.arrowdown || k.s) dy += 1;
  if (OPT.edge && document.hasFocus() && !input.pan && $('#hall').classList.contains('hidden') && input.wx >= 0) {
    const m = 8;
    if (input.wx <= m) dx -= 1; if (input.wx >= W - m) dx += 1; if (input.wy <= m) dy -= 1; if (input.wy >= H - m) dy += 1;
  }
  cam.x += dx * sp; cam.y += dy * sp;
  const M = 4 + 2 / Math.max(.6, cam.z); cam.x = clamp(cam.x, -(N / 2 + M) * TW, (N / 2 + M) * TW); cam.y = clamp(cam.y, (-M - 2) * TH, (N + M) * TH);
  if (dx || dy) hoverTile();
}

// ================================================================ lobby
function buildSliders() {
  const box = $('#sliders'); box.innerHTML = '';
  for (const [key, lab, min, max, step] of CFG_DEF) {
    const row = document.createElement('div'); row.className = 'sl';
    const show = v => +v >= 10000 ? (+v).toLocaleString('de') : v;
    row.innerHTML = `<span>${lab}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${CFG[key]}" data-k="${key}"><output>${show(CFG[key])}</output>`;
    const inp = row.querySelector('input'), out = row.querySelector('output');
    inp.oninput = () => { CFG[key] = +inp.value; out.textContent = show(inp.value); lobbyChanged(); };
    box.appendChild(row);
  }
}
function syncLobbyUI() {
  $$('#sliders input').forEach(i => { i.value = CFG[i.dataset.k]; i.nextElementSibling.textContent = CFG[i.dataset.k]; });
  renderLords(); renderAiSmart(); $('#cfgExtreme').checked = CFG.extreme; if ($('#extremeOpts')) { $('#extremeOpts').style.display = CFG.extreme ? '' : 'none'; $('#cfgTac').checked = CFG.tac !== false; $('#cfgOutp').checked = CFG.outposts !== false; } if ($('#cfgMode')) { $('#cfgMode').value = CFG.mode || 'conquest'; $('#cfgMode').disabled = NET.mode === 'client'; } if ($('#cfgSize')) $('#cfgSize').value = CFG.size || 160;
  $$('#allySeg button').forEach(b => b.classList.toggle('on', b.dataset.a === CFG.ally));
  const lock = NET.mode === 'client';
  $('.lobby .lcol:last-child .startcfg').classList.toggle('dis', lock); $('#allySeg').classList.toggle('dis', lock);
  $('#lordList').classList.toggle('dis', lock); $('#cfgExtreme').disabled = lock; if ($('#cfgSize')) $('#cfgSize').disabled = lock;
  if (lock) $('#go').classList.add('hidden');
}
function lobbyChanged() { ensureSlots(); if (NET.mode === 'host') broadcastLobby(); renderPlist(); }
if (!CFG.map) CFG.map = 'oase';
if (!CFG.seed) CFG.seed = 1 + Math.floor(Math.random() * 99999);
$('#reseed').onclick = () => { if (NET.mode === 'client') return; CFG.seed = 1 + Math.floor(Math.random() * 99999); click(600); lobbyChanged(); };
$$('.presets button').forEach(b => b.onclick = () => { Object.assign(CFG, PRESETS[b.dataset.p]); syncLobbyUI(); lobbyChanged(); click(600); });
$('#cfgExtreme').onchange = e => { CFG.extreme = e.target.checked; if ($('#extremeOpts')) $('#extremeOpts').style.display = CFG.extreme ? '' : 'none'; lobbyChanged(); };
if ($('#cfgTac')) $('#cfgTac').onchange = e => { CFG.tac = e.target.checked; lobbyChanged(); };
if ($('#cfgOutp')) $('#cfgOutp').onchange = e => { CFG.outposts = e.target.checked; lobbyChanged(); };
function renderAiSmart() {   // lobby: five levels with an explanation, or every tactic on its own (detail mode)
  const box = $('#aiSmart'); if (!box) return;
  const lv = clamp(Math.round(CFG.aiSmart ?? 3), 1, 5), lock = NET.mode === 'client', cur = aiTac();
  box.innerHTML = `<div class="srow" style="margin:8px 0 3px"><b>Stärke der Gegner</b></div>
    <div class="aiseg">${[1, 2, 3, 4, 5].map(i => `<button class="btn ${i === lv ? 'on' : ''}" data-lv="${i}" title="${AI_LEVELS[i].name}" ${lock ? 'disabled' : ''}>${i}</button>`).join('')}<b style="margin-left:6px">${AI_LEVELS[lv].name}</b></div>
    <div class="m" style="margin:3px 0">${AI_LEVELS[lv].desc}</div>
    <div class="m" style="margin:3px 0">${lv === 3 ? 'Jeder Gegner spielt seinen Charakter wie beschrieben.' : lv > 3 ? 'Jeder Gegner wird in seiner eigenen Stärke besser: Stürmer kommen früher, Heerführer mit größeren Wellen und mehr Belagerungsgerät, Wirtschaftler werden reicher, Burgherren halten mehr Wachen.' : 'Jeder Gegner schwächelt in seiner eigenen Stärke: Stürmer kommen später, Wellen sind kleiner, Wirtschaft und Wachen bescheidener.'} Ein reicher Start lässt jeden nach seiner Art investieren.</div>
    <label class="chk"><input type="checkbox" id="cfgAiCustom" ${CFG.aiCustom ? 'checked' : ''} ${lock ? 'disabled' : ''}> Detail-Modus: jede Taktik einzeln einstellen</label>
    ${CFG.aiCustom ? `<div class="aidet">${AI_PARAMS.map(([k, lab, opts]) => `<div class="srow">${lab} <select data-ap="${k}" ${lock ? 'disabled' : ''}>${opts.map((o, i) => `<option value="${i}" ${cur[k] === i ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`).join('')}<div class="m">Die Stufe oben setzt alle Werte zurück auf ihre Vorgabe.</div></div>` : `<div class="m">${AI_PARAMS.map(([k, lab, opts]) => lab + ': <i>' + opts[cur[k]] + '</i>').join(' · ')}</div>`}`;
  box.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => { CFG.aiSmart = +b.dataset.lv; CFG.aiP = null; click(600); renderAiSmart(); lobbyChanged(); });
  const cb = $('#cfgAiCustom'); if (cb) cb.onchange = e => { CFG.aiCustom = e.target.checked; if (CFG.aiCustom && !CFG.aiP) CFG.aiP = { ...AI_LEVELS[lv].p }; renderAiSmart(); lobbyChanged(); };
  box.querySelectorAll('[data-ap]').forEach(s => s.onchange = () => { CFG.aiP = { ...aiTac(), [s.dataset.ap]: +s.value }; renderAiSmart(); lobbyChanged(); });
}
renderAiSmart();
if ($('#cfgMode')) $('#cfgMode').onchange = e => { CFG.mode = e.target.value; lobbyChanged(); };
if ($('#cfgSize')) { $('#cfgSize').innerHTML = Object.entries(MAP_SIZES).map(([v, n]) => `<option value="${v}">${n}</option>`).join(''); $('#cfgSize').value = CFG.size || 160; $('#cfgSize').onchange = e => { CFG.size = +e.target.value; lobbyChanged(); }; }
$$('#allySeg button').forEach(b => b.onclick = () => { CFG.ally = b.dataset.a; syncLobbyUI(); lobbyChanged(); });
$$('#modeSeg button').forEach(b => b.onclick = () => {
  if (NET.peer) { try { NET.peer.destroy(); } catch (e) { } NET.peer = null; NET.conns = []; }
  $$('#modeSeg button').forEach(x => x.classList.toggle('on', x === b));
  NET.mode = 'single'; NET.me = 0; NET.players = []; NET.code = ''; NET.rejoin = false; if (b.dataset.m === 'single') netSessClear();
  $('#joinBox').classList.toggle('hidden', b.dataset.m !== 'join');
  $('#hostBox').classList.toggle('hidden', b.dataset.m !== 'host');
  $('#go').classList.toggle('hidden', b.dataset.m === 'join');
  netStatus('');
  if (b.dataset.m === 'host') hostGame();
  syncLobbyUI(); renderPlist();
});
$('#joinBtn').onclick = joinGame;
try { const nm = sessionStorage.getItem('kf_name') || localStorage.getItem('kf_name'); if (nm) $('#pname').value = nm; } catch (e) { }
$('#pname').oninput = () => { for (const st of kfStores()) try { st.setItem('kf_name', $('#pname').value); } catch (e) { } if (NET.mode === 'host' && NET.players[0]) { NET.players[0].name = $('#pname').value; lobbyChanged(); } renderPlist(); };

function guardLeave() {   // a stray back-swipe must not end the game
  if (window.__guard) return; window.__guard = 1;
  try { history.pushState({ kf: 1 }, ''); } catch (e) { }
  addEventListener('popstate', () => { if (G && G.teams && !G.over) { try { history.pushState({ kf: 1 }, ''); } catch (e) { } openPause(); msg('Zurück-Taste abgefangen – zum Verlassen im Menü „Hauptmenü“ wählen.', 1); } });
  addEventListener('beforeunload', e => { if (G && G.teams && !G.over) { autosave(true); netSaveNow(); e.preventDefault(); e.returnValue = ''; return ''; } });
}
function bootUI() {
  try { uiLoad(); } catch (e) { }
  guardLeave();
  $('#start').classList.add('hidden');
  buildCats(); refreshInfo(); updateHUD(); bindTips($('#top'));
  const me = T();
  if (me && me.keep) { centerOn(me.keep.x + 4, me.keep.y + 3); G.centered = true; } else centerOn(N / 2, N / 2);
  audioStart();
  let firstStart = true; try { firstStart = !localStorage.getItem('wf_intro_done'); localStorage.setItem('wf_intro_done', '1'); } catch (e) { }
  if (firstStart) setTimeout(() => say('intro_first'), 1200);
  if (!G.loaded) (CFG.lords || []).filter(k => LORDS[k]).forEach((k, i) => setTimeout(() => say(LORDS[k].voice + '_intro'), 6500 + i * 7000));
  msg('Willkommen, Mylord! Baue Holzfäller, Apfelhaine und Hütten.');
  msg('Truppen: auswählen, dann Linksklick aufs Ziel. Rechtsklick hebt die Auswahl auf.');
  if (!window.__loop) { window.__loop = 1; requestAnimationFrame(frame); }
  netChip();
}
$('#go').onclick = async () => { try { await goStart(); } catch (e) { reportErr('start', e); $('#go').textContent = 'Spiel beginnen'; $('#go').disabled = false; netStatus('Der Start ist fehlgeschlagen: ' + (e && e.message || e) + ' – bitte die Seite neu laden (Strg+F5) und noch einmal versuchen.'); } };
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('load', () => setTimeout(() => { loadImages(); }, 600));   // the pictures load in the background while the lobby is set up
async function goStart() {
  if ($('#go').disabled) return; $('#go').disabled = true;
  const show = () => { if (!imagesLoaded) $('#go').textContent = 'Lade Grafiken … ' + (LOADP.total ? Math.floor(LOADP.done / LOADP.total * 100) : 0) + ' %'; };
  show(); const iv = setInterval(show, 250);
  try { await loadImages(); } finally { clearInterval(iv); $('#go').disabled = false; }
  const players = NET.mode === 'host' ? NET.players : [{ name: $('#pname').value || 'Burgherr' }];
  $('#go').textContent = 'Spiel beginnen';
  if (players.length > maxHumans()) return netStatus('Zu viele Spieler für diese Karte (' + maxHumans() + ' Burgen).');
  ensureSlots();
  if (players.some((p, i) => !CFG.slots.some(o => o.k === 'human' && o.p === i))) return netStatus('Jeder Spieler braucht eine Burg – bitte Slots zuweisen.');
  ME = 0;
  newGame(players);
  if (NET.mode === 'host') startAsHost();
  bootUI();
}

// ================================================================ loop
let last = 0, acc = 0, hudT = 0, miniT = 0;
const ERRS = { n: 0, last: 0, shown: 0, recent: [] };
function reportErr(tag, e) {   // a caught error: logged, counted, the game goes on
  ERRS.n++; const now = Date.now(); ERRS.recent.push(now); while (ERRS.recent.length && now - ERRS.recent[0] > 10000) ERRS.recent.shift();
  if (now - ERRS.last > 2000) { ERRS.last = now; try { console.error('[Kreuzfeste] ' + tag + ':', e); } catch (x) { } }
  if (ERRS.recent.length > 40 && now - ERRS.shown > 60000) { ERRS.shown = now; try { msg('Ein Fehler wurde abgefangen – das Spiel läuft weiter. Wenn etwas hängt: Seite neu laden, im Mehrspieler geht es mit dem Code weiter.', 1); } catch (x) { } }
}
function safeRun(tag, f) { try { return f(); } catch (e) { reportErr(tag, e); } }
function frameNext() { if (!frame.queued) { frame.queued = true; requestAnimationFrame(frame); } }   // exactly one loop, even after an error
function frame(ts) {
  frame.queued = false;
  try { frame0(ts); } catch (e) { reportErr('frame', e); }
  frameNext();
}
function frame0(ts) {
  const raw = ts - (frame.prev || ts); frame.prev = ts; frame.at = performance.now();
  if (raw > 0 && raw < 50) frame.iv = frame.iv ? frame.iv * .95 + raw * .05 : raw;
  if (raw > 0) frame.ref = !frame.ref ? Math.min(raw, 16.7) : raw < frame.ref ? raw : Math.min(16.7, frame.ref + (raw - frame.ref) * .02);   // the screen's real refresh interval: follows short intervals at once, long ones hardly
  if (GFX.fps > 0) {   // frame limit by a due time: steady at 90/120/144 Hz, a late frame is drawn at once
    const tgt = 1000 / GFX.fps;
    if (frame.due && ts < frame.due - frame.ref / 2) { frameNext(); return; }
    frame.due = frame.due && ts - frame.due < tgt ? frame.due + tgt : ts + tgt;
  }
  const real = Math.min(.1, (ts - last) / 1000 || 0); last = ts;
  frameNext();   // first: whatever goes wrong below, the next frame comes
  safeRun('camera', () => scrollCam(real));
  const pt0 = performance.now(); let nUp = 0;
  if (NET.mode === 'client') safeRun('client', () => clientTick(real));
  else if (G.speed > 0) {
    acc += real * G.speed;
    const step = 1 / 30; let n = 0;
    while (acc >= step && n++ < 12) { safeRun('update', () => update(step)); acc -= step; nUp++; }
  }
  const pt1 = performance.now();
  if (NET.mode === 'host') safeRun('net', () => hostNetTick(real));
  const pt2 = performance.now();
  safeRun('render', render);
  const pt3 = performance.now(); perfFrame(ts, pt1 - pt0, nUp, pt2 - pt1, pt3 - pt2);
  dynRes(ts - (frame.drawn || ts), pt3 - pt0); frame.drawn = ts;
  safeRun('tip', updateStoreTip);
  hudT -= real; if (hudT <= 0) { hudT = .25; safeRun('hud', updateHUD); }
  miniT -= real; if (miniT <= 0) { miniT = .5; safeRun('mini', renderMini); }
}
// keep the simulation (and the multiplayer host) running while the tab is in the background
let bgLast = 0;
try {
  const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),40)'], { type: 'text/javascript' })));
  ticker.onmessage = () => {
    const now = performance.now();
    if (now - (frame.at || 0) < 120 || !G || NET.mode === 'client' || !T()) { bgLast = now; return; }
    const real = Math.min(.25, (now - (bgLast || now)) / 1000); bgLast = now;
    if (G.speed > 0) { acc += real * G.speed; let n = 0; while (acc >= 1 / 30 && n++ < 20) { safeRun('update', () => update(1 / 30)); acc -= 1 / 30; } }
    if (NET.mode === 'host') safeRun('net', () => hostNetTick(real));
  };
} catch (e) { }
// ================================================================ save / load
const SAVE_SLOTS = 3;
const SAVE_SKIP_KEYS = new Set(['pfBadK', 'pfBadT', 'pfBadP', 'fX', 'fY', 'fZ', 'fQ', 'brz', 'brzT']);   // caches that are rebuilt on their own
function encodeGame() {
  const enc = (v, top) => {
    if (v === null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
    if (v instanceof Float32Array || v instanceof Float64Array) return { $ta: v.constructor.name, q: 1000, a: Array.from(v, x => Math.round(x * 1000)) };   // height map, wear: thousandths as whole numbers
    if (ArrayBuffer.isView(v)) return { $ta: v.constructor.name, a: Array.from(v) };
    if (v instanceof Map || v instanceof Set || (typeof Node !== 'undefined' && v instanceof Node)) return undefined;
    if (!top && (v.kind === 'u' || v.kind === 'b' || v.kind === 'tree') && v.id != null && !v.deco) return { $r: v.kind, id: v.id };
    if (Array.isArray(v)) return v.map(x => { const e = enc(x); return e === undefined ? null : e; });
    const o = {}; for (const k in v) { if (SAVE_SKIP_KEYS.has(k)) continue; const e = enc(v[k]); if (e !== undefined) o[k] = e; } return o;
  };
  const skip = new Set(['occ', 'selUnits', 'selB', 'hoverObj', 'fadeTrees', 'umap', 'build', 'miniBg', 'centered']), out = {};
  for (const k in G) { if (skip.has(k)) continue; out[k] = (k === 'units' || k === 'buildings' || k === 'trees') ? G[k].map(e => enc(e, true)) : enc(G[k]); }
  return { v: SAVE_VERSION, G: out, nextId, cfg: { ...CFG, size: N }, me: ME };
}
function decodeGame(S) {
  const ids = { u: new Map(), b: new Map(), tree: new Map() };
  const dec = v => { if (v === null || typeof v !== 'object') return v; if (v.$ta) return new (window[v.$ta])(v.q ? v.a.map(x => x / v.q) : v.a); if (Array.isArray(v)) return v.map(dec); const o = {}; for (const k in v) o[k] = dec(v[k]); return o; };
  const g = {}; for (const k in S.G) g[k] = dec(S.G[k]);
  for (const u of g.units) ids.u.set(u.id, u); for (const b of g.buildings) ids.b.set(b.id, b); for (const t of g.trees) ids.tree.set(t.id, t);
  const seen = new Set();
  const link = v => {
    if (!v || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (v.$r) return ids[v.$r].get(v.id) || null;
    if (seen.has(v)) return v; seen.add(v);
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = link(v[i]); return v; }
    for (const k in v) v[k] = link(v[k]); return v;
  };
  for (const k in g) g[k] = link(g[k]);
  return g;
}
// Older saves are brought up to date: everything added since is filled in, nothing of the old game is lost
const SAVE_VERSION = 9;
function migrateGame(g) {
  for (const k of ['buildings', 'units', 'trees', 'proj', 'fx', 'fires', 'clouds', 'ladders', 'delayed', 'tunnels', 'oxen']) if (!Array.isArray(g[k])) g[k] = [];
  if (!(g.wear instanceof Float32Array) || g.wear.length !== NN) g.wear = new Float32Array(NN);
  for (const tm of g.teams) {
    if (!tm) continue;
    tm.res = tm.res || {}; for (const r of RES) if (!Number.isFinite(tm.res[r])) tm.res[r] = 0;
    if (tm.incoming) for (const r in tm.incoming) if (!Number.isFinite(tm.incoming[r])) tm.incoming[r] = 0;
    tm.stats = Object.assign({ recruited: 0, lost: 0, kills: 0, built: 0, blost: 0, peasants: 0 }, tm.stats || {});
    if (!Array.isArray(tm.flags)) tm.flags = []; if (!Array.isArray(tm.rass)) tm.rass = []; tm.rally = null;   // old saves start without flags
    tm.cd = tm.cd || {}; if (!Number.isFinite(tm.pop)) tm.pop = 60; if (tm.tax == null) tm.tax = TAX_NONE; if (tm.ration == null) tm.ration = 2;
    if (tm.ai) { tm.lk = PERSONA[tm.lk] ? tm.lk : 'kadar'; tm.aiS = Object.assign({ waveT: 180, wave: 0, guardT: 20, towerT: 15, rebuildT: 6, econT: 6, fail: {}, taunted: {} }, tm.aiS || {}); tm.aiS.fail = tm.aiS.fail || {}; tm.aiS.taunted = tm.aiS.taunted || {}; }
    delete tm.ledger;   // the ledger restarts cleanly from the loaded stock
  }
  for (const b of g.buildings) {
    const d = B[b.type]; if (!d) continue;
    if (d.hp && b.maxhp !== d.hp && b.type !== 'keep') { const f = b.maxhp ? b.hp / b.maxhp : 1; b.maxhp = d.hp; b.hp = Math.max(1, Math.round(d.hp * f)); }   // tougher walls etc. keep their damage share
    b.workers = Array.isArray(b.workers) ? b.workers.filter(Boolean) : [];
    if (b.burn == null) b.burn = 0; if (b.flash == null) b.flash = 0; if (WALK_Z[b.type] != null && !B[b.type].wood) b.burn = 0;
    if (b.type === 'dairy') delete b.cows;   // the new herd starts fresh in the yard
  }
  for (const u of g.units) { if (!U[u.type]) u.dead = true; if (!Number.isFinite(u.hp)) u.hp = U[u.type] ? U[u.type].hp : 1; if (!u.maxhp) u.maxhp = U[u.type] ? U[u.type].hp : 1; }
  g.units = g.units.filter(u => !u.dead);
  g.saveV = SAVE_VERSION;
}
// ---- autosave: every two game minutes and when the page is left; one slot that is always overwritten
let autoT = 0;
function autosave(force) {
  if (!G || !G.teams || G.over || NET.mode === 'client' || !T()) return;
  if (!force && (autoT += 1) < 1) return;
  try {
    const meta = metaOf();
    Promise.resolve(storeSave('auto', encodeGame())).then(() => { try { localStorage.setItem('wf_meta_auto', meta); } catch (e) { } renderSaves(); }).catch(() => { });
  } catch (e) { /* storage full: keep playing */ }
}
function saveMeta(i) { try { return JSON.parse(localStorage.getItem('wf_meta_' + i) || 'null'); } catch (e) { return null; } }
const IDB = typeof indexedDB !== 'undefined' ? indexedDB : null;
let idbP = null;
function idbOpen() { return idbP || (idbP = new Promise((res, rej) => { const r = IDB.open('kreuzfeste', 1); r.onupgradeneeded = () => r.result.createObjectStore('saves'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); }
function idbReq(mode, f) { return idbOpen().then(db => new Promise((res, rej) => { const tx = db.transaction('saves', mode), st = tx.objectStore('saves'), r = f(st); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); })); }
const idbPut = (k, v) => idbReq('readwrite', st => st.put(v, k)), idbGet = k => idbReq('readonly', st => st.get(k));
async function packSave(str) { if (typeof CompressionStream === 'function') { try { return await new Response(new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'))).blob(); } catch (e) { } } return str; }
async function unpackSave(v) { if (v == null) return null; if (typeof v === 'string') return v; return await new Response(v.stream().pipeThrough(new DecompressionStream('gzip'))).text(); }
function storeSave(i, obj) {   // browser: IndexedDB (hundreds of MB); without it (tests): the old storage
  const str = JSON.stringify(obj);
  if (!IDB) { localStorage.setItem('wf_save_' + i, str); return Promise.resolve(); }
  return packSave(str).then(v => idbPut('save_' + i, v)).then(() => { try { localStorage.removeItem('wf_save_' + i); } catch (e) { } });
}
function metaOf() { const me = T(); return JSON.stringify({ date: new Date().toLocaleString('de-DE'), map: (MAPS[CFG.map] || MAPS.oase).name, month: me ? me.month : 1, t: Math.floor(G.t) }); }
function saveGame(i) {
  if (!G || NET.mode !== 'single') return msg('Speichern geht nur im Einzelspieler.', 1);
  let data; try { data = encodeGame(); } catch (e) { return msg('Speichern fehlgeschlagen.', 1); }
  return storeSave(i, data).then(() => { try { localStorage.setItem('wf_meta_' + i, metaOf()); } catch (e) { } msg('Spiel gespeichert (Platz ' + i + ').'); click(600); renderSaves(); })
    .catch(() => msg('Speichern fehlgeschlagen – der Browser erlaubt keinen Speicher (privates Fenster?).', 1));
}
function applySave(S) {
  Object.assign(CFG, S.cfg); const tl = S.G && S.G.T ? (S.G.T.a ? S.G.T.a.length : Object.keys(S.G.T).length) : 0;
  setMapSize(tl ? Math.round(Math.sqrt(tl)) : (S.cfg && S.cfg.size) || 128); CFG.size = N; ME = S.me || 0; nextId = S.nextId;
  const g = decodeGame(S);
  G = Object.assign(g, { selUnits: [], selB: null, build: null, hoverObj: null, miniBg: null, occ: new Array(NN).fill(null) });
  G.groups = G.groups || {}; G.delayed = G.delayed || []; G.ladders = G.ladders || []; G.tunnels = (G.tunnels || []).filter(t => t.ph);
  migrateGame(G);
  for (const t of G.trees) G.occ[t.y * N + t.x] = t;
  for (const b of G.buildings) { const [bw, bh] = bWH(b); for (let j = 0; j < bh; j++) for (let k = 0; k < bw; k++) G.occ[(b.y + j) * N + b.x + k] = b; }
  G.bver = (G.bver || 0) + 1; G.loaded = true;
  resetTerrain();
  return true;
}
function loadGame(i) {   // without IndexedDB synchronous (true/false), otherwise a promise of true/false
  const fromLS = () => { try { return JSON.parse(localStorage.getItem('wf_save_' + i) || 'null'); } catch (e) { return null; } };
  const done = S => { if (!S) { msg('Kein Spielstand auf Platz ' + i + '.', 1); return false; } return applySave(S); };
  if (!IDB) return done(fromLS());
  return idbGet('save_' + i).then(unpackSave).then(str => str ? JSON.parse(str) : fromLS()).catch(() => fromLS()).then(done);
}
(function moveOldSaves() {   // old saves out of the small browser storage into IndexedDB, so the space is free again
  if (!IDB) return; try {
    for (const k of Object.keys(localStorage)) if (/^wf_save_/.test(k)) { const v = localStorage.getItem(k); packSave(v).then(p => idbPut('save_' + k.slice(8), p)).then(() => localStorage.removeItem(k)).catch(() => { }); }
  } catch (e) { }
})();
function renderSaves() {
  const autoRow = () => { const m = saveMeta('auto'); return `<div class="saverow"><span><b>Autosave</b><br><small>${m ? `${escH(m.map)} · Monat ${m.month} · ${escH(m.date)}` : 'noch keiner – wird alle 2 Spielminuten angelegt'}</small></span><button class="btn" ${m ? '' : 'disabled'} onclick="loadSlot('auto')">Laden</button></div>`; };
  const html = mode => autoRow() + Array.from({ length: SAVE_SLOTS }, (_, k) => { const i = k + 1, m = saveMeta(i);
    return `<div class="saverow"><span><b>Platz ${i}</b><br><small>${m ? `${escH(m.map)} · Monat ${m.month} · ${escH(m.date)}` : 'leer'}</small></span>`
      + (mode === 'game' ? `<button class="btn" onclick="saveGame(${i})">Speichern</button>` : '')
      + `<button class="btn" ${m ? '' : 'disabled'} onclick="${mode === 'game' ? `if(confirm('Spielstand laden? Ungespeicherter Fortschritt geht verloren.')){Promise.resolve(loadGame('${i}')).then(ok=>ok&&ingameLoaded())}` : `lobbyLoad(${i})`}">Laden</button></div>`; }).join('');
  if ($('#saveListGame')) $('#saveListGame').innerHTML = html('game');
  if ($('#saveListLobby')) $('#saveListLobby').innerHTML = html('lobby');
}
window.saveGame = saveGame; window.loadGame = loadGame;
window.loadSlot = i => { if (G && G.teams && !G.over) { if (confirm('Spielstand laden? Ungespeicherter Fortschritt geht verloren.')) Promise.resolve(loadGame(i)).then(ok => ok && ingameLoaded()); } else lobbyLoad(i); };

setInterval(() => { if (G && G.teams && !G.over && G.speed > 0) { const m = Math.floor(G.t / 120); if (m !== G.autoM) { if (G.autoM != null) autosave(true); G.autoM = m; } } }, 5000);
window.ingameLoaded = () => { buildCats(); refreshInfo(); updateHUD(); const me = T(); if (me && me.keep) centerOn(me.keep.x + 4, me.keep.y + 3); closePause(); msg('Spielstand geladen.'); };
window.leaveToMenu = () => { netSessClear(); try { localStorage.removeItem('wf_save_net'); } catch (e) { } location.replace(location.pathname + location.search); };
(function netResumeOffer() {   // page opened with #spiel=CODE: offer to go straight back in
  const m = /spiel=([A-Z0-9]{5})/i.exec(location.hash); if (!m || !$('.lobby .lcol')) return;
  const code = m[1].toUpperCase(), s = netSessGet(), host = !!(s && s.role === 'host' && s.code === code);
  const box = document.createElement('div'); box.id = 'resumeBox'; box.className = 'resume';
  box.innerHTML = `<b>Mehrspieler-Spiel ${code}</b><div class="m">${host ? 'Ihr wart Host. Es geht mit dem zuletzt gesicherten Stand weiter (höchstens 15 Sekunden alt); Eure Mitspieler verbinden sich von selbst neu.' : 'Wieder beitreten mit dem Namen oben – derselbe Name wie vorher, dann bekommt Ihr Eure Burg zurück.'}</div>
    <div style="display:flex;gap:6px;margin-top:6px"><button class="big" id="resumeBtn">${host ? 'Spiel als Host fortsetzen' : 'Wieder beitreten'}</button><button class="btn" id="resumeNo">Nein</button></div>`;
  const col = $('.lobby .lcol'); col.insertBefore(box, col.children[1] || null);
  $('#resumeNo').onclick = () => { netSessClear(); box.remove(); };
  $('#resumeBtn').onclick = () => {
    $('#resumeBtn').disabled = true;
    if (host) { resumeHost(code); return; }
    const jb = [...$$('#modeSeg button')].find(b => b.dataset.m === 'join'); if (jb) jb.click();
    $('#jcode').value = code; joinGame();
  };
})();
// ---- save files: carry a match (also a multiplayer one) to another browser or computer
window.exportSave = async () => {
  let S;
  if (NET.mode === 'client') { S = await netLoadSave().catch(() => null); if (!S || !S.net || S.net.code !== NET.code) return msg('Noch keine Kopie vom Host angekommen – bitte etwa eine Minute warten.', 1); }
  else { if (!G || !G.teams) return; S = encodeGame(); if (NET.mode === 'host') S.net = netMeta(); }
  const packed = await packSave(JSON.stringify(S)), blob = typeof packed === 'string' ? new Blob([packed], { type: 'application/json' }) : packed;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'Kreuzfeste-' + (S.net ? 'Mehrspieler-' + S.net.code : 'Spiel') + '-' + new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-') + '.kfsave';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  msg(S.net ? 'Spielstand gesichert. Auf einem anderen Rechner: Startseite → „Spielstand aus Datei“ – Ihr werdet Host mit demselben Code.' : 'Spielstand als Datei gesichert.');
};
window.importSave = async f => {
  if (!f) return;
  try {
    const buf = new Uint8Array(await f.arrayBuffer());
    const txt = buf[0] === 0x1f && buf[1] === 0x8b ? await unpackSave(new Blob([buf])) : new TextDecoder().decode(buf);
    const S = JSON.parse(txt); if (!S || !S.G || !S.cfg) throw new Error('kein Spielstand');
    await loadImages();
    if (S.net && S.net.players && S.net.players.length > 1) {
      if (typeof Peer === 'undefined') return netStatus('Mehrspieler-Bibliothek konnte nicht geladen werden (Internet nötig).');
      let me = S.net.players.indexOf($('#pname').value); if (me < 0) me = S.net.host ?? 0;
      hostFromSave(S, S.net.code, me, null, 'Spielstand aus Datei geladen – Ihr seid Host (Code ' + S.net.code + ').');
    } else { NET.mode = 'single'; applySave(S); bootUI(); msg('Spielstand aus Datei geladen.'); }
  } catch (e) { alert('Das ist keine gültige Kreuzfeste-Spielstand-Datei.'); }
};
// ---- the guide: controls and the main ideas of the game, compact, from the start page and the pause menu
const GUIDE = [
  ['Erste Schritte', `<p>Ihr beginnt mit Bergfried, Lager, Lagerfeuer und ein paar Bauern. Die ersten Minuten entscheiden, ob Eure Wirtschaft trägt:</p>
<ol><li><b>Holzfäller</b> direkt an die Palmen, das <b>Lager</b> nicht weit davon – Holz braucht Ihr für fast alles.</li>
<li><b>Nahrung:</b> Apfelhain (auf grünem Oasenboden) oder Jägerzelt (bei Gazellen), dazu einen <b>Kornspeicher</b> nahe dem Bergfried.</li>
<li><b>Lehmhütten</b> für Wohnraum – nur mit freiem Wohnraum ziehen neue Bauern zu.</li>
<li><b>Steinbruch</b> und <b>Eisenmine</b> auf die hellen bzw. rotbraunen Felsen, ein <b>Ochsengespann</b> fährt die Steine ins Lager.</li>
<li>Steuern erst erhöhen, wenn genug Essen da ist. Haltet die <b>Beliebtheit über 50</b>.</li>
<li>Bevor die ersten Feinde kommen: Mauer und Türme um den Kern, Bogenschützen auf die Mauer.</li></ol>
<p class="m">Freie Bauern warten am Lagerfeuer. Jedes Gebäude mit Arbeitsplatz holt sich von dort einen – fehlt einer, dreht sich über dem Gebäude das rote Verbotsschild.</p>`],
  ['Wirtschaft', `<p><b>Wege kosten Zeit.</b> Jeder Arbeiter trägt seine Ware zu Fuß ins Lager, in den Kornspeicher oder in die Waffenkammer und läuft dann zurück. Je kürzer der Weg, desto mehr schafft er im Monat. Darum:</p>
<ul><li>Lager dorthin, wo Holz und Stein entstehen; weitere Lager <b>müssen direkt an ein bestehendes angrenzen</b> – sie bilden einen gemeinsamen Vorrat. Wählt den ersten Platz also mit Bedacht.</li>
<li>Kornspeicher an Kornspeicher, Waffenkammer nahe den Werkstätten und der Kaserne.</li>
<li>Werkstätten holen ihr Material selbst aus dem Lager – auch die sollen nah dran stehen.</li></ul>
<h4>Ketten</h4>
<table class="gt"><tr><td>Weizenfarm → Mühle → Bäckerei</td><td>Brot, die ergiebigste Nahrung</td></tr>
<tr><td>Rinderfarm</td><td>Käse; Kühe für Gerber (Leder) und als Katapult-Munition</td></tr>
<tr><td>Hopfenfarm → Brauerei → Schenke</td><td>Bier, bis +8 Beliebtheit</td></tr>
<tr><td>Holz → Bogenmacher / Speermacher</td><td>Bögen, Armbrüste, Speere, Piken</td></tr>
<tr><td>Eisen → Schmiede / Rüstungsschmied</td><td>Schwerter, Streitkolben, Rüstungen</td></tr>
<tr><td>Pechfeld → Pechsieder</td><td>Pech für Pechgräben und Ölbomben</td></tr></table>
<p class="m">Am <b>Markt</b> verkauft Ihr Überschuss und kauft, was fehlt (G zum Kornspeicher, M zum Markt).</p>`],
  ['Volk & Beliebtheit', `<p>Die <b>Beliebtheit</b> (oben rechts, auch beim Schreiber) entscheidet über Euer Volk: <b>ab 50</b> ziehen Bauern zu, solange Wohnraum frei ist, <b>unter 40</b> laufen sie davon. Jeder Monat (24 Sekunden) rechnet neu ab.</p>
<table class="gt"><tr><td>Rationen</td><td>Keine −8 … Doppelt +8; jede weitere Sorte Essen +2 (Vielfalt)</td></tr>
<tr><td>Steuern</td><td>Almosen bis +7, Wucher bis −24 – Gold gegen Gunst</td></tr>
<tr><td>Bier</td><td>bis +8, je nachdem wie viele Bauern versorgt sind</td></tr>
<tr><td>Religion</td><td>Kapelle → Kirche → Kathedrale segnen immer mehr Bauern</td></tr>
<tr><td>Furcht-Faktor</td><td>Gärten und Unterhaltung: +Beliebtheit, stärkere Truppen, langsamere Arbeit. Pranger: das Gegenteil.</td></tr>
<tr><td>Ereignisse</td><td>Seuchen (Apotheke hilft), Brände (Brunnen löschen), Jahrmärkte</td></tr></table>
<p class="m">Den genauen Monatsbericht seht Ihr im Bergfried (K oder auf den Schreiber klicken).</p>`],
  ['Krieg & Burg', `<ul><li><b>Kaserne:</b> ein freier Bauer + eine Waffe aus der Waffenkammer + Gold ergibt einen Soldaten. Ohne Waffen keine Armee.</li>
<li><b>Söldnerposten:</b> sofort, nur Gold und ein Bauer – teurer, aber ohne Waffenproduktion.</li>
<li><b>Fernkämpfer</b> gehören auf Mauern und Türme (Linksklick auf die eigene Mauer). Speere und Piken halten Reiter, Schwertkämpfer und Ritter brechen Linien.</li>
<li><b>Mauern</b> mit gedrückter Maus ziehen, Torhaus auf die Mauer setzen (R dreht). Geschlossene Mauern zählen als geschlossene Burg.</li>
<li><b>Burggraben</b> nur abstecken – Truppen heben ihn mit der Schaufel aus. Pechgraben braucht Pech und wird mit Feuer entzündet.</li>
<li><b>Belagerung:</b> Leiterträger an die Mauer, Rammbock ans Tor, Belagerungsturm an die Mauer, Katapulte gegen Türme, Tunnelgräber: „Graben“ drücken und eine Startstelle wählen – unter der Erde suchen sie selbst die nächste Mauer.</li>
<li><b>Fällt Euer Burgherr, ist das Spiel verloren.</b> Lasst ihn nicht allein vor die Mauer.</li></ul>
<p class="m">F (oder das rote ! an der Minikarte) zeigt jeden Feind in Eurem Gebiet. Meldungen mit ➜ anklicken springt zum Ort.</p>`],
  ['Steuerung', `<table class="gt keys">
<tr><td>Kamera</td><td>WASD / Pfeile · rechte oder mittlere Maustaste ziehen · Mausrad oder <kbd>+</kbd>/<kbd>−</kbd> zoomt · Trackpad: zwei Finger · <kbd>H</kbd> zur Burg · <kbd>C</kbd> zur Auswahl</td></tr>
<tr><td>Bauen</td><td>Kategorie → Gebäude → Linksklick (bleibt aktiv) · Mauern ziehen, mit <kbd>Shift</kbd> als Rechteck · <kbd>R</kbd> dreht Tore · Rechtsklick / <kbd>Esc</kbd> beendet · <kbd>Entf</kbd> reißt ab</td></tr>
<tr><td>Truppen</td><td>Linksklick oder Rahmen wählt · Linksklick Boden = marschieren, Feind = angreifen, eigene Mauer = besteigen · Rechtsklick hebt Auswahl auf · Doppelklick wählt alle dieses Typs</td></tr>
<tr><td>Befehle</td><td><kbd>T</kbd> Angriffsbewegung · <kbd>X</kbd> Halt · <kbd>A</kbd> auf den Boden schießen · <kbd>U</kbd> auf die Mauer · <kbd>Strg</kbd>+<kbd>1–9</kbd> Gruppe speichern, <kbd>1–9</kbd> abrufen</td></tr>
<tr><td>Schnellwahl</td><td><kbd>K</kbd> Bergfried · <kbd>B</kbd> Kaserne · <kbd>N</kbd> Söldnerposten · <kbd>M</kbd> Markt · <kbd>G</kbd> Kornspeicher · <kbd>J</kbd> Verbündete · <kbd>F</kbd> Feinde finden</td></tr>
<tr><td>Ansicht</td><td><kbd>Leertaste</kbd> flache Ansicht · <kbd>V</kbd> halten = hinter Mauern schauen · <kbd>Tab</kbd> Leiste aus · <kbd>P</kbd> Pause · <kbd>Esc</kbd> Menü</td></tr>
<tr><td>Verbündete</td><td><kbd>Alt</kbd>/<kbd>⌥</kbd> + Klick (auch auf die Minikarte) markiert eine Stelle für Eure Verbündeten</td></tr></table>`],
  ['Mehrspieler', `<ul><li><b>Hosten:</b> Ihr bekommt einen 5-stelligen Code, Freunde wählen „Beitreten“ und geben ihn ein.</li>
<li><b>Rausgeflogen?</b> Seite neu laden oder mit demselben Namen und Code beitreten – Ihr bekommt Eure Burg zurück. Befehle aus der Zwischenzeit werden nachgereicht.</li>
<li><b>Host weg?</b> Jeder Mitspieler bekommt jede Minute eine Kopie des Spiels. Kommt der Host nicht zurück, übernimmt nach etwa 20 Sekunden ein Mitspieler mit derselben Nummer, die anderen verbinden sich von selbst.</li>
<li><b>Abwesend:</b> Die Truppen eines fehlenden Spielers verteidigen seine Burg selbstständig.</li>
<li><b>Punkt neben dem Code:</b> grün = gute Verbindung, gelb = langsam, rot = gestört. Darüberfahren zeigt jeden Spieler.</li>
<li><b>Spielstand als Datei</b> (Pausenmenü) – auf einem anderen Rechner über die Startseite laden, dann geht es dort als Host weiter.</li>
<li>Alle brauchen dieselbe Version. Sonst erscheint ein Knopf „Neu laden“.</li></ul>`],
];
window.openGuide = (tab = 0) => {
  let el = $('#guide');
  if (!el) { el = document.createElement('div'); el.id = 'guide'; el.className = 'modal'; el.innerHTML = `<div class="card tex-parch frame guidebox"><h2>Anleitung</h2><div class="gtabs">${GUIDE.map((g, i) => `<button class="btn" data-g="${i}">${g[0]}</button>`).join('')}</div><div class="gbody"></div><button class="big" onclick="document.querySelector('#guide').classList.add('hidden')">Schließen</button></div>`; document.body.appendChild(el); el.onclick = e => { if (e.target === el) el.classList.add('hidden'); }; el.querySelectorAll('[data-g]').forEach(b => b.onclick = () => openGuide(+b.dataset.g)); }
  el.classList.remove('hidden'); el.querySelectorAll('[data-g]').forEach(b => b.classList.toggle('on', +b.dataset.g === tab)); el.querySelector('.gbody').innerHTML = GUIDE[tab][1]; el.querySelector('.gbody').scrollTop = 0;
};
window.lobbyLoad = async i => { await loadImages(); NET.mode = 'single'; if (await loadGame(i)) { bootUI(); msg('Spielstand geladen.'); } };
function showEnd(win) {
  netSessClear();
  setTimeout(() => {
    $('#endTitle').textContent = win ? 'Sieg!' : 'Niederlage';
    $('#endText').textContent = win ? 'Eure Feinde sind gefallen. Die Wüste gehört Euch.' : 'Euer Burgherr ist gefallen. Die Feste ist verloren.';
    const mm = Math.floor(G.t / 60), ss = String(Math.floor(G.t % 60)).padStart(2, '0');
    $('#endStats').innerHTML = `<div class="m">Spieldauer ${mm}:${ss}</div><table><tr><th></th><th>Rekrutiert</th><th>Verloren</th><th>Besiegte Feinde</th><th>Gebaut</th><th>Gebäude verloren</th><th>Bauern getötet</th></tr>` +
      G.teams.filter(t => t && t.human).map(t => `<tr><td><i style="background:${myTeamCol(t.id)}"></i>${escH(t.name)}${t.alive ? '' : ' †'}</td><td>${t.stats.recruited}</td><td>${t.stats.lost}</td><td>${t.stats.kills}</td><td>${t.stats.built}</td><td>${t.stats.blost}</td><td>${t.stats.peasants || 0}</td></tr>`).join('') + '</table>';
    $('#end').classList.remove('hidden');
    say(win ? 'adv_victory' : 'adv_defeat'); if (win) sfx('cheer');
  }, 1400);
}
resize();
buildSliders(); syncLobbyUI(); renderPlist(); renderSaves();
