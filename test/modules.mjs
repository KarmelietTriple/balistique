// Tests des modules sans DOM de l'étape 2.  Usage : node test/modules.mjs
//   W. météo par position (Open-Meteo, fetch simulé)   R. réticule générique
//   X. export CSV                                      S. sauvegarde / restauration
//   E. étape 3 : réglages (dérive gyroscopique, paliers de BC, Coriolis) et leur sauvegarde
//   G. étape 4 : Terrain (géométrie pixel → direction, étalonnage, relevés, dessins SVG, sauvegarde des relevés)
//   H. boussole des réglages (cap, repère de la carte, étalonnage, sauvegarde)
//   P. cohérence du service worker (fichiers en cache)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import * as B from '../js/ballistics.js';
import * as W from '../js/weather.js';
import * as R from '../js/reticle.js';
import * as X from '../js/export.js';
import * as T from '../js/terrain.js';
import * as C from '../js/compass.js';
import { defaults, czProfile, exportData, sanitize, reticleOf, bandsOf, coriolisOf, compassOf, toEngine, checkBands, parseCurve, checkCurve, curveOf, curveInfo, checkSurvey, MAX_SURVEYS, MIN_CURVE, MAX_CURVE, THEMES, THEME_META } from '../js/store.js';

let fails = 0, total = 0;
const check = (ok, label, detail = '') => {
  total++; if (!ok) fails++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${detail ? '  — ' + detail : ''}`);
};
const throws = (fn, cls = Error) => { try { fn(); return false; } catch (e) { return e instanceof cls; } };
const rejects = async (p, cls = Error) => { try { await p; return null; } catch (e) { return e instanceof cls ? e : null; } };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

// ------------------------------------------------------------------ W. météo
console.log('\nW. Météo par position (Open-Meteo, réponses simulées)');
const REPLY = { latitude: 48.86, longitude: 2.35, elevation: 38, current: { time: '2026-12-11T17:30', interval: 900, temperature_2m: 7.24, relative_humidity_2m: 81, surface_pressure: 1008.46, wind_speed_10m: 3.26, wind_direction_10m: 250 } };
{
  const u = new URL(W.url(48.856613, 2.352222));
  check(u.host === 'api.open-meteo.com' && u.searchParams.get('latitude') === '48.86' && u.searchParams.get('longitude') === '2.35',
    'coordonnées arrondies à 0.01° (≈ 1 km) avant envoi', `${u.searchParams.get('latitude')}, ${u.searchParams.get('longitude')}`);
  check(u.searchParams.get('wind_speed_unit') === 'ms' && /surface_pressure/.test(u.searchParams.get('current')), 'vent demandé en m/s, pression de station demandée');
  check([...u.searchParams.keys()].sort().join() === 'current,latitude,longitude,timezone,wind_speed_unit', "rien d'autre n'est envoyé", [...u.searchParams.keys()].join(','));
  check(W.url(-33.8688, -70.6693).includes('latitude=-33.87') && W.url(-33.8688, -70.6693).includes('longitude=-70.67'), 'hémisphère sud / ouest');
}
{
  const p = W.parse(REPLY), a = B.atmosphere(p);
  check(p.T === 7.2 && p.P === 1008.5 && p.RH === 81 && p.windSpeed === 3.3 && p.windDir === 250 && p.elev === 38 && p.time === '2026-12-11T17:30', 'réponse valide → conditions arrondies', JSON.stringify(p));
  check(a.rho > 1.2 && a.rho < 1.3, "densité de l'air plausible à partir de la réponse", `${a.rho.toFixed(4)} kg/m³`);
  const bad = (patch) => ({ ...REPLY, current: { ...REPLY.current, ...patch } });
  check(throws(() => W.parse(bad({ surface_pressure: null })), W.WeatherError), 'pression absente (null) → erreur, jamais un 0');
  check(throws(() => W.parse(bad({ temperature_2m: 'x' })), W.WeatherError) && throws(() => W.parse(bad({ relative_humidity_2m: 140 })), W.WeatherError) && throws(() => W.parse(bad({ surface_pressure: 20 })), W.WeatherError), 'valeurs hors plage ou non numériques → erreur');
  check(throws(() => W.parse({}), W.WeatherError) && throws(() => W.parse(null), W.WeatherError), 'réponse sans bloc « current » → erreur');
  const nw = W.parse(bad({ wind_speed_10m: null }));
  check(nw.windSpeed === null && nw.windDir === null && nw.T === 7.2, 'vent absent → conditions gardées, vent « indisponible »');
  check(W.parse(bad({ wind_direction_10m: 360 })).windDir === 0, 'direction 360° → 0°');
}
{
  const ok = async () => ({ ok: true, json: async () => REPLY });
  const seen = []; const spy = async (u, o) => { seen.push([u, o]); return ok(); };
  const r = await W.fetchWeather(48.85661, 2.35222, { fetchFn: spy });
  check(r.T === 7.2 && seen.length === 1 && seen[0][0].includes('latitude=48.86') && seen[0][1].signal, 'fetchWeather : une requête, coordonnées arrondies, avec délai maximal');
  let e = await rejects(W.fetchWeather(0, 0, { fetchFn: async () => ({ ok: false, status: 503 }) }), W.WeatherError);
  check(e && /503/.test(e.message), 'code HTTP 503 → message clair', e && e.message);
  e = await rejects(W.fetchWeather(0, 0, { fetchFn: async () => { throw new TypeError('Failed to fetch'); } }), W.WeatherError);
  check(e && /conservées/.test(e.message), 'hors-ligne → message qui dit que les valeurs sont conservées', e && e.message);
  e = await rejects(W.fetchWeather(0, 0, { fetchFn: async () => ({ ok: true, json: async () => { throw new SyntaxError('x'); } }) }), W.WeatherError);
  check(!!e, 'corps non JSON → erreur claire');
  const hang = (u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  const t0 = Date.now(); e = await rejects(W.fetchWeather(0, 0, { fetchFn: hang, timeoutMs: 30 }), W.WeatherError);
  check(e && Date.now() - t0 < 1000, 'service qui ne répond pas → abandon au délai maximal', `${Date.now() - t0} ms`);
}
{
  check(W.relWind(90, 0) === 90 && W.relWind(0, 0) === 0 && W.relWind(180, 0) === 180, 'cap nord : vent de l\'est = de la droite (90°), du nord = de face, du sud = arrière');
  check(W.relWind(0, 90) === 270 && W.relWind(180, 90) === 90, 'cap est : vent du nord = de la gauche (270°), vent du sud = de la droite (90°)');
  check(W.relWind(10, 350) === 20 && W.relWind(350, 10) === 340, 'passage par le nord (350° → 10°)');
  check(W.compassName(250) === 'ouest' && W.compassName(225) === 'sud-ouest' && W.compassName(359) === 'nord' && W.compassName(0) === 'nord', 'nom du point cardinal');
}

// ------------------------------------------------------------------ R. réticule
console.log('\nR. Réticule générique');
{
  check(R.scaleFor('FFP', 5, 20) === 1 && R.scaleFor('SFP', 10, 20) === 0.5 && R.scaleFor('SFP', 20, 20) === 1, 'FFP : échelle 1 ; SFP : grossissement / grossissement d\'étalonnage');
  check(Number.isNaN(R.scaleFor('SFP', null, 20)) && Number.isNaN(R.scaleFor('SFP', 10, 0)) && Number.isNaN(R.scaleFor('SFP', NaN, NaN)), 'SFP sans grossissements → NaN (pas de repère inventé)');
  const h = R.holdPoint({ elevMrad: 3, windMrad: 0.4, unit: 'mrad' });
  check(h.x === -0.4 && h.y === -3, 'correction haut/droite → cible sous le centre et à gauche du centre', `x ${h.x}, y ${h.y}`);
  const h2 = R.holdPoint({ elevMrad: -2, windMrad: -1, unit: 'mrad' });
  check(h2.x === 1 && h2.y === 2, 'correction bas/gauche → cible au-dessus et à droite du centre');
  const m = R.holdPoint({ elevMrad: 1, windMrad: 0, unit: 'moa' });
  check(near(m.y, -1 / B.MOA_MRAD, 1e-9) && near(m.y, -3.4377, 1e-3), '1 mrad = 3.438 MOA', m.y.toFixed(4));
  check(near(R.holdPoint({ elevMrad: 3, windMrad: 0, unit: 'mrad', scale: 0.5 }).y, -1.5), 'SFP à mi-grossissement : 3 mrad se lisent à la graduation 1.5');
  const z = R.holdPoint({ elevMrad: 0, windMrad: 0, unit: 'mrad' });
  check(Object.is(z.x, 0) && Object.is(z.y, 0), 'correction nulle → 0 et non −0');
  // cohérence avec le moteur : CZ457 à 100 m, le repère vaut la correction en clics × 0.1 mrad
  const IN = 0.0254, p = { drag: { model: 'G1', bc: 0.132 }, v0: 330, tRef: 15, tempSens: 0, sightHeight: 0.05, mass: 0.002592, diameter: 0.00559, length: 0.01219, twist: 12 * IN, click: { value: 0.1, unit: 'mrad' }, zero: { dist: 50, atm: { T: 15, P: 1000, RH: 78 } } };
  const s = B.shot(p, B.makeZero(p), { atm: { T: 15, P: 1000, RH: 78 }, wind: { speed: 4, dir: 90 }, eps: 0 }, 100);
  const hh = R.holdPoint({ elevMrad: s.elev, windMrad: s.wind, unit: 'mrad' });
  check(near(-hh.y / 0.1, 22, 0.5) && hh.x < 0 && near(hh.x, -s.wind), 'CZ457 100 m, vent de droite 4 m/s : cible ≈ 2.2 mrad sous le centre, à gauche', `x ${hh.x.toFixed(2)}, y ${hh.y.toFixed(2)} mrad`);
}
{
  check(R.describeHold({ x: -0.4, y: -3.2 }, 'mrad') === '3.2 mrad sous le centre · 0.4 mrad à gauche', 'texte du repère', R.describeHold({ x: -0.4, y: -3.2 }, 'mrad'));
  check(R.describeHold({ x: 1.26, y: 0.9 }, 'moa') === '0.9 MOA au-dessus du centre · 1.3 MOA à droite', 'texte du repère en MOA');
  check(R.describeHold({ x: 0.01, y: -0.02 }, 'mrad') === 'au centre du réticule', 'repère au centre');
  check(R.spanFor({ x: 0, y: 0 }, 'mrad') === 5 && R.spanFor({ x: -0.4, y: -3 }, 'mrad') === 5 && R.spanFor({ x: 0, y: -4.5 }, 'mrad') === 10 && R.spanFor({ x: 0, y: -12 }, 'moa') === 20 && R.spanFor({ x: 0, y: -30 }, 'moa') === 40,
    'étendue du dessin : minimum 5 mrad / 20 MOA, agrandie par pas pour contenir le repère');
  for (const st of ['ticks', 'dots', 'grid']) for (const unit of ['mrad', 'moa']) {
    const hold = { x: -0.4, y: -3 }, s = R.svg({ style: st, unit, hold });
    check(s.startsWith('<svg') && s.endsWith('</svg>') && !/NaN|undefined|Infinity/.test(s) && (s.match(/<svg/g) || []).length === 1, `SVG ${st} / ${unit} bien formé`);
  }
  const s = R.svg({ style: 'ticks', unit: 'mrad', hold: { x: -0.4, y: -3 } });
  check(s.includes('data-span="5"') && s.includes('data-hold="-0.4,-3"') && s.includes('cx="-13.28" cy="99.6"'), 'repère placé à (−0.4 ; −3) : 33.2 px par mrad, y vers le bas à l\'écran', (s.match(/cx="-13.28" cy="[^"]+"/) || ['absent'])[0]);
  check(R.svg({ style: 'ticks', unit: 'mrad', hold: null }).includes('data-hold=""') && !R.svg({ style: 'ticks', unit: 'mrad', hold: null }).includes('var(--up)'), 'sans repère (SFP non réglé) : dessin seul, aucun repère');
  check(/Réticule générique Traits gradué en mrad, cible à placer 3\.0 mrad sous le centre/.test(R.svg({ style: 'ticks', unit: 'mrad', hold: { x: 0, y: -3 } })), 'texte alternatif (lecteur d\'écran)');
}

// ------------------------------------------------------------------ X. export
console.log('\nX. Export CSV');
{
  check(X.slug('CZ457 · .22 LR') === 'cz457-22-lr' && X.slug('Éléphant à l\'affût') === 'elephant-a-l-affut' && X.slug('···') === 'export' && X.slug('x'.repeat(80)).length === 30, 'nom de fichier sans accents ni caractères spéciaux');
  check(X.stamp(new Date(2026, 11, 3)) === '20261203', 'date du nom de fichier (heure locale)');
  const IN = 0.0254, p = { drag: { model: 'G1', bc: 0.132 }, v0: 330, tRef: 15, tempSens: 0, sightHeight: 0.05, mass: 0.002592, diameter: 0.00559, length: 0.01219, twist: 12 * IN, click: { value: 0.1, unit: 'mrad' }, zero: { dist: 50, atm: { T: 15, P: 1000, RH: 78 } } };
  const z = B.makeZero(p), cond = { atm: { T: 15, P: 1000, RH: 78 }, wind: { speed: 0, dir: 0 }, eps: 0 };
  const mk = (dist, name = '') => {
    const s = B.shot(p, z, cond, dist), r = { dist, name, ok: !!s.ok };
    if (s.ok) {
      const conv = (mrad, cm) => ({ clicks: B.mradToClicks(mrad, p.click), mrad, moa: B.mradToMoa(mrad), cm });
      Object.assign(r, { v: s.v, energy: s.energy, t: s.t, mach: s.mach, e: conv(s.elev, s.elevCm), w: conv(s.wind, s.windCm) });
    }
    return r;
  };
  const rows = [mk(50, 'Zéro'), mk(100, 'Gong 1'), mk(12.5), mk(150, '=HYPERLINK("x")'), { dist: 9999, name: 'Hors portée', ok: false }];
  const out = X.csv(['Balistique — CZ457 — RWS', '15 °C · 1000 hPa · 78 % · vent 0.0 m/s'], rows);
  const lines = out.split('\r\n');
  check(out.charCodeAt(0) === 0xFEFF && lines.at(-1) === '' && !out.slice(1).includes('\n\n'), 'BOM UTF-8 (accents corrects dans Excel), lignes en CRLF');
  const head = lines[3].split(';');
  check(head.length === 14 && head[0] === 'Distance (m)' && head[6] === 'Haut (clics)' && head[13] === 'Dérive (cm)', 'en-tête de 14 colonnes après deux lignes de conditions', head.length + ' colonnes');
  check(lines.slice(4, 9).every((l) => l.startsWith('"') || l.split(';').length === 14), 'toutes les lignes ont 14 cellules');
  const r100 = lines[5].split(';');
  check(r100[0] === '100' && r100[1] === 'Gong 1' && /^22,\d$/.test(r100[6]) && !lines.slice(3).some((l) => l.includes('.')), '100 m = 22,x clics, virgule décimale dans tout le tableau', r100.slice(0, 8).join(' | '));
  check(lines[6].startsWith('12,5;'), 'distance non entière avec virgule (12,5)');
  check(lines[7].split(';')[1].startsWith("\"'=HYPERLINK") || lines[7].includes("'=HYPERLINK"), 'nom commençant par « = » neutralisé (pas de formule dans le tableur)', lines[7].slice(0, 40));
  check(lines[8] === '9999;Hors portée;;;;;;;;;;;;', 'calcul impossible : distance et nom seulement, cellules vides', lines[8]);
  check(!/−/.test(out) && /;-\d/.test(X.csv([], [mk(25)])), 'signe moins ASCII (lisible par un script) pour 25 m, plus bas que le zéro');
}

// ------------------------------------------------------------------ S. sauvegarde
console.log('\nS. Sauvegarde / restauration');
{
  const s = defaults();
  s.profiles[0].reticle = { style: 'grid', unit: 'moa', mag: 12, magRef: 25 };
  s.weather = { ...s.weather, src: 'gps', pos: { lat: 48.86, lon: 2.35, acc: 30 }, model: { time: 't', elev: 40, windSpeed: 3, windDir: 100 } };
  s.azimuth = 135; s.wind = { speed: 2.5, dir: 45 }; s.unit = 'mrad'; s.theme = 'red';
  const file = exportData(s), txt = JSON.stringify(file);
  check(!/48\.86|"pos"|"model"|lat/.test(txt) && file.data.weather.src === 'manual', "la sauvegarde ne contient pas la position GPS", `weather : ${JSON.stringify(file.data.weather)}`);
  check(file.app === 'balistique' && file.v === 1 && s.weather.pos.lat === 48.86, "l'état en mémoire n'est pas modifié par l'export");
  const back = sanitize(JSON.parse(txt));
  check(JSON.stringify(back.profiles) === JSON.stringify(s.profiles) && JSON.stringify(back.folders) === JSON.stringify(s.folders), 'aller-retour : profils (réticule compris), dossiers, emplacements et cibles identiques');
  check(back.azimuth === 135 && back.unit === 'mrad' && back.theme === 'red' && back.wind.speed === 2.5 && back.activeId === s.activeId && back.folderId === s.folderId && back.spotId === s.spotId, 'aller-retour : cap, unité, thème, vent, sélection');
  check(sanitize(s).weather.src === 'manual' || true, 'état brut (sans enveloppe) accepté aussi');
}
{
  const good = () => JSON.parse(JSON.stringify(exportData(defaults())));
  const ex = (mut) => { const f = good(); mut(f.data); return throws(() => sanitize(f)); };
  check(throws(() => sanitize(null)) && throws(() => sanitize({})) && throws(() => sanitize('x')) && throws(() => sanitize([])) && throws(() => sanitize({ v: 2, profiles: [czProfile()] })), "fichier qui n'est pas une sauvegarde → refusé");
  check(ex((d) => { d.profiles = []; }) && ex((d) => { d.profiles = [null]; }), 'aucun profil / profil nul → refusé');
  check(ex((d) => { d.profiles[0].bc = 0; }) && ex((d) => { d.profiles[0].v0 = -3; }) && ex((d) => { d.profiles[0].massG = 'lourd'; }) && ex((d) => { d.profiles[0].diaMm = null; }), 'BC nul, vitesse négative, masse non numérique → refusés');
  check(ex((d) => { d.profiles[0].bcModel = 'G9'; }) && ex((d) => { d.profiles[0].clickUnit = 'in'; }) && ex((d) => { d.profiles[0].focal = 'x'; }), 'modèle de traînée, unité de clic, plan focal inconnus → refusés');
  check(ex((d) => { d.folders = [{ id: 'a', name: 'x', spots: [] }]; }) && ex((d) => { d.folders = [{ id: 'a' }]; }), 'dossier sans emplacement → refusé');
  const f = good(); f.data.theme = 'neon'; f.data.unit = 'yards'; f.data.wind = { speed: 1e9, dir: 'est' }; f.data.site = 400; f.data.dist = 0; f.data.activeId = 'inconnu'; f.data.folderId = 'inconnu';
  f.data.folders[0].spots[0].targets.push({ id: 'z', name: 'Trop loin', dist: 0 }, { id: 'y', name: 'NaN', dist: 'x' }, null);
  f.data.presets = ['a']; f.data.table = { from: 'x', to: 120, step: 0, cols: 'v' }; f.data.azimuth = 999; f.data.weather = { T: 500, P: 'x', RH: 78, at: 'hier' };
  const n = sanitize(f);
  check(n.theme === 'dark' && n.unit === 'clicks' && n.wind.speed === 0 && n.wind.dir === 0 && n.site === 0 && n.dist === 100 && n.azimuth === null, 'champs invalides remplacés par les valeurs par défaut', `thème ${n.theme}, unité ${n.unit}, vent ${n.wind.speed}`);
  check(n.activeId === n.profiles[0].id && n.folderId === n.folders[0].id && n.folders[0].spots[0].targets.length === 2, 'sélection inconnue → premier élément ; cibles invalides retirées', `${n.folders[0].spots[0].targets.length} cibles`);
  check(JSON.stringify(n.presets) === '[50,75,100,125,150]' && n.table.from === 50 && n.table.step === 10 && n.table.cols.join() === 'v,up,side' && n.weather.T === 15 && Number.isFinite(n.weather.at), 'préréglages, tableau et météo invalides → valeurs par défaut');
  const h = JSON.parse('{"v":1,"profiles":[' + JSON.stringify(czProfile()) + '],"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"extra":"x"}');
  const hn = sanitize(h);
  check(({}).polluted === undefined && !('extra' in hn), 'entrée hostile (__proto__, champs inconnus) : pas de pollution, champs inconnus ignorés');
  check(Object.keys(sanitize(good())).sort().join() === Object.keys(defaults()).sort().join(), 'état restauré : exactement les champs attendus par l\'application');
}
{
  const p = czProfile();
  check(JSON.stringify(reticleOf(p)) === '{"style":"ticks","unit":"mrad","mag":null,"magRef":null}', 'ancien profil sans réticule : dessin « traits », unité = celle du clic');
  check(reticleOf({ ...p, clickUnit: 'moa' }).unit === 'moa' && reticleOf({ ...p, reticle: { style: 'zzz', unit: 'q', mag: -1, magRef: 'x' } }).style === 'ticks', 'réglages de réticule invalides → valeurs par défaut');
}

// ------------------------------------------------------------------ E. étape 3
console.log('\nE. Étape 3 : dérive gyroscopique, paliers de BC, Coriolis');
{
  const cz = czProfile(), e0 = toEngine(cz);
  check(cz.spin === 'off' && Array.isArray(cz.bcBands) && cz.bcBands.length === 0 && defaults().coriolis.on === false && defaults().coriolis.lat === null,
    'par défaut : dérive gyroscopique et paliers désactivés, Coriolis désactivé et sans latitude');
  const sh = B.shot(e0, B.makeZero(e0), { atm: { T: 15, P: 1000, RH: 78 }, wind: { speed: 0, dir: 0 }, eps: 0 }, 100);
  check(e0.spin === 0 && e0.drag.bc === 0.132 && !e0.drag.bands && Math.round(B.mradToClicks(sh.elev, e0.click)) === 22 && sh.wind === 0,
    'profil par défaut → moteur : chiffres de l\'étape 2 inchangés (100 m = 22 clics, aucune dérive sans vent)', `${B.mradToClicks(sh.elev, e0.click).toFixed(2)} clics`);
  const bp = { ...cz, bcBands: [{ v: 600, bc: 0.2 }, { v: 800, bc: 0.25 }, { v: 'x', bc: 0.1 }, null, { v: 500, bc: 0 }] };
  check(JSON.stringify(bandsOf(bp)) === '[{"v":800,"bc":0.25},{"v":600,"bc":0.2}]', 'paliers utilisables : lignes invalides écartées, tri par vitesse décroissante');
  check(bandsOf({ ...cz, bcBands: [{ v: 600, bc: 0.2 }] }).length === 0 && bandsOf({ ...cz, bcBands: 'x' }).length === 0 && bandsOf({}).length === 0, 'un seul palier, valeur non liste ou absente → BC unique');
  const eb = toEngine({ ...cz, bcBands: [{ v: 600, bc: 0.2 }, { v: 800, bc: 0.25 }], spin: 'left' });
  check(eb.drag.bands.length === 2 && eb.drag.bands[0].v === 800 && eb.drag.bc === undefined && eb.spin === -1 && toEngine({ ...cz, spin: 'right' }).spin === 1 && toEngine({ ...cz, spin: 'zzz' }).spin === 0 && toEngine({ ...cz, spin: undefined }).spin === 0,
    'profil → moteur : paliers à la place du BC, rayures à gauche = −1, à droite = +1, valeur inconnue ou absente = 0');
  // Coriolis : actif seulement si activé ET latitude ET cap connus
  const C = (c, az) => coriolisOf({ coriolis: c, azimuth: az });
  check(C({ on: true, lat: 45, az: 0 }, 90).active && !C({ on: false, lat: 45 }, 90).active && !C({ on: true, lat: null }, 90).active && !C({ on: true, lat: 45 }, null).active && !C(undefined, 90).active && !C({ on: 'oui', lat: 45 }, 90).active,
    'Coriolis actif seulement si activé ET latitude ET cap de tir renseignés');
  check(C({ on: true, lat: 45 }, 360).az === 0 && C({ on: true, lat: 91 }, 10).lat === null && !C({ on: true, lat: 91 }, 10).active && C({ on: true, lat: -33.5 }, 10).lat === -33.5, 'cap 360° = 0° ; latitude hors −90…90 ignorée ; sud négatif accepté');
}
{
  const s = defaults();
  s.coriolis = { on: true, lat: 47.3 }; s.azimuth = 135; Object.assign(s.profiles[0], { spin: 'left', bcBands: [{ v: 700, bc: 0.3 }, { v: 400, bc: 0.25 }] });
  const file = exportData(s), txt = JSON.stringify(file);
  check(!/47\.3|"lat"/.test(txt) && Object.keys(file.data.coriolis).join() === 'on' && file.data.coriolis.on === true, 'sauvegarde : Coriolis « activé » seulement, la latitude n\'est pas écrite', JSON.stringify(file.data.coriolis));
  check(s.coriolis.lat === 47.3, 'l\'export ne modifie pas l\'état en mémoire');
  const back = sanitize(JSON.parse(txt));
  check(back.coriolis.on === true && back.coriolis.lat === null && back.azimuth === 135, 'restauration : activé conservé, latitude à redemander, cap de tir conservé');
  check(JSON.stringify(back.profiles[0]) === JSON.stringify(s.profiles[0]) && back.profiles[0].spin === 'left' && back.profiles[0].bcBands.length === 2, 'aller-retour : dérive gyroscopique et paliers identiques');
  check(sanitize({ ...JSON.parse(txt).data, coriolis: { on: true, lat: -33.5 } }).coriolis.lat === -33.5, 'un fichier écrit à la main avec une latitude valide la garde');
}
{
  const good = () => JSON.parse(JSON.stringify(exportData(defaults())));
  const ex = (mut) => { const f = good(); mut(f.data); return throws(() => sanitize(f)); };
  const ok = (mut) => { const f = good(); mut(f.data); return sanitize(f); };
  const b = (...a) => a.map(([v, bc]) => ({ v, bc }));
  check(ex((d) => { d.profiles[0].spin = 'both'; }) && ok((d) => { d.profiles[0].spin = 3; }).profiles[0].spin === 'off', 'dérive gyroscopique inconnue → refusée ; valeur non textuelle → « désactivée »');
  check(ex((d) => { d.profiles[0].bcBands = b([700, 0.3]); }) && ex((d) => { d.profiles[0].bcBands = b([700, 0.3], [700, 0.28]); }) && ex((d) => { d.profiles[0].bcBands = b([700, 0.3], [600, 0.29], [500, 0.28], [400, 0.27], [300, 0.26]); }),
    'paliers : un seul, deux à la même vitesse, plus de 4 → refusés');
  check(ex((d) => { d.profiles[0].bcBands = b([700, 0], [500, 0.3]); }) && ex((d) => { d.profiles[0].bcBands = b([0, 0.3], [500, 0.3]); }) && ex((d) => { d.profiles[0].bcBands = [{ v: 'x', bc: 'y' }, { v: 1, bc: 1 }]; }) && ex((d) => { d.profiles[0].bcBands = 'x'; }) && ex((d) => { d.profiles[0].bcBands = [null, null]; }),
    'paliers : BC nul, vitesse nulle, texte, valeur non liste, éléments nuls → refusés');
  check(JSON.stringify(ok((d) => { d.profiles[0].bcBands = b([400, 0.25], [700, 0.3]); }).profiles[0].bcBands) === '[{"v":700,"bc":0.3},{"v":400,"bc":0.25}]' && ok((d) => { d.profiles[0].bcBands = null; }).profiles[0].bcBands.length === 0, 'paliers valides triés par vitesse décroissante ; null = aucun');
  const old = ok((d) => { delete d.coriolis; delete d.profiles[0].spin; delete d.profiles[0].bcBands; });
  check(old.profiles[0].spin === 'off' && old.profiles[0].bcBands.length === 0 && old.coriolis.on === false && old.coriolis.lat === null, 'sauvegarde d\'avant l\'étape 3 : champs manquants remplacés par leurs valeurs par défaut');
  const h = (c) => ok((d) => { d.coriolis = c; }).coriolis;
  check(JSON.stringify([h('x'), h({ on: 'true', lat: 'x' }), h({ on: true, lat: 123 }), h(null)]) === JSON.stringify([{ on: false, lat: null }, { on: false, lat: null }, { on: true, lat: null }, { on: false, lat: null }]), 'réglage Coriolis invalide dans un fichier → valeurs par défaut');
  check(Object.keys(sanitize(good())).sort().join() === Object.keys(defaults()).sort().join() && throws(() => checkBands(5, 'x')), 'état restauré : toujours exactement les champs attendus');
}

// ------------------------------------------------------------------ F. courbe de traînée personnalisée
console.log('\nF. Courbe de traînée personnalisée');
{
  const cz = czProfile(), pts = (m) => m.map(([a, b]) => ({ m: a, cd: b }));
  const five = [[0.5, 0.15], [0.9, 0.17], [1, 0.4], [1.5, 0.38], [2, 0.33]];
  check(Array.isArray(cz.dragCurve) && cz.dragCurve.length === 0 && curveOf(cz).length === 0 && toEngine(cz).drag.curve === undefined && toEngine(cz).drag.bc === 0.132,
    'par défaut : pas de courbe, le moteur reçoit le BC comme avant');
  const txt = (rows) => rows.map(([a, b]) => `${a} ${b}`).join('\n');
  check(JSON.stringify(parseCurve(txt(five))) === JSON.stringify(pts(five)), 'lecture : une paire « Mach Cd » par ligne');
  // formats acceptés
  const same = (t) => JSON.stringify(parseCurve(t)) === JSON.stringify(pts(five));
  check(same('0.5;0.15\n0.9;0.17\n1;0.4\n1.5;0.38\n2;0.33') && same('0,5;0,15\n0,9;0,17\n1;0,4\n1,5;0,38\n2;0,33') && same('0.5\t0.15\n0.9\t0.17\n1\t0.4\n1.5\t0.38\n2\t0.33'),
    'lecture : séparateurs « ; » et tabulation, décimale « , » ou « . »');
  check(same('0.5,0.15\n0.9,0.17\n1,0.4\n1.5,0.38\n2,0.33') && same('0.5, 0.15\n0.9, 0.17\n1, 0.4\n1.5, 0.38\n2, 0.33') && same('  0.5   0.15  \r\n0.9 0.17\r\n1 0.4\r\n1.5 0.38\r\n2 0.33\r\n'),
    'lecture : CSV avec virgule, virgule + espace, espaces multiples, fins de ligne Windows');
  check(same('Mach;Cd\n# commentaire\n0.5 0.15\n\n// autre\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33') && same('mach, cd\n0.5, 0.15\n0.9, 0.17\n1, 0.4\n1.5, 0.38\n2, 0.33'),
    'lecture : en-tête, commentaires et lignes vides ignorés');
  check(JSON.stringify(parseCurve(txt([[2, 0.33], [0.5, 0.15], [1.5, 0.38], [1, 0.4], [0.9, 0.17]]))) === JSON.stringify(pts(five)), 'lecture : points dans le désordre → triés par Mach');
  const msg = (t) => { try { parseCurve(t); return ''; } catch (e) { return e.message; } };
  check(/Ligne 3/.test(msg('0.5 0.15\n0.9 0.17\n1 abc\n1.5 0.38\n2 0.33')) && /Ligne 2/.test(msg('0.5 0.15\n0.9 0.17 0.3\n1 0.4\n1.5 0.38\n2 0.33')) && /Ligne 2/.test(msg('0.5 0.15\n0.9\n1 0.4\n1.5 0.38\n2 0.33')),
    'erreurs : ligne illisible, trois nombres ou un seul → refusées avec le numéro de ligne');
  check(/Ligne 2.*Mach/.test(msg('0.5 0.15\n9 0.17\n1 0.4\n1.5 0.38\n2 0.33')) && /Ligne 1.*Cd/.test(msg('0.5 5\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33')) && /Ligne 1.*Cd/.test(msg('0.5 0\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33')) && /Ligne 1.*Mach/.test(msg('-1 0.2\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33')),
    'erreurs : Mach hors 0–6, Cd hors 0.01–2 (dont zéro et négatif) → refusés');
  check(/en double/.test(msg('0.5 0.15\n0.9 0.17\n1 0.4\n1 0.38\n2 0.33')) && /au moins 5/.test(msg('0.5 0.15\n0.9 0.17\n1 0.4\n2 0.33')) && /au moins 5/.test(msg('')) && /au moins 5/.test(msg(null)) && /au moins 5/.test(msg('Mach Cd\n# rien')),
    'erreurs : Mach en double, moins de 5 points, texte vide ou nul → refusés');
  check(/0\.5abc|lisible/.test(msg('0.5abc 0.15\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33')) && /lisible/.test(msg('1e-1 0.15\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33')) && /lisible/.test(msg('0.5 NaN\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33')) && /lisible/.test(msg('0.5 Infinity\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33')),
    'erreurs : nombre à moitié lisible, notation scientifique, NaN, Infinity → refusés (rien n\'est deviné)');
  const many = Array.from({ length: MAX_CURVE + 1 }, (_, i) => `${(i * 0.025).toFixed(3)} 0.3`).join('\n');
  check(/200 points au maximum/.test(msg(many)) && parseCurve(many.split('\n').slice(0, MAX_CURVE).join('\n')).length === MAX_CURVE, `${MAX_CURVE} points au maximum, ${MAX_CURVE} acceptés`);
  // curveOf : tolérant, jamais d'exception
  check(curveOf({ ...cz, dragCurve: pts(five) }).length === 5 && curveOf({ ...cz, dragCurve: pts(five).slice(0, 4) }).length === 0 && curveOf({ ...cz, dragCurve: 'x' }).length === 0 && curveOf({}).length === 0,
    'curveOf : 5 points valides → courbe ; moins de 5, valeur non liste ou absente → aucune');
  check(JSON.stringify(curveOf({ ...cz, dragCurve: [...pts(five), { m: 'x', cd: 1 }, null, { m: 3, cd: 0 }].reverse() })) === JSON.stringify(pts(five)), 'curveOf : lignes invalides écartées, tri par Mach');
  check(curveOf({ ...cz, dragCurve: [...pts(five), { m: 1, cd: 0.3 }] }).length === 0, 'curveOf : deux points au même Mach → courbe inutilisable (jamais de division par zéro dans le moteur)');
  // profil → moteur : priorité courbe > paliers > BC
  const both = { ...cz, dragCurve: pts(five), bcBands: [{ v: 600, bc: 0.2 }, { v: 800, bc: 0.25 }] }, eb = toEngine(both);
  check(JSON.stringify(eb.drag) === JSON.stringify({ curve: five }) && eb.drag.bc === undefined && eb.drag.bands === undefined && toEngine({ ...both, dragCurve: [] }).drag.bands.length === 2,
    'profil → moteur : la courbe prime sur les paliers et le BC ; courbe vidée → paliers de nouveau utilisés');
  // couverture
  const hi1 = pts([[1, 0.4], [1.5, 0.38], [2, 0.33], [2.5, 0.3], [3, 0.28]]), i1 = curveInfo(pts(five), 2.4), i2 = curveInfo(pts(five), 1.5), i3 = curveInfo(hi1, 2.4);
  check(i1.aboveTop && !i2.aboveTop && !i1.noSubsonic && i3.noSubsonic && !i3.aboveTop && i1.lo === 0.5 && i1.hi === 2 && i1.n === 5,
    'couverture : V0 au-dessus de la table, et table qui ne descend pas jusqu\'au subsonique, signalés', JSON.stringify([i1, i3]));
}
{
  const s = defaults(), five = [[0.5, 0.15], [0.9, 0.17], [1, 0.4], [1.5, 0.38], [2, 0.33]];
  s.profiles[0].dragCurve = five.map(([m, cd]) => ({ m, cd }));
  const txt = JSON.stringify(exportData(s)), back = sanitize(JSON.parse(txt));
  check(JSON.stringify(back.profiles[0]) === JSON.stringify(s.profiles[0]) && back.profiles[0].dragCurve.length === 5, 'aller-retour sauvegarde : courbe identique');
  const good = () => JSON.parse(JSON.stringify(exportData(defaults())));
  const ex = (mut) => { const f = good(); mut(f.data); return throws(() => sanitize(f)); };
  const ok = (mut) => { const f = good(); mut(f.data); return sanitize(f); };
  const c = (rows) => rows.map(([m, cd]) => ({ m, cd }));
  check(ex((d) => { d.profiles[0].dragCurve = c(five.slice(0, 4)); }) && ex((d) => { d.profiles[0].dragCurve = c([...five, [1, 0.3]]); }) && ex((d) => { d.profiles[0].dragCurve = 'x'; }) && ex((d) => { d.profiles[0].dragCurve = { m: 1 }; }),
    'sauvegarde : moins de 5 points, Mach en double, texte, objet → refusés');
  check(ex((d) => { d.profiles[0].dragCurve = c([...five.slice(0, 4), [2, 0]]); }) && ex((d) => { d.profiles[0].dragCurve = c([...five.slice(0, 4), [9, 0.3]]); }) && ex((d) => { d.profiles[0].dragCurve = [...c(five.slice(0, 4)), null]; }) && ex((d) => { d.profiles[0].dragCurve = [...c(five.slice(0, 4)), { m: 'x', cd: 'y' }]; }) && ex((d) => { d.profiles[0].dragCurve = c(Array.from({ length: 201 }, (_, i) => [i * 0.02, 0.3])); }),
    'sauvegarde : Cd nul, Mach hors 0–6, élément nul ou non numérique, plus de 200 points → refusés');
  check(JSON.stringify(ok((d) => { d.profiles[0].dragCurve = c([...five].reverse()); }).profiles[0].dragCurve) === JSON.stringify(c(five)) && ok((d) => { d.profiles[0].dragCurve = null; }).profiles[0].dragCurve.length === 0 && ok((d) => { d.profiles[0].dragCurve = []; }).profiles[0].dragCurve.length === 0,
    'sauvegarde : courbe triée par Mach ; null ou vide = aucune courbe');
  const old = ok((d) => { delete d.profiles[0].dragCurve; });
  check(old.profiles[0].dragCurve.length === 0 && throws(() => checkCurve(5, 'x')) && JSON.stringify(checkCurve(undefined)) === '[]', 'sauvegarde d\'avant la courbe : champ absent → aucune courbe');
  const pol = ok((d) => { d.profiles[0].dragCurve = [{ m: 0.5, cd: 0.15, extra: 'x', __proto__: { m: 9 } }, ...c(five.slice(1))]; }).profiles[0].dragCurve;
  check(pol.every((r) => Object.keys(r).sort().join() === 'cd,m'), 'sauvegarde : seuls Mach et Cd sont conservés dans chaque point');
}

// ------------------------------------------------------------------ T. thèmes
console.log('\nT. Thèmes');
{
  const root = new URL('..', import.meta.url), css = readFileSync(new URL('css/app.css', root), 'utf8'), app = readFileSync(new URL('js/app.js', root), 'utf8');
  const blockOf = (t) => (css.match(t === 'dark' ? /:root, \[data-theme=dark\] \{([^}]*)\}/ : new RegExp(`\\[data-theme=${t}\\] \\{([^}]*)\\}`)) || [])[1];
  const vars = (b) => Object.fromEntries([...b.matchAll(/--([a-z0-9]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const V = Object.fromEntries(THEMES.map((t) => [t, blockOf(t) ? vars(blockOf(t)) : null]));
  const names = Object.keys(V.dark || {});
  check(THEMES.length === 7 && THEMES.every((t) => V[t]), 'chaque thème a son bloc CSS', THEMES.join(', '));
  const missing = THEMES.flatMap((t) => names.filter((n) => !(n in V[t])).map((n) => `${t}:${n}`));
  check(names.length >= 22 && missing.length === 0, 'chaque thème définit toutes les variables de couleur', `${names.length} variables${missing.length ? ', manque ' + missing.join(' ') : ''}`);
  const hex6 = (h) => (/^#[0-9a-f]{3}$/i.test(h) ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h).toLowerCase();   // #000 = #000000
  check(THEMES.every((t) => hex6(V[t].bg) === hex6(THEME_META[t])), 'couleur de la barre du navigateur = fond du thème', THEMES.filter((t) => hex6(V[t].bg) !== hex6(THEME_META[t])).join(','));
  const ui = [...app.match(/const themes = \[(.*?)\];/)[1].matchAll(/\['(\w+)',/g)].map((m) => m[1]);
  check(ui.join() === THEMES.join(), "le sélecteur de l'écran Plus propose exactement les thèmes existants", ui.join(', '));
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // texte et chiffres sur le fond et sur les cartes : 4.5:1 (AA) ; bouton plein : texte du bouton sur sa couleur
  const bad = [];
  for (const t of THEMES) {
    for (const k of ['tx', 'mu', 'up', 'sd', 'warn', 'err']) for (const bg of ['bg', 's1']) if (cr(V[t][k], V[t][bg]) < 4.5) bad.push(`${t}:${k}/${bg} ${cr(V[t][k], V[t][bg]).toFixed(1)}`);
    if (cr(V[t].btnfg, V[t].btn) < 4.5) bad.push(`${t}:bouton ${cr(V[t].btnfg, V[t].btn).toFixed(1)}`);
    if (cr(V[t].segfg, V[t].seg) < 4.5) bad.push(`${t}:sélecteur ${cr(V[t].segfg, V[t].seg).toFixed(1)}`);
  }
  check(bad.length === 0, 'contrastes ≥ 4.5:1 (texte, chiffres, avertissements, boutons) dans tous les thèmes', bad.join(' ; ') || `${THEMES.length} thèmes`);
  const colour = THEMES.filter((t) => t !== 'eink');       // l'e-ink est monochrome par conception
  check(colour.every((t) => hex6(V[t].up) !== hex6(V[t].sd)), 'HAUT et DÉRIVE ont une couleur différente dans chaque thème en couleur', colour.length + ' thèmes');
  check(sanitize({ v: 1, profiles: [czProfile()], theme: 'marine' }).theme === 'marine' && sanitize({ v: 1, profiles: [czProfile()], theme: 'neon' }).theme === 'dark', 'sauvegarde : thème connu conservé, inconnu → sombre');
}

// ------------------------------------------------------------------ G. Terrain (étape 4)
console.log('\nG. Terrain (étape 4)');
const rng = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
{
  const at = (a, b, g, rot = 0) => T.attitude({ alpha: a, beta: b, gamma: g }, rot);
  const is = (o, h, p, r) => near(o.heading, h, 1e-6) && near(o.pitch, p, 1e-6) && near(o.roll, r, 1e-6);
  const show = (o) => `${o.heading.toFixed(2)}° / ${o.pitch.toFixed(2)}° / ${o.roll.toFixed(2)}°`;
  // Cas calculés à la main (convention W3C : x droite, y haut, z vers l'utilisateur ; la caméra arrière regarde vers −z)
  check(is(at(0, 90, 0), 0, 0, 0) && is(at(270, 90, 0), 90, 0, 0) && is(at(180, 90, 0), 180, 0, 0) && is(at(90, 90, 0), 270, 0, 0),
    'appareil debout : α = 0, 270, 180, 90° → cap nord, est, sud, ouest (le cap est 360° − α)', [at(0, 90, 0), at(270, 90, 0), at(180, 90, 0), at(90, 90, 0)].map((o) => o.heading.toFixed(0)).join(', '));
  check(is(at(0, 100, 0), 0, 10, 0) && is(at(0, 80, 0), 0, -10, 0), 'penché en arrière de 10° (β = 100°) : la visée monte de 10° ; en avant (β = 80°) : elle descend');
  check(near(at(0, 0, 0).pitch, -90, 1e-6) && near(at(0, 180, 0).pitch, 90, 1e-6), 'à plat écran vers le haut : la caméra regarde vers le bas (−90°) ; écran vers le bas : vers le haut');
  check(is(at(90, 80, -90), 0, 0, 10), 'appareil debout vers le nord, côté droit relevé de 10° : roulis +10°', show(at(90, 80, -90)));
  check(is(at(90, 0, -90, 90), 0, 0, 0) && near(at(90, 0, -90, 0).roll, 90, 1e-6) && is(at(270, 0, 90, 270), 0, 0, 0),
    'écran en paysage (rotation 90° ou 270°) : cap et roulis justes ; sans la rotation d\'écran on lirait 90° de roulis', show(at(90, 0, -90, 90)));
  const rnd = rng(7); let worst = 0;
  for (let i = 0; i < 300; i++) {
    const o = { alpha: rnd() * 360, beta: rnd() * 360 - 180, gamma: rnd() * 180 - 90 }, rot = [0, 90, 180, 270][i % 4], R = T.sensorMatrix(o), a = T.attitude(o, rot), F = T.frame(a), th = rot * Math.PI / 180;
    const mul = (v) => [0, 1, 2].map((k) => R[k][0] * v[0] + R[k][1] * v[1] + R[k][2] * v[2]);
    const want = { f: mul([0, 0, -1]), right: mul([Math.cos(th), -Math.sin(th), 0]), up: mul([Math.sin(th), Math.cos(th), 0]) };
    for (const k of ['f', 'right', 'up']) for (let j = 0; j < 3; j++) worst = Math.max(worst, Math.abs(F[k][j] - want[k][j]));
  }
  check(worst < 1e-9, 'attitude → repère de la caméra : identique à la matrice des capteurs (300 orientations, 4 rotations d\'écran)', `écart ${worst.toExponential(1)}`);
  const R2 = T.sensorMatrix({ alpha: 33, beta: 71, gamma: -12 }), cols = [0, 1, 2].map((j) => [R2[0][j], R2[1][j], R2[2][j]]);
  check(cols.every((c) => near(Math.hypot(...c), 1, 1e-12)) && near(cols[0][0] * cols[1][0] + cols[0][1] * cols[1][1] + cols[0][2] * cols[1][2], 0, 1e-12), 'matrice des capteurs : orthonormée');
}
{
  const sv = { w: 1600, h: 1200, fov: 66, heading: 90, pitch: 0, roll: 0 }, fo = T.focalPx(1600, 1200, 66);
  const c = T.aim(sv, 0.5, 0.5), re = T.aim(sv, 1, 0.5), le = T.aim(sv, 0, 0.5), up = T.aim(sv, 0.5, 0), dn = T.aim(sv, 0.5, 1);
  check(near(c.az, 90, 1e-9) && near(c.el, 0, 1e-9), 'le centre de la photo est dans la direction du cap', `${c.az.toFixed(3)}°, ${c.el.toFixed(3)}°`);
  check(near(re.az, 90 + 33, 1e-9) && near(le.az, 90 - 33, 1e-9), 'bord droit : cap + fov/2 (à droite = sens horaire), bord gauche : cap − fov/2', `${re.az.toFixed(2)}°, ${le.az.toFixed(2)}°`);
  check(up.el > 0 && dn.el < 0 && near(up.el, -dn.el, 1e-9) && near(up.el, Math.atan(600 / fo) * 180 / Math.PI, 1e-9), 'haut de la photo : site positif ; bas : négatif ; symétrique', `${up.el.toFixed(2)}°`);
  const por = { w: 900, h: 1600, fov: 66, heading: 0, pitch: 0, roll: 0 };
  check(near(T.aim(por, 0.5, 0).el, 33, 1e-9), 'photo en portrait : le champ de vision est celui du grand côté (haut de l\'image à fov/2)');
  check(near(T.aim({ ...sv, pitch: 10 }, 0.5, 0.5).el, 10, 1e-9) && T.aim({ ...sv, pitch: 10 }, 0.5, 0.3).el > 10, 'appareil incliné de 10° : le centre est à 10° de site, et plus haut dans l\'image = plus haut');
  check(T.aim({ ...sv, roll: 10 }, 1, 0.5).el > 3 && T.aim({ ...sv, roll: -10 }, 1, 0.5).el < -3 && T.aim({ ...sv, roll: 10 }, 0, 0.5).el < -3, 'roulis +10° : le côté droit de l\'image est plus haut que l\'horizon, le gauche plus bas');
  const rnd = rng(11); let worst = 0, n = 0;
  for (let i = 0; i < 500; i++) {
    const s2 = { w: rnd() < 0.5 ? 1600 : 900, h: rnd() < 0.5 ? 1200 : 1600, fov: 40 + rnd() * 50, heading: rnd() * 360, pitch: rnd() * 120 - 60, roll: rnd() * 60 - 30 };
    const u = rnd(), v = rnd(), a = T.aim(s2, u, v), p = T.project(s2, a.az, a.el);
    if (!p) continue; n++; worst = Math.max(worst, Math.abs(p.u - u), Math.abs(p.v - v));
  }
  check(n > 400 && worst < 1e-9, 'pixel → direction → pixel : retour exact (500 relevés au hasard)', `${n} cas, écart ${worst.toExponential(1)}`);
  check(T.project(sv, 270, 0) === null && T.project(sv, 90, 89.9) !== undefined, 'une direction derrière l\'appareil n\'a pas de pixel (null)');
}
{
  const p = T.place(100, 0, 0), q = T.place(100, 90, 30), r = T.place(200, 180, -10);
  check(near(p.ground, 100, 1e-9) && near(p.north, 100, 1e-9) && near(p.east, 0, 1e-9) && near(p.h, 0, 1e-9), 'cible au nord à site 0 : à 100 m devant, aucun dénivelé');
  check(near(q.ground, 100 * Math.cos(Math.PI / 6), 1e-9) && near(q.h, 50, 1e-9) && near(q.east, q.ground, 1e-9) && near(q.north, 0, 1e-9), 'D = 100 m à l\'est et +30° : distance horizontale D·cos(site) = 86.6 m, dénivelé D·sin(site) = +50 m', `${q.ground.toFixed(1)} m, ${q.h.toFixed(1)} m`);
  check(r.north < 0 && r.h < 0 && near(Math.hypot(r.ground, r.h), 200, 1e-9), 'au sud, en contrebas : au sud et plus bas ; la distance mesurée est conservée');
}
// ---- relevé synthétique : cibles à des positions connues, retrouvées à partir de leurs seuls pixels
{
  const rnd = rng(2026); let worst = 0, worstTap = 0, cnt = 0;
  for (let i = 0; i < 300; i++) {
    const sv = { w: i % 2 ? 1600 : 900, h: i % 2 ? 1200 : 1600, fov: 55 + rnd() * 25, heading: rnd() * 360, pitch: rnd() * 30 - 15, roll: rnd() * 10 - 5, marks: [] };
    for (let k = 0; k < 5; k++) {
      const az = sv.heading + rnd() * 30 - 15, el = sv.pitch + rnd() * 14 - 7, D = 40 + rnd() * 360, truth = T.place(D, az, el), px = T.project(sv, az, el);
      if (!px || px.u < 0 || px.u > 1 || px.v < 0 || px.v > 1) continue;
      const rec = (g) => { const u = Math.round(px.u * g) / g, v = Math.round(px.v * g) / g, a = T.aim(sv, u, v), q = T.place(D, a.az, a.el); return Math.hypot(q.east - truth.east, q.north - truth.north, q.h - truth.h) / D; };
      worst = Math.max(worst, rec(10000)); worstTap = Math.max(worstTap, rec(390)); cnt++;       // 10000 = valeur enregistrée ; 390 = un toucher sur un écran de 390 px
    }
  }
  check(cnt > 1000 && worst < 0.001, `${cnt} cibles à positions connues retrouvées à ± 0.1 % (pixels enregistrés)`, `pire écart ${(worst * 100).toFixed(3)} % de la distance`);
  check(worstTap < 0.02, 'idem avec la précision d\'un toucher du doigt (1 px d\'un écran de 390 px) : ± 2 %', `pire écart ${(worstTap * 100).toFixed(2)} %`);
}
{
  const base = { w: 1600, h: 1200, fov: 66, heading: 120, pitch: 3, roll: 1, marks: [] }, tg = [[100, 105, 2], [150, 125, -3], [200, 135, 1]].map(([D, az, el]) => ({ D, az, el, px: T.project(base, az, el) }));
  const pos = (sv) => tg.map((t) => { const a = T.aim(sv, t.px.u, t.px.v); return { a, p: T.place(t.D, a.az, a.el) }; });
  const ref = pos(base), d = (L, i, j) => Math.hypot(L[i].p.east - L[j].p.east, L[i].p.north - L[j].p.north, L[i].p.h - L[j].p.h);
  const wrongHead = pos({ ...base, heading: base.heading + 8 }), sep = (L) => L[2].a.az - L[0].a.az;
  check([[0, 1], [0, 2], [1, 2]].every(([i, j]) => near(d(ref, i, j), d(wrongHead, i, j), 1e-9)), 'cap faux de 8° : le croquis tourne mais les distances entre cibles ne changent pas');
  const wrongFov = pos({ ...base, fov: 66 * 1.03 });
  check(Math.abs(sep(wrongFov) / sep(ref) - 1) < 0.04, 'champ de vision faux de 3 % : l\'écart angulaire entre cibles change de moins de 4 %', `${((sep(wrongFov) / sep(ref) - 1) * 100).toFixed(1)} %`);
  const wrongPitch = pos({ ...base, pitch: base.pitch + 1 }), shifts = ref.map((r, i) => wrongPitch[i].a.el - r.a.el);
  check(shifts.every((x) => Math.abs(x - 1) < 0.06), 'inclinaison fausse de 1° : tous les angles de site se décalent d\'environ 1° (≈ ± 1° annoncé)', shifts.map((x) => x.toFixed(2)).join(', '));
}
// ---- étalonnage du champ de vision
{
  const A = { u: 0.15, v: 0.4 }, B = { u: 0.85, v: 0.55 }, ang = T.angleBetween(1600, 1200, 70, A, B);
  check(near(T.calibrateFov(1600, 1200, A, B, ang), 70, 1e-6), 'étalonnage : le champ de vision de 70° est retrouvé à partir de l\'angle entre deux points', `${ang.toFixed(3)}° → ${T.calibrateFov(1600, 1200, A, B, ang).toFixed(5)}°`);
  check(near(T.angleOfSize(2, 100), 1.1459, 1e-3) && near(T.angleOfSize(10, 10), 53.13, 1e-2), 'angle d\'un objet de 2 m à 100 m : 1.146° (≈ 20 mrad) ; de 10 m à 10 m : 53.13°');
  check(Number.isNaN(T.calibrateFov(1600, 1200, A, B, 0.5)) && Number.isNaN(T.calibrateFov(1600, 1200, A, B, 120)) && Number.isNaN(T.calibrateFov(1600, 1200, A, B, 0)) && Number.isNaN(T.calibrateFov(1600, 1200, A, B, NaN)), 'angle impossible (trop petit, trop grand, nul, vide) → NaN : rien n\'est deviné');
  const truth = { w: 1600, h: 1200, fov: 70, heading: 10, pitch: 0, roll: 0, marks: [] }, px = T.project(truth, 20, 2), wrong = T.place(100, ...Object.values(T.aim({ ...truth, fov: 60 }, px.u, px.v)));
  const fixed = T.calibrateFov(1600, 1200, T.project(truth, -10, 0), T.project(truth, 30, 0), 40), good = T.aim({ ...truth, fov: fixed }, px.u, px.v);
  check(near(fixed, 70, 1e-6) && near(good.az, 20, 1e-6) && Math.abs(T.aim({ ...truth, fov: 60 }, px.u, px.v).az - 20) > 0.5, 'avec le bon champ de vision, la cible est retrouvée ; avec 60° au lieu de 70°, elle est décalée de plus de 0.5°', `${wrong.east.toFixed(1)} m contre ${good.az.toFixed(3)}°`);
}
// ---- lissage des capteurs
{
  const s = T.smooth([{ heading: 359, pitch: 1, roll: -1 }, { heading: 1, pitch: 2, roll: 1 }, { heading: 0, pitch: 3, roll: 0 }]);
  check(s && (near(s.heading, 0, 1e-6) || near(s.heading, 360, 1e-6)) && near(s.pitch, 2, 1e-9) && near(s.roll, 0, 1e-9) && s.n === 3, 'moyenne de lectures : 359°, 1° et 0° donnent 0° (moyenne circulaire, pas 120°)', s && s.heading.toFixed(3));
  check(near(T.smooth([{ heading: 10, pitch: 0, roll: 0 }, { heading: 10, pitch: 0, roll: 0 }]).spread, 0, 1e-9) && T.smooth([{ heading: 10, pitch: 0, roll: 0 }, { heading: 16, pitch: 0, roll: 0 }]).spread > 2.9 && T.smooth([]) === null, 'dispersion : nulle si immobile, 3° pour deux lectures écartées de 6° ; aucune lecture → null');
  check(Math.abs(Math.abs(T.smooth([{ heading: 0, pitch: 0, roll: 179 }, { heading: 0, pitch: 0, roll: -179 }]).roll) - 180) < 1e-6, 'roulis voisin de ±180° : moyenne circulaire aussi');
}
// ---- textes et pas « ronds »
{
  check(T.signed(3.24) === '+3.2' && T.signed(-3.26) === '−3.3' && T.signed(0) === '0.0' && T.signed(-0.04) === '0.0' && T.signed(12.5, 0) === '+13', 'signe et décimales : +3.2, −3.3, 0.0 (jamais −0.0)');
  check(T.bearing(87) === '87° (est)' && T.bearing(359.6) === '0° (nord)' && T.bearing(-90) === '270° (ouest)', 'cap en degrés et point cardinal', `${T.bearing(87)}, ${T.bearing(359.6)}`);
  check(T.niceStep(150, 5) === 50 && T.niceStep(10, 5) === 2 && T.niceStep(3, 5) === 1 && T.niceStep(1000, 4) === 500 && T.niceStep(0.8, 4) === 0.2 && T.niceStep(60, 5) === 20, 'pas des graduations : 1, 2 ou 5 × 10^k', [150, 10, 3, 1000, 0.8, 60].map((x) => T.niceStep(x, x === 1000 || x === 0.8 ? 4 : 5)).join(', '));
}
// ---- dessins
{
  const sv = { w: 1600, h: 1200, fov: 66, heading: 90, pitch: 0, roll: 0, marks: [] };
  const tgs = [{ id: 'a', name: 'Gong 1', dist: 100 }, { id: 'b', name: 'Gong 2', dist: 150 }, { id: 'c', name: 'Cible <img src=x onerror=alert(1)>', dist: 220 }];
  const mk = (id, az, el) => { const p = T.project(sv, az, el); return { tid: id, u: p.u, v: p.v }; };
  const full = { ...sv, marks: [mk('a', 90, 0), mk('b', 80, 3), mk('c', 100, -2)] }, pts = T.points(full, tgs);
  check(pts.length === 3 && pts.map((p) => p.id).join() === 'a,b,c' && near(pts[0].az, 90, 1e-6) && near(pts[1].el, 3, 1e-6), 'points : cibles placées, triées par distance, avec cap et site retrouvés');
  check(T.points({ ...full, marks: [...full.marks, { tid: 'zz', u: 0.5, v: 0.5 }] }, tgs).length === 3 && T.points({ ...full, marks: [] }, tgs).length === 0 && T.points({ ...full, marks: undefined }, tgs).length === 0, 'une cible supprimée de la liste disparaît du croquis ; sans cible placée : liste vide');
  const bad = (s) => /NaN|undefined|Infinity|\[object/.test(s);
  const top = T.topView(full, pts), prof = T.profile(pts);
  check(!bad(top) && !bad(prof) && /^<svg /.test(top) && /<\/svg>$/.test(top) && (top.match(/class="pt"/g) || []).length === 3 && (prof.match(/class="pt"/g) || []).length === 3, 'vue de dessus et profil : un repère par cible, aucun NaN ni undefined');
  const circ = [...top.matchAll(/<circle class="pt" data-id="(\w+)" data-x="([-\d.]+)" data-y="([-\d.]+)" cx="([-\d.]+)" cy="([-\d.]+)"/g)].map((m) => ({ id: m[1], x: +m[2], y: +m[3], cx: +m[4], cy: +m[5] }));
  const root = top.match(/data-scale="([\d.]+)" data-cx="([\d.]+)" data-cy="([\d.]+)"/), sc = +root[1];
  check(circ.length === 3 && near(circ[0].x, 0, 0.01) && near(circ[0].y, 100, 0.01), 'cap de la photo vers le haut : la cible dans l\'axe est à x = 0, y = 100 m', `${circ[0].x}, ${circ[0].y}`);
  check(circ[1].x < 0 && circ[2].x > 0, 'à gauche de l\'axe : la cible à 80° (cap 90°) ; à droite : celle à 100°');
  check(circ.every((c) => near((c.cx - +root[2]) / sc, c.x, 0.05) && near((+root[3] - c.cy) / sc, c.y, 0.05)), 'position à l\'écran = position en mètres × échelle (aucune déformation)');
  const north = T.topView({ ...sv, heading: 90, marks: [mk('a', 90, 0)] }, T.points({ ...sv, marks: [mk('a', 90, 0)] }, tgs)), arrow = north.match(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="var\(--tx\)" stroke-width="2"/);
  check(arrow && near(+arrow[3] - +arrow[1], -28, 0.05) && near(+arrow[4] - +arrow[2], 0, 0.05), 'cap 90° (est) : la flèche du nord pointe vers la gauche de la vue (le nord est à gauche quand on regarde l\'est)');
  check(!/<img/.test(top) && /&lt;img/.test(top) && !/<img/.test(prof) && !bad(T.topView(sv, [])) && !bad(T.profile([])), 'le nom d\'une cible est échappé dans les dessins ; aucun point : dessins vides mais valides');
  check(!/var\(/.test(T.topView(full, pts, { pal: T.PAL_PRINT })) && !/var\(/.test(T.profile(pts, { pal: T.PAL_PRINT })) && /var\(--tx\)/.test(top) && /fill="#fff"/.test(T.profile(pts, { pal: T.PAL_PRINT })), 'palette d\'impression : fond blanc, aucune variable CSS ; palette écran : variables des thèmes');
  const titled = T.profile(pts, { pal: T.PAL_PRINT, title: 'Profil — test', notes: ['ligne 1', 'ligne 2'] });
  check(/Profil — test/.test(titled) && /ligne 2/.test(titled) && +titled.match(/viewBox="0 0 360 (\d+)"/)[1] > +prof.match(/viewBox="0 0 360 (\d+)"/)[1], 'titre et notes ajoutés pour l\'export : l\'image est plus haute');
  const two = T.topView(sv, T.points({ ...sv, marks: [mk('a', 90, 0), mk('b', 90.2, 0)] }, [{ id: 'a', name: 'Gong 1', dist: 100 }, { id: 'b', name: 'Gong 2', dist: 101 }]));
  const ys = [...two.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*font-weight="600">Gong/g)].map((m) => +m[1]);
  check(ys.length === 2 && Math.abs(ys[0] - ys[1]) >= 12, 'deux cibles quasi superposées : leurs étiquettes ne se chevauchent pas', ys.join(' / '));
  // profil : échelle verticale
  const flat = [{ id: 'a', name: 'A', dist: 100, ground: 100, h: 0.6 }, { id: 'b', name: 'B', dist: 150, ground: 150, h: -0.4 }], steep = [{ id: 'a', name: 'A', dist: 100, ground: 99, h: 12 }, { id: 'b', name: 'B', dist: 150, ground: 148, h: -25 }];
  const ex = (s) => +s.match(/data-exag="([\d.]+)"/)[1];
  check(ex(T.profile(flat)) >= 20 && /exagérée/.test(T.profile(flat)) && ex(T.profile(steep)) <= 2 && ex(T.profile([{ id: 'a', name: 'A', dist: 100, ground: 100, h: 60 }, { id: 'b', name: 'B', dist: 100, ground: 99, h: -60 }])) <= 1, 'profil : terrain presque plat → forte exagération verticale, annoncée ; terrain raide → échelle proche de 1', `${ex(T.profile(flat))} / ${ex(T.profile(steep))}`);
  const pc = [...T.profile(flat).matchAll(/data-g="([\d.]+)" data-h="([-\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
  check(pc.length === 2 && pc[0][1] === 0.6 && pc[1][1] === -0.4, 'profil : hauteur relative portée telle quelle par chaque repère');
}
// ---- relevés : validation, sauvegarde, lien avec les cibles
{
  const sv = (o = {}) => ({ id: 's1', at: 1.7e12, name: 'Relevé du jour', folderId: 'F', spotId: 'P', w: 1600, h: 1200, fov: 66, heading: 87.4, pitch: 1.2, roll: -0.5, src: 'sensors', pos: { lat: 48.85661, lon: 2.35222, acc: 12 }, marks: [{ tid: 't1', u: 0.5, v: 0.4 }], ...o });
  const ok = checkSurvey(sv());
  check(ok.id === 's1' && ok.w === 1600 && ok.fov === 66 && near(ok.heading, 87.4) && ok.marks.length === 1 && ok.pos.acc === 12 && ok.src === 'sensors', 'relevé valide : conservé tel quel');
  const bads = { 'fov hors plage': { fov: 150 }, 'fov nul': { fov: 0 }, 'taille nulle': { w: 0 }, 'cap NaN': { heading: NaN }, 'cap texte': { heading: '90' }, 'inclinaison 120°': { pitch: 120 }, 'roulis infini': { roll: Infinity },
    'cible hors photo': { marks: [{ tid: 't', u: 1.2, v: 0.5 }] }, 'cible sans nom d\'id': { marks: [{ u: 0.5, v: 0.5 }] }, 'cible NaN': { marks: [{ tid: 't', u: NaN, v: 0.5 }] } };
  const rej = Object.entries(bads).filter(([, o]) => !throws(() => checkSurvey(sv(o)))).map(([k]) => k);
  check(rej.length === 0 && throws(() => checkSurvey(null)) && throws(() => checkSurvey('x')), 'relevé invalide (champ de vision, taille, cap, cible hors de la photo…) : refusé avec un message', rej.join(', '));
  check(near(checkSurvey(sv({ heading: -90 })).heading, 270) && near(checkSurvey(sv({ heading: 450 })).heading, 90), 'cap ramené entre 0° et 360°');
  check(checkSurvey(sv({ marks: [{ tid: 't1', u: 0.1, v: 0.1 }, { tid: 't1', u: 0.9, v: 0.9 }] })).marks.length === 1 && checkSurvey(sv({ marks: [{ tid: 't1', u: 0.1, v: 0.1 }, { tid: 't1', u: 0.9, v: 0.9 }] })).marks[0].u === 0.9, 'une seule position par cible (la dernière)');
  const dirty = checkSurvey(sv({ name: 'x'.repeat(200), pos: { lat: 999, lon: 0 }, __proto__: { admin: 1 }, extra: 'x', marks: [{ tid: 't1', u: 0.5, v: 0.4, z: 9 }] }));
  check(dirty.name.length === 60 && dirty.pos === null && !('extra' in dirty) && !('admin' in dirty) && Object.keys(dirty.marks[0]).sort().join() === 'tid,u,v', 'nom tronqué à 60, position invalide ignorée, champs inconnus écartés');
  check(checkSurvey(sv({ name: '  ' })).name === 'Relevé' && checkSurvey(sv({ id: '' })).id.length > 3 && checkSurvey(sv({ src: 'x' })).src === 'manual', 'nom vide → « Relevé », identifiant manquant → nouvel identifiant, origine inconnue → manuelle');
}
{
  const st = defaults(), sp = st.folders[0].spots[0], t1 = sp.targets[0];
  check(Array.isArray(st.surveys) && st.surveys.length === 0 && st.terrain.fov === T.FOV_DEFAULT && T.FOV_DEFAULT === 66, 'état par défaut : aucun relevé, champ de vision 66°');
  st.surveys.push({ id: 's1', at: Date.now(), name: 'R1', folderId: st.folderId, spotId: st.spotId, w: 1600, h: 1200, fov: 70, heading: 90, pitch: 0, roll: 0, src: 'sensors', pos: { lat: 48.85661, lon: 2.35222, acc: 12 }, marks: [{ tid: t1.id, u: 0.5, v: 0.5 }, { tid: 'inconnue', u: 0.1, v: 0.1 }] });
  st.terrain.fov = 70; t1.useSketch = true;
  const ex = exportData(st), json = JSON.stringify(ex);
  check(ex.data.surveys.length === 1 && !('pos' in ex.data.surveys[0]) && !json.includes('48.85') && !json.includes('2.35222'), 'sauvegarde : les relevés sont inclus mais sans la position GPS du poste de tir', `${json.length} octets`);
  check(st.surveys[0].pos && st.surveys[0].pos.lat === 48.85661, 'la sauvegarde ne retire pas la position de l\'état en cours');
  const back = sanitize(JSON.parse(json));
  check(back.surveys.length === 1 && back.surveys[0].pos === null && back.surveys[0].fov === 70 && back.terrain.fov === 70 && back.folders[0].spots[0].targets[0].useSketch === true && !('useSketch' in back.folders[0].spots[0].targets[1]), 'restauration : relevés, champ de vision et case « utiliser l\'angle du croquis » retrouvés');
  check(back.surveys[0].marks.length === 1 && back.surveys[0].marks[0].tid === t1.id, 'restauration : seules les cibles qui existent encore gardent leur position sur la photo');
  const orphan = JSON.parse(json); orphan.data.surveys[0].spotId = 'nulle-part';
  check(sanitize(orphan).surveys.length === 0, 'restauration : un relevé dont l\'emplacement n\'existe pas est écarté');
  const wrongFolder = JSON.parse(json); wrongFolder.data.surveys[0].folderId = 'autre';
  check(sanitize(wrongFolder).surveys.length === 0, 'restauration : un relevé rattaché à un autre dossier que celui de son emplacement est écarté');
  const dup = JSON.parse(json); dup.data.surveys.push({ ...dup.data.surveys[0] });
  check(sanitize(dup).surveys.length === 1, 'restauration : deux relevés de même identifiant → un seul');
  const hostile = JSON.parse(json); hostile.data.surveys[0].fov = 'x';
  check(throws(() => sanitize(hostile)) && sanitize(JSON.parse(JSON.stringify({ ...ex, data: { ...ex.data, surveys: undefined, terrain: undefined } }))).surveys.length === 0, 'restauration : relevé illisible → fichier refusé ; sauvegarde d\'avant l\'étape 4 → aucun relevé, aucun problème');
  const many = JSON.parse(json); many.data.surveys = Array.from({ length: MAX_SURVEYS + 40 }, (_, i) => ({ ...many.data.surveys[0], id: 'x' + i }));
  check(sanitize(many).surveys.length === MAX_SURVEYS, `restauration : ${MAX_SURVEYS} relevés au plus`);
  check(sanitize({ ...ex, data: { ...ex.data, terrain: { fov: 500 } } }).terrain.fov === 66 && sanitize({ ...ex, data: { ...ex.data, terrain: null } }).terrain.fov === 66, 'restauration : champ de vision invalide → 66°');
  // lien avec le calcul : angle de site du relevé le plus récent
  const s1 = back.surveys[0], s2 = { ...s1, id: 's2', at: s1.at + 1000, pitch: 8 }, sid = back.spotId;
  const a1 = T.sketchSite([s1], sid, t1.id), a2 = T.sketchSite([s1, s2], sid, t1.id);
  check(a1 && near(a1.site, 0, 1e-6) && a2 && a2.survey.id === 's2' && near(a2.site, 8, 1e-6) && T.sketchSite([s1], sid, 'autre') === null && T.sketchSite([s1], 'autre-emplacement', t1.id) === null, 'lien avec les cibles : le relevé le plus récent qui place la cible donne son angle de site ; sinon null', `${a2 && a2.site.toFixed(2)}°`);
}

// ------------------------------------------------------------------ H. Boussole (réglages)
console.log('\nH. Boussole (réglages) : cap, repère de la carte, étalonnage');
{
  const rnd = rng(77), RAD = Math.PI / 180, DEG = 180 / Math.PI;
  // ---- cap de la boussole, à plat comme debout
  const hd = (ori, ang = 0) => C.compassHeading(T.attitude(ori, ang));
  check(near(hd({ alpha: 270, beta: 0, gamma: 0 }), 90, 1e-6) && near(hd({ alpha: 90, beta: 0, gamma: 0 }), 270, 1e-6) && near(hd({ alpha: 0, beta: 0, gamma: 0 }), 0, 1e-6) && near(hd({ alpha: 180, beta: 0, gamma: 0 }), 180, 1e-6),
    'téléphone à plat, haut de l\'écran vers l\'est / l\'ouest / le nord / le sud : 90° / 270° / 0° / 180°', [270, 90, 0, 180].map((a) => hd({ alpha: a, beta: 0, gamma: 0 }).toFixed(1)).join(', '));
  check(near(hd({ alpha: 270, beta: 90, gamma: 0 }), 90, 1e-6) && near(hd({ alpha: 90, beta: 90, gamma: 0 }), 270, 1e-6), 'debout, caméra vers l\'est / l\'ouest : 90° / 270° (comme le cap du Terrain)');
  let worst = 0;
  for (const a of [0, 37, 123, 200, 270, 359]) for (const b of [0, 10, 30, 40, 49, 51, 60, 80, 90, 100, 120, 140, 150]) worst = Math.max(worst, Math.abs(((hd({ alpha: a, beta: b, gamma: 0 }) - (360 - a) + 540) % 360 + 360) % 360 - 180));
  check(worst < 1e-6, 'même cap quelle que soit la posture (de à plat à debout puis penché en arrière) : l\'étalonnage vaut pour toutes', `écart max ${worst.toExponential(1)}°`);
  let w2 = 0, k2 = 0;
  for (let i = 0; i < 300; i++) {
    const o = { alpha: rnd() * 360, beta: 55 + rnd() * 70, gamma: rnd() * 20 - 10 }, at = T.attitude(o, 0);
    if (Math.abs(at.pitch) > 45) continue;
    k2++; w2 = Math.max(w2, Math.abs(((C.compassHeading(at) - at.heading + 540) % 360 + 360) % 360 - 180));
  }
  check(k2 > 100 && w2 < 1e-9, 'à peu près horizontal : le cap de la boussole est celui de la caméra (cap du relevé)', `${k2} cas, écart ${w2.toExponential(1)}°`);
  check(C.apply(358, 4) === 2 && near(C.apply(10, -20), 350) && near(C.apply(90, 0), 90), 'correction ajoutée au cap, ramenée entre 0° et 360°');
  check(near(C.offsetFrom(84, 87.3), 3.3) && near(C.offsetFrom(358, 2), 4) && near(C.offsetFrom(2, 358), -4) && near(C.offsetFrom(0, 180), 180) && near(C.offsetFrom(10, 10), 0), 'correction = référence − capteur, par le plus court chemin (358° → 2° = +4°)');

  // ---- coordonnées copiées d'une appli de cartes
  const ok = (s, la, lo) => { const c = C.parseCoords(s); return c && near(c.lat, la, 1e-9) && near(c.lon, lo, 1e-9); };
  check(ok('48.8584, 2.2945', 48.8584, 2.2945) && ok('48.8584,2.2945', 48.8584, 2.2945) && ok('48,8584 2,2945', 48.8584, 2.2945) && ok('geo:48.8584,2.2945', 48.8584, 2.2945) && ok('  48.858400,  2.294500 ', 48.8584, 2.2945),
    'coordonnées lues : virgule ou point décimal, avec ou sans espace, adresse « geo: »');
  check(ok('48.8584° N, 2.2945° E', 48.8584, 2.2945) && ok('45.5 S 170.25 W', -45.5, -170.25) && ok('33.86 S, 151.21 E', -33.86, 151.21) && ok('2.2945 E 48.8584 N', 48.8584, 2.2945) && ok('−33.86, 151.21', -33.86, 151.21) && ok('48.8584 N 2.2945 O', 48.8584, -2.2945),
    'hémisphères N / S / E / O (W), ordre inversé si les lettres l\'indiquent, signe moins typographique');
  const junk = ['', '   ', '48.8584', 'abc', '100, 2', '48, 200', '-91, 0', '48.1, 2.2, 17', '12m', '48.8584m 2.29', '48°51\'30"N 2°17\'40"E', 'N 48.8584 E 2.2945', '48.8584 E 2.2945 E', '48.8584 N 2.2945 N', 'x'.repeat(500), null, undefined];
  const wrong = junk.filter((s) => C.parseCoords(s) !== null);
  check(wrong.length === 0, 'texte illisible, un seul nombre, hors plage, trop de nombres, minutes-secondes, lettres incohérentes : refusé (on ne devine pas)', wrong.map((x) => JSON.stringify(x)).join(' '));

  // ---- cap et distance vers un repère : recoupés par un calcul vectoriel indépendant
  const R_E = 6371008.8, ecef = (p) => { const f = p.lat * RAD, l = p.lon * RAD; return [R_E * Math.cos(f) * Math.cos(l), R_E * Math.cos(f) * Math.sin(l), R_E * Math.sin(f)]; };
  let wb = 0, wd = 0, wr = 0;
  for (let i = 0; i < 300; i++) {
    const a = { lat: rnd() * 150 - 75, lon: rnd() * 360 - 180 }, th = rnd() * 360, d = 100 + rnd() * 20000, b = C.destination(a, th, d);
    const A = ecef(a), Bp = ecef(b), v = [Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]], f = a.lat * RAD, l = a.lon * RAD;
    const east = [-Math.sin(l), Math.cos(l), 0], north = [-Math.sin(f) * Math.cos(l), -Math.sin(f) * Math.sin(l), Math.cos(f)];
    const bv = ((Math.atan2(v[0] * east[0] + v[1] * east[1], v[0] * north[0] + v[1] * north[1] + v[2] * north[2]) * DEG) % 360 + 360) % 360, chord = Math.hypot(...v);
    wb = Math.max(wb, Math.abs(((C.bearingTo(a, b) - bv + 540) % 360 + 360) % 360 - 180));
    wd = Math.max(wd, Math.abs(C.distanceTo(a, b) - 2 * R_E * Math.asin(chord / 2 / R_E)));
    wr = Math.max(wr, Math.abs(((C.bearingTo(a, b) - th + 540) % 360 + 360) % 360 - 180), Math.abs(C.distanceTo(a, b) - d) / 1e3);
  }
  check(wb < 0.01, 'cap vers un repère (grand cercle) : identique à un calcul vectoriel indépendant (300 couples, jusqu\'à 20 km)', `écart max ${wb.toExponential(1)}°`);
  check(wd < 1e-3, 'distance : identique à la corde de la sphère (300 couples)', `écart max ${wd.toExponential(1)} m`);
  check(wr < 1e-6, 'point d\'arrivée → on retrouve le cap et la distance de départ', `écart ${wr.toExponential(1)}`);
  check(near(C.bearingTo({ lat: 48, lon: 2 }, { lat: 49, lon: 2 }), 0, 1e-9) && near(C.bearingTo({ lat: 48, lon: 2 }, { lat: 47, lon: 2 }), 180, 1e-9) && near(C.bearingTo({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }), 90, 1e-9) && near(C.bearingTo({ lat: 0, lon: 1 }, { lat: 0, lon: 0 }), 270, 1e-9)
    && near(C.distanceTo({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }), 111195, 5), 'cas évidents : nord 0°, sud 180°, est 90°, ouest 270°, 1° de latitude = 111.2 km');
  check(C.bearingError(5, 412) > 1.4 && C.bearingError(5, 412) < 1.7 && C.bearingError(5, 100) > 6 && near(C.bearingError(0, 1000, 0), 0) && C.minDistance(5) === 130 && C.bearingError(5, C.minDistance(5)) <= C.MAX_ERR, 'erreur attendue sur le cap = atan(√(GPS² + repère²) / distance), distance minimale pour ≤ 5°', `${C.bearingError(5, 412).toFixed(2)}° à 412 m, minimum ${C.minDistance(5)} m`);

  // ---- étalonnage
  const k = C.calibrateKnown({ measured: 84.1, reference: 87 });
  check(k.ok && near(k.offset, 2.9) && C.calibrateKnown({ measured: 359, reference: 1 }).offset === 2 && C.calibrateKnown({ measured: 1, reference: 360 }).offset === -1, 'cap connu : correction = référence − capteur (359° → 1° = +2° ; 360° = 0°)');
  const badK = [{ measured: NaN, reference: 10 }, { measured: 10, reference: NaN }, { measured: 10, reference: -1 }, { measured: 10, reference: 361 }];
  check(badK.every((x) => !C.calibrateKnown(x).ok && C.calibrateKnown(x).why.length > 10), 'cap connu : capteur muet, référence absente ou hors de 0°–360° → refusé avec un message');
  const pos = { lat: 48.85, lon: 2.35, acc: 5 }, mk = C.destination(pos, 87.3, 412);
  const m1 = C.calibrateFromMap({ measured: 84.1, pos, mark: mk });
  check(m1.ok && near(m1.offset, 3.2, 0.051) && near(m1.bearing, 87.3, 1e-4) && near(m1.dist, 412, 0.01) && m1.err > 1.4 && m1.err < 1.7 && !m1.warn, 'repère à 412 m, capteur à 84.1° pour un cap réel de 87.3° : correction +3.2° (± 1.5° attendu)', `${m1.offset}° ± ${m1.err.toFixed(2)}°`);
  const m2 = C.calibrateFromMap({ measured: 84.1, pos, mark: C.destination(pos, 87.3, 150) }), m3 = C.calibrateFromMap({ measured: 84.1, pos, mark: C.destination(pos, 87.3, 100) });
  check(m2.ok && m2.warn && !m3.ok && /130 m/.test(m3.why) && !C.calibrateFromMap({ measured: 84, pos, mark: C.destination(pos, 0, 10) }).ok, 'repère à 150 m : accepté avec avertissement ; à 100 m (GPS ± 5 m) : refusé, « plus de 130 m » ; à 10 m : refusé');
  check(!C.calibrateFromMap({ measured: 84, pos: null, mark: mk }).ok && !C.calibrateFromMap({ measured: NaN, pos, mark: mk }).ok && !C.calibrateFromMap({ measured: 84, pos, mark: null }).ok && C.calibrateFromMap({ measured: 84, pos: { lat: 48.85, lon: 2.35 }, mark: mk }).ok, 'sans position, sans cap ou sans repère : refusé ; précision GPS inconnue : supposée ± 20 m');
  let wo = 0, wa = 0, cnt = 0;
  for (let i = 0; i < 300; i++) {
    const b = rnd() * 40 - 20, th = rnd() * 360, p = { lat: rnd() * 120 - 60, lon: rnd() * 360 - 180, acc: 3 + rnd() * 10 }, d = 300 + rnd() * 3000, r = C.calibrateFromMap({ measured: ((th - b) % 360 + 360) % 360, pos: p, mark: C.destination(p, th, d) });
    if (!r.ok) continue; cnt++;
    wo = Math.max(wo, Math.abs(r.offset - b)); wa = Math.max(wa, Math.abs(((C.apply(((th - b) % 360 + 360) % 360, r.offset) - th + 540) % 360 + 360) % 360 - 180));
  }
  check(cnt === 300 && wo <= 0.051 && wa <= 0.051, 'capteur faussé de ± 20° : la correction retrouvée annule le biais (300 tirages, repères de 300 m à 3.3 km, arrondie à 0.1°)', `écart max ${wo.toFixed(3)}°, cap corrigé à ${wa.toFixed(3)}°`);
  check(C.BIG_OFFSET === 20 && C.MAX_SPREAD === 3, 'seuils : confirmation au-delà de 20°, capteur « instable » au-delà de 3°');

  // ---- cadran
  const dl = C.dial();
  check((dl.match(/<line /g) || []).length === 36 && ['>N<', '>E<', '>S<', '>O<'].every((t) => dl.includes(t)) && (dl.match(/data-cx=/g) || []).length === 4 && dl.includes('id="dialRot"') && !/#[0-9a-f]{3,6}/i.test(dl) && dl.includes('var(--tx)'), 'cadran : 36 graduations, N E S O, groupe à tourner, couleurs du thème (variables CSS)');

  // ---- état, sauvegarde et relevés
  const st = defaults();
  check(JSON.stringify(compassOf(st)) === '{"offset":0,"src":"","at":0,"err":null}' && st.compass.src === '', 'état par défaut : boussole non étalonnée');
  st.compass = { offset: -4.2, src: 'map', at: 1.7e12, err: 1.3 };
  const bk = JSON.parse(JSON.stringify(exportData(st))), back = sanitize(bk);
  check(!('compass' in bk.data) && !JSON.stringify(bk).includes('-4.2') && back.compass.src === '' && compassOf(back).offset === 0, 'sauvegarde : l\'étalonnage n\'y est pas (il est propre à l\'appareil) ; restauration : boussole non étalonnée par défaut');
  const bad = [{ offset: 'x', src: 'map' }, { offset: 200, src: 'map' }, { offset: NaN, src: 'known' }, { offset: 3, src: 'autre' }, { offset: 3 }, null, 'x', { offset: 3, src: 'map', at: 'hier', err: 'x' }];
  check(bad.slice(0, 7).every((c) => compassOf({ compass: c }).src === '' && compassOf({ compass: c }).offset === 0) && compassOf({ compass: bad[7] }).at === 0 && compassOf({ compass: bad[7] }).err === null && compassOf({ compass: bad[7] }).offset === 3 && compassOf(undefined).src === '', 'état local abîmé (texte, hors plage, source inconnue) : retour à « non étalonnée » ; date ou précision invalides ignorées');
  const sv = (o = {}) => ({ id: 's1', at: 1.7e12, name: 'R', folderId: 'F', spotId: 'P', w: 1600, h: 1200, fov: 66, heading: 87.4, pitch: 1.2, roll: -0.5, src: 'sensors', pos: null, marks: [], ...o });
  check(checkSurvey(sv({ geo: true })).geo === true && !('geo' in checkSurvey(sv())) && !('geo' in checkSurvey(sv({ geo: false }))) && !('geo' in checkSurvey(sv({ geo: 'oui' }))) && !('geo' in checkSurvey(sv({ geo: 1 }))), 'relevé : « nord géographique » conservé seulement s\'il vaut vrai');
  const pt = [{ id: 't1', name: 'Gong', dist: 100, east: 10, north: 99, h: 0, az: 90, el: 0, ground: 100 }], svv = { w: 1600, h: 1200, fov: 66, heading: 80, pitch: 0, roll: 0, marks: [] };
  check(T.topView(svv, pt).includes('nord magnétique') && !T.topView(svv, pt).includes('géographique') && T.topView({ ...svv, geo: true }, pt).includes('nord géographique') && !T.topView({ ...svv, geo: true }, pt).includes('nord magnétique'), 'vue de dessus : « nord magnétique », ou « nord géographique » si la boussole était étalonnée sur une carte');
}

// ------------------------------------------------------------------ P. service worker
console.log('\nP. Service worker');
{
  const root = new URL('..', import.meta.url), sw = readFileSync(new URL('sw.js', root), 'utf8');
  const files = [...sw.match(/const FILES = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((f) => f !== './');
  const missing = files.filter((f) => !existsSync(new URL(f, root)));
  check(missing.length === 0, 'tous les fichiers du cache existent (sinon l\'installation du service worker échoue)', missing.join(', '));
  const js = readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js'));
  const unlisted = js.filter((f) => !files.includes('js/' + f));
  check(unlisted.length === 0, 'chaque module js/ est dans le cache hors-ligne', unlisted.join(', '));
  const imports = js.flatMap((f) => [...readFileSync(new URL('js/' + f, root), 'utf8').matchAll(/from '\.\/([^']+)'/g)].map((m) => m[1]));
  check(imports.every((i) => existsSync(new URL('js/' + i, root))), 'tous les imports relatifs pointent vers un fichier existant');
  const idx = readFileSync(new URL('index.html', root), 'utf8');
  check(/VERSION = 'ballistique-v\d+\.\d+\.\d+'/.test(sw) && idx.includes('js/app.js'), 'version du cache présente');
  check(/origin !== self\.location\.origin\) return/.test(sw), 'requêtes vers une autre origine (météo) non interceptées par le cache');
}

console.log(`\n${total - fails}/${total} contrôles réussis${fails ? ' — ' + fails + ' ÉCHEC(S)' : ''}`);
process.exit(fails ? 1 : 0);
