// État de l'application, profils et sauvegarde locale (localStorage). Aucune dépendance.
export const KEY = 'ballistique.v1';
export const FOV_DEFAULT = 66, FOV_MIN = 20, FOV_MAX = 120;      // champ de vision (° du grand côté de la photo) de l'onglet Terrain
export const uid = () => Math.random().toString(36).slice(2, 9);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Accepte "0,132" comme "0.132".
export const num = (s) => { const x = parseFloat(String(s).replace(',', '.').replace(/[−–]/g, '-').replace(/\s/g, '')); return Number.isFinite(x) ? x : NaN; };

// Profil de test : CZ457 .22 LR, RWS Rifle Match 40 gr (2134225). Unités « terrain » : mm, g, pouces, cm.
export function czProfile() {
  return {
    id: uid(), name: 'CZ457 · .22 LR', ammo: 'RWS Rifle Match 40 gr',
    bcModel: 'G1', bc: 0.132, v0: 330, vTemp: 15, tempSens: 0,
    massG: 2.592, diaMm: 5.59, lenMm: 12.19, twistIn: 12,
    scope: 'ED-PRS 5-25x56', focal: 'FFP', clickVal: 0.1, clickUnit: 'mrad',
    sightCm: 5.0, sightOk: false,
    zeroDist: 50, zeroT: 15, zeroP: 1000, zeroRH: 78,
    spin: 'off',            // dérive gyroscopique : 'off' | 'right' (rayures à droite) | 'left'
    bcBands: [],            // multi-BC : [{ v (m/s), bc }], vide = BC unique (voir bandsOf)
    dragCurve: []           // courbe de traînée perso : [{ m (Mach), cd }], vide = G1/G7 (voir curveOf) ; prime sur le BC et les paliers
  };
}

export function defaults() {
  const p = czProfile();
  const spot = { id: uid(), name: 'Emplacement 1', targets: [
    { id: uid(), name: 'Gong 1', dist: 100 }, { id: uid(), name: 'Gong 2', dist: 150 }] };
  const folder = { id: uid(), name: 'Dossier 1', spots: [spot] };
  return {
    v: 1, profiles: [p], activeId: p.id,
    // src : 'manual' | 'gps' (modèle en ligne) ; pos et model n'existent qu'après une actualisation réussie
    weather: { T: 15, P: 1000, RH: 78, at: Date.now(), src: 'manual' },
    wind: { speed: 0, dir: 0 }, azimuth: null, site: 0, dist: 100, unit: 'clicks',
    presets: [50, 75, 100, 125, 150],
    folders: [folder], folderId: folder.id, spotId: spot.id,
    table: { from: 50, to: 120, step: 10, cols: ['v', 'up', 'side'] },
    theme: 'dark', wake: true,
    coriolis: { on: false, lat: null },         // la latitude n'est jamais écrite dans la sauvegarde (voir exportData)
    // Terrain (étape 4) : relevés (voir checkSurvey) ; les photos sont dans IndexedDB (js/photos.js), pas ici
    surveys: [], terrain: { fov: FOV_DEFAULT },
    // Boussole (réglages) : correction du cap des capteurs, propre à l'appareil (voir compassOf et exportData)
    compass: { offset: 0, src: '', at: 0, err: null }
  };
}

export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.v === 1 && s.profiles?.length) return { ...defaults(), ...s };
  } catch { /* données illisibles : on repart des valeurs par défaut */ }
  return defaults();
}
export function save(state) { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* stockage plein ou bloqué */ } }

// ---------------------------------------------------------------- sauvegarde / restauration
// Thèmes → couleur de la barre du navigateur (= leur --bg dans css/app.css, vérifié par test/modules.mjs).
export const THEME_META = { dark: '#06080A', red: '#000000', eink: '#FFFFFF', kaki: '#2F3622', ambre: '#000000', sable: '#E3D6B4', marine: '#0A1630' };
export const THEMES = Object.keys(THEME_META);
export const UNIT_KEYS = ['clicks', 'mrad', 'moa', 'cm'];

// Fichier de sauvegarde. La position GPS n'en fait pas partie : un fichier qu'on envoie ne doit pas dire où on tire.
// Pour la même raison la latitude du réglage Coriolis n'y est pas : seul « activé ou non » est conservé, et les relevés du Terrain
// n'emportent ni la position GPS du poste de tir ni leur photo (elle reste dans l'appareil). L'étalonnage de la boussole est celui de cet
// appareil : il ne suit pas la sauvegarde sur un autre téléphone.
export function exportData(state) {
  const { weather: w, coriolis: c, surveys, compass, ...rest } = state;
  const data = JSON.parse(JSON.stringify({ ...rest, weather: { T: w.T, P: w.P, RH: w.RH, at: w.at, src: 'manual' }, coriolis: { on: !!(c && c.on) },
    surveys: (surveys || []).map(({ pos, ...sv }) => sv) }));
  return { app: 'balistique', v: 1, exportedAt: new Date().toISOString(), data };
}

