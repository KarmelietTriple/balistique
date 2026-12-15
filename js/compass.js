// Boussole des réglages : étalonnage du cap des capteurs du téléphone. Module pur, sans DOM.
//
// Le cap vient du capteur d'orientation (nord magnétique). Il peut être faux de quelques degrés (aimants, acier, capteur mal étalonné).
// Une correction unique, ajoutée au cap du capteur, le recale sur une référence :
//   * un cap connu (boussole d'une autre appli, direction dont on connaît le cap) : la référence est ce cap ;
//   * un repère de la carte : on saisit ses coordonnées, le cap vers lui se calcule depuis la position GPS. Il est donné par rapport au
//     nord géographique : la correction absorbe alors aussi la déclinaison magnétique du lieu (à refaire si on change de région).
// Angles en degrés ; cap = depuis le nord, sens horaire. Terre sphérique (rayon moyen) : l'erreur est négligeable pour des repères
// à quelques kilomètres (≪ 0.1°).
import { frame } from './terrain.js';

const RAD = Math.PI / 180, DEG = 180 / Math.PI, R_EARTH = 6371008.8;
export const norm360 = (a) => ((a % 360) + 360) % 360;
export const diff180 = (a, b) => ((a - b + 540) % 360 + 360) % 360 - 180;       // a − b ramené dans [−180, 180)

export const MARK_ACC = 10;        // m : précision supposée d'un repère pointé sur une carte (appui long)
export const MAX_ERR = 5;          // ° : au-delà, le repère est trop proche pour la précision du GPS → refusé
export const WARN_ERR = 2;         // ° : au-delà, on prévient
export const BIG_OFFSET = 20;      // ° : une correction plus grande demande une confirmation (la déclinaison est de quelques degrés en Europe)
export const MAX_SPREAD = 3;       // ° : dispersion maximale des lectures du capteur pour fixer un cap

// ---------------------------------------------------------------- cap de la boussole
// Cap affiché par une boussole à partir de l'attitude { heading, pitch, roll } de terrain.js (cap = axe de la caméra arrière).
// À peu près à l'horizontale (viser) c'est cet axe ; à plat, écran vers le haut, le haut de l'écran (comme les applis boussole).
// Ces deux caps ne diffèrent que par un biais de capteur, donc une même correction vaut pour les deux postures.
export function compassHeading(att) {
  const { f, up } = frame(att);
  const v = att.pitch < -50 ? up : att.pitch > 50 ? [-up[0], -up[1], -up[2]] : f;
  return norm360(Math.atan2(v[0], v[1]) * DEG);
}
export const apply = (heading, offset) => norm360(heading + offset);
// Correction à ajouter au cap du capteur pour obtenir la référence, dans ]−180, 180].
export function offsetFrom(measured, reference) { const d = diff180(reference, measured); return d === -180 ? 180 : d; }

// ---------------------------------------------------------------- repère de la carte
// Coordonnées copiées d'une appli de cartes → { lat, lon } ou null. Degrés décimaux : « 48.8584, 2.2945 », « 48,8584 2,2945 »,
// « 48.8584° N 2.2945° E », « geo:48.8584,2.2945 », « 45.5 S 170.25 W ». Deux nombres exactement (degrés-minutes-secondes refusés).
const NUM = /([-+]?\d+(?:[.,]\d+)?)\s*°?\s*([NSEWO])?(?![A-Za-z])/gi;       // un nombre, avec son hémisphère éventuel
export function parseCoords(text) {
  const s = String(text == null ? '' : text).replace(/[−–]/g, '-').trim();
  if (!s || s.length > 120) return null;
  const hits = [...s.matchAll(NUM)];
  if (hits.length !== 2) return null;
  if (s.replace(NUM, '').replace(/geo|latitude|longitude|lat|lon|lng|[\s,;:°()]/gi, '')) return null;       // du texte en trop : on ne devine pas
  let [a, b] = hits.map((m) => ({ v: Number(m[1].replace(',', '.')), L: (m[2] || '').toUpperCase() }));
  if ((a.L === 'E' || a.L === 'W' || a.L === 'O') && (b.L === 'N' || b.L === 'S' || b.L === '')) [a, b] = [b, a];    // « 2.29 E 48.85 N »
  if (a.L === 'E' || a.L === 'W' || a.L === 'O' || b.L === 'N' || b.L === 'S') return null;                         // lettres incohérentes
  const lat = a.L === 'S' ? -Math.abs(a.v) : a.v, lon = b.L === 'W' || b.L === 'O' ? -Math.abs(b.v) : b.v;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}
