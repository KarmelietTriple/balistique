// Terrain (étape 4) : croquis du champ de tir à partir d'une photo. Module pur, sans DOM : géométrie, étalonnage, dessins SVG.
//
// Principe : une photo, prise du poste de tir, avec le cap, l'inclinaison et le roulis de l'appareil. On touche chaque cible sur la photo
// (pixel → direction : azimut et angle de site) ; la distance vient du télémètre (liste Cibles), jamais de la photo.
// Position de la cible = distance × direction : distance horizontale D·cos(site), dénivelé D·sin(site).
//
// Repère monde : x = est, y = nord, z = haut. Angles en degrés. Cap = azimut du centre de l'image (depuis le nord, sens horaire,
// nord magnétique : c'est celui de la boussole du téléphone, sauf si elle a été étalonnée sur une carte : sv.geo, nord géographique). Inclinaison = site du centre de l'image (+ vers le haut).
// Roulis = angle dont le côté droit de l'image est plus haut que le gauche (+ si plus haut).
import { esc, FOV_DEFAULT, FOV_MIN, FOV_MAX } from './store.js';
import { compassName } from './weather.js';

const RAD = Math.PI / 180, DEG = 180 / Math.PI;
export { FOV_DEFAULT, FOV_MIN, FOV_MAX };                         // champ de vision du grand côté de la photo (°), défini dans store.js
const norm360 = (a) => ((a % 360) + 360) % 360;
const diff180 = (a, b) => ((a - b + 540) % 360 + 360) % 360 - 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lin = (a, x, b, y) => [a[0] * x + b[0] * y, a[1] * x + b[1] * y, a[2] * x + b[2] * y];
const r1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- attitude de l'appareil
// Repère de la caméra dans le monde : { f: avant, right: droite de l'image, up: haut de l'image } (vecteurs unitaires).
export function frame({ heading, pitch, roll }) {
  const h = heading * RAD, p = pitch * RAD, r = roll * RAD;
  const f = [Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), Math.sin(p)];
  const r0 = [Math.cos(h), -Math.sin(h), 0], u0 = [-Math.sin(h) * Math.sin(p), -Math.cos(h) * Math.sin(p), Math.cos(p)];   // sans roulis
  return { f, right: lin(r0, Math.cos(r), u0, Math.sin(r)), up: lin(u0, Math.cos(r), r0, -Math.sin(r)) };
}
// Vecteurs avant et droite → { heading, pitch, roll }.
function fromFrame(f, right) {
  const pitch = Math.asin(clamp(f[2], -1, 1)) * DEG, heading = norm360(Math.atan2(f[0], f[1]) * DEG);
  const h = heading * RAD, p = pitch * RAD;
  const r0 = [Math.cos(h), -Math.sin(h), 0], u0 = [-Math.sin(h) * Math.sin(p), -Math.cos(h) * Math.sin(p), Math.cos(p)];
  return { heading, pitch, roll: Math.atan2(dot(right, u0), dot(right, r0)) * DEG };
}

// Matrice appareil → monde de l'API DeviceOrientation (convention W3C) : R = Rz(α) · Rx(β) · Ry(γ).
// Repère de l'appareil : x vers la droite de l'écran, y vers le haut de l'écran, z vers l'utilisateur ; la caméra arrière regarde vers −z.
export function sensorMatrix({ alpha, beta, gamma }) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  return [[ca * cg - sa * sb * sg, -cb * sa, cg * sa * sb + ca * sg],
    [cg * sa + ca * sb * sg, ca * cb, sa * sg - ca * cg * sb],
    [-cb * sg, sb, cb * cg]];
}
// Capteurs (alpha, beta, gamma de deviceorientationabsolute) + rotation de l'écran (screen.orientation.angle : 0, 90, 180, 270)
// → { heading, pitch, roll } de l'image. Les angles de l'API sont donnés pour l'appareil dans sa position naturelle, quelle que soit
// l'orientation de l'écran : la rotation de l'écran décide quels axes de l'appareil sont « droite » et « haut » de l'image.
export function attitude(ori, screenAngle = 0) {
  const R = sensorMatrix(ori), t = norm360(Math.round((screenAngle || 0) / 90) * 90) * RAD;
  const mul = (v) => [0, 1, 2].map((i) => R[i][0] * v[0] + R[i][1] * v[1] + R[i][2] * v[2]);
  return fromFrame(mul([0, 0, -1]), mul([Math.cos(t), -Math.sin(t), 0]));
}

