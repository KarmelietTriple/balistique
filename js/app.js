// Interface : 6 onglets (Tir, Cibles, Terrain, Tableau, Météo, Plus) + feuilles de saisie.
import * as B from './ballistics.js';
import * as W from './weather.js';
import * as RET from './reticle.js';
import * as X from './export.js';
import * as T from './terrain.js';
import * as C from './compass.js';
import * as Photos from './photos.js';
import { load, save, uid, esc, num, czProfile, toEngine, exportData, sanitize, reticleOf, bandsOf, coriolisOf, compassOf, curveOf, parseCurve, curveInfo, MAX_BANDS, MIN_CURVE, MAX_CURVE, FOV_MIN, FOV_MAX, THEME_META } from './store.js';

const S = load();
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
let tab = 'tir';
const wx = { busy: false, err: '', note: '' };     // actualisation météo en cours / dernière erreur / dernier message (non sauvegardés)
const persist = () => save(S);

// ------------------------------------------------------------------ calcul
const prof = () => S.profiles.find((p) => p.id === S.activeId) || S.profiles[0];
const folder = () => S.folders.find((f) => f.id === S.folderId) || S.folders[0];
const spot = () => folder().spots.find((s) => s.id === S.spotId) || folder().spots[0];
let zc = { key: '', val: null };
// Contexte de calcul : profil actif, zéro (mis en cache) et conditions actuelles.
function kit() {
  const p = prof(), e = toEngine(p), key = JSON.stringify(e);
  if (zc.key !== key) zc = { key, val: B.makeZero(e) };
  const w = S.weather, ci = coriolisOf(S);
  const cond = { atm: { T: w.T, P: w.P, RH: w.RH }, wind: S.wind, eps: S.site * Math.PI / 180, coriolis: ci.active ? { lat: ci.lat, az: ci.az } : undefined };
  // shot(D, autre) : même calcul avec d'autres conditions (par exemple sans Coriolis, pour isoler sa part)
  return { p, e, zero: zc.val, cond, ci, click: e.click, shot: (D, c = cond) => (zc.val.theta === zc.val.theta ? B.shot(e, zc.val, c, D) : { ok: false }) };
}

// ------------------------------------------------------------------ formats
const UNITS = ['clicks', 'mrad', 'moa', 'cm'];
const UL = { clicks: 'clics', mrad: 'mrad', moa: 'MOA', cm: 'cm' };
const UT = { clicks: 'Clics', mrad: 'mrad', moa: 'MOA', cm: 'cm' };
const DEC = { big: { clicks: 0, mrad: 2, moa: 1, cm: 1 }, cell: { clicks: 1, mrad: 2, moa: 1, cm: 1 }, sub: { clicks: 0, mrad: 1, moa: 1, cm: 0 } };
const fx = (x, n = 1) => { let s = x.toFixed(n); if (/^-0(\.0*)?$/.test(s)) s = s.slice(1); return s.replace('-', '−'); };
const fmtU = (v, u, mode) => { const n = DEC[mode][u]; return Math.abs(v) < 0.5 * 10 ** -n ? '0' : fx(v, n); };
const conv = (mrad, cm, click) => ({ clicks: B.mradToClicks(mrad, click), mrad, moa: B.mradToMoa(mrad), cm });
// Part d'un effet dans la correction, en mots : « 1.4 clics à gauche », « négligeable ». mrad > 0 = à droite / plus haut.
function partTxt(K, D, mrad, pos, neg) {
  const u = S.unit, c = conv(mrad, Math.tan(mrad / 1000) * D * 100, K.click), t = fmtU(Math.abs(c[u]), u, 'cell');
  return t === '0' ? 'négligeable' : `${t} ${UL[u]} ${mrad > 0 ? pos : neg}`;
}
const sideTxt = (K, D, mrad) => partTxt(K, D, mrad, 'à droite', 'à gauche');
const vertTxt = (K, D, mrad) => partTxt(K, D, mrad, 'plus haut', 'plus bas');
// Ce qui entre dans les corrections au-delà du BC unique, du vent et de l'angle de site, avec la part de chaque effet à la distance affichée.
function advLines(K, s) {
  const out = [], D = S.dist, nc = curveOf(K.p).length, nb = bandsOf(K.p).length;
  if (nc) out.push({ t: `Courbe de traînée perso : ${nc} points` });
  else if (nb) out.push({ t: `BC par vitesse : ${nb} paliers` });
  if (K.e.spin && s.ok) out.push({ t: `Dérive gyroscopique : ${sideTxt(K, D, s.spin)}` });
  if (K.ci.active && s.ok) {
    const n = K.shot(D, { ...K.cond, coriolis: undefined });
    if (n.ok) out.push({ t: `Coriolis : ${sideTxt(K, D, s.wind - n.wind)} · ${vertTxt(K, D, s.elev - n.elev)}` });
  }
  if (K.ci.on && !K.ci.active) out.push({ t: 'Coriolis activé mais latitude ou cap de tir manquant : non appliqué', warn: true });
  return out;
}
// Étiquettes pour les exports (le tableau imprimé doit dire ce qui y est compris ; jamais la latitude).
const advTags = (K) => [...(curveOf(K.p).length ? ['courbe de traînée perso'] : bandsOf(K.p).length ? ['BC par vitesse'] : []), ...(K.e.spin ? ['dérive gyroscopique'] : []), ...(K.ci.active ? ['Coriolis'] : [])];
const valSize = (s) => (s.length <= 2 ? 80 : s.length === 3 ? 64 : s.length === 4 ? 52 : s.length === 5 ? 42 : 36);
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : `il y a ${Math.floor(m / 60)} h`; };

const ICON = {
  tir: 'M12 3v4M12 17v4M3 12h4M17 12h4M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
  cibles: 'M5 7h14M5 12h14M5 17h9',
  terrain: 'M3 19l5.5-9 3.5 5 2.5-3.5L21 19H3z',
  tableau: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
  meteo: 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.6 4.2 4.2 0 0 0 7 18z',
  plus: 'M5 12h.01M12 12h.01M19 12h.01'
};
const TABS = [['tir', 'Tir'], ['cibles', 'Cibles'], ['terrain', 'Terrain'], ['tableau', 'Tableau'], ['meteo', 'Météo'], ['plus', 'Plus']];
const svg = (d, s = 22, sw = 2) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const chev = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--mu)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;
const compass = (speed, dir, size = 64) => `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="29" stroke="var(--bd3)" stroke-width="2"/><path d="M32 3v7" stroke="var(--mu)" stroke-width="2.4" stroke-linecap="round"/><g transform="rotate(${dir} 32 32)" opacity="${speed ? 1 : 0.4}"><path d="M32 16v24M25 33l7 8 7-8" stroke="var(--sd)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;

const unitSeg = () => `<div class="seg" role="group" aria-label="Unité des corrections">${UNITS.map((u) => `<button data-act="unit" data-v="${u}" aria-pressed="${S.unit === u}">${UT[u]}</button>`).join('')}</div>`;
const nav = () => `<nav aria-label="Navigation">${TABS.map(([k, l]) => `<button data-act="tab" data-v="${k}"${tab === k ? ' aria-current="page"' : ''}>${svg(ICON[k])}${l}</button>`).join('')}</nav>`;

// ------------------------------------------------------------------ écran Tir
function viewTir() {
  const K = kit(), D = S.dist, s = K.shot(D), w = S.weather, u = S.unit;
  const mins = (Date.now() - w.at) / 60000;
  const head = `
<div style="display:flex;align-items:center;gap:8px;padding:16px 16px 8px">
  <div class="grow" style="display:flex;flex-direction:column">
    <button class="who" data-act="tab" data-v="plus"><b>${esc(K.p.name)}</b><span class="sub">${esc(K.p.ammo)} · zéro ${K.p.zeroDist} m</span></button>
    ${K.p.sightOk ? '' : `<button class="who" data-act="editProfile" data-id="${K.p.id}" style="min-height:32px;color:var(--warn);font-size:12px;flex-direction:row;align-items:center;gap:6px;justify-content:flex-start">${svg('M12 4l9 16H3zM12 10v4M12 17.5v.01', 14, 2.2)}Hauteur de lunette (${fx(K.p.sightCm, 2)} cm) à confirmer</button>`}
  </div>
  <button class="sq" data-act="tab" data-v="plus" aria-label="Réglages">${svg('M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5')}</button>
</div>
<div class="pad"><button class="card link" data-act="tab" data-v="meteo">
  <span class="grow" style="display:flex;flex-direction:column;gap:3px"><span class="mono wxv">${fx(w.T, w.T % 1 ? 1 : 0)} °C · ${fx(w.P, 0)} hPa · ${fx(w.RH, 0)} %</span>
  <span class="sub" style="display:flex;align-items:center;gap:6px"><span class="dot" style="background:${mins > 60 ? 'var(--warn)' : 'var(--ok)'}"></span>${w.src === 'gps' ? 'Ma position · modèle en ligne' : 'Saisie manuelle'} · ${ago(w.at)}${wx.err ? ' · actualisation échouée' : ''}</span></span>${chev}</button></div>
<div style="display:flex;align-items:center;justify-content:space-between;padding:18px 16px 8px">
  <span class="sub" style="font-size:14px">Correction à <b style="color:var(--tx);font-weight:600">${D} m</b></span>${unitSeg()}</div>`;

  let cards;
  if (!s.ok) {
    cards = `<div class="warnbox">Calcul impossible pour ${D} m avec ce profil (la balle n'atteint pas la cible ou le zéro n'a pas de solution). Vérifie le profil dans Plus.</div>`;
  } else {
    const e = conv(s.elev, s.elevCm, K.click), d = conv(s.wind, s.windCm, K.click);
    const card = (color, icon, label, c, dirTxt) => {
      const main = fmtU(Math.abs(c[u]), u, 'big');
      const sub = UNITS.filter((x) => x !== u).slice(0, 2).map((x) => `${fmtU(Math.abs(c[x]), x, 'sub')} ${UL[x]}`).join(' · ');
      return `<div class="card big"><span class="lab" style="color:${color}">${svg(icon, 16, 2.6)}${label}</span>
        <span class="val mono" style="font-size:${valSize(main)}px;color:${color}">${main}</span>
        <span class="un">${UL[u]}${main === '0' ? '' : dirTxt}</span><span class="alt mono">${sub}</span></div>`;
    };
    const up = s.elev >= 0 || fmtU(e[u], u, 'big') === '0';
    cards = `<div style="display:flex;gap:12px;padding:0 16px">
      ${card('var(--up)', up ? 'M12 19V5M6 11l6-6 6 6' : 'M12 5v14M6 13l6 6 6-6', up ? 'HAUT' : 'BAS', e, '')}
      ${card('var(--sd)', 'M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4', 'DÉRIVE', d, s.wind > 0 ? ' à droite' : ' à gauche')}</div>
      <div class="details"><div><span>Vitesse</span><b class="mono">${Math.round(s.v)} m/s</b></div><div><span>Énergie</span><b class="mono">${Math.round(s.energy)} J</b></div><div><span>Vol</span><b class="mono">${s.t.toFixed(3)} s</b></div></div>`;
  }
  const dist = `<div class="card" style="margin:16px 16px 0;display:flex;flex-direction:column;gap:12px">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
    <button class="step" data-act="dist" data-d="-5" aria-label="Moins 5 mètres">−</button>
    <button class="dist" data-act="distEdit" aria-label="Saisir la distance"><span class="sub">Distance</span><b class="mono">${D}<span class="mu" style="font-size:18px;margin-left:4px">m</span></b></button>
    <button class="step" data-act="dist" data-d="5" aria-label="Plus 5 mètres">+</button></div>
  <div class="chips">${S.presets.map((m) => `<button class="mono" data-act="setDist" data-v="${m}" aria-pressed="${m === D}">${m}</button>`).join('')}</div></div>`;

  const wv = S.wind;
  const mini = `<div class="mini">
  <button class="card" data-act="wind" style="flex:1.15;min-width:0;align-items:center;gap:10px;text-align:left">${compass(wv.speed, wv.dir)}
    <span style="display:flex;flex-direction:column;gap:1px;min-width:0"><span class="sub">Vent · ${wv.dir}°</span>
    <span class="mono" style="font-size:24px;font-weight:600">${fx(wv.speed, 1)}<span class="mu" style="font-size:13px;margin-left:3px">m/s</span></span></span></button>
  <div class="card" style="flex:1;min-width:0;flex-direction:column;justify-content:center;gap:6px">
    <span class="sub">Angle de site</span>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
      <button data-act="site" class="mono" style="background:none;border:0;padding:0;font-size:22px;font-weight:600;min-height:44px">${fx(S.site, 1)}°</button>
      <button class="btn sm" data-act="site" style="padding:0 10px;font-size:13px">Mesurer</button></div></div></div>`;
  return head + cards + dist + mini + advLink(K, s) + reticleLink(K, s);
}

// Rappel de ce qui est compris dans les chiffres (absent tant que BC par vitesse, dérive gyroscopique et Coriolis sont tous désactivés).
function advLink(K, s) {
  const lines = advLines(K, s);
  if (!lines.length) return '';
  return `<div class="pad" style="padding:12px 16px 0"><button class="card link" data-act="tab" data-v="plus">
    <span class="grow" style="display:flex;flex-direction:column;gap:3px"><span class="sub" style="font-size:12px">Inclus dans les corrections</span>
    ${lines.map((l) => `<span class="mono" style="font-size:14px;font-weight:500${l.warn ? ';color:var(--warn)' : ''}">${esc(l.t)}</span>`).join('')}</span>${chev}</button></div>`;
}

// Réticule : où placer la cible pour tenir la correction (voir js/reticle.js).
function holdFor(K, s) {
  const r = reticleOf(K.p), scale = RET.scaleFor(K.p.focal, r.mag, r.magRef);
  if (!s.ok || scale !== scale) return { r, h: null };
  return { r, h: RET.holdPoint({ elevMrad: s.elev, windMrad: s.wind, unit: r.unit, scale }) };
}
function reticleLink(K, s) {
  const { r, h } = holdFor(K, s);
  const txt = !s.ok ? '—' : h ? `Cible ${RET.describeHold(h, r.unit)}` : 'Grossissements à renseigner';
  return `<div class="pad" style="padding:12px 16px 0"><button class="card link" data-act="reticle">${svg(ICON.tir)}
    <span class="grow" style="display:flex;flex-direction:column;gap:2px"><span class="sub" style="font-size:12px">Réticule · tenir la correction</span><span class="mono" style="font-size:15px;font-weight:500">${txt}</span></span>${chev}</button></div>`;
}

// ------------------------------------------------------------------ écran Cibles
function viewCibles() {
  const K = kit(), u = S.unit, f = folder(), sp = spot();
  const rows = [{ name: 'Zéro', note: 'Point de réglage', dist: K.p.zeroDist, zero: true },
    ...sp.targets.slice().sort((a, b) => a.dist - b.dist).map((t) => ({ ...t }))];
  rows.forEach((r) => {
    // case « utiliser l'angle du croquis » (écran Terrain) : l'angle de site de cette cible remplace celui du réglage Tir
    r.sketch = !r.zero && r.useSketch ? T.sketchSite(S.surveys, sp.id, r.id) : null;
    r.s = K.shot(r.dist, r.sketch ? { ...K.cond, eps: r.sketch.site * Math.PI / 180 } : K.cond);
    if (r.s.ok) { r.e = conv(r.s.elev, r.s.elevCm, K.click); r.d = conv(r.s.wind, r.s.windCm, K.click); } });
  const sg = (x) => (x < 0 ? '−' : '+');
  const fmtV = (c) => fmtU(c[u], u, 'big');
  const deltaTxt = (i) => {
    if (!i || !rows[i].s.ok || !rows[i - 1].s.ok) return '';
    const a = rows[i].e[u], b = rows[i - 1].e[u];
    const dv = u === 'clicks' ? Math.round(a) - Math.round(b) : a - b;
    return `Δ ${sg(dv)}${fmtU(Math.abs(dv), u, 'big')} depuis ${esc(rows[i - 1].name)}`;
  };
  const cards = rows.map((r, i) => {
    const body = `<div class="row" style="justify-content:space-between;gap:8px"><span style="font-size:17px;font-weight:600">${esc(r.name)}</span><span class="sub">${r.zero ? r.note : deltaTxt(i)}</span></div>
      <div class="g"><div><span>DISTANCE</span><b class="mono">${r.dist}<small>m</small></b></div>
      <div><span class="up">HAUT</span><b class="mono up">${r.s.ok ? fmtV(r.e) : '—'}</b></div>
      <div><span class="sd">DÉRIVE</span><b class="mono sd">${r.s.ok ? fmtV(r.d) : '—'}</b></div></div>
      ${r.sketch ? `<span class="sub mono" style="font-size:12px">Site ${T.signed(r.sketch.site)}° d'après le croquis (réglage Tir : ${fx(S.site, 1)}°)</span>` : ''}`;
    return r.zero ? `<div class="card tgt">${body}</div>` : `<button class="card tgt" data-act="editTarget" data-id="${r.id}" aria-label="Modifier ${esc(r.name)}">${body}</button>`;
  }).join('');
  return `<div class="head"><h1>Cibles</h1>${unitSeg()}</div>