const fin = (x, a, b) => typeof x === 'number' && Number.isFinite(x) && x >= a && x <= b;
const str = (x, fb) => (typeof x === 'string' && x.trim() ? x : fb);

export const SPINS = ['off', 'right', 'left'];
export const MAX_BANDS = 4;

// Paliers de BC d'un fichier (entrée non fiable) → liste propre triée par vitesse décroissante, ou Error en français.
// Vide = BC unique. Un seul palier n'a pas de sens (c'est le BC du profil) : refusé plutôt que deviné.
export function checkBands(raw, name = '') {
  if (raw === undefined || raw === null) return [];
  const who = `Profil « ${name} » : `;
  if (!Array.isArray(raw) || raw.length > MAX_BANDS) throw new Error(`${who}paliers de BC illisibles (${MAX_BANDS} au maximum).`);
  const out = raw.map((b) => {
    if (!b || !fin(b.v, 1, 1500) || !fin(b.bc, 0.01, 2)) throw new Error(`${who}palier de BC invalide (vitesse 1–1500 m/s, BC 0.01–2).`);
    return { v: b.v, bc: b.bc };
  });
  if (out.length === 1) throw new Error(`${who}un seul palier de BC : en ajouter un second ou tout retirer.`);
  if (new Set(out.map((b) => b.v)).size !== out.length) throw new Error(`${who}deux paliers de BC ont la même vitesse.`);
  return out.sort((a, b) => b.v - a.v);
}

// ---------------------------------------------------------------- courbe de traînée personnalisée
export const MIN_CURVE = 5, MAX_CURVE = 200;
const NUM = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;
const toNum = (t) => (NUM.test(t) ? parseFloat(t.replace(',', '.')) : NaN);     // strict : « 0.5abc » n'est pas un nombre

// Texte collé ou lu dans un fichier → [{ m, cd }] triés par Mach, ou Error en français (avec le numéro de ligne).
// Une paire « Mach Cd » par ligne ; séparateurs : espaces, tabulation, « ; », « , » (CSV, décimales avec un point) ; décimale « , » ou « . ».
// Ignorés : lignes vides, commentaires (# ou //) et une ligne d'en-tête (« Mach ; Cd »). Rien n'est deviné : une ligne douteuse est refusée.
export function parseCurve(text) {
  const lines = String(text ?? '').split(/\r\n|\r|\n/), rows = [];
  let header = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || /^(#|\/\/)/.test(line)) continue;
    const raw = /[;\t]/.test(line) ? line.split(/[;\t]/) : /\s/.test(line) ? line.split(/\s*,\s+|\s+/) : line.split(',');
    const parts = raw.map((t) => t.trim()).filter(Boolean);
    const m = parts.length === 2 ? toNum(parts[0]) : NaN, cd = parts.length === 2 ? toNum(parts[1]) : NaN;
    if (Number.isNaN(m) || Number.isNaN(cd)) {
      if (header && parts.length && parts.every((t) => Number.isNaN(toNum(t)))) { header = false; continue; }     // en-tête
      throw new Error(`Ligne ${i + 1} : deux nombres attendus (Mach puis Cd), « ${line.slice(0, 30)} » n'est pas lisible.`);
    }
    header = false;
    if (!(m >= 0 && m <= 6)) throw new Error(`Ligne ${i + 1} : Mach attendu entre 0 et 6.`);
    if (!(cd >= 0.01 && cd <= 2)) throw new Error(`Ligne ${i + 1} : Cd attendu entre 0.01 et 2.`);
    rows.push({ m, cd, line: i + 1 });
  }
  if (rows.length < MIN_CURVE) throw new Error(`Il faut au moins ${MIN_CURVE} points (Mach, Cd) pour une courbe : ${rows.length} lu${rows.length > 1 ? 's' : ''}.`);
  if (rows.length > MAX_CURVE) throw new Error(`${MAX_CURVE} points au maximum (${rows.length} lus).`);
  rows.sort((a, b) => a.m - b.m);
  for (let i = 1; i < rows.length; i++) if (rows[i].m === rows[i - 1].m) throw new Error(`Mach ${rows[i].m} en double (lignes ${rows[i - 1].line} et ${rows[i].line}).`);
  return rows.map(({ m, cd }) => ({ m, cd }));
}