// Moyenne de quelques lectures successives des capteurs (moyenne circulaire pour les angles) ; spread = plus grand écart à la moyenne (°).
export function smooth(samples) {
  const n = samples.length;
  if (!n) return null;
  const circ = (k) => norm360(Math.atan2(samples.reduce((s, x) => s + Math.sin(x[k] * RAD), 0), samples.reduce((s, x) => s + Math.cos(x[k] * RAD), 0)) * DEG);
  const heading = circ('heading'), roll = diff180(circ('roll'), 0), pitch = samples.reduce((s, x) => s + x.pitch, 0) / n;
  const spread = Math.max(...samples.map((x) => Math.max(Math.abs(diff180(x.heading, heading)), Math.abs(x.pitch - pitch), Math.abs(diff180(x.roll, roll)))));
  return { heading, pitch, roll, spread, n };
}

// ---------------------------------------------------------------- pixel ↔ direction
// Relevé : { w, h (taille de la photo, px), fov (° du grand côté), heading, pitch, roll }. Caméra sans distorsion, point principal au centre.
export const focalPx = (w, h, fov) => Math.max(w, h) / 2 / Math.tan(fov * RAD / 2);

// u, v = fractions de la largeur et de la hauteur de la photo (v vers le bas) → { az, el } (°).
export function aim(sv, u, v) {
  const { f, right, up } = frame(sv), F = focalPx(sv.w, sv.h, sv.fov);
  const d = lin(lin(right, (u - 0.5) * sv.w, up, (0.5 - v) * sv.h), 1, f, F);
  return { az: norm360(Math.atan2(d[0], d[1]) * DEG), el: Math.atan2(d[2], Math.hypot(d[0], d[1])) * DEG };
}
// Inverse de aim : pixel où apparaît la direction (az, el), ou null si elle est derrière l'appareil.
export function project(sv, az, el) {
  const { f, right, up } = frame(sv), F = focalPx(sv.w, sv.h, sv.fov);
  const d = [Math.sin(az * RAD) * Math.cos(el * RAD), Math.cos(az * RAD) * Math.cos(el * RAD), Math.sin(el * RAD)], z = dot(d, f);
  if (!(z > 1e-6)) return null;
  return { u: 0.5 + F * dot(d, right) / z / sv.w, v: 0.5 - F * dot(d, up) / z / sv.h };
}
// Position d'une cible vue sous (az, el) à la distance D (télémètre, le long de la ligne de visée), par rapport au tireur.
export function place(D, az, el) {
  const g = D * Math.cos(el * RAD);
  return { ground: g, east: g * Math.sin(az * RAD), north: g * Math.cos(az * RAD), h: D * Math.sin(el * RAD) };
}
// Cibles placées sur le relevé (celles dont la cible existe encore), triées par distance : direction et position de chacune.
export function points(sv, targets) {
  const out = [];
  for (const m of sv.marks || []) {
    const t = targets.find((x) => x.id === m.tid);
    if (!t) continue;
    const a = aim(sv, m.u, m.v);
    out.push({ id: t.id, name: t.name, dist: t.dist, u: m.u, v: m.v, ...a, ...place(t.dist, a.az, a.el) });
  }
  return out.sort((a, b) => a.dist - b.dist);
}
// Angle de site (°) d'une cible d'après le relevé le plus récent de l'emplacement qui la place, ou null.
export function sketchSite(surveys, spotId, tid) {
  const sv = surveys.filter((s) => s.spotId === spotId && s.marks.some((m) => m.tid === tid)).sort((a, b) => b.at - a.at)[0];
  if (!sv) return null;
  const m = sv.marks.find((x) => x.tid === tid);
  return { site: aim(sv, m.u, m.v).el, survey: sv };
}