<div style="display:flex;gap:8px;padding:0 16px">
  ${[['spot', 'Emplacement', sp.name], ['folder', 'Dossier', f.name]].map(([k, l, v]) => `<button class="card" data-act="pick" data-kind="${k}" style="flex:1;min-width:0;min-height:52px;border-radius:14px;padding:6px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left">
    <span style="display:flex;flex-direction:column;min-width:0"><span class="sub" style="font-size:12px">${l}</span><span style="font-size:15px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v)}</span></span>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--mu)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>`).join('')}</div>
<div class="pad" style="padding-top:12px"><button class="card link" data-act="wind">${compass(S.wind.speed, S.wind.dir, 40)}
  <span class="grow" style="display:flex;flex-direction:column"><span class="sub" style="font-size:12px">Vent pour toutes les cibles</span><span class="mono" style="font-size:18px;font-weight:600">${fx(S.wind.speed, 1)} m/s · ${S.wind.dir}°</span></span>${chev}</button></div>
<div style="display:flex;flex-direction:column;gap:12px;padding:16px 16px 0">${cards}
  <p class="sub" style="margin:0;line-height:1.4">Δ : ${u === 'clicks' ? 'clics' : UL[u]} à tourner depuis la cible précédente. Les valeurs se recalculent dès que le vent ou la météo change.</p></div>
<div style="padding:14px 16px 0"><button class="btn pri" data-act="addTarget" style="width:100%;min-height:52px;font-size:16px;border-radius:14px">+ Ajouter une cible</button></div>`;
}

// ------------------------------------------------------------------ écran Tableau
const COLS = {
  v: { h: 'VITESSE', unit: () => 'm/s', get: (r) => fx(r.s.v, 1) },
  up: { h: 'HAUT', unit: () => UL[S.unit], color: 'var(--up)', get: (r) => fmtU(r.e[S.unit], S.unit, 'cell') },
  side: { h: 'DÉRIVE', unit: () => UL[S.unit], color: 'var(--sd)', get: (r) => fmtU(r.w[S.unit], S.unit, 'cell') },
  energy: { h: 'ÉNERGIE', unit: () => 'J', get: (r) => fx(r.s.energy, 0) },
  tof: { h: 'VOL', unit: () => 's', get: (r) => r.s.t.toFixed(3) },
  mach: { h: 'MACH', unit: () => '', get: (r) => r.s.mach.toFixed(2) }
};
const COL_LABEL = { v: 'Vitesse', up: 'Haut', side: 'Dérive', energy: 'Énergie', tof: 'Temps de vol', mach: 'Nombre de Mach' };

function tableDists() {
  const { from, to, step } = S.table, out = [];
  for (let d = from; d <= to + 1e-9 && out.length < 60; d += step) out.push(Math.round(d * 100) / 100);
  return out;
}
// Lignes du tableau : calcul à chaque distance, nom de la cible (ou « Zéro ») quand il y en a une.
function tableRows(K) {
  const names = {};
  spot().targets.forEach((t) => { names[t.dist] = t.name; });
  names[K.p.zeroDist] = 'Zéro';
  return tableDists().map((dist) => {
    const s = K.shot(dist), r = { dist, s, ok: !!s.ok, name: names[dist] || '' };
    if (s.ok) {
      r.e = conv(s.elev, s.elevCm, K.click); r.w = conv(s.wind, s.windCm, K.click);
      Object.assign(r, { v: s.v, energy: s.energy, t: s.t, mach: s.mach });
    }
    return r;
  });
}
function viewTableau() {
  const K = kit(), cols = S.table.cols.filter((c) => COLS[c]);
  const rows = tableRows(K);
  const cells = rows.map((r) => `<tr${r.name ? ' class="hl"' : ''}><th scope="row" class="l mono"><span style="font-weight:600">${r.dist}</span>${r.name ? `<small>${esc(r.name)}</small>` : ''}</th>
      ${cols.map((c) => `<td class="r mono"${COLS[c].color ? ` style="color:${COLS[c].color};font-weight:600"` : ''}>${r.s.ok ? COLS[c].get(r) : '—'}</td>`).join('')}</tr>`).join('');
  const w = S.weather;
  return `<div style="padding:16px 16px 0;display:flex;flex-direction:column;gap:4px"><h1>Tableau de tir</h1>
  <span class="sub">${esc(K.p.name)} · ${esc(K.p.ammo)} · ${fx(w.T, 0)} °C · ${fx(w.P, 0)} hPa · vent ${fx(S.wind.speed, 1)} m/s${S.wind.speed ? ' ' + S.wind.dir + '°' : ''}${S.site ? ' · site ' + fx(S.site, 1) + '°' : ''}${advTags(K).length ? ' · ' + advTags(K).join(', ') : ''}</span></div>
<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:14px 16px 12px">${unitSeg()}
  <button class="btn sm" data-act="range" style="font-weight:500">${S.table.from}–${S.table.to} m · pas ${S.table.step}</button></div>
<div class="pad"><div class="tbl${cols.length > 3 ? ' dense' : ''}"><table>
  <thead><tr><th scope="col" class="l" style="width:22%">DIST.<br>m</th>${cols.map((c) => `<th scope="col" class="r"${COLS[c].color ? ` style="color:${COLS[c].color}"` : ''}>${COLS[c].h}<br>${COLS[c].unit()}</th>`).join('')}</tr></thead>
  <tbody>${cells}</tbody></table></div>
  <p class="sub" style="margin:10px 2px 0;line-height:1.4">Haut : + monter, − descendre. Dérive : + à droite, − à gauche.</p></div>
<div style="display:flex;gap:8px;padding:14px 16px 0"><button class="btn" data-act="cols" style="flex:1">Colonnes</button><button class="btn" data-act="exportSheet" style="flex:1">Exporter</button></div>`;
}

// ------------------------------------------------------------------ écran Météo
function viewMeteo() {
  const w = S.weather, a = B.atmosphere(w), gps = w.src === 'gps', m = w.model || {}, pos = w.pos;
  // l'unité est dans l'étiquette : la colonne (≈ 100 px) doit pouvoir afficher « 1008.5 »
  const inp = (label, path, val, unit) => `<label><span>${label} (${unit})</span><span class="fi"><input data-bind="${path}" inputmode="decimal" autocomplete="off" value="${val}" aria-label="${label}"></span></label>`;
  const ro = (label, val, unit) => `<div><span>${label} (${unit})</span><span class="fi ro"><b class="mono">${val}</b></span></div>`;
  const opt = (v, on, title, sub) => `<button class="opt" role="radio" aria-checked="${on}" data-act="src" data-v="${v}"><span class="rd" aria-hidden="true"></span><span class="grow"><b style="font-size:17px">${title}</b><br><span class="sub">${sub}</span></span></button>`;
  const dens = `<div class="mono sub" style="display:flex;gap:16px"><span>densité ${a.rho.toFixed(4)} kg/m³</span><span>son ${a.c.toFixed(1)} m/s</span></div>`;

  let here;
  if (gps) {
    const wind = m.windSpeed != null ? `<div class="sub" style="display:flex;flex-direction:column;gap:8px;line-height:1.4">
      <span>Vent du modèle à 10 m : <b class="mono" style="color:var(--tx)">${fx(m.windSpeed, 1)} m/s</b> venant de ${m.windDir}° (${W.compassName(m.windDir)}). Indicatif : maille de plusieurs km, à remplacer par une mesure sur place.</span>
      <label class="fld"><span class="fl">Cap de tir (° depuis le nord : 0 = nord, 90 = est)</span><span class="fi"><input data-bind="azimuth" inputmode="decimal" autocomplete="off" value="${S.azimuth ?? ''}" aria-label="Cap de tir"><i>°</i></span></label>
      <button class="btn" data-act="wxWind" style="width:100%"${S.azimuth == null ? ' disabled' : ''}>Appliquer au vent</button></div>` : '';
    here = `<div class="vals">${ro('Température', fx(w.T, 1), '°C')}${ro('Pression', fx(w.P, 1), 'hPa')}${ro('Humidité', fx(w.RH, 0), '%')}</div>
      <p class="sub" style="margin:0;line-height:1.4">Relevé du modèle${m.time ? ' de ' + esc(m.time.slice(11, 16)) : ''} · reçu ${ago(w.at)}${m.elev != null ? ` · altitude du modèle ${m.elev} m` : ''}${pos ? ` · position ${fx(pos.lat, 2)}, ${fx(pos.lon, 2)}${pos.acc > 0 ? ` (± ${pos.acc} m)` : ''}` : ''}.
      Pression de station du modèle, pas ramenée au niveau de la mer. Un baromètre sur place reste plus fiable.</p>${dens}${wind}`;
  } else {
    here = `<p class="sub" style="margin:0;line-height:1.4">Demande la position de l'appareil, puis envoie ses coordonnées arrondies (≈ 1 km) à Open-Meteo. Rien d'autre n'est envoyé.</p>`;
  }
  const status = `${wx.busy ? '<p class="sub st" role="status">Localisation et récupération en cours…</p>' : ''}${wx.err ? `<p class="err" role="alert" style="margin:0">${esc(wx.err)}</p>` : ''}${wx.note ? `<p class="sub st" role="status">${esc(wx.note)}</p>` : ''}`;

  return `<div class="head" style="flex-direction:column;align-items:flex-start;gap:4px"><h1>Météo</h1><span class="sub">D'où viennent les conditions utilisées pour le calcul</span></div>
<div class="stack" role="radiogroup" aria-label="Source de la météo">
  <div class="src${gps ? ' on' : ''}">${opt('gps', gps, 'Ma position', 'Modèle météo en ligne (Open-Meteo)')}${here}${status}
    ${gps ? `<button class="btn" data-act="wxRefresh"${wx.busy ? ' disabled' : ''}>${wx.busy ? 'Actualisation…' : 'Actualiser'}</button>` : ''}</div>
  <div class="src off"><div class="opt"><input type="radio" disabled aria-label="Kestrel"><span class="grow"><b style="font-size:17px">Kestrel (Bluetooth)</b><br><span class="sub">Chrome sur Android uniquement</span></span><span class="badge">ÉTAPE 3</span></div></div>
  <div class="src${gps ? '' : ' on'}">${opt('manual', !gps, 'Saisie manuelle', gps ? 'Reprend les valeurs ci-dessus pour les modifier' : `Température, pression, humidité · modifié ${ago(w.at)}`)}
    ${gps ? '' : `<div class="vals">${inp('Température', 'weather.T', w.T, '°C')}${inp('Pression', 'weather.P', w.P, 'hPa')}${inp('Humidité', 'weather.RH', w.RH, '%')}</div>
    <p class="sub" style="margin:0;line-height:1.4">Pression de station (celle d'un baromètre ou d'un Kestrel), pas ramenée au niveau de la mer. Le vent se règle depuis l'écran Tir ou Cibles.</p>${dens}`}</div>
</div>`;
}

// ------------------------------------------------------------------ écran Plus
function coriolisStatus() {
  const c = coriolisOf(S);
  if (!c.on) return 'Désactivé';
  if (!c.active) return `Activé, mais ${c.lat === null && c.az === null ? 'latitude et cap de tir manquent' : c.lat === null ? 'la latitude manque' : 'le cap de tir manque'} : non appliqué`;
  return `Actif · ${fx(Math.abs(c.lat), 1)}° ${c.lat < 0 ? 'S' : 'N'} · cap ${c.az}°`;
}
function viewPlus() {
  const K = kit();
  const prof_ = S.profiles.map((p) => {
    const e = toEngine(p), sgv = B.stability(e, { T: p.zeroT, P: p.zeroP, RH: p.zeroRH }), act = p.id === S.activeId;
    return `<div class="card" style="${act ? 'border:2px solid var(--tx)' : ''}"><div class="row"><button class="grow" data-act="activate" data-id="${p.id}" style="background:none;border:0;padding:0;text-align:left;min-height:48px" aria-pressed="${act}">
      <b style="font-size:17px">${esc(p.name)}</b>${act ? ' <span class="badge" style="margin-left:6px">ACTIF</span>' : ''}<br>
      <span class="sub">${esc(p.ammo)} · ${curveOf(p).length ? `courbe perso (${curveOf(p).length} pts)` : bandsOf(p).length ? `${p.bcModel} multi-BC ×${bandsOf(p).length}` : `${p.bcModel} ${p.bc}`} · ${p.v0} m/s · zéro ${p.zeroDist} m</span><br>
      <span class="sub mono" style="font-size:12px">stabilité Sg ${sgv.toFixed(2)}${sgv < 1.3 ? ' — insuffisante' : ''}${p.spin === 'right' || p.spin === 'left' ? ' · dérive gyro ' + (p.spin === 'right' ? 'à droite' : 'à gauche') : ''}${p.sightOk ? '' : ' · hauteur de lunette à confirmer'}</span></button>
      <button class="btn sm" data-act="editProfile" data-id="${p.id}">Modifier</button></div></div>`;
  }).join('');
  const themes = [['dark', 'Sombre'], ['red', 'Rouge'], ['eink', 'E-ink'], ['kaki', 'Kaki & orange'], ['ambre', 'Ambre'], ['sable', 'Sable'], ['marine', 'Marine & jaune']];
  return `<div class="head"><h1>Plus</h1></div>