// Courbe d'un fichier (entrée non fiable) → liste propre triée par Mach, [] si absente, ou Error en français.
export function checkCurve(raw, name = '') {
  if (raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0)) return [];
  const who = `Profil « ${name} » : `;
  if (!Array.isArray(raw) || raw.length < MIN_CURVE || raw.length > MAX_CURVE) throw new Error(`${who}courbe de traînée illisible (${MIN_CURVE} à ${MAX_CURVE} points).`);
  const out = raw.map((r) => {
    if (!r || !fin(r.m, 0, 6) || !fin(r.cd, 0.01, 2)) throw new Error(`${who}point de la courbe de traînée invalide (Mach 0–6, Cd 0.01–2).`);
    return { m: r.m, cd: r.cd };
  }).sort((a, b) => a.m - b.m);
  if (out.some((r, i) => i && r.m === out[i - 1].m)) throw new Error(`${who}deux points de la courbe ont le même Mach.`);
  return out;
}

// Courbe utilisable d'un profil : valide (au moins MIN_CURVE points, Mach distincts) ou rien. Triée par Mach.
export function curveOf(p) {
  const a = Array.isArray(p.dragCurve) ? p.dragCurve.filter((r) => r && fin(r.m, 0, 6) && fin(r.cd, 0.01, 2)).map((r) => ({ m: r.m, cd: r.cd })).sort((x, y) => x.m - y.m) : [];
  return a.length >= MIN_CURVE && a.length <= MAX_CURVE && a.every((r, i) => !i || r.m > a[i - 1].m) ? a : [];
}

// Ce que la courbe couvre, pour prévenir quand le calcul sortirait de la table (le Cd de l'extrémité serait alors repris tel quel).
export function curveInfo(points, machMuzzle) {
  const lo = points[0].m, hi = points[points.length - 1].m;
  return { n: points.length, lo, hi, aboveTop: machMuzzle > hi, noSubsonic: lo > 0.8 };
}

// ---------------------------------------------------------------- relevés du Terrain
export const MAX_SURVEYS = 100, MAX_MARKS = 200;
const cut = (x, n) => String(x).slice(0, n);

// Relevé d'un fichier (entrée non fiable) → relevé propre, ou Error en français. Pas de ...raw : seuls les champs connus passent.
// w, h : taille de la photo (px) ; fov : champ de vision du grand côté (°) ; heading, pitch, roll : attitude de l'appareil (°) ;
// marks : cibles placées { tid, u, v } (fractions de la largeur et de la hauteur de la photo) ; pos : position du poste de tir (jamais sauvegardée) ;
// geo : vrai si le cap est rapporté au nord géographique (sinon nord magnétique).
export function checkSurvey(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Relevé du Terrain illisible.');
  const name = str(raw.name, 'Relevé'), who = `Relevé « ${cut(name, 30)} » : `;
  const num_ = (k, a, b) => { if (!fin(raw[k], a, b)) throw new Error(`${who}valeur invalide pour ${k}.`); return raw[k]; };
  const marks = new Map();
  for (const m of (Array.isArray(raw.marks) ? raw.marks : []).slice(0, MAX_MARKS)) {
    if (!m || typeof m.tid !== 'string' || !fin(m.u, 0, 1) || !fin(m.v, 0, 1)) throw new Error(`${who}cible placée illisible.`);
    marks.set(m.tid, { tid: m.tid, u: m.u, v: m.v });                    // une seule position par cible : la dernière
  }
  const p = raw.pos;
  return {
    id: str(raw.id, uid()), at: fin(raw.at, 0, 4e12) ? raw.at : Date.now(), name: cut(name, 60),
    folderId: str(raw.folderId, ''), spotId: str(raw.spotId, ''),
    w: Math.round(num_('w', 16, 12000)), h: Math.round(num_('h', 16, 12000)), fov: num_('fov', FOV_MIN, FOV_MAX),
    heading: ((num_('heading', -720, 720) % 360) + 360) % 360, pitch: num_('pitch', -90, 90), roll: num_('roll', -180, 180),
    src: raw.src === 'sensors' ? 'sensors' : 'manual',
    pos: p && fin(p.lat, -90, 90) && fin(p.lon, -180, 180) ? { lat: p.lat, lon: p.lon, acc: fin(p.acc, 0, 1e6) ? p.acc : 0 } : null,
    ...(raw.geo === true ? { geo: true } : {}),                         // cap rapporté au nord géographique (boussole étalonnée sur une carte)
    marks: [...marks.values()]
  };
}

