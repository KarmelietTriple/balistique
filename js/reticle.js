// Réticule générique : où placer la cible dans le réticule pour tenir la correction (« hold »).
// Module pur, sans DOM : produit une chaîne SVG qui reprend les variables CSS des thèmes.
// Pas de copie de réticules du commerce : trois dessins génériques, gradués en mrad ou en MOA.
import { MOA_MRAD } from './ballistics.js';

export const STYLES = [['ticks', 'Traits'], ['dots', 'Points (type mil-dot)'], ['grid', 'Grille']];
export const UNITS = [['mrad', 'mrad'], ['moa', 'MOA']];

// Grossissement : en plan focal avant (FFP) le réticule est juste à tous les grossissements ; en plan focal arrière (SFP)
// il n'est juste qu'au grossissement d'étalonnage magRef : au grossissement mag, une graduation vaut magRef/mag fois
// sa valeur nominale, donc la correction se lit à la graduation c × mag/magRef. NaN = grossissements à renseigner.
export function scaleFor(focal, mag, magRef) {
  if (focal !== 'SFP') return 1;
  return mag > 0 && magRef > 0 ? mag / magRef : NaN;
}

// Repère du réticule : x vers la droite, y vers le haut, dans l'unité du réticule.
// Il faut tenir plus haut (correction + ) = la cible apparaît SOUS le centre ; vent de droite (correction à droite, +) =
// la cible apparaît à GAUCHE du centre. Renvoie le repère sur lequel poser la cible.
export function holdPoint({ elevMrad, windMrad, unit, scale = 1 }) {
  const k = (unit === 'moa' ? 1 / MOA_MRAD : 1) * scale;
  const x = -windMrad * k, y = -elevMrad * k;
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };      // pas de -0
}

const f1 = (v) => v.toFixed(1);
export function describeHold(h, unit) {
  const u = unit === 'moa' ? 'MOA' : 'mrad';
  const part = (v, neg, pos) => (Math.abs(v) < 0.05 ? '' : `${f1(Math.abs(v))} ${u} ${v < 0 ? neg : pos}`);
  const parts = [part(h.y, 'sous le centre', 'au-dessus du centre'), part(h.x, 'à gauche', 'à droite')].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'au centre du réticule';
}

// Étendue (± unités) qui contient le repère avec une marge, par pas de 5 mrad ou 10 MOA.
export function spanFor(h, unit) {
  const step = unit === 'moa' ? 10 : 5, min = unit === 'moa' ? 20 : 5;
  const m = Math.max(Math.abs(h.x), Math.abs(h.y)) * 1.15;
  return Math.max(min, Math.ceil(m / step) * step);
}

// Pas des graduations (tick), des chiffres (label) et des points de la grille (grid), selon l'étendue ± span.
function ticksFor(span, unit) {
  if (unit === 'moa') return span <= 20 ? { tick: 1, label: 5, grid: 2 } : span <= 30 ? { tick: 1, label: 5, grid: 3 } : span <= 60 ? { tick: 5, label: 10, grid: 5 } : { tick: 5, label: 10, grid: 10 };
  return span <= 5 ? { tick: 0.5, label: 1, grid: 0.5 } : span <= 10 ? { tick: 1, label: 2, grid: 1 } : span <= 20 ? { tick: 1, label: 5, grid: 2 } : { tick: 2, label: 10, grid: 5 };
}
const isMultiple = (v, step) => Math.abs(v / step - Math.round(v / step)) < 1e-9;

const R = 180;                                                // demi-côté du dessin (viewBox −180…180)
const n = (v) => Math.round(v * 100) / 100;

// hold = { x, y } ou null (pas de repère). Renvoie une chaîne SVG.
export function svg({ style = 'ticks', unit = 'mrad', hold = null, span = null }) {
  const S = span || (hold ? spanFor(hold, unit) : (unit === 'moa' ? 20 : 5));
  const { tick, label, grid } = ticksFor(S, unit), px = (R - 14) / S;   // pixels par unité
  const sx = (u) => n(u * px), sy = (u) => n(-u * px);
  const out = [];
  const line = (x1, y1, x2, y2, w = 1.6, c = 'var(--tx)') => out.push(`<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`);
  const text = (x, y, s, anchor = 'middle') => out.push(`<text x="${n(x)}" y="${n(y)}" text-anchor="${anchor}" font-size="10" fill="var(--mu)" font-family="IBM Plex Mono,monospace">${s}</text>`);
  const L = R - 6, gap = 6;

  if (style === 'grid') {                                     // points faibles à chaque pas de la grille, plus gros aux chiffres
    const n = Math.floor(S / grid + 1e-9);
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      if (a === 0 || b === 0) continue;
      const i = a * grid, j = b * grid, major = isMultiple(i, label) && isMultiple(j, label);
      out.push(`<circle cx="${sx(i)}" cy="${sy(j)}" r="${major ? 1.8 : 1}" fill="var(--bd3)"/>`);
    }
  }
  // croix : deux demi-traits de part et d'autre d'un petit vide central
  line(-L, 0, -gap, 0); line(gap, 0, L, 0); line(0, -L, 0, -gap); line(0, gap, 0, L);
  for (let k = 1; k * tick <= S + 1e-9; k++) {
    const i = k * tick, major = isMultiple(i, label);
    for (const sgn of [-1, 1]) {
      if (style === 'ticks') {
        const h = major ? 7 : 4, w = major ? 1.8 : 1.3;
        line(sx(sgn * i), -h, sx(sgn * i), h, w); line(-h, sy(sgn * i), h, sy(sgn * i), w);
      } else {                                                // points : un disque à chaque graduation
        if (style === 'dots' && !major && px * tick < 10) continue;     // trop serré : seulement aux chiffres, sinon les disques se mélangent
        const r = style === 'dots' ? (major ? 4.2 : 3) : (major ? 2.6 : 1.8);
        out.push(`<circle cx="${sx(sgn * i)}" cy="0" r="${r}" fill="var(--tx)"/><circle cx="0" cy="${sy(sgn * i)}" r="${r}" fill="var(--tx)"/>`);
      }
    }
    if (major) { text(sx(i), 21, i); text(sx(-i), 21, i); text(-12, sy(i) + 3.5, i, 'end'); text(-12, sy(-i) + 3.5, i, 'end'); }
  }
  let aria = `Réticule générique ${STYLES.find((s) => s[0] === style)?.[1] || ''} gradué en ${unit === 'moa' ? 'MOA' : 'mrad'}`;
  if (hold) {
    const hx = sx(hold.x), hy = sy(hold.y);
    if (hx !== 0 || hy !== 0) line(0, 0, hx, hy, 1.2, 'var(--up)');
    out.push(`<circle cx="${hx}" cy="${hy}" r="10" fill="none" stroke="var(--up)" stroke-width="3"/><circle cx="${hx}" cy="${hy}" r="2.4" fill="var(--up)"/>`);
    aria += `, cible à placer ${describeHold(hold, unit)}`;
  }
  return `<svg viewBox="${-R} ${-R} ${2 * R} ${2 * R}" role="img" aria-label="${aria}" data-span="${S}" data-hold="${hold ? `${n(hold.x)},${n(hold.y)}` : ''}" xmlns="http://www.w3.org/2000/svg">${out.join('')}</svg>`;
}