<div class="stack">
  <div class="grp" style="margin:0">PROFILS</div>${prof_}
  <button class="btn" data-act="newProfile" style="min-height:52px">+ Nouveau profil (copie du profil actif)</button>
  <div class="grp">CORRECTIONS AVANCÉES</div>
  <button class="card link" data-act="coriolis"><span class="grow" style="display:flex;flex-direction:column;gap:2px"><b style="font-size:16px">Coriolis</b><span class="sub">${coriolisStatus()}</span></span>${chev}</button>
  <p class="sub" style="margin:0 2px;line-height:1.4">Dérive gyroscopique et BC par vitesse : dans la fiche de chaque profil (Modifier).</p>
  <div class="grp">BOUSSOLE</div>
  <button class="card link" data-act="compass"><span class="grow" style="display:flex;flex-direction:column;gap:2px"><b style="font-size:16px">Boussole</b><span class="sub">${compassStatus()}</span></span>${chev}</button>
  <div class="grp">AFFICHAGE</div>
  <div class="card" style="display:flex;flex-direction:column;gap:12px">
    <div class="grp" style="margin:0">THÈME</div>
    <div class="themes" role="group" aria-label="Thème">${themes.map(([k, l]) => `<button class="sw" data-theme="${k}" data-act="theme" data-v="${k}" aria-pressed="${S.theme === k}"><i aria-hidden="true"></i>${l}</button>`).join('')}</div>
    <label class="fld"><span class="fl">Distances rapides (m), séparées par des virgules</span><span class="fi"><input data-bind="presets" inputmode="text" autocomplete="off" value="${S.presets.join(', ')}"></span></label>
    <label class="chk"><span>Garder l'écran allumé</span><input type="checkbox" data-bind="wake"${S.wake ? ' checked' : ''}></label>
  </div>
  <div class="grp">DONNÉES</div>
  <button class="card link" data-act="backup"><span class="grow" style="display:flex;flex-direction:column;gap:2px"><b style="font-size:16px">Sauvegarde et restauration</b><span class="sub">Profils, cibles et réglages dans un fichier JSON</span></span>${chev}</button>
  <div class="grp">À PROPOS</div>
  <div class="card sub" style="line-height:1.5">
    <b style="color:var(--tx)">Balistique v1.5 · étape 4 (sans Bluetooth)</b><br>
    Moteur : traînée G1/G7 (BC unique ou par vitesse) ou courbe Mach / Cd personnalisée, intégration RK4 en 3D, atmosphère complète, vent, angle de site, sensibilité de la poudre, Coriolis et dérive gyroscopique (désactivés par défaut). Validé sur tes références Strelok (vitesses à 0.2 m/s, hauteurs à 0.06 MOA) et recoupé avec une implémentation indépendante.<br>
    Météo par position, export (PNG, CSV, sauvegarde) et réticule générique. Terrain : croquis du champ de tir depuis une photo (caméra, cap et inclinaison de l'appareil), vue de dessus, profil et photo annotée. Boussole étalonnable sur un cap connu ou sur un repère de la carte.<br>
    Tout fonctionne hors-ligne. Seule la météo « Ma position » contacte un service (Open-Meteo), avec tes coordonnées arrondies : photos et positions du Terrain restent sur l'appareil.<br>
    Pas encore inclus : Bluetooth (Kestrel). Vérifie toujours les corrections au tir réel.
  </div>
</div>`;
}

// ------------------------------------------------------------------ rendu
function render() {
  const keep = $app.querySelector('.screen')?.scrollTop || 0, ph = $app.querySelector('.shotwrap'), keepPh = ph ? [ph.scrollLeft, ph.scrollTop] : null;
  const view = { tir: viewTir, cibles: viewCibles, terrain: viewTerrain, tableau: viewTableau, meteo: viewMeteo, plus: viewPlus }[tab];
  $app.innerHTML = `<main class="screen" data-tab="${tab}">${view()}</main>${nav()}`;
  $app.querySelector('.screen').scrollTop = keep;
  const ph2 = $app.querySelector('.shotwrap');
  if (ph2 && keepPh) { ph2.scrollLeft = keepPh[0]; ph2.scrollTop = keepPh[1]; }          // la photo zoomée reste là où on l'a laissée
  if (tab === 'terrain' && ter.open) hydrate();
  document.documentElement.dataset.theme = S.theme;
  document.querySelector('meta[name=theme-color]').content = THEME_META[S.theme] || THEME_META.dark;
}

// ------------------------------------------------------------------ feuilles
function sheet({ title, body, submit = 'Enregistrer', onSubmit, onOpen, foot = '' }) {
  $sheet.innerHTML = `<form novalidate><div class="sh-h"><h2>${esc(title)}</h2><button type="button" class="sq" data-act="closeSheet" aria-label="Fermer">${svg('M6 6l12 12M18 6L6 18')}</button></div>
    <div class="sh-b">${body}<div class="err" role="alert"></div></div>
    <div class="sh-f">${foot}<button type="button" class="btn" data-act="closeSheet">${onSubmit ? 'Annuler' : 'Fermer'}</button>${onSubmit ? `<button class="btn pri" type="submit">${submit}</button>` : ''}</div></form>`;
  const form = $sheet.querySelector('form');
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (!onSubmit) return;
    const r = onSubmit(new FormData(form), form);
    if (typeof r === 'string') { form.querySelector('.err').textContent = r; return; }
    $sheet.close(); persist(); render();
  };
  const cleanup = onOpen && onOpen(form);
  $sheet.addEventListener('close', () => cleanup && cleanup(), { once: true });
  $sheet.showModal();
}
const fld = (label, name, val, { unit = '', hint = '', mode = 'decimal' } = {}) =>
  `<label class="fld"><span class="fl">${label}</span><span class="fi"><input name="${name}" inputmode="${mode}" autocomplete="off" value="${esc(val)}">${unit ? `<i>${unit}</i>` : ''}</span>${hint ? `<small>${hint}</small>` : ''}</label>`;
const inRange = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;

function windSheet() {
  const dirs = [[0, 'De face'], [45, '45°'], [90, 'Droite'], [135, '135°'], [180, 'Arrière'], [225, '225°'], [270, 'Gauche'], [315, '315°']];
  sheet({
    title: 'Vent',
    body: `<div class="row" style="justify-content:center;gap:16px"><button type="button" class="step" data-step="speed" data-d="-0.5" aria-label="Moins 0.5 m/s">−</button>
      <div style="flex:1">${fld('Vitesse', 'speed', S.wind.speed, { unit: 'm/s' })}</div><button type="button" class="step" data-step="speed" data-d="0.5" aria-label="Plus 0.5 m/s">+</button></div>
      ${fld('Direction : d\'où vient le vent', 'dir', S.wind.dir, { unit: '°', hint: '0° = vent de face, 90° = vent venant de la droite, 180° = vent arrière, 270° = de la gauche.' })}
      <div class="chips" style="flex-wrap:wrap">${dirs.map(([d, l]) => `<button type="button" data-set="dir" data-val="${d}" style="flex:1 0 22%">${l}</button>`).join('')}</div>`,
    onSubmit: (fd) => {
      const sp = num(fd.get('speed')), dr = num(fd.get('dir'));
      if (!inRange(sp, 0, 40)) return 'La vitesse doit être entre 0 et 40 m/s.';
      if (!inRange(dr, -360, 360)) return 'La direction doit être entre 0° et 359°.';
      S.wind = { speed: Math.round(sp * 10) / 10, dir: ((Math.round(dr) % 360) + 360) % 360 };
    }
  });
}

function siteSheet() {
  sheet({
    title: 'Angle de site',
    body: `<p class="sub" style="margin:0;line-height:1.4">Positif = cible plus haute que toi. Pour mesurer : pose le téléphone à plat sur l'arme, écran vers le haut, haut de l'écran vers la cible.</p>
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px"><div><span class="sub">Mesure du capteur</span><br><b id="live" class="mono" style="font-size:28px">…</b></div>
      <div style="display:flex;gap:8px"><button type="button" class="btn sm" id="flip">± signe</button><button type="button" class="btn sm" id="use">Utiliser</button></div></div>
      ${fld('Angle de site', 'site', S.site, { unit: '°', hint: 'Entre −60° et +60°. Mesure à contrôler à la première utilisation (capteur non testable hors du téléphone).' })}`,
    onSubmit: (fd) => { const v = num(fd.get('site')); if (!inRange(v, -60, 60)) return 'L\'angle doit être entre −60° et +60°.'; S.site = Math.round(v * 10) / 10; },
    onOpen: (form) => {
      const buf = []; let last = null, sign = 1; const live = form.querySelector('#live');
      const h = (e) => {
        const a = e.accelerationIncludingGravity;
        if (!a || a.x == null) return;
        buf.push(Math.atan2(a.y, Math.hypot(a.x, a.z)) * 180 / Math.PI); if (buf.length > 8) buf.shift();
        last = sign * buf.reduce((s, x) => s + x, 0) / buf.length; live.textContent = fx(last, 1) + '°';
      };
      window.addEventListener('devicemotion', h);
      const t = setTimeout(() => { if (last === null) live.textContent = 'indisponible'; }, 1500);
      form.querySelector('#use').onclick = () => { if (last !== null) form.elements.site.value = last.toFixed(1); };
      form.querySelector('#flip').onclick = () => { sign = -sign; if (last !== null) { last = -last; live.textContent = fx(last, 1) + '°'; } };
      return () => { window.removeEventListener('devicemotion', h); clearTimeout(t); };
    }
  });
}

function distSheet() {
  sheet({ title: 'Distance', body: fld('Distance de la cible', 'd', S.dist, { unit: 'm' }),
    onSubmit: (fd) => { const v = num(fd.get('d')); if (!inRange(v, 1, 2000)) return 'La distance doit être entre 1 et 2000 m.'; S.dist = Math.round(v * 10) / 10; } });
}

function targetSheet(id) {
  const sp = spot(), t = id ? sp.targets.find((x) => x.id === id) : null;
  sheet({
    title: t ? 'Modifier la cible' : 'Nouvelle cible',
    body: fld('Nom', 'name', t ? t.name : `Gong ${sp.targets.length + 1}`, { mode: 'text' }) + fld('Distance', 'dist', t ? t.dist : S.dist, { unit: 'm' }),
    foot: t ? `<button type="button" class="btn" data-act="delTarget" data-id="${t.id}" style="color:var(--err)">Supprimer</button>` : '',
    onSubmit: (fd) => {
      const name = String(fd.get('name')).trim(), d = num(fd.get('dist'));
      if (!name) return 'Donne un nom à la cible.';
      if (!inRange(d, 1, 2000)) return 'La distance doit être entre 1 et 2000 m.';
      if (t) { t.name = name; t.dist = d; } else sp.targets.push({ id: uid(), name, dist: d });
    }
  });
}

function rangeSheet() {
  const t = S.table;
  sheet({
    title: 'Plage du tableau',
    body: `<div class="two">${fld('De', 'from', t.from, { unit: 'm' })}${fld('À', 'to', t.to, { unit: 'm' })}</div>${fld('Pas', 'step', t.step, { unit: 'm' })}`,
    onSubmit: (fd) => {
      const from = num(fd.get('from')), to = num(fd.get('to')), step = num(fd.get('step'));
      if (!inRange(from, 1, 2000) || !inRange(to, 1, 2000) || !(to > from)) return 'Entre deux distances valides, la seconde plus grande.';
      if (!inRange(step, 1, 500) || (to - from) / step > 59) return 'Pas invalide (60 lignes au maximum).';
      S.table = { ...S.table, from, to, step };
    }
  });
}

function colsSheet() {
  sheet({
    title: 'Colonnes du tableau',
    body: Object.keys(COLS).map((c) => `<label class="chk"><span>${COL_LABEL[c]}</span><input type="checkbox" name="c_${c}"${S.table.cols.includes(c) ? ' checked' : ''}></label>`).join(''),
    onSubmit: (fd) => {
      const cols = Object.keys(COLS).filter((c) => fd.get('c_' + c));
      if (!cols.length) return 'Garde au moins une colonne.';
      S.table.cols = cols;
    }
  });
}

// ------------------------------------------------------------------ Coriolis
function coriolisSheet() {
  const K = kit(), c0 = coriolisOf(S), D = S.dist;
  sheet({
    title: 'Coriolis',
    body: `<p class="sub" style="margin:0;line-height:1.4">La rotation de la Terre dévie la balle : à droite dans l'hémisphère nord, à gauche dans l'hémisphère sud, et plus haut ou plus bas selon le cap (effet Eötvös). L'effet croît avec la distance : de l'ordre de 0.1 mrad à 1000 m pour un .308, négligeable pour un .22 LR à 100 m.</p>
      <label class="chk"><span>Appliquer l'effet Coriolis</span><input type="checkbox" name="on"${c0.on ? ' checked' : ''}></label>
      ${fld('Latitude', 'lat', c0.lat ?? '', { unit: '°', hint: "Nord positif, sud négatif (−90 à 90). 1° d'erreur change l'effet de moins de 2 %. Jamais écrite dans la sauvegarde." })}
      <button type="button" class="btn" id="gps" style="width:100%">Prendre la latitude avec le GPS</button>
      ${fld('Cap de tir', 'az', S.azimuth ?? '', { unit: '°', hint: 'Depuis le nord : 0 = nord, 90 = est, 180 = sud, 270 = ouest. Même valeur que dans Météo.' })}
      <p class="sub" id="corTxt" style="margin:0;line-height:1.4" role="status"></p>`,
    onSubmit: (fd) => {
      const on = !!fd.get('on'), ls = String(fd.get('lat')).trim(), as = String(fd.get('az')).trim();
      const lat = ls === '' ? null : num(ls), az = as === '' ? null : num(as);
      if (lat !== null && !inRange(lat, -90, 90)) return 'La latitude doit être entre −90° et 90° (nord positif).';
      if (az !== null && !inRange(az, 0, 360)) return 'Le cap de tir doit être entre 0° et 360°.';
      if (on && (lat === null || az === null)) return 'Pour appliquer Coriolis, renseigne la latitude et le cap de tir.';
      S.coriolis = { on, lat: lat === null ? null : Math.round(lat * 10) / 10 };
      S.azimuth = az === null ? null : ((Math.round(az) % 360) + 360) % 360;
    },
    onOpen: (form) => {
      const txt = form.querySelector('#corTxt');
      const draw = () => {
        const lat = num(form.elements.lat.value), az = num(form.elements.az.value);
        if (!inRange(lat, -90, 90) || !inRange(az, 0, 360)) { txt.textContent = `Renseigne la latitude et le cap de tir pour voir l'effet à ${D} m.`; return; }
        const w = K.shot(D, { ...K.cond, coriolis: { lat, az } }), n = K.shot(D, { ...K.cond, coriolis: undefined });
        txt.textContent = !w.ok || !n.ok ? `Calcul impossible à ${D} m.`
          : `À ${D} m (profil actif), Coriolis modifie la correction de : dérive ${sideTxt(K, D, w.wind - n.wind)} ; hauteur ${vertTxt(K, D, w.elev - n.elev)}.`;
      };
      form.addEventListener('input', draw); form.addEventListener('change', draw); draw();
      const gps = form.querySelector('#gps'), err = form.querySelector('.err');
      gps.onclick = async () => {                                   // seule la latitude (0.1°) est gardée ; rien n'est envoyé
        err.textContent = ''; gps.disabled = true; gps.textContent = 'Localisation…';
        try { form.elements.lat.value = (Math.round((await getPosition()).lat * 10) / 10).toFixed(1); draw(); }
        catch (e) { err.textContent = e instanceof W.WeatherError ? e.message : 'Position introuvable.'; }
        gps.disabled = false; gps.textContent = 'Prendre la latitude avec le GPS';
      };
    }
  });
}