// Valide et normalise un fichier importé (entrée non fiable) → état complet, ou lève une Error en français.
export function sanitize(raw) {
  const d = raw && raw.app === 'balistique' && raw.data ? raw.data : raw;
  if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.profiles) || !d.profiles.length) throw new Error("Ce fichier n'est pas une sauvegarde de Balistique.");
  const base = defaults(), ref = czProfile();
  const POS = ['bc', 'v0', 'massG', 'diaMm', 'lenMm', 'twistIn', 'clickVal', 'sightCm', 'zeroDist', 'zeroP'];
  const profiles = d.profiles.slice(0, 50).map((p, i) => {
    if (!p || typeof p !== 'object') throw new Error(`Profil ${i + 1} illisible.`);
    const q = { ...ref, ...p, id: str(p.id, uid()) };
    for (const k of Object.keys(ref)) {
      if (typeof ref[k] === 'number' && !fin(q[k], -1e4, 1e4)) throw new Error(`Profil « ${str(p.name, i + 1)} » : valeur invalide pour ${k}.`);
      if (typeof ref[k] === 'string' && typeof q[k] !== 'string') q[k] = ref[k];
    }
    if (POS.some((k) => !(q[k] > 0))) throw new Error(`Profil « ${q.name} » : valeur nulle ou négative là où elle doit être positive.`);
    if (!['G1', 'G7'].includes(q.bcModel) || !['mrad', 'moa'].includes(q.clickUnit) || !['FFP', 'SFP'].includes(q.focal)) throw new Error(`Profil « ${q.name} » : modèle de traînée, unité de clic ou plan focal inconnu.`);
    q.sightOk = !!q.sightOk;
    if (!SPINS.includes(q.spin)) throw new Error(`Profil « ${q.name} » : réglage de dérive gyroscopique inconnu.`);
    q.bcBands = checkBands(q.bcBands, q.name);
    q.dragCurve = checkCurve(q.dragCurve, q.name);
    return q;
  });
  const folders = Array.isArray(d.folders) && d.folders.length ? d.folders.slice(0, 50).map((f, i) => {
    if (!f || !Array.isArray(f.spots) || !f.spots.length) throw new Error(`Dossier ${i + 1} illisible.`);
    return {
      id: str(f.id, uid()), name: str(f.name, 'Dossier'),
      spots: f.spots.slice(0, 50).map((s) => ({
        id: str(s && s.id, uid()), name: str(s && s.name, 'Emplacement'),
        targets: (Array.isArray(s && s.targets) ? s.targets : []).filter((t) => t && fin(t.dist, 1, 2000)).slice(0, 200)
          .map((t) => ({ id: str(t.id, uid()), name: str(t.name, 'Cible'), dist: t.dist, ...(t.useSketch === true ? { useSketch: true } : {}) }))
      }))
    };
  }) : base.folders;
  const w = d.weather || {}, wx = { ...base.weather };
  if (fin(w.T, -50, 60) && fin(w.P, 300, 1100) && fin(w.RH, 0, 100)) Object.assign(wx, { T: w.T, P: w.P, RH: w.RH });
  wx.at = fin(w.at, 0, 4e12) ? w.at : Date.now();
  const folder = folders.find((f) => f.id === d.folderId) || folders[0];
  const wind = d.wind || {};
  // relevés du Terrain : seuls ceux dont l'emplacement existe encore ; les cibles placées sont limitées à celles qui existent
  const spots = new Map(folders.flatMap((f) => f.spots.map((s) => [s.id, { fid: f.id, ids: new Set(s.targets.map((t) => t.id)) }])));
  const seen = new Set();
  const surveys = (Array.isArray(d.surveys) ? d.surveys : []).slice(0, MAX_SURVEYS).map(checkSurvey).filter((sv) => {
    const sp = spots.get(sv.spotId);
    if (!sp || sp.fid !== sv.folderId || seen.has(sv.id)) return false;
    seen.add(sv.id); sv.marks = sv.marks.filter((m) => sp.ids.has(m.tid)); return true;
  });
  return {
    ...base, v: 1, profiles, folders, weather: wx,                 // pas de ...d : seuls les champs connus passent
    activeId: (profiles.find((p) => p.id === d.activeId) || profiles[0]).id,
    folderId: folder.id, spotId: (folder.spots.find((s) => s.id === d.spotId) || folder.spots[0]).id,
    wind: { speed: fin(wind.speed, 0, 40) ? wind.speed : 0, dir: fin(wind.dir, 0, 360) ? wind.dir % 360 : 0 },
    azimuth: fin(d.azimuth, 0, 360) ? d.azimuth % 360 : null,
    site: fin(d.site, -60, 60) ? d.site : 0, dist: fin(d.dist, 1, 2000) ? d.dist : base.dist,
    unit: UNIT_KEYS.includes(d.unit) ? d.unit : base.unit, theme: THEMES.includes(d.theme) ? d.theme : base.theme,
    presets: Array.isArray(d.presets) && d.presets.length && d.presets.every((x) => fin(x, 1, 2000)) ? d.presets.slice(0, 6) : base.presets,
    table: {
      from: fin(d.table && d.table.from, 1, 2000) ? d.table.from : base.table.from, to: fin(d.table && d.table.to, 1, 2000) ? d.table.to : base.table.to,
      step: fin(d.table && d.table.step, 1, 500) ? d.table.step : base.table.step,
      cols: Array.isArray(d.table && d.table.cols) && d.table.cols.length ? d.table.cols.filter((c) => typeof c === 'string').slice(0, 10) : base.table.cols
    },
    wake: d.wake !== false,
    coriolis: { on: !!d.coriolis && d.coriolis.on === true, lat: fin(d.coriolis && d.coriolis.lat, -90, 90) ? d.coriolis.lat : null },
    surveys, terrain: { fov: fin(d.terrain && d.terrain.fov, FOV_MIN, FOV_MAX) ? d.terrain.fov : FOV_DEFAULT }
  };
}