// ---------------------------------------------------------------- étalonnage du champ de vision
// Angle (°) entre deux points de la photo, pour un champ de vision donné.
export function angleBetween(w, h, fov, p1, p2) {
  const F = focalPx(w, h, fov), a = [(p1.u - 0.5) * w, (0.5 - p1.v) * h, F], b = [(p2.u - 0.5) * w, (0.5 - p2.v) * h, F];
  return Math.acos(clamp(dot(a, b) / Math.hypot(...a) / Math.hypot(...b), -1, 1)) * DEG;
}
export const angleOfSize = (size, dist) => 2 * Math.atan(size / (2 * dist)) * DEG;
// Champ de vision (° du grand côté) pour lequel les deux points sont séparés de angleDeg ; NaN si la valeur est impossible (hors 20°–120°).
export function calibrateFov(w, h, p1, p2, angleDeg) {
  let lo = FOV_MIN, hi = FOV_MAX;
  if (!(angleDeg > 0) || !(angleBetween(w, h, lo, p1, p2) <= angleDeg && angleDeg <= angleBetween(w, h, hi, p1, p2))) return NaN;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (angleBetween(w, h, mid, p1, p2) < angleDeg) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------- textes
export const signed = (v, n = 1) => { const x = Number(v.toFixed(n)); return x === 0 ? (0).toFixed(n) : (x < 0 ? '−' : '+') + Math.abs(x).toFixed(n); };
export const bearing = (az) => `${Math.round(norm360(az)) % 360}° (${compassName(az)})`;

// ---------------------------------------------------------------- dessins SVG
// Palette « écran » : variables des thèmes. Palette « impression » : fond blanc, noir (PNG exporté, lisible une fois imprimé).
export const PAL_SCREEN = { bg: null, fg: 'var(--tx)', mu: 'var(--mu)', grid: 'var(--bd3)', hi: 'var(--up)', halo: 'var(--s1)' };
export const PAL_PRINT = { bg: '#fff', fg: '#000', mu: '#444', grid: '#BDBDBD', hi: '#000', halo: '#fff' };
const FONT = 'IBM Plex Sans, sans-serif', MONO = 'IBM Plex Mono, monospace';
const n2 = (v) => Math.round(v * 100) / 100;

// Pas « rond » (1, 2, 5 × 10^k) tel que max / pas ≤ count.
export function niceStep(max, count = 5) {
  const e = Math.floor(Math.log10(Math.max(max, 1e-9) / count));
  for (const m of [1, 2, 5, 10]) { const s = m * 10 ** e; if (max / s <= count + 1e-9) return Number(s.toPrecision(6)); }
  return 10 ** (e + 2);
}
// Étiquettes sans chevauchement : essaie des décalages verticaux successifs ; boxes = [{ x, y, w, h }] (x, y : coin haut-gauche).
function declutter(boxes, offsets = [0, 14, -14, 28, -28, 42]) {
  const placed = [];
  for (const b of boxes) {
    let best = 0;
    for (const o of offsets) {
      const c = { ...b, y: b.y + o };
      if (!placed.some((p) => c.x < p.x + p.w && p.x < c.x + c.w && c.y < p.y + p.h && p.y < c.y + c.h)) { best = o; break; }
    }
    b.y += best; placed.push({ ...b });
  }
  return boxes;
}
const tw = (s, fs) => String(s).length * fs * 0.6;     // largeur approximative d'un texte

// Cadre commun : titre et notes facultatifs (export), fond de la palette, accessibilité.
function wrap(vw, vh, body, { pal, title, notes, aria, data }) {
  const head = title ? 38 : 0, foot = notes && notes.length ? notes.length * 16 + 10 : 0, H = vh + head + foot;
  const fit = (s, fs, k) => n2(Math.min(fs, (vw - 24) / (String(s).length * k)));      // un texte trop long est réduit pour tenir dans l'image
  const txt = (x, y, s, fs, fill, extra = '') => `<text x="${x}" y="${y}" font-size="${fit(s, fs, fs === 16 ? 0.6 : 0.55)}" fill="${fill}" font-family="${FONT}" ${extra}>${esc(s)}</text>`;
  return `<svg viewBox="0 0 ${vw} ${H}" role="img" aria-label="${esc(aria)}" ${data} xmlns="http://www.w3.org/2000/svg">`
    + (pal.bg ? `<rect width="${vw}" height="${H}" fill="${pal.bg}"/>` : '')
    + (title ? txt(12, 25, title, 16, pal.fg, 'font-weight="600"') : '')
    + `<g transform="translate(0 ${head})">${body}</g>`
    + (notes || []).map((l, i) => txt(12, head + vh + 18 + i * 16, l, 10.5, pal.mu)).join('')
    + '</svg>';
}
const label = (x, y, s, fs, fill, pal, extra = '') => `<text x="${n2(x)}" y="${n2(y)}" font-size="${fs}" fill="${fill}" font-family="${FONT}" stroke="${pal.halo}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" ${extra}>${esc(s)}</text>`;

// Vue de dessus : tireur en bas, le cap de la photo vers le haut, arcs de distance, flèche du nord magnétique.
// sv : relevé (heading, fov, w, h) ; pts : points(sv, cibles).
export function topView(sv, pts, { pal = PAL_SCREEN, title = '', notes = [] } = {}) {
  const VW = 360, maxG = Math.max(10, ...pts.map((p) => p.ground)), step = niceStep(maxG * 1.05, 4), top = Math.ceil(maxG * 1.05 / step - 1e-9) * step;
  const F = focalPx(sv.w, sv.h, sv.fov), hfov = 2 * Math.atan(sv.w / 2 / F) * DEG;
  const half = clamp(Math.max(hfov / 2 + 12, ...pts.map((p) => Math.abs(diff180(p.az, sv.heading)) + 14)), 25, 85);
  const R = Math.min(270, 168 / Math.sin(half * RAD)), s = R / top, cx = VW / 2, cy = 28 + R, VH = cy + 34, H = sv.heading * RAD;
  const X = (p) => cx + (p.east * Math.cos(H) - p.north * Math.sin(H)) * s, Y = (p) => cy - (p.east * Math.sin(H) + p.north * Math.cos(H)) * s;   // vers le haut = cap de la photo
  const o = [], ln = (x1, y1, x2, y2, c, w = 1, d = '') => o.push(`<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="${c}" stroke-width="${w}"${d ? ` stroke-dasharray="${d}"` : ''}/>`);
  const at = (r, a) => [cx + r * Math.sin(a * RAD), cy - r * Math.cos(a * RAD)];
  for (let k = 1; k * step <= top + 1e-9; k++) {                                   // arcs de distance
    const r = k * step * s, [x1, y1] = at(r, -half), [x2, y2] = at(r, half);
    o.push(`<path d="M${n2(x1)} ${n2(y1)} A${n2(r)} ${n2(r)} 0 0 1 ${n2(x2)} ${n2(y2)}" fill="none" stroke="${pal.grid}" stroke-width="1"/>`);
    o.push(label(x1 + 3, y1 - 4, `${n2(k * step)} m`, 10, pal.mu, pal));     // au bout de l'arc : le centre est là où sont les cibles
  }
  for (const a of [-hfov / 2, hfov / 2]) { const [x, y] = at(R, a); ln(cx, cy, x, y, pal.mu, 1, '4 4'); }   // champ de la photo
  ln(cx, cy, ...at(R, 0), pal.grid, 1, '2 4');
  o.push(`<path d="M${cx} ${cy - 8} l7 13 h-14 z" fill="${pal.fg}"/>`, label(cx + 11, cy + 14, 'Tireur', 11, pal.fg, pal));
  const boxes = pts.map((p) => { const w = Math.max(tw(p.name, 12), tw(`${n2(p.dist)} m`, 11)) + 4, right = X(p) < VW - w - 18; return { x: right ? X(p) + 10 : X(p) - 10 - w, y: Y(p) - 14, w, h: 28, right }; });
  declutter(boxes.slice().sort((a, b) => a.y - b.y));
  pts.forEach((p, i) => {
    const b = boxes[i], x = X(p), y = Y(p), tx = b.right ? b.x : b.x + b.w, an = `text-anchor="${b.right ? 'start' : 'end'}"`;
    ln(cx, cy, x, y, pal.mu, 0.8, '2 3');
    o.push(`<circle class="pt" data-id="${esc(p.id)}" data-x="${n2(p.east * Math.cos(H) - p.north * Math.sin(H))}" data-y="${n2(p.east * Math.sin(H) + p.north * Math.cos(H))}" cx="${n2(x)}" cy="${n2(y)}" r="6" fill="${pal.hi}" stroke="${pal.fg}" stroke-width="1.6"/>`,
      label(tx, b.y + 12, p.name, 12, pal.fg, pal, `${an} font-weight="600"`), label(tx, b.y + 25, `${n2(p.dist)} m`, 11, pal.mu, pal, an));
  });
  const nx = -Math.sin(H), ny = -Math.cos(H), ox = 40, oy = 46;                  // nord magnétique : sa direction dans la vue
  ln(ox - 14 * nx, oy - 14 * ny, ox + 14 * nx, oy + 14 * ny, pal.fg, 2);
  o.push(`<path d="M${n2(ox + 16 * nx)} ${n2(oy + 16 * ny)} l${n2(-8 * nx + 4 * ny)} ${n2(-8 * ny - 4 * nx)} l${n2(-8 * ny)} ${n2(8 * nx)} z" fill="${pal.fg}"/>`,
    label(ox + 27 * nx, oy + 27 * ny + 4, 'N', 12, pal.fg, pal, 'text-anchor="middle" font-weight="600"'), label(12, 11, sv.geo ? 'nord géographique' : 'nord magnétique', 9.5, pal.mu, pal));
  o.push(label(12, VH - 8, `Cap de la photo ${bearing(sv.heading)}`, 10.5, pal.mu, pal));
  const far = pts.length ? `, la plus lointaine à ${n2(Math.max(...pts.map((p) => p.dist)))} m` : '';
  return wrap(VW, VH, o.join(''), { pal, title, notes, aria: `Vue de dessus : ${pts.length} cible(s)${far}, cap de la photo ${Math.round(sv.heading)}°`,
    data: `data-kind="top" data-n="${pts.length}" data-scale="${Math.round(s * 1e4) / 1e4}" data-cx="${cx}" data-cy="${n2(cy)}" data-top="${top}"` });
}

// Profil : distance horizontale en abscisse, hauteur relative à l'appareil photo en ordonnée, échelle verticale exagérée (et indiquée).
export function profile(pts, { pal = PAL_SCREEN, title = '', notes = [] } = {}) {
  const VW = 360, VH = 240, L = 48, Rm = 16, T = 22, Bm = 44, Wp = VW - L - Rm, Hp = VH - T - Bm;
  const maxG = Math.max(10, ...pts.map((p) => p.ground)), stepX = niceStep(maxG * 1.05, 5), xTop = Math.ceil(maxG * 1.05 / stepX - 1e-9) * stepX;
  const hs = pts.map((p) => p.h), hmin = Math.min(0, ...hs), hmax = Math.max(0, ...hs), pad = Math.max(0.5, 0.15 * (hmax - hmin));
  const lo = hmin - pad, hi = hmax + pad, sx = Wp / xTop, exact = Hp / ((hi - lo) * sx);
  const exag = [100, 50, 20, 10, 5, 2, 1].find((e) => e <= exact) || n2(exact), sy = sx * exag;
  const y0 = T + (Hp - (hi - lo) * sy) / 2, X = (g) => L + g * sx, Y = (h) => y0 + (hi - h) * sy;
  const o = [], ln = (x1, y1, x2, y2, c, w = 1, d = '') => o.push(`<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="${c}" stroke-width="${w}"${d ? ` stroke-dasharray="${d}"` : ''}/>`);
  const stepY = niceStep(hi - lo, 4);
  for (let k = Math.ceil(lo / stepY - 1e-9); k * stepY <= hi + 1e-9; k++) {     // graduations des hauteurs
    const h = k * stepY; ln(L - 4, Y(h), L, Y(h), pal.mu); if (h !== 0) ln(L, Y(h), VW - Rm, Y(h), pal.grid, 0.6);
    o.push(label(L - 7, Y(h) + 3.5, signed(h, stepY < 1 ? 1 : 0), 10, pal.mu, pal, 'text-anchor="end"'));
  }
  ln(L, y0, L, y0 + (hi - lo) * sy, pal.mu);
  const base = Math.min(Y(lo), T + Hp);
  for (let k = 0; k * stepX <= xTop + 1e-9; k++) { ln(X(k * stepX), base, X(k * stepX), base + 4, pal.mu); o.push(label(X(k * stepX), base + 16, n2(k * stepX), 10, pal.mu, pal, 'text-anchor="middle"')); }
  ln(L, base, VW - Rm, base, pal.mu);
  o.push(label(L + Wp / 2, base + 30, 'distance horizontale (m)', 10, pal.mu, pal, 'text-anchor="middle"'));
  ln(L, Y(0), VW - Rm, Y(0), pal.fg, 1, '5 4');
  o.push(label(VW - Rm - 2, Y(0) - 4, "niveau de l'appareil", 9.5, pal.mu, pal, 'text-anchor="end"'));
  o.push(label(VW - Rm, 12, exag === 1 ? 'Échelle verticale = échelle horizontale (1:1)' : `Échelle verticale ×${exag}${exag > 1 ? ' (exagérée)' : ' (réduite)'}`, 10.5, pal.fg, pal, 'text-anchor="end" font-weight="600"'));
  const boxes = pts.map((p) => { const t = `${p.name} ${signed(p.h)} m`, w = tw(t, 11) + 4, right = X(p.ground) + 10 + w < VW - 2; return { x: right ? X(p.ground) + 10 : X(p.ground) - 10 - w, y: Y(p.h) - 7, w, h: 14, t }; });
  declutter(boxes.slice().sort((a, b) => a.x - b.x));
  pts.forEach((p, i) => {
    ln(X(0), Y(0), X(p.ground), Y(p.h), pal.mu, 0.8, '2 3');
    o.push(`<circle class="pt" data-id="${esc(p.id)}" data-g="${n2(p.ground)}" data-h="${n2(p.h)}" cx="${n2(X(p.ground))}" cy="${n2(Y(p.h))}" r="5" fill="${pal.hi}" stroke="${pal.fg}" stroke-width="1.6"/>`,
      label(boxes[i].x + 2, boxes[i].y + 11, boxes[i].t, 11, pal.fg, pal, 'font-weight="600"'));
  });
  o.push(`<path d="M${n2(X(0))} ${n2(Y(0) - 6)} l5 10 h-10 z" fill="${pal.fg}"/>`, label(X(0) + 8, Y(0) + 16, 'Tireur', 10.5, pal.fg, pal));
  return wrap(VW, VH, o.join(''), { pal, title, notes, aria: `Profil en hauteur : ${pts.length} cible(s), échelle verticale ×${exag}`,
    data: `data-kind="profile" data-n="${pts.length}" data-exag="${exag}" data-xtop="${xTop}"` });
}