// ------------------------------------------------------------------ météo par position
function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new W.WeatherError("La localisation n'est pas disponible sur cet appareil."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      (e) => reject(new W.WeatherError(e.code === 1 ? 'Localisation refusée. Autorise la position pour ce site dans les réglages de Chrome, ou saisis les valeurs à la main.'
        : e.code === 3 ? 'Position trop longue à obtenir : réessaie en extérieur, ou saisis les valeurs à la main.' : 'Position introuvable.')),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 });
  });
}
// Les valeurs ne passent en « Ma position » qu'après un succès : un échec garde la source et les valeurs d'avant.
async function refreshWx() {
  if (wx.busy) return;
  wx.busy = true; wx.err = ''; wx.note = ''; render();
  try {
    const pos = await getPosition(), r = await W.fetchWeather(pos.lat, pos.lon);
    Object.assign(S.weather, {
      T: r.T, P: r.P, RH: r.RH, at: Date.now(), src: 'gps',
      pos: { lat: W.round2(pos.lat), lon: W.round2(pos.lon), acc: Math.round(pos.acc) },
      model: { time: r.time, elev: r.elev, windSpeed: r.windSpeed, windDir: r.windDir }
    });
  } catch (e) { wx.err = e instanceof W.WeatherError ? e.message : 'Actualisation impossible.'; }
  wx.busy = false; persist(); render();
}
// À l'ouverture ou au retour dans l'application : mise à jour discrète si « Ma position » est la source, que les données
// ont plus de 30 min et que la position est déjà autorisée (jamais de demande d'autorisation par surprise).
async function autoWx() {
  const w = S.weather;
  if (w.src !== 'gps' || wx.busy || Date.now() - w.at < 30 * 60000 || !navigator.permissions) return;
  try { if ((await navigator.permissions.query({ name: 'geolocation' })).state !== 'granted') return; } catch { return; }
  refreshWx();
}

// ------------------------------------------------------------------ réticule
function reticleSheet() {
  const K = kit(), p = K.p, r0 = reticleOf(p), D = S.dist, sh = K.shot(D), sfp = p.focal === 'SFP';
  const sel = (name, label, opts, cur) => `<label class="fld"><span class="fl">${label}</span><span class="fi"><select name="${name}">${opts.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('')}</select></span></label>`;
  sheet({
    title: 'Réticule',
    body: `<div class="ret" id="ret"></div><p class="sub" id="retTxt" style="margin:0;line-height:1.4" role="status"></p>
      <div class="two">${sel('style', 'Dessin', RET.STYLES, r0.style)}${sel('unit', 'Graduations', RET.UNITS, r0.unit)}</div>
      ${sfp ? `<div class="two">${fld('Grossissement actuel', 'mag', r0.mag ?? '', { unit: '×' })}${fld('Réticule juste à', 'magRef', r0.magRef ?? '', { unit: '×' })}</div>
        <p class="sub" style="margin:0;line-height:1.4">Plan focal arrière (SFP) : le réticule n'est juste qu'au grossissement d'étalonnage (souvent le maximum de la lunette). À un autre grossissement ses graduations valent plus ou moins, d'où les deux valeurs.</p>`
        : `<p class="sub" style="margin:0;line-height:1.4">Plan focal avant (FFP) : les graduations sont justes à tous les grossissements. Dessin générique, à régler sur la graduation de ta lunette (mrad ou MOA).</p>`}`,
    onSubmit: (fd) => {
      const style = String(fd.get('style')), unit = String(fd.get('unit'));
      const r = { style: RET.STYLES.some((x) => x[0] === style) ? style : 'ticks', unit: unit === 'moa' ? 'moa' : 'mrad', mag: null, magRef: null };
      if (sfp) {
        const mag = num(fd.get('mag')), ref = num(fd.get('magRef'));
        if (!inRange(mag, 1, 100) || !inRange(ref, 1, 100)) return 'Grossissements : valeurs attendues entre 1 et 100.';
        r.mag = mag; r.magRef = ref;
      }
      p.reticle = r;                                    // nouvel objet : les profils copiés ne partagent pas leurs réglages
    },
    onOpen: (form) => {
      const draw = () => {
        const fd = new FormData(form), unit = String(fd.get('unit')), style = String(fd.get('style'));
        const scale = RET.scaleFor(p.focal, num(fd.get('mag')), num(fd.get('magRef')));
        let hold = null, txt;
        if (!sh.ok) txt = `Calcul impossible à ${D} m.`;
        else if (scale !== scale) txt = 'Renseigne les deux grossissements pour placer la cible.';
        else { hold = RET.holdPoint({ elevMrad: sh.elev, windMrad: sh.wind, unit, scale }); txt = `À ${D} m, pose la cible sur le repère cerclé : ${RET.describeHold(hold, unit)}.`; }
        form.querySelector('#ret').innerHTML = RET.svg({ style, unit, hold });
        form.querySelector('#retTxt').textContent = txt;
      };
      form.addEventListener('input', draw); form.addEventListener('change', draw); draw();
    }
  });
}

// ------------------------------------------------------------------ export
const dateFr = () => new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
function conditionsLine(K) {
  const w = S.weather, v = S.wind;
  return `${fx(w.T, 1)} °C · ${fx(w.P, 0)} hPa · ${fx(w.RH, 0)} % · vent ${fx(v.speed, 1)} m/s${v.speed ? ' ' + v.dir + '°' : ''}${S.site ? ' · site ' + fx(S.site, 1) + '°' : ''}`;
}
function tableCard(K) {
  const cols = S.table.cols.filter((c) => COLS[c]), clickU = K.p.clickUnit === 'moa' ? 'MOA' : 'mrad';
  return {
    title: 'Tableau de tir',
    lines: [`${K.p.name} · ${K.p.ammo}`, conditionsLine(K), `Zéro ${K.p.zeroDist} m · 1 clic = ${K.p.clickVal} ${clickU}`,
      ...(advTags(K).length ? [`Inclus : ${advTags(K).join(', ')}`] : [])],
    cols: cols.map((c) => ({ h: COLS[c].h, unit: COLS[c].unit(), bold: !!COLS[c].color })),
    rows: tableRows(K).map((r) => ({ dist: r.dist, name: r.name, cells: cols.map((c) => (r.ok ? COLS[c].get(r) : '—')) })),
    foot: ['Haut : + monter, − descendre. Dérive : + à droite, − à gauche.',
      `Balistique · ${dateFr()}${K.p.sightOk ? '' : ' · hauteur de lunette non confirmée'} · à vérifier au tir réel`]
  };
}
const shareBtns = (act, extra) => `${X.canShareFiles() ? `<button type="button" class="btn grow" data-act="${act}" ${extra} data-how="share">Partager</button>` : ''}<button type="button" class="btn grow" data-act="${act}" ${extra} data-how="download">Télécharger</button>`;

function exportSheet() {
  const row = (kind, title, hint) => `<div class="card" style="display:flex;flex-direction:column;gap:10px"><div><b>${title}</b><br><span class="sub">${hint}</span></div><div class="row" style="gap:8px">${shareBtns('doExport', `data-kind="${kind}"`)}</div></div>`;
  sheet({
    title: 'Exporter le tableau',
    body: row('png', 'Image (PNG)', "Fond blanc, à imprimer ou à coller sur la crosse. Reprend les colonnes, l'unité et les conditions affichées.") +
      row('csv', 'Tableur (CSV)', 'Toutes les colonnes et toutes les unités, pour Excel ou Sheets (séparateur « ; », virgule décimale).') +
      '<p class="sub" id="exst" role="status" style="margin:0;line-height:1.4"></p>'
  });
}
const tell = (id, txt) => { const el = $sheet.querySelector(id); if (el) el.textContent = txt; };
async function doExport(d) {
  const K = kit();
  try {
    let blob, name;
    const base = `tableau-${X.slug(K.p.name)}-${X.stamp()}`;
    if (d.kind === 'png') { blob = await X.png(tableCard(K)); name = `${base}.png`; }
    else {
      const meta = [`Balistique — ${K.p.name} — ${K.p.ammo}`, `${conditionsLine(K)} · zéro ${K.p.zeroDist} m${advTags(K).length ? ' · inclus : ' + advTags(K).join(', ') : ''}`];
      blob = new Blob([X.csv(meta, tableRows(K))], { type: 'text/csv;charset=utf-8' }); name = `${base}.csv`;
    }
    const res = await X.deliver(blob, name, d.how);
    tell('#exst', res === 'annulé' ? '' : `${name} : ${res}.`);
  } catch (e) { tell('#exst', "Export impossible : " + (e && e.message ? e.message : 'erreur inconnue') + '.'); }
}

// Sauvegarde / restauration de toutes les données (profils, cibles, réglages). La position GPS n'y est pas.
function replaceState(next) {
  const compass = S.compass;                                        // étalonnage de la boussole : celui de cet appareil, une sauvegarde ne le remplace pas
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, next); if (compass) S.compass = compass; zc = { key: '', val: null }; wake();
  ter.open = null; ter.calib = null; [...photoUrls.keys()].forEach((k) => { URL.revokeObjectURL(photoUrls.get(k)); photoUrls.delete(k); });
  syncPhotos();                                                    // les photos des relevés qui ne sont plus là sont effacées
}
function backupSheet() {
  let incoming = null;
  sheet({
    title: 'Sauvegarde',
    body: `<p class="sub" style="margin:0;line-height:1.4">Tes profils, cibles, relevés du Terrain et réglages ne sont que dans ce navigateur : sauvegarde-les avant de changer de téléphone ou d'effacer les données de Chrome. Ni la position GPS, ni les photos des relevés ne sont incluses (le croquis, lui, l'est : une photo absente se remplace en refaisant le relevé).</p>
      <div class="row" style="gap:8px">${shareBtns('doBackup', '')}</div>
      <p class="sub" id="bkst" role="status" style="margin:0"></p>
      <div class="grp">RESTAURER</div>
      <label class="fld"><span class="fl">Fichier de sauvegarde (.json)</span><span class="fi"><input type="file" name="file" accept="application/json,.json" style="font-size:14px;font-family:inherit"></span></label>
      <p class="sub" id="rst" style="margin:0;line-height:1.4" role="status"></p>`,
    submit: 'Remplacer mes données',
    onSubmit: () => { if (!incoming) return "Choisis d'abord un fichier de sauvegarde valide."; replaceState(incoming); },
    onOpen: (form) => {
      form.elements.file.addEventListener('change', async () => {
        const f = form.elements.file.files[0], err = form.querySelector('.err'); incoming = null; err.textContent = ''; tell('#rst', '');
        if (!f) return;
        try {
          if (f.size > 2e6) throw new Error('Fichier trop volumineux pour une sauvegarde.');
          let raw; try { raw = JSON.parse(await f.text()); } catch { throw new Error('Fichier illisible (JSON invalide).'); }
          incoming = sanitize(raw);
          const n = incoming.folders.reduce((a, x) => a + x.spots.reduce((b, y) => b + y.targets.length, 0), 0);
          tell('#rst', `Sauvegarde valide : ${incoming.profiles.length} profil(s), ${incoming.folders.length} dossier(s), ${n} cible(s), ${incoming.surveys.length} relevé(s) du Terrain. « Remplacer mes données » efface les données actuelles.`);
        } catch (e) { err.textContent = e.message; }
      });
    }
  });
}
async function doBackup(d) {
  try {
    const blob = new Blob([JSON.stringify(exportData(S), null, 1)], { type: 'application/json' });
    const name = `balistique-sauvegarde-${X.stamp()}.json`, res = await X.deliver(blob, name, d.how);
    tell('#bkst', res === 'annulé' ? '' : `${name} : ${res}.`);
  } catch (e) { tell('#bkst', 'Sauvegarde impossible : ' + (e && e.message ? e.message : 'erreur inconnue') + '.'); }
}

function pickSheet(kind) {
  const isF = kind === 'folder', items = isF ? S.folders : folder().spots, cur = isF ? S.folderId : S.spotId;
  const curItem = items.find((i) => i.id === cur) || items[0];
  sheet({
    title: isF ? 'Dossier' : 'Emplacement',
    body: items.map((i) => `<button type="button" class="pick" data-act="pickSet" data-kind="${kind}" data-id="${i.id}" aria-pressed="${i.id === curItem.id}">${esc(i.name)}</button>`).join('') +
      fld('Nom (pour renommer ou créer)', 'name', curItem.name, { mode: 'text' }),
    foot: `<button type="button" class="btn" data-act="pickRename" data-kind="${kind}">Renommer</button><button type="button" class="btn" data-act="pickNew" data-kind="${kind}">Nouveau</button><button type="button" class="btn" data-act="pickDel" data-kind="${kind}" style="color:var(--err)">Suppr.</button>`
  });
}

const PF = [
  ['g', 'PROFIL'], ['name', 'Nom du profil', 'text'], ['ammo', 'Munition', 'text'],
  ['g', 'BALISTIQUE'], ['bcModel', 'Modèle de traînée', 'sel', ['G1', 'G7']], ['bc', 'Coefficient balistique (BC)', 'lb/in²', 0.01, 2, 'Ignoré si une courbe de traînée ou des paliers sont renseignés plus bas.'],
  ['v0', 'Vitesse initiale V0', 'm/s', 50, 1500], ['vTemp', 'Température de mesure de V0', '°C', -40, 60],
  ['tempSens', 'Sensibilité de la poudre', 'm/s par °C', -5, 5, '0 = désactivée. Ajoute (ou retire) cette vitesse par degré d\'écart avec la température de mesure.'],
  ['g', 'BALLE'], ['massG', 'Masse', 'g', 0.1, 60], ['diaMm', 'Diamètre', 'mm', 2, 20], ['lenMm', 'Longueur', 'mm', 2, 100],
  ['g', 'CANON'], ['twistIn', 'Pas de rayure (1 tour en…)', 'pouces', 2, 40],
  ['spin', 'Dérive gyroscopique (rotation de la balle)', 'sel', [['off', 'Désactivée'], ['right', 'Rayures à droite (cas courant)'], ['left', 'Rayures à gauche']], null,
    'Approximation de Litz (comme Applied Ballistics), faite pour des balles de fusil bien stabilisées : une estimation. Pousse la balle à droite (rayures à droite), donc la correction va à gauche.'],
  ['g', 'LUNETTE'], ['scope', 'Modèle', 'text'], ['focal', 'Plan focal', 'sel', ['FFP', 'SFP']],
  ['clickVal', "Valeur d'un clic", '', 0.01, 5], ['clickUnit', 'Unité du clic', 'sel', ['mrad', 'moa']],
  ['sightCm', "Hauteur de la lunette (axe du canon → centre de la lunette)", 'cm', 0.5, 20, '1 cm d\'erreur ≈ 1 clic à 100 m.'],
  ['g', 'BC PAR VITESSE (FACULTATIF)'], ['bands'],
  ['g', 'COURBE DE TRAÎNÉE PERSONNALISÉE (FACULTATIF)'], ['curve'],
  ['g', 'ZÉRO'], ['zeroDist', 'Distance du zéro', 'm', 5, 1000], ['zeroT', 'Température au zéro', '°C', -40, 60],
  ['zeroP', 'Pression au zéro (station)', 'hPa', 300, 1100], ['zeroRH', 'Humidité au zéro', '%', 0, 100]
];