// Cap initial (grand cercle) de A vers B, depuis le nord géographique, en °.
export function bearingTo(a, b) {
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
  return norm360(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) * DEG);
}
// Distance (grand cercle) de A à B, en mètres.
export function distanceTo(a, b) {
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dp = p2 - p1, dl = (b.lon - a.lon) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Point à la distance d (m) de A dans la direction du cap (°).
export function destination(a, bearing, d) {
  const p1 = a.lat * RAD, l1 = a.lon * RAD, t = bearing * RAD, g = d / R_EARTH;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(g) + Math.cos(p1) * Math.sin(g) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(g) * Math.cos(p1), Math.cos(g) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 * DEG, lon: ((l2 * DEG + 540) % 360 + 360) % 360 - 180 };
}
// Erreur angulaire attendue (°) sur le cap vers un repère : la position du tireur (accuracy du GPS) et celle du repère (MARK_ACC) à la distance d.
export const bearingError = (acc, d, markAcc = MARK_ACC) => Math.atan(Math.hypot(acc, markAcc) / Math.max(d, 1e-6)) * DEG;
// Distance minimale (m) d'un repère pour que l'erreur attendue reste ≤ MAX_ERR.
export const minDistance = (acc, markAcc = MARK_ACC) => Math.ceil(Math.hypot(acc, markAcc) / Math.tan(MAX_ERR * RAD) / 10) * 10;

// ---------------------------------------------------------------- étalonnage
// measured : cap du capteur (°, sans correction) ; reference : cap réel (°). → { ok, offset } ou { ok: false, why }.
export function calibrateKnown({ measured, reference }) {
  if (!Number.isFinite(measured)) return { ok: false, why: 'Le cap du capteur est inconnu : attends que les capteurs répondent.' };
  if (!Number.isFinite(reference) || reference < 0 || reference > 360) return { ok: false, why: 'Le cap de référence doit être entre 0° et 360°.' };
  return { ok: true, offset: round1(offsetFrom(measured, reference % 360)), err: null };
}
// pos : { lat, lon, acc } du tireur au moment de la visée ; mark : { lat, lon } du repère.
export function calibrateFromMap({ measured, pos, mark }) {
  if (!Number.isFinite(measured)) return { ok: false, why: 'Vise d\'abord le repère pour fixer le cap du capteur.' };
  if (!pos) return { ok: false, why: 'Position GPS indisponible : le cap vers le repère ne peut pas être calculé.' };
  if (!mark) return { ok: false, why: 'Coordonnées du repère illisibles.' };
  const dist = distanceTo(pos, mark), acc = Number.isFinite(pos.acc) ? pos.acc : 20, err = bearingError(acc, dist);
  if (dist < 20) return { ok: false, why: 'Le repère est à moins de 20 m : choisis-en un plus loin.' };
  if (err > MAX_ERR) return { ok: false, why: `Repère trop proche pour la précision du GPS (± ${Math.round(acc)} m) : choisis-en un à plus de ${minDistance(acc)} m.`, dist, err };
  const bearing = bearingTo(pos, mark);
  return { ok: true, offset: round1(offsetFrom(measured, bearing)), bearing, dist, err, warn: err > WARN_ERR };
}
const round1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- cadran
// Rose des vents (à tourner de −cap : <g id="dialRot">, les lettres de +cap pour rester droites) et repère fixe en haut. Couleurs : variables du thème.
export function dial() {
  const n = (x) => Math.round(x * 100) / 100, o = [];
  for (let a = 0; a < 360; a += 10) {
    const big = a % 30 === 0, s = Math.sin(a * RAD), c = Math.cos(a * RAD), r2 = big ? 76 : 82;
    o.push(`<line x1="${n(88 * s)}" y1="${n(-88 * c)}" x2="${n(r2 * s)}" y2="${n(-r2 * c)}" stroke="var(--mu)" stroke-width="${big ? 2 : 1}"/>`);
  }
  for (const [a, t] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'O']]) {
    const cx = n(60 * Math.sin(a * RAD)), cy = n(-60 * Math.cos(a * RAD));            // centre de la lettre : on la redresse en la tournant autour de lui
    o.push(`<text x="${cx}" y="${n(cy + 7)}" data-cx="${cx}" data-cy="${cy}" text-anchor="middle" font-size="20" font-weight="600" font-family="IBM Plex Sans, sans-serif" fill="${a ? 'var(--tx)' : 'var(--up)'}">${t}</text>`);
  }
  return `<circle r="92" fill="none" stroke="var(--bd3)" stroke-width="2"/><g id="dialRot">${o.join('')}</g>`
    + '<path d="M-8 -104 h16 l-8 11 z" fill="var(--up)"/>';
}