// ---------------------------------------------------------------- réticule
// Réglages du réticule propres à chaque profil (absents des anciens profils : valeurs par défaut).
export function reticleOf(p) {
  const r = p.reticle || {};
  return {
    style: ['ticks', 'dots', 'grid'].includes(r.style) ? r.style : 'ticks',
    unit: ['mrad', 'moa'].includes(r.unit) ? r.unit : p.clickUnit,
    mag: fin(r.mag, 1, 100) ? r.mag : null, magRef: fin(r.magRef, 1, 100) ? r.magRef : null
  };
}

// Paliers de BC utilisables d'un profil (au moins deux, sinon BC unique), triés par vitesse décroissante.
export function bandsOf(p) {
  const a = Array.isArray(p.bcBands) ? p.bcBands.filter((b) => b && fin(b.v, 1, 1500) && fin(b.bc, 0.01, 2)) : [];
  return a.length >= 2 ? a.map((b) => ({ v: b.v, bc: b.bc })).sort((x, y) => y.v - x.v).slice(0, MAX_BANDS) : [];
}

// Étalonnage de la boussole : correction (°) à ajouter au cap des capteurs. src : '' (aucun) | 'known' (cap connu) | 'map' (repère de la carte).
// Valeurs lues dans l'état local : tout ce qui est invalide revient à « non étalonnée ».
export function compassOf(state) {
  const c = (state && state.compass) || {};
  if (!['known', 'map'].includes(c.src) || !fin(c.offset, -180, 180)) return { offset: 0, src: '', at: 0, err: null };
  return { offset: c.offset, src: c.src, at: fin(c.at, 0, 4e12) ? c.at : 0, err: fin(c.err, 0, 90) ? c.err : null };
}

// Réglage Coriolis : actif seulement si activé ET latitude ET cap de tir connus (jamais de valeur inventée).
export function coriolisOf(state) {
  const c = state.coriolis || {};
  const lat = fin(c.lat, -90, 90) ? c.lat : null, az = fin(state.azimuth, 0, 360) ? state.azimuth % 360 : null;
  return { on: c.on === true, lat, az, active: c.on === true && lat !== null && az !== null };
}

// Profil « terrain » → profil du moteur (unités SI).
export function toEngine(p) {
  const IN = 0.0254, bands = bandsOf(p), curve = curveOf(p);
  return {
    drag: curve.length ? { curve: curve.map((r) => [r.m, r.cd]) } : bands.length ? { model: p.bcModel, bands } : { model: p.bcModel, bc: p.bc }, v0: p.v0, tRef: p.vTemp, tempSens: p.tempSens,
    sightHeight: p.sightCm / 100, mass: p.massG / 1000, diameter: p.diaMm / 1000, length: p.lenMm / 1000,
    twist: p.twistIn * IN, spin: p.spin === 'right' ? 1 : p.spin === 'left' ? -1 : 0, click: { value: p.clickVal, unit: p.clickUnit },
    zero: { dist: p.zeroDist, atm: { T: p.zeroT, P: p.zeroP, RH: p.zeroRH } }
  };
}