// Multi-BC : MAX_BANDS lignes « BC / à partir de (m/s) », celles qui sont vides sont ignorées.
function bandsBody(p) {
  const rows = bandsOf(p);
  let h = `<p class="sub" style="margin:0;line-height:1.4">Si le fabricant donne plusieurs BC selon la vitesse : chaque BC vaut à partir de sa vitesse, vers le bas, jusqu'au palier suivant ; sous le plus bas seuil, le dernier BC continue de s'appliquer. Il en faut au moins deux (${MAX_BANDS} au maximum), sinon laisse tout vide. Le modèle (G1 ou G7) est celui choisi plus haut.</p>`;
  for (let i = 0; i < MAX_BANDS; i++) h += `<div class="two">${fld(`Palier ${i + 1} : BC`, `b${i}bc`, rows[i] ? rows[i].bc : '')}${fld('à partir de', `b${i}v`, rows[i] ? rows[i].v : '', { unit: 'm/s' })}</div>`;
  return h;
}
// Courbe perso : une ligne « Mach  Cd » par point (voir parseCurve dans store.js).
const curveText = (p) => curveOf(p).map((r) => `${r.m} ${r.cd}`).join('\n');
function curveBody(p) {
  return `<p class="sub" style="margin:0;line-height:1.4">Si tu as la courbe réelle de ta balle (mesures radar Doppler du fabricant) : une ligne par point, « Mach  Cd », de ${MIN_CURVE} à ${MAX_CURVE} points. Elle remplace le BC et les paliers ; le modèle G1/G7 n'est alors pas utilisé.</p>
    <label class="fld"><span class="fl">Points de la courbe (Mach  Cd)</span><span class="fi"><textarea name="curve" rows="8" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="0.50  0.15&#10;0.90  0.17&#10;1.00  0.40&#10;1.50  0.38&#10;2.00  0.33">${esc(curveText(p))}</textarea></span>
      <small>Séparateurs : espace, tabulation, « ; » ou CSV. Décimale « . » ou « , ». Les lignes vides, les commentaires (#) et une ligne d'en-tête sont ignorés.</small></label>
    <label class="fld"><span class="fl">…ou lire un fichier (.csv, .txt)</span><span class="fi"><input type="file" id="curveFile" accept=".csv,.txt,.tsv,text/plain,text/csv" style="font-size:14px;font-family:inherit"></span></label>
    <p class="sub" id="curveNote" role="status" style="margin:0;line-height:1.4"></p>
    <p class="sub" style="margin:0;line-height:1.4;font-size:12px">Le Cd est le vrai coefficient de traînée de la balle, rapporté à sa section π·d²/4 (pas un BC, pas un facteur G1/G7). Ordre de grandeur d'une balle de match : 0.12–0.16 sous Mach 0.8, 0.35–0.45 à Mach 1, 0.28–0.38 à Mach 2. Entre deux points : interpolation linéaire ; hors de la table : le Cd du point d'extrémité est repris.</p>`;
}
// Texte et avertissements affichés sous la zone de saisie (retour : { t, warn }).
function curveNote(text, p, v0) {
  if (!text.trim()) return { t: 'Aucune courbe : le BC (ou les paliers) est utilisé.' };
  let pts;
  try { pts = parseCurve(text); } catch (e) { return { t: e.message, warn: true }; }
  const mu = B.muzzle(toEngine({ ...p, v0: inRange(v0, 50, 1500) ? v0 : p.v0 }), { T: p.zeroT, P: p.zeroP, RH: p.zeroRH }), mach = mu.v / mu.c;
  const info = curveInfo(pts, mach);
  const w = [];
  if (info.aboveTop) w.push(`V0 dépasse la table (qui s'arrête à Mach ${info.hi}) : le dernier Cd est repris au-dessus.`);
  if (info.noSubsonic) w.push(`La table commence à Mach ${info.lo} : en dessous, le premier Cd est repris tel quel.`);
  return { t: `${info.n} points · Mach ${info.lo} à ${info.hi} · V0 ≈ Mach ${fx(mach, 2)}.${w.length ? ' ' + w.join(' ') : ''}`, warn: w.length > 0 };
}
// Lit les lignes de paliers du formulaire → liste triée, ou message d'erreur.
function readBands(fd) {
  const rows = [];
  for (let i = 0; i < MAX_BANDS; i++) {
    const bs = String(fd.get(`b${i}bc`)).trim(), vs = String(fd.get(`b${i}v`)).trim();
    if (!bs && !vs) continue;
    if (!bs || !vs) return `Palier ${i + 1} : renseigne le BC et la vitesse, ou vide les deux cases.`;
    const bc = num(bs), v = num(vs);
    if (!inRange(bc, 0.01, 2)) return `Palier ${i + 1} : BC attendu entre 0.01 et 2.`;
    if (!inRange(v, 1, 1500)) return `Palier ${i + 1} : vitesse attendue entre 1 et 1500 m/s.`;
    rows.push({ v, bc });
  }
  if (rows.length === 1) return 'Un seul palier : ajoute-en un second, ou vide-le pour revenir au BC unique.';
  if (new Set(rows.map((r) => r.v)).size !== rows.length) return 'Deux paliers ont la même vitesse.';
  return rows.sort((a, b) => b.v - a.v);
}

