// Tests des modules sans DOM de l'étape 2.  Usage : node test/modules.mjs
//   W. météo par position (Open-Meteo, fetch simulé)   R. réticule générique
//   X. export CSV                                      S. sauvegarde / restauration
//   E. étape 3 : réglages (dérive gyroscopique, paliers de BC, Coriolis) et leur sauvegarde
//   P. cohérence du service worker (fichiers en cache)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import * as B from '../js/ballistics.js';
import * as W from '../js/weather.js';
import * as R from '../js/reticle.js';
import * as X from '../js/export.js';
import { defaults, czProfile, exportData, sanitize, reticleOf, bandsOf, coriolisOf, toEngine, checkBands, parseCurve, checkCurve, curveOf, curveInfo, MIN_CURVE, MAX_CURVE, THEMES, THEME_META } from '../js/store.js';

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