function profileSheet(id) {
  const p = S.profiles.find((x) => x.id === id);
  const body = PF.map(([k, label, type, a, b, hint]) => {
    if (k === 'g') return `<div class="grp">${label}</div>`;
    if (k === 'bands') return bandsBody(p);
    if (k === 'curve') return curveBody(p);
    if (type === 'text') return fld(label, k, p[k], { mode: 'text' });
    if (type === 'sel') {
      const opts = a.map((o) => (Array.isArray(o) ? o : [o, o]));      // « valeur » ou [valeur, libellé]
      return `<label class="fld"><span class="fl">${label}</span><span class="fi"><select name="${k}">${opts.map(([v, l]) => `<option value="${v}"${(p[k] ?? opts[0][0]) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></span>${hint ? `<small>${hint}</small>` : ''}</label>`;
    }
    return fld(label, k, p[k], { unit: type, hint });
  }).join('') + `<label class="chk"><span>J'ai mesuré la hauteur de lunette</span><input type="checkbox" name="sightOk"${p.sightOk ? ' checked' : ''}></label>`;
  sheet({
    title: 'Profil', body,
    onOpen: (form) => {
      const area = form.elements.curve, note = form.querySelector('#curveNote'), file = form.querySelector('#curveFile');
      const draw = () => {
        const r = curveNote(area.value, p, num(form.elements.v0.value));
        note.textContent = r.t; note.style.color = r.warn ? 'var(--warn)' : '';
      };
      area.addEventListener('input', draw); form.elements.v0.addEventListener('input', draw);
      file.addEventListener('change', async () => {                   // le fichier remplit la zone de saisie, rien n'est enregistré avant « Enregistrer »
        const f = file.files[0], err = form.querySelector('.err'); err.textContent = '';
        if (!f) return;
        try {
          if (f.size > 100e3) throw new Error('Fichier trop volumineux pour une courbe (100 ko au plus).');
          area.value = await f.text(); draw();
        } catch (e) { err.textContent = e.message; }
        file.value = '';
      });
      draw();
    },
    foot: `<button type="button" class="btn" data-act="dupProfile" data-id="${p.id}">Dupliquer</button>${S.profiles.length > 1 ? `<button type="button" class="btn" data-act="delProfile" data-id="${p.id}" style="color:var(--err)">Suppr.</button>` : ''}`,
    onSubmit: (fd) => {
      const n = { ...p };
      for (const [k, label, type, a, b] of PF) {
        if (k === 'g') continue;
        if (k === 'bands') { const r = readBands(fd); if (typeof r === 'string') return r; n.bcBands = r; continue; }
        if (k === 'curve') {
          const t = String(fd.get('curve') ?? '');
          if (!t.trim()) { n.dragCurve = []; continue; }
          try { n.dragCurve = parseCurve(t); } catch (e) { return `Courbe de traînée : ${e.message}`; }
          continue;
        }
        if (type === 'text') { n[k] = String(fd.get(k)).trim() || p[k]; continue; }
        if (type === 'sel') { n[k] = fd.get(k); continue; }
        const v = num(fd.get(k));
        if (!inRange(v, a, b)) return `${label} : valeur attendue entre ${a} et ${b}.`;
        n[k] = v;
      }
      n.sightOk = !!fd.get('sightOk');
      Object.assign(p, n);
    }
  });
}

// ------------------------------------------------------------------ onglet Terrain (étape 4)
// Croquis du champ de tir : photo + cap / inclinaison / roulis de l'appareil → on touche chaque cible sur la photo (js/terrain.js).
const ter = { open: null, pick: null, zoom: 1, calib: null, note: '' };         // état de l'écran, non sauvegardé
const photoIds = new Set(), photoUrls = new Map();                                // photos présentes dans IndexedDB / adresse temporaire de la photo ouverte
const dateOf = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const surveyOf = (id) => S.surveys.find((x) => x.id === id);
const targetsOf = (sv) => ((S.folders.find((f) => f.id === sv.folderId)?.spots || []).find((s) => s.id === sv.spotId) || { targets: [] }).targets;
const byDist = (list) => list.slice().sort((a, b) => a.dist - b.dist);
const nextToPlace = (sv, after) => {                                              // prochaine cible sans position, après « after » dans l'ordre des distances
  const list = byDist(targetsOf(sv)), i = list.findIndex((t) => t.id === after), todo = (t) => !sv.marks.some((m) => m.tid === t.id);
  return ([...list.slice(i + 1), ...list.slice(0, Math.max(i, 0))].find(todo) || {}).id || null;
};
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;

function viewTerrain() {
  const open = ter.open && surveyOf(ter.open);
  if (open) return viewSurvey(open);
  ter.open = null;
  const f = folder(), sp = spot(), list = S.surveys.filter((x) => x.spotId === sp.id).sort((a, b) => b.at - a.at);
  const rows = list.map((v) => `<button class="card link" data-act="openSurvey" data-id="${v.id}"><span class="grow" style="display:flex;flex-direction:column;gap:3px">
      <b style="font-size:16px">${esc(v.name)}</b>
      <span class="sub">${dateOf(v.at)} · ${T.points(v, sp.targets).length}/${sp.targets.length} cible(s) placée(s) · cap ${Math.round(v.heading)}°${photoIds.has(v.id) ? '' : ' · photo absente'}</span></span>${chev}</button>`).join('');
  return `<div class="head" style="flex-direction:column;align-items:flex-start;gap:4px"><h1>Terrain</h1><span class="sub">Croquis du champ de tir depuis une photo · ${esc(f.name)} › ${esc(sp.name)}</span></div>
<div class="stack">
  <button class="btn pri" data-act="newSurvey" style="min-height:52px;font-size:16px;border-radius:14px">+ Nouveau relevé</button>
  ${rows || `<div class="card sub" style="line-height:1.5">Aucun relevé pour cet emplacement.<br>Photographie les cibles depuis le poste de tir : l'application note le cap, l'inclinaison et la position de l'appareil. Tu touches ensuite chaque cible sur la photo ; sa distance vient de la liste Cibles (télémètre). Tu obtiens une vue de dessus, un profil en hauteur et une photo annotée.</div>`}
  <div class="grp">APPAREIL PHOTO</div>
  <button class="card link" data-act="fovSheet"><span class="grow" style="display:flex;flex-direction:column;gap:2px"><b style="font-size:16px">Champ de vision</b><span class="sub">${fx(S.terrain.fov, 1)}° sur le grand côté de la photo · à étalonner une fois (bouton dans un relevé)</span></span>${chev}</button>
  <p class="sub" style="margin:0 2px;line-height:1.4">Les photos et la position du poste de tir restent sur cet appareil : rien n'est envoyé, et ni l'une ni l'autre ne figurent dans la sauvegarde.</p>
</div>`;
}

// Repères posés sur la photo (et points d'étalonnage), dans le repère de la photo : les tailles suivent le grand côté.
function overlayOf(sv, pts) {
  const L = Math.max(sv.w, sv.h), r = L * 0.017, fs = L * 0.034, sw = L * 0.0038, font = 'font-family="IBM Plex Sans, sans-serif" font-weight="600"';
  const ring = (x, y, c) => `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r)}" fill="none" stroke="#000" stroke-width="${r2(sw * 2.4)}"/><circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r)}" fill="none" stroke="${c}" stroke-width="${r2(sw)}"/><circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r * 0.16)}" fill="${c}"/>`;
  const txt = (x, y, s) => { const left = x > sv.w * 0.65; return `<text x="${r2(left ? x - r * 1.7 : x + r * 1.7)}" y="${r2(y + fs * 0.3)}" font-size="${r2(fs)}" fill="#fff" stroke="#000" stroke-width="${r2(fs * 0.2)}" paint-order="stroke" text-anchor="${left ? 'end' : 'start'}" ${font}>${esc(s)}</text>`; };
  const out = pts.map((p) => `<g class="mk" data-id="${esc(p.id)}">${ring(p.u * sv.w, p.v * sv.h, p.id === ter.pick ? 'var(--up)' : '#fff')}${txt(p.u * sv.w, p.v * sv.h, p.name)}</g>`);
  (ter.calib ? ter.calib.pts : []).forEach((q, i) => out.push(`<g class="mk">${ring(q.u * sv.w, q.v * sv.h, 'var(--sd)')}${txt(q.u * sv.w, q.v * sv.h, i ? 'B' : 'A')}</g>`));
  return `<svg viewBox="0 0 ${sv.w} ${sv.h}" preserveAspectRatio="none" aria-hidden="true">${out.join('')}</svg>`;
}

function viewSurvey(sv) {
  const targets = byDist(targetsOf(sv)), pts = T.points(sv, targets), placed = new Set(pts.map((p) => p.id));
  const has = photoIds.has(sv.id), url = photoUrls.get(sv.id), pk = targets.find((t) => t.id === ter.pick);
  const hint = ter.calib ? `Étalonnage : touche le point ${ter.calib.pts.length ? 'B' : 'A'} sur la photo.`
    : !has ? 'Photo absente de cet appareil (sauvegarde restaurée ?) : le croquis reste consultable, mais on ne peut plus placer de cible.'
    : !targets.length ? 'Aucune cible dans cet emplacement : ajoute-en une (nom et distance au télémètre).'
    : pk ? `Touche « ${pk.name} » (${pk.dist} m) sur la photo, au centre de la cible (le point visé).` : 'Choisis une cible ci-dessous, puis touche-la sur la photo.';
  const photo = `<div class="shotwrap" style="--ar:${r2(sv.w / sv.h)};--z:${ter.zoom}"><div class="shot${has ? '' : ' nophoto'}"${has ? ' data-act="shotTap" role="button" aria-label="Photo du relevé : touche une cible pour la placer"' : ''}>
    ${has ? `<img alt="" draggable="false" data-sid="${sv.id}"${url ? ` src="${url}"` : ''}>` : '<span>Photo absente</span>'}${overlayOf(sv, pts)}</div></div>`;
  const tick = (act, id, on, txt) => `<button class="mono" data-act="${act}" data-id="${id}" aria-pressed="${on}">${txt}</button>`;
  const cards = pts.map((p) => {
    const t = targets.find((x) => x.id === p.id);
    return `<div class="card" style="display:flex;flex-direction:column;gap:10px"><div class="row" style="justify-content:space-between"><b style="font-size:16px">${esc(p.name)}</b><button class="btn sm" data-act="delMark" data-id="${p.id}">Retirer</button></div>
      <div class="g4"><div><span>DISTANCE</span><b class="mono">${fx(p.dist, p.dist % 1 ? 1 : 0)}<small>m</small></b></div><div><span>CAP</span><b class="mono">${Math.round(p.az) % 360}<small>° ${W.compassName(p.az)}</small></b></div>
      <div><span>SITE</span><b class="mono">${T.signed(p.el)}<small>°</small></b></div><div><span>DÉNIVELÉ</span><b class="mono">${T.signed(p.h)}<small>m</small></b></div></div>
      <label class="chk"><span>Utiliser cet angle de site dans l'écran Cibles</span><input type="checkbox" data-act="useSketch" data-id="${p.id}"${t && t.useSketch ? ' checked' : ''}></label></div>`;
  }).join('');
  const pos = sv.pos ? `${fx(sv.pos.lat, 5)}, ${fx(sv.pos.lon, 5)}${sv.pos.acc ? ` (± ${Math.round(sv.pos.acc)} m)` : ''}` : 'non enregistrée';
  return `<div class="head"><button class="btn sm" data-act="closeSurvey" aria-label="Retour à la liste des relevés">‹ Terrain</button><button class="btn sm" data-act="surveyExport"${pts.length ? '' : ' disabled'}>Exporter</button></div>
<div class="stack">
  <div style="display:flex;flex-direction:column;gap:4px"><h1 style="font-size:20px;overflow-wrap:anywhere">${esc(sv.name)}</h1>
    <span class="sub mono" style="font-size:12px;line-height:1.5">${dateOf(sv.at)} · cap ${T.bearing(sv.heading)} · inclinaison ${T.signed(sv.pitch)}° · roulis ${T.signed(sv.roll)}° · champ ${fx(sv.fov, 1)}°${sv.src === 'manual' ? ' · cap saisi à la main' : ''}<br>Poste de tir : ${pos}</span></div>
  ${ter.note ? `<div class="warnbox" style="margin:0" role="status">${esc(ter.note)}</div>` : ''}
  <p class="sub" style="margin:0;line-height:1.4" role="status">${esc(hint)}</p>
  <div class="tpick" role="group" aria-label="Cible à placer">${targets.map((t) => tick('pickTarget', t.id, t.id === ter.pick, `${placed.has(t.id) ? '✓ ' : ''}${esc(t.name)} · ${t.dist} m`)).join('')}<button data-act="addTarget">+ Cible</button></div>
  ${photo}
  <div class="row" style="justify-content:space-between"><span class="sub">Zoom de la photo</span><div class="seg" role="group" aria-label="Zoom de la photo">${[1, 2, 4].map((z) => `<button data-act="zoom" data-v="${z}" aria-pressed="${ter.zoom === z}">×${z}</button>`).join('')}</div></div>
  ${cards}
  ${pts.length ? `<div class="grp">VUE DE DESSUS</div><div class="tsk">${T.topView(sv, pts)}</div><div class="grp">PROFIL</div><div class="tsk">${T.profile(pts)}</div>` : ''}
  <div class="row" style="gap:8px"><button class="btn grow" data-act="surveySheet">Réglages du relevé</button><button class="btn grow" data-act="calibStart"${has ? '' : ' disabled'}>${ter.calib ? 'Annuler l\'étalonnage' : 'Étalonner le champ de vision'}</button></div>
  <p class="sub" style="margin:0 2px;line-height:1.4">Précision : les angles entre cibles d'une même photo sont bons (quelques %, selon l'étalonnage du champ de vision) ; le cap absolu l'est moins (± 5 à 10° : acier, arme, véhicule perturbent la boussole) ; l'angle de site est à ± 1°. Pour un croquis, pas pour remplacer la mesure d'angle de site faite pour tirer. Si plusieurs relevés placent la même cible, le plus récent sert pour la case « Utiliser cet angle ».</p>
</div>`;
}

// Adresse temporaire de la photo ouverte : lue dans IndexedDB, puis le rendu suivant l'affiche.
async function hydrate() {
  const id = ter.open;
  if (!id || photoUrls.has(id) || !photoIds.has(id)) return;
  try {
    const b = await Photos.get(id);
    if (!b) { photoIds.delete(id); render(); return; }
    photoUrls.set(id, URL.createObjectURL(b));
  } catch { return; }
  if (ter.open === id) render();
}
async function syncPhotos() {                                                      // oublie les photos sans relevé (effacé, sauvegarde restaurée…)
  try {
    const have = await Photos.keys(), keep = new Set(S.surveys.map((x) => x.id));
    have.filter((k) => keep.has(k)).forEach((k) => photoIds.add(k));
    [...photoIds].filter((k) => !keep.has(k)).forEach((k) => photoIds.delete(k));
    await Promise.all(have.filter((k) => !keep.has(k)).map((k) => Photos.del(k)));
  } catch { /* photos indisponibles : les relevés restent consultables sans photo */ }
  render();
}
function dropPhoto(id) {
  photoIds.delete(id);
  if (photoUrls.has(id)) { URL.revokeObjectURL(photoUrls.get(id)); photoUrls.delete(id); }
  Photos.del(id).catch(() => {});
}

// ---- nouveau relevé : viseur plein écran (caméra arrière, cap / inclinaison / roulis, position)
const $cam = document.getElementById('cam');
const screenAngle = () => {
  const a = screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : (typeof window.orientation === 'number' ? window.orientation : 0);
  return ((Math.round(a / 90) * 90) % 360 + 360) % 360;
};
// Autorisation des capteurs d'orientation (iOS seulement : Chrome sur Android n'en demande pas).
async function askOrientation() {
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { await DeviceOrientationEvent.requestPermission(); } catch { /* refusé : le cap sera à saisir */ }
  }
}
// Lectures du capteur d'orientation → push(attitude brute { heading, pitch, roll }, sans la correction de la boussole). Renvoie la fonction d'arrêt.
function watchOrientation(push) {
  const h = (e) => {
    if (e.alpha == null || e.beta == null || e.gamma == null || (e.type === 'deviceorientation' && e.absolute !== true)) return;
    push(T.attitude({ alpha: e.alpha, beta: e.beta, gamma: e.gamma }, screenAngle()));
  };
  window.addEventListener('deviceorientationabsolute', h, true); window.addEventListener('deviceorientation', h, true);
  return () => { window.removeEventListener('deviceorientationabsolute', h, true); window.removeEventListener('deviceorientation', h, true); };
}
// Viseur plein écran. Sans argument : nouveau relevé du Terrain (photo). Avec aim({ m, pos }) : sert à viser un repère pour étalonner la boussole
// (pas de photo : on fixe le cap brut du capteur et la position).
async function captureSheet(aim = null) {
  if ($cam.open || captureSheet.busy) return;                                       // un double appui ne rouvre pas le viseur
  captureSheet.busy = true;
  await askOrientation();
  captureSheet.busy = false;
  const st = { stream: null, samples: [], pos: null, gpsErr: '', watch: null, busy: false };
  const foot = aim
    ? `<p>Place la croix sur le repère, tiens l'appareil immobile, puis fixe le cap.</p>
      <button type="button" class="btn pri" id="camShoot" disabled style="min-height:56px;font-size:17px">Fixer le cap</button>`
    : `<p>Cadre toutes les cibles, tiens l'appareil droit et immobile, puis déclenche. La position reste sur l'appareil.</p>
      <div class="row" style="gap:8px"><label class="btn grow">Photo du téléphone<input type="file" accept="image/*" capture="environment"></label><label class="btn grow">Galerie<input type="file" accept="image/*"></label></div>
      <button type="button" class="btn pri" id="camShoot" disabled style="min-height:56px;font-size:17px">Déclencher</button>`;
  $cam.innerHTML = `<div class="cam-h"><b>${aim ? 'Viser le repère' : 'Nouveau relevé'}</b><button type="button" class="sq" id="camClose" aria-label="Fermer" style="background:#1B2630;color:#fff">${svg('M6 6l12 12M18 6L6 18')}</button></div>
    <div class="cam-v"><video id="camVideo" autoplay playsinline muted></video>
      <svg class="cam-x" viewBox="-50 -50 100 100" fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M0 -44v30M0 14v30M-44 0h30M14 0h30" stroke="#000" stroke-width="3.6"/><path d="M0 -44v30M0 14v30M-44 0h30M14 0h30"/><circle r="1.6" fill="#fff" stroke="none"/></svg>
      <p class="cam-m" role="alert"></p></div>
    <div class="cam-f"><p class="mono" id="camInfo" role="status">Capteurs d'orientation : en attente…</p><p id="camGps" role="status"></p>${foot}</div>`;
  const q = (s) => $cam.querySelector(s), video = q('video'), msg = q('.cam-m'), info = q('#camInfo'), gpsEl = q('#camGps'), shoot = q('#camShoot');
  const close = () => { if ($cam.open) $cam.close(); };
  const draw = () => {
    const m = T.smooth(st.samples), cal = compassOf(S);
    if (m) {
      const h = aim ? m.heading : C.apply(m.heading, cal.offset);                    // le relevé affiche le cap corrigé ; la visée, le cap brut du capteur
      info.textContent = `${aim ? 'Cap du capteur' : 'Cap'} ${Math.round(h) % 360}° ${W.compassName(h)} · inclinaison ${T.signed(m.pitch)}° · roulis ${T.signed(m.roll)}°${m.spread > 2 ? ' · instable' : ''}`;
    }
    gpsEl.textContent = st.pos ? `Position : ± ${Math.round(st.pos.acc)} m` : st.gpsErr ? `Position ${st.gpsErr} : ${aim ? "l'étalonnage a besoin du GPS" : 'le relevé se fait sans'}` : 'Position : en attente…';
  };
  const stopOri = watchOrientation((a) => { st.samples.push(a); if (st.samples.length > 8) st.samples.shift(); draw(); });
  const noSensor = setTimeout(() => { if (!st.samples.length) info.textContent = aim ? "Capteurs d'orientation indisponibles : impossible de fixer le cap." : "Capteurs d'orientation indisponibles : le cap sera à saisir après la photo."; }, 2000);
  if (navigator.geolocation) {
    st.watch = navigator.geolocation.watchPosition((p) => { st.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }; draw(); },
      (e) => { st.gpsErr = e.code === 1 ? 'refusée' : 'indisponible'; draw(); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  } else st.gpsErr = 'indisponible';
  draw();
  $cam.addEventListener('close', () => {
    stopOri();
    clearTimeout(noSensor); if (st.watch != null) navigator.geolocation.clearWatch(st.watch);
    if (st.stream) st.stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }, { once: true });
  q('#camClose').onclick = close;
  (async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('absent'), { name: 'NotSupportedError' });
      st.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (!$cam.open) { st.stream.getTracks().forEach((t) => t.stop()); return; }          // fermé pendant la demande d'autorisation
      video.srcObject = st.stream; await video.play(); shoot.disabled = false;
    } catch (e) {
      const denied = e && e.name === 'NotAllowedError';
      msg.textContent = aim ? `Caméra ${denied ? 'refusée' : 'indisponible'} : ferme le viseur et utilise « Sans caméra » (dos du téléphone vers le repère).`
        : denied ? 'Caméra refusée. Autorise-la pour ce site dans les réglages de Chrome, ou utilise « Photo du téléphone » ci-dessous (le cap sera à saisir).'
          : 'Caméra indisponible sur cet appareil. Utilise « Photo du téléphone » ou « Galerie » ci-dessous (le cap sera à saisir).';
    }
  })();
  shoot.onclick = async () => {
    if (st.busy || !video.videoWidth) return;
    if (aim) {
      const m = T.smooth(st.samples);
      if (!m || m.n < 3) { msg.textContent = "Capteurs d'orientation indisponibles : impossible de fixer le cap."; return; }
      const pos = st.pos ? { ...st.pos } : null;
      close(); aim({ m, pos });
      return;
    }
    st.busy = true; shoot.disabled = true;
    try {
      const m = T.smooth(st.samples), { blob, w, h } = await Photos.shrink(video, video.videoWidth, video.videoHeight);
      const pos = st.pos ? { lat: Math.round(st.pos.lat * 1e5) / 1e5, lon: Math.round(st.pos.lon * 1e5) / 1e5, acc: Math.round(st.pos.acc) } : null;
      close();
      if (m && m.n >= 3) {
        const cal = compassOf(S);                                                          // cap corrigé par l'étalonnage de la boussole (s'il y en a un)
        createSurvey({ blob, w, h, att: cal.src ? { ...m, heading: C.apply(m.heading, cal.offset) } : m, src: 'sensors', pos, spread: m.spread, geo: cal.src === 'map' });
      } else manualSheet({ blob, w, h, pos });
    } catch (e) { msg.textContent = 'Photo impossible : ' + (e && e.message ? e.message : 'erreur inconnue') + '.'; st.busy = false; shoot.disabled = false; }
  };
  for (const inp of $cam.querySelectorAll('input[type=file]')) {                       // repli : photo du téléphone ou de la galerie, cap saisi à la main
    inp.onchange = async () => {
      const f = inp.files[0]; inp.value = '';
      if (!f) return;
      try {
        if (f.size > 40e6) throw new Error('photo trop volumineuse');
        const bmp = await createImageBitmap(f), r = await Photos.shrink(bmp, bmp.width, bmp.height);
        if (bmp.close) bmp.close();
        close(); manualSheet({ blob: r.blob, w: r.w, h: r.h, pos: null });
      } catch (e) { msg.textContent = 'Photo illisible : ' + (e && e.message ? e.message : 'erreur inconnue') + '.'; }
    };
  }
  $cam.showModal();
}

// ------------------------------------------------------------------ boussole (réglages) : cadran en direct + étalonnage du cap des capteurs
function compassStatus() {
  const c = compassOf(S);
  if (!c.src) return "Non étalonnée : cap brut du capteur de l'appareil";
  return `Étalonnée : ${T.signed(c.offset)}° · ${c.src === 'map' ? 'repère sur la carte (nord géographique)' : 'cap connu'} · ${new Date(c.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`;
}
async function compassSheet() {
  await askOrientation();
  const st = { samples: [], pos: null, gpsErr: '', watch: null, mode: 'main', fix: null, markText: '', confirm: null, note: '', timer: null, noSensor: false };
  sheet({
    title: 'Boussole',
    body: '<div id="cmp" style="display:flex;flex-direction:column;gap:12px"></div>',
    onOpen: (form) => {
      const root = form.querySelector('#cmp'), q = (s) => root.querySelector(s), setText = (s, t) => { const e = q(s); if (e) e.textContent = t; };
      const live = () => T.smooth(st.samples), err = (t) => { form.querySelector('.err').textContent = t || ''; };
      const rawCard = (extra) => `<div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px"><div><span class="sub">Cap du capteur (sans correction)</span><br><b id="cmpRaw" class="mono" style="font-size:28px">…</b><br><span id="cmpFix" class="sub"></span></div>${extra || ''}</div>`;
      const markInfo = () => {
        const text = (form.elements.mark && form.elements.mark.value) || '', mk = C.parseCoords(text);
        if (form.elements.mark) st.markText = text;
        if (!text.trim()) return '';
        if (!mk) return 'Coordonnées illisibles : latitude puis longitude en degrés décimaux, par exemple 48.8584, 2.2945.';
        let t = `Repère : ${fx(Math.abs(mk.lat), 5)}° ${mk.lat < 0 ? 'S' : 'N'}, ${fx(Math.abs(mk.lon), 5)}° ${mk.lon < 0 ? 'O' : 'E'}`;
        const p = st.fix ? st.fix.pos : st.pos;
        if (!p) return t + ' · position GPS en attente…';
        const d = C.distanceTo(p, mk), e = C.bearingError(p.acc || 20, d);
        t += ` · à ${Math.round(d)} m, cap réel ${fx(C.bearingTo(p, mk), 1)}° (± ${fx(e, 1)}°)`;
        return e > C.MAX_ERR ? t + ` · trop proche : vise à plus de ${C.minDistance(p.acc || 20)} m` : t;
      };
      const tick = () => {
        const m = live(), cal = compassOf(S);
        if (st.mode === 'main') {
          if (!m) { if (st.noSensor) setText('#cmpSub', "Capteurs d'orientation indisponibles sur cet appareil."); return; }
          const h = C.apply(m.heading, cal.offset), rot = q('#dialRot');
          if (rot) {
            rot.setAttribute('transform', `rotate(${r1(-h)})`);
            for (const t of rot.querySelectorAll('text')) t.setAttribute('transform', `rotate(${r1(h)} ${t.dataset.cx} ${t.dataset.cy})`);     // lettres toujours droites
          }
          setText('#cmpHead', `${Math.round(h) % 360}° ${W.compassName(h)}`);
          setText('#cmpSub', `capteur ${Math.round(m.heading) % 360}°${cal.src ? ` · correction ${T.signed(cal.offset)}°` : ''}${m.spread > 2 ? ' · instable' : ''}`);
          return;
        }
        const a = st.fix || m;
        setText('#cmpRaw', a ? `${fx(a.heading, 1)}°` : st.noSensor ? 'indisponible' : '…');
        setText('#cmpFix', st.fix ? `Fixé · dispersion ± ${fx(st.fix.spread, 1)}°` : m ? `En direct${m.spread > C.MAX_SPREAD ? ' · instable' : ''}` : '');
        if (st.mode === 'map') {
          setText('#cmpGps', st.pos ? `Position : ± ${Math.round(st.pos.acc)} m` : st.gpsErr ? `Position ${st.gpsErr} : l'étalonnage sur la carte a besoin du GPS` : 'Position : en attente…');
          setText('#cmpMarkInfo', markInfo());
        }
      };
      const done = (r, src) => {
        err('');
        if (!r.ok) { err(r.why); return; }
        if (Math.abs(r.offset) > C.BIG_OFFSET && st.confirm !== r.offset) {
          st.confirm = r.offset;
          err(`Correction de ${T.signed(r.offset)}° : bien plus que la déclinaison magnétique habituelle. Vérifie le cap de référence (ou éloigne le téléphone de l'acier), puis rappuie sur « Étalonner » pour confirmer.`);
          return;
        }
        S.compass = { offset: r.offset, src, at: Date.now(), err: r.err == null ? null : Math.round(r.err * 10) / 10 };
        persist(); render();
        st.note = `Étalonnée : correction ${T.signed(r.offset)}°${r.err != null ? ` (± ${fx(r.err, 1)}° attendu)` : ''}.${r.warn ? ' Précision limitée : refais avec un repère plus lointain.' : ''}${src === 'map' ? ' Les relevés du Terrain indiquent maintenant le nord géographique.' : ''}`;
        main();
      };
      const leave = () => { clearInterval(st.timer); st.timer = null; st.fix = null; st.confirm = null; err(''); };
      const main = () => {
        leave(); st.mode = 'main';
        const cal = compassOf(S);
        root.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:6px">
            <svg viewBox="-104 -108 208 212" role="img" aria-label="Boussole" style="width:min(70vw,250px);height:auto">${C.dial()}</svg>
            <b id="cmpHead" class="mono" style="font-size:34px">…</b><span id="cmpSub" class="sub mono" style="text-align:center;font-size:12px;line-height:1.4">Capteurs d'orientation : en attente…</span></div>
          ${st.note ? `<p class="sub" role="status" style="margin:0;line-height:1.4;color:var(--tx)">${esc(st.note)}</p>` : ''}
          <p class="sub" id="cmpStat" style="margin:0;line-height:1.4">${esc(compassStatus())}</p>
          <button type="button" class="btn" id="cmpKnown" style="min-height:50px">Étalonner sur un cap connu</button>
          <button type="button" class="btn" id="cmpMap" style="min-height:50px">Étalonner sur un repère de la carte</button>
          ${cal.src ? '<button type="button" class="btn" id="cmpReset" style="min-height:48px">Remettre à zéro</button>' : ''}
          <p class="sub" style="margin:0;line-height:1.4">Le cap sert au Terrain. S'il dérive ou saute, éloigne le téléphone de l'acier, de l'arme et des aimants, et dessine quelques « 8 » en l'air pour recaler le capteur avant d'étalonner.</p>`;
        st.note = '';
        q('#cmpKnown').onclick = known; q('#cmpMap').onclick = map;
        if (q('#cmpReset')) q('#cmpReset').onclick = () => { S.compass = { offset: 0, src: '', at: 0, err: null }; persist(); render(); st.note = 'Étalonnage supprimé : cap brut du capteur.'; main(); };
        tick();
      };
      const known = () => {
        leave(); st.mode = 'known';
        root.innerHTML = `<p class="sub" style="margin:0;line-height:1.4">Pose le téléphone à plat et immobile (ou tiens-le comme pour viser), loin de l'acier. Lis le cap sur la boussole d'une autre appli, ou vers une direction dont tu connais le cap. Fixe le cap du capteur, puis saisis le cap de référence.</p>
          ${rawCard('<button type="button" class="btn sm" id="cmpFixBtn">Fixer</button>')}
          ${fld('Cap de référence', 'ref', '', { unit: '°', hint: 'Depuis le nord : 0 = nord, 90 = est, 180 = sud, 270 = ouest.' })}
          <button type="button" class="btn pri" id="cmpGo" style="min-height:52px">Étalonner</button>
          <button type="button" class="btn" id="cmpBack">Retour</button>`;
        q('#cmpBack').onclick = main;
        q('#cmpFixBtn').onclick = () => {
          const m = live();
          if (st.fix) { st.fix = null; q('#cmpFixBtn').textContent = 'Fixer'; } else if (m) { st.fix = { heading: m.heading, spread: m.spread }; q('#cmpFixBtn').textContent = 'Libérer'; }
          tick();
        };
        q('#cmpGo').onclick = () => {
          const m = live(), a = st.fix || m;
          if (a && a.spread > C.MAX_SPREAD) { err(`Le capteur bouge (± ${fx(a.spread, 1)}°) : tiens le téléphone immobile.`); return; }
          done(C.calibrateKnown({ measured: a ? a.heading : NaN, reference: num(form.elements.ref.value) }), 'known');
        };
        tick();
      };
      const map = () => {
        leave(); st.mode = 'map';
        if (st.watch == null && navigator.geolocation) st.watch = navigator.geolocation.watchPosition((p) => { st.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }; tick(); },
          (e) => { st.gpsErr = e.code === 1 ? 'refusée' : 'indisponible'; tick(); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
        else if (!navigator.geolocation) st.gpsErr = 'indisponible';
        root.innerHTML = `<p class="sub" style="margin:0;line-height:1.4">Choisis sur une carte (Plans, Google Maps, OsmAnd…) un repère net à <b style="color:var(--tx)">plus de 300 m</b> : clocher, pylône, angle de bâtiment. Appuie longuement dessus, copie ses coordonnées et colle-les ici. Puis vise-le. Le cap vers le repère est celui du nord géographique : la correction tient donc aussi compte de la déclinaison magnétique du lieu.</p>
          ${fld('Coordonnées du repère', 'mark', st.markText, { mode: 'text', hint: 'Degrés décimaux : latitude puis longitude, par exemple 48.8584, 2.2945' })}
          <p class="sub mono" id="cmpMarkInfo" role="status" style="margin:0;font-size:12px;line-height:1.5"></p>
          <p class="sub" id="cmpGps" role="status" style="margin:0"></p>
          ${rawCard()}
          <div class="row" style="gap:8px"><button type="button" class="btn grow" id="cmpAim">Viser avec la caméra</button><button type="button" class="btn grow" id="cmpNoCam">Sans caméra</button></div>
          <p class="sub" style="margin:0;line-height:1.4">« Sans caméra » : dos du téléphone face au repère, immobile ; le cap est fixé après 3 secondes (précision moindre).</p>
          <button type="button" class="btn pri" id="cmpGo" style="min-height:52px">Étalonner</button>
          <button type="button" class="btn" id="cmpBack">Retour</button>`;
        q('#cmpBack').onclick = main;
        form.elements.mark.addEventListener('input', () => { st.confirm = null; tick(); });
        const fixed = (a, pos) => { st.fix = { heading: a.heading, spread: a.spread, pos }; st.confirm = null; err(a.spread > C.MAX_SPREAD ? `Le capteur bougeait pendant la visée (± ${fx(a.spread, 1)}°) : recommence, appareil immobile.` : ''); tick(); };
        q('#cmpAim').onclick = () => captureSheet(({ m, pos }) => fixed({ heading: m.heading, spread: m.spread }, pos));
        q('#cmpNoCam').onclick = () => {
          const b = q('#cmpNoCam'); let n = 3; clearInterval(st.timer);
          b.disabled = true; b.textContent = String(n);
          st.timer = setInterval(() => {
            if (--n > 0) { b.textContent = String(n); return; }
            clearInterval(st.timer); st.timer = null; b.disabled = false; b.textContent = 'Sans caméra';
            const m = live();
            if (!m || m.n < 3) { err("Capteurs d'orientation indisponibles : impossible de fixer le cap."); return; }
            fixed({ heading: m.heading, spread: m.spread }, st.pos ? { ...st.pos } : null);
          }, 1000);
        };
        q('#cmpGo').onclick = () => {
          if (!st.fix) { err("Vise d'abord le repère : « Viser avec la caméra » ou « Sans caméra »."); return; }
          if (st.fix.spread > C.MAX_SPREAD) { err(`Le capteur bougeait pendant la visée (± ${fx(st.fix.spread, 1)}°) : vise à nouveau, appareil immobile.`); return; }
          const mk = C.parseCoords(form.elements.mark.value);
          if (!mk) { err('Coordonnées du repère illisibles : latitude puis longitude en degrés décimaux.'); return; }
          done(C.calibrateFromMap({ measured: st.fix.heading, pos: st.fix.pos, mark: mk }), 'map');
        };
        tick();
      };
      // cap de boussole calculé pour chaque lecture (à plat, l'axe de la caméra pointe vers le sol : son cap serait indéterminé) ; pas de roulis ici
      const stopOri = watchOrientation((att) => { st.samples.push({ heading: C.compassHeading(att), pitch: att.pitch, roll: 0 }); if (st.samples.length > 8) st.samples.shift(); tick(); });
      const t0 = setTimeout(() => { if (!st.samples.length) { st.noSensor = true; tick(); } }, 2000);
      main();
      return () => {
        stopOri(); clearTimeout(t0); clearInterval(st.timer);
        if (st.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(st.watch);
      };
    }
  });
}

function manualSheet(d) {
  sheet({
    title: 'Cap de la photo',
    body: `<p class="sub" style="margin:0;line-height:1.4">Pas de capteur d'orientation : indique vers où pointait l'appareil. Le croquis sera approximatif.</p>
      ${fld('Cap du centre de la photo', 'heading', '', { unit: '°', hint: 'Depuis le nord : 0 = nord, 90 = est, 180 = sud, 270 = ouest. Lis-le sur une boussole en visant le centre de la photo.' })}
      ${fld("Inclinaison de l'appareil", 'pitch', 0, { unit: '°', hint: "0 = horizontal, positif = visée vers le haut. Le roulis est supposé nul. L'angle de site des cibles n'est juste que si cette valeur l'est." })}`,
    submit: 'Créer le relevé',
    onSubmit: (fd) => {
      const hd = num(fd.get('heading')), pt = num(fd.get('pitch'));
      if (!inRange(hd, 0, 360)) return 'Le cap doit être entre 0° et 360°.';
      if (!inRange(pt, -60, 60)) return "L'inclinaison doit être entre −60° et +60°.";
      createSurvey({ ...d, att: { heading: hd % 360, pitch: pt, roll: 0 }, src: 'manual' });
    }
  });
}

async function createSurvey({ blob, w, h, att, src, pos, spread = 0, geo = false }) {
  const id = uid(), now = Date.now();
  try { await Photos.put(id, blob); }
  catch (e) { sheet({ title: 'Relevé impossible', body: `<p class="sub" style="margin:0;line-height:1.4">La photo n'a pas pu être enregistrée sur cet appareil (${esc(e && e.message ? e.message : 'stockage indisponible')}). Libère de la place ou autorise le stockage, puis recommence.</p>` }); return; }
  photoIds.add(id);
  const sv = { id, at: now, name: `Relevé de ${new Date(now).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`, folderId: S.folderId, spotId: S.spotId, w, h, fov: S.terrain.fov,
    heading: r2(att.heading), pitch: r2(att.pitch), roll: r2(att.roll), src, pos: pos || null, ...(geo ? { geo: true } : {}), marks: [] };
  S.surveys.push(sv);
  tab = 'terrain'; ter.open = id; ter.zoom = 1; ter.calib = null; ter.pick = nextToPlace(sv, null);
  ter.note = src === 'manual' ? 'Cap saisi à la main : croquis approximatif.' : spread > 3 ? `L'appareil bougeait au déclenchement (± ${fx(spread, 1)}°) : vérifie le cap et le site, ou refais le relevé.` : '';
  persist(); render();
}

// ---- réglages d'un relevé, étalonnage, export
function surveySheet(sv) {
  sheet({
    title: 'Réglages du relevé',
    body: `${fld('Nom', 'name', sv.name, { mode: 'text' })}
      <div class="two">${fld('Cap', 'heading', r1(sv.heading), { unit: '°' })}${fld('Inclinaison', 'pitch', r1(sv.pitch), { unit: '°' })}</div>
      <div class="two">${fld('Roulis', 'roll', r1(sv.roll), { unit: '°' })}${fld('Champ de vision', 'fov', r1(sv.fov), { unit: '°', hint: '20 à 120.' })}</div>
      <p class="sub" style="margin:0;line-height:1.4">Cap, inclinaison et roulis viennent des capteurs au moment de la photo : corrige-les si la boussole était perturbée. Cap : depuis le nord ${sv.geo ? 'géographique (boussole étalonnée sur une carte)' : 'magnétique'} (0 = nord, 90 = est). Roulis : positif si le côté droit de l'image est plus haut. Champ de vision : celui du grand côté de la photo (à étalonner avec le bouton du relevé).</p>`,
    foot: `<button type="button" class="btn" data-act="delSurvey" data-id="${sv.id}" style="color:var(--err)">Supprimer</button>`,
    onSubmit: (fd) => {
      const name = String(fd.get('name')).trim(), hd = num(fd.get('heading')), pt = num(fd.get('pitch')), ro = num(fd.get('roll')), fv = num(fd.get('fov'));
      if (!name) return 'Donne un nom au relevé.';
      if (!inRange(hd, 0, 360)) return 'Le cap doit être entre 0° et 360°.';
      if (!inRange(pt, -90, 90)) return "L'inclinaison doit être entre −90° et +90°.";
      if (!inRange(ro, -180, 180)) return 'Le roulis doit être entre −180° et +180°.';
      if (!inRange(fv, FOV_MIN, FOV_MAX)) return `Le champ de vision doit être entre ${FOV_MIN}° et ${FOV_MAX}°.`;
      Object.assign(sv, { name: name.slice(0, 60), heading: hd % 360, pitch: pt, roll: ro, fov: fv });
    }
  });
}
function fovSheet() {
  sheet({
    title: 'Champ de vision',
    body: `<p class="sub" style="margin:0;line-height:1.4">Angle couvert par le grand côté de la photo (66° en général pour un téléphone). Il sert à convertir un point de la photo en direction. Pour l'étalonner : dans un relevé, bouton « Étalonner le champ de vision ». La valeur s'applique aux prochains relevés ; chaque relevé garde la sienne.</p>
      ${fld('Champ de vision par défaut', 'fov', fx(S.terrain.fov, 1), { unit: '°', hint: `${FOV_MIN} à ${FOV_MAX}.` })}`,
    onSubmit: (fd) => { const v = num(fd.get('fov')); if (!inRange(v, FOV_MIN, FOV_MAX)) return `Le champ de vision doit être entre ${FOV_MIN}° et ${FOV_MAX}°.`; S.terrain.fov = r1(v); }
  });
}
function calibSheet(sv, a, b) {
  let done = false;
  const sep = Math.hypot((a.u - b.u) * sv.w, (a.v - b.v) * sv.h) / Math.max(sv.w, sv.h);
  const calc = (size, dist) => {
    if (!inRange(size, 0.01, 5000) || !inRange(dist, 0.1, 5000)) return { err: 'Renseigne la distance réelle entre A et B et la distance de l\'appareil (en mètres).' };
    if (sep < 0.15) return { err: `A et B sont trop proches sur la photo (${Math.round(sep * 100)} % du grand côté) : l'étalonnage serait imprécis. Touche deux points plus éloignés (au moins 15 %).` };
    const ang = T.angleOfSize(size, dist), fov = T.calibrateFov(sv.w, sv.h, a, b, ang);
    return fov > 0 ? { fov, ang } : { err: `Ces valeurs (${fx(ang, 1)}° entre A et B) sont incompatibles avec la photo : le champ de vision devrait sortir de ${FOV_MIN}°–${FOV_MAX}°. Vérifie les distances.` };
  };
  sheet({
    title: 'Étalonner le champ de vision',
    body: `<p class="sub" style="margin:0;line-height:1.4">Tu as touché deux points de la photo (écart : ${Math.round(sep * 100)} % du grand côté). Indique leur écart réel et la distance de l'appareil : l'application en déduit le champ de vision. Mieux vaut un grand objet proche vu de face (un mur de 10 m à 15 m) qu'un petit objet lointain.</p>
      ${fld('Écart réel entre A et B', 'size', '', { unit: 'm', hint: 'Mesuré perpendiculairement à la direction de visée.' })}
      ${fld("Distance de l'appareil à l'objet", 'dist', '', { unit: 'm' })}
      <p class="sub" id="calTxt" style="margin:0;line-height:1.4" role="status"></p>`,
    submit: 'Appliquer',
    onSubmit: (fd) => {
      const r = calc(num(fd.get('size')), num(fd.get('dist')));
      if (r.err) return r.err;
      sv.fov = r1(r.fov); S.terrain.fov = sv.fov; done = true;
    },
    onOpen: (form) => {
      const draw = () => { const r = calc(num(form.elements.size.value), num(form.elements.dist.value)); form.querySelector('#calTxt').textContent = r.err ? '' : `Champ de vision calculé : ${fx(r.fov, 1)}° (actuel : ${fx(sv.fov, 1)}°).`; };
      form.addEventListener('input', draw);
      return () => { ter.calib = null; render(); };
    }
  });
}
function surveyExportSheet() {
  const row = (kind, title, hint) => `<div class="card" style="display:flex;flex-direction:column;gap:10px"><div><b>${title}</b><br><span class="sub">${hint}</span></div><div class="row" style="gap:8px">${shareBtns('doSurveyExport', `data-kind="${kind}"`)}</div></div>`;
  sheet({
    title: 'Exporter le croquis',
    body: row('top', 'Vue de dessus (PNG)', `Tireur en bas, arcs de distance, nord ${(surveyOf(ter.open) || {}).geo ? 'géographique' : 'magnétique'}. Fond blanc.`) + row('profile', 'Profil en hauteur (PNG)', 'Distance horizontale et hauteur relative, échelle verticale indiquée. Fond blanc.')
      + row('photo', 'Photo annotée (PNG)', 'La photo avec le nom, la distance, le site et le dénivelé de chaque cible.') + '<p class="sub" id="exst" role="status" style="margin:0;line-height:1.4"></p>'
  });
}
async function doSurveyExport(d) {
  const sv = surveyOf(ter.open);
  if (!sv) return;
  const pts = T.points(sv, targetsOf(sv)), base = `terrain-${X.slug(sv.name)}-${X.stamp()}`;
  const warn = `Croquis indicatif : cap ± 5–10°, site ± 1° · ${dateFr()}`;
  const notes = (kind) => [kind === 'top' ? `Champ de vision : ${fx(sv.fov, 0)}° · la flèche N est le nord ${sv.geo ? 'géographique' : 'magnétique'}` : `Cap ${T.bearing(sv.heading)} · hauteurs relatives à l'appareil photo`, warn];
  try {
    if (!pts.length) throw new Error("place d'abord au moins une cible");
    let blob, name;
    if (d.kind === 'top') { blob = await X.svgPng(T.topView(sv, pts, { pal: T.PAL_PRINT, title: `Vue de dessus · ${sv.name.slice(0, 34)}`, notes: notes('top') })); name = `${base}-dessus.png`; }
    else if (d.kind === 'profile') { blob = await X.svgPng(T.profile(pts, { pal: T.PAL_PRINT, title: `Profil · ${sv.name.slice(0, 40)}`, notes: notes('profile') })); name = `${base}-profil.png`; }
    else {
      const photo = photoIds.has(sv.id) ? await Photos.get(sv.id) : null;
      if (!photo) throw new Error('photo absente de cet appareil');
      blob = await X.photoPng(photo, pts.map((p) => ({ u: p.u, v: p.v, name: p.name, detail: `${fx(p.dist, p.dist % 1 ? 1 : 0)} m · site ${T.signed(p.el)}° · ${T.signed(p.h)} m` })), [`${sv.name} · cap ${T.bearing(sv.heading)}`, warn]);
      name = `${base}-photo.png`;
    }
    const res = await X.deliver(blob, name, d.how);
    tell('#exst', res === 'annulé' ? '' : `${name} : ${res}.`);
  } catch (e) { tell('#exst', 'Export impossible : ' + (e && e.message ? e.message : 'erreur inconnue') + '.'); }
}

// ------------------------------------------------------------------ actions
const A = {
  tab: (d) => { tab = d.v; ter.calib = null; },
  unit: (d) => { S.unit = d.v; },
  dist: (d) => { S.dist = Math.min(2000, Math.max(5, S.dist + Number(d.d))); },
  setDist: (d) => { S.dist = Number(d.v); },
  distEdit: distSheet, wind: windSheet, site: siteSheet, range: rangeSheet, cols: colsSheet,
  reticle: reticleSheet, coriolis: coriolisSheet, compass: compassSheet, exportSheet, doExport, backup: backupSheet, doBackup,
  src: (d) => {
    if (d.v === 'manual') { S.weather.src = 'manual'; wx.err = ''; wx.note = ''; }
    else if (S.weather.src !== 'gps') refreshWx();
  },
  wxRefresh: () => { refreshWx(); },
  wxWind: () => {                                       // vent du modèle → repère du calculateur, avec le cap de tir
    const m = S.weather.model;
    if (!m || m.windSpeed == null || S.azimuth == null) return;
    S.wind = { speed: m.windSpeed, dir: W.relWind(m.windDir, S.azimuth) };
    wx.note = `Vent réglé : ${fx(S.wind.speed, 1)} m/s, ${S.wind.dir}° (cap de tir ${S.azimuth}°).`;
  },
  theme: (d) => { S.theme = d.v; },
  activate: (d) => { S.activeId = d.id; },
  editProfile: (d) => profileSheet(d.id),
  newProfile: () => {
    const p = { ...prof(), id: uid(), name: 'Nouveau profil', sightOk: false };
    S.profiles.push(p); S.activeId = p.id; profileSheet(p.id);
  },
  dupProfile: (d) => { const p = S.profiles.find((x) => x.id === d.id); const c = { ...p, id: uid(), name: p.name + ' (copie)' }; S.profiles.push(c); S.activeId = c.id; $sheet.close(); profileSheet(c.id); },
  delProfile: (d) => {
    if (S.profiles.length < 2) return;
    S.profiles = S.profiles.filter((x) => x.id !== d.id);
    if (S.activeId === d.id) S.activeId = S.profiles[0].id;
    $sheet.close();
  },
  addTarget: () => targetSheet(null),
  editTarget: (d) => targetSheet(d.id),
  delTarget: (d) => {
    const sp = spot(); sp.targets = sp.targets.filter((t) => t.id !== d.id);
    S.surveys.forEach((sv) => { sv.marks = sv.marks.filter((m) => m.tid !== d.id); });     // sa position sur les photos disparaît avec elle
    $sheet.close();
  },
  pick: (d) => pickSheet(d.kind),
  pickSet: (d) => {
    if (d.kind === 'folder') { S.folderId = d.id; S.spotId = folder().spots[0].id; } else S.spotId = d.id;
    ter.open = null; ter.calib = null;
    $sheet.close();
  },
  pickRename: (d) => {
    const name = $sheet.querySelector('[name=name]').value.trim(); if (!name) return;
    (d.kind === 'folder' ? folder() : spot()).name = name; $sheet.close();
  },
  pickNew: (d) => {
    const name = $sheet.querySelector('[name=name]').value.trim() || (d.kind === 'folder' ? 'Nouveau dossier' : 'Nouvel emplacement');
    if (d.kind === 'folder') {
      const sp = { id: uid(), name: 'Emplacement 1', targets: [] }, f = { id: uid(), name, spots: [sp] };
      S.folders.push(f); S.folderId = f.id; S.spotId = sp.id;
    } else { const sp = { id: uid(), name, targets: [] }; folder().spots.push(sp); S.spotId = sp.id; }
    ter.open = null; ter.calib = null;
    $sheet.close();
  },
  pickDel: (d) => {
    const used = S.surveys.some((x) => (d.kind === 'folder' ? x.folderId === S.folderId : x.spotId === S.spotId));
    if (used && (d.kind === 'folder' ? S.folders.length > 1 : folder().spots.length > 1)) {       // les relevés du Terrain ne disparaissent pas en silence
      const e = $sheet.querySelector('.err'); if (e) e.textContent = `${d.kind === 'folder' ? 'Ce dossier contient' : 'Cet emplacement contient'} des relevés du Terrain : supprime-les d'abord (onglet Terrain).`;
      return;
    }
    if (d.kind === 'folder') {
      if (S.folders.length < 2) return;
      S.folders = S.folders.filter((f) => f.id !== S.folderId); S.folderId = S.folders[0].id; S.spotId = S.folders[0].spots[0].id;
    } else {
      const f = folder(); if (f.spots.length < 2) return;
      f.spots = f.spots.filter((s) => s.id !== S.spotId); S.spotId = f.spots[0].id;
    }
    $sheet.close();
  },
  closeSheet: () => $sheet.close(),
  // Terrain
  newSurvey: () => { captureSheet(); },
  openSurvey: (d) => {
    const sv = surveyOf(d.id); if (!sv) return;
    ter.open = d.id; ter.zoom = 1; ter.calib = null; ter.note = ''; ter.pick = nextToPlace(sv, null);
  },
  closeSurvey: () => {
    if (ter.open && photoUrls.has(ter.open)) { URL.revokeObjectURL(photoUrls.get(ter.open)); photoUrls.delete(ter.open); }
    ter.open = null; ter.calib = null; ter.note = '';
  },
  pickTarget: (d) => { ter.pick = ter.pick === d.id ? null : d.id; ter.calib = null; },
  zoom: (d) => { ter.zoom = Number(d.v); },
  shotTap: (d, el, ev) => {
    const sv = surveyOf(ter.open);
    if (!sv || !photoIds.has(sv.id) || !ev) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const u = Math.round(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * 1e4) / 1e4, v = Math.round(Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) * 1e4) / 1e4;
    if (ter.calib) {
      if (ter.calib.pts.length < 2) ter.calib.pts.push({ u, v });
      if (ter.calib.pts.length === 2) { const [a, b] = ter.calib.pts; setTimeout(() => calibSheet(sv, a, b), 0); }
      return;
    }
    if (!ter.pick) { ter.note = "Choisis d'abord une cible dans la liste, puis touche-la sur la photo."; return; }
    sv.marks = [...sv.marks.filter((m) => m.tid !== ter.pick), { tid: ter.pick, u, v }];
    ter.note = ''; ter.pick = nextToPlace(sv, ter.pick);
  },
  delMark: (d) => { const sv = surveyOf(ter.open); if (sv) { sv.marks = sv.marks.filter((m) => m.tid !== d.id); ter.pick = d.id; } },
  useSketch: (d) => { const sv = surveyOf(ter.open), t = sv && targetsOf(sv).find((x) => x.id === d.id); if (t) t.useSketch = !t.useSketch; },
  calibStart: () => { ter.calib = ter.calib ? null : { pts: [] }; },
  surveySheet: () => { const sv = surveyOf(ter.open); if (sv) surveySheet(sv); },
  fovSheet,
  surveyExport: surveyExportSheet, doSurveyExport,
  delSurvey: (d, el) => {
    if (!el.dataset.armed) { el.dataset.armed = '1'; el.textContent = 'Appuie encore pour supprimer'; return; }       // deux appuis : la photo est effacée pour de bon
    S.surveys = S.surveys.filter((x) => x.id !== d.id); dropPhoto(d.id);
    ter.open = null; ter.calib = null; $sheet.close();
  }
};

document.addEventListener('click', (ev) => {
  const set = ev.target.closest('[data-set]');
  if (set) { const f = set.closest('form'); if (f) f.elements[set.dataset.set].value = set.dataset.val; return; }
  const st = ev.target.closest('[data-step]');
  if (st) {
    const i = st.closest('form').elements[st.dataset.step], v = num(i.value);
    i.value = Math.max(0, Math.round(((Number.isFinite(v) ? v : 0) + Number(st.dataset.d)) * 10) / 10);
    return;
  }
  if (ev.target === $sheet) { $sheet.close(); return; }          // clic sur le fond
  const el = ev.target.closest('[data-act]');
  if (!el || !A[el.dataset.act]) return;
  A[el.dataset.act](el.dataset, el, ev);
  persist(); render();
});

// Champs liés directement à l'état (onglets Météo et Plus).
document.addEventListener('change', (ev) => {
  const el = ev.target.closest('[data-bind]');
  if (!el) return;
  const path = el.dataset.bind;
  if (path === 'wake') { S.wake = el.checked; wake(); }
  else if (path === 'presets') {
    const list = el.value.split(/[;,\s]+/).map(num).filter((x) => inRange(x, 1, 2000)).slice(0, 6);
    if (list.length) S.presets = list;
  } else if (path === 'azimuth') {
    const v = num(el.value);
    S.azimuth = inRange(v, 0, 360) ? ((Math.round(v) % 360) + 360) % 360 : null;
  } else {
    const [o, k] = path.split('.'), v = num(el.value), lim = { T: [-50, 60], P: [300, 1100], RH: [0, 100] }[k];
    if (inRange(v, lim[0], lim[1])) { S[o][k] = v; S[o].at = Date.now(); S[o].src = 'manual'; }
  }
  persist(); render();
});

// Écran allumé pendant le tir.
let lock = null;
async function wake() {
  try {
    if (S.wake && 'wakeLock' in navigator && document.visibilityState === 'visible' && !lock) {
      lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; });
    } else if (!S.wake && lock) { await lock.release(); lock = null; }
  } catch { lock = null; }
}
document.addEventListener('visibilitychange', () => { wake(); if (document.visibilityState === 'visible') autoWx(); });

render();
wake();
autoWx();
syncPhotos();
setInterval(() => { if (!document.hidden && !$sheet.open && (tab === 'tir' || tab === 'meteo')) render(); }, 60000);   // « il y a X min »
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
