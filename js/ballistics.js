// Moteur balistique 3D (intégration RK4) — module pur, sans DOM.
// Repère : x = vers la cible, y = vers le haut, z = vers la droite du tireur.
// Unités SI en interne (m, s, kg, J). Les angles sont en radians sauf mention.
import { G1, G7 } from './drag-tables.js';

export const G0 = 9.80665;                 // m/s²
const LB_IN2 = 703.0695796;                // kg/m² pour 1 lb/in² (unité du BC)
export const GRAIN_KG = 0.00006479891;
export const MOA_MRAD = 0.29088820866572;  // 1 MOA vrai (1/60°) en mrad
export const OMEGA = 7.2921159e-5;         // vitesse de rotation de la Terre (jour sidéral), rad/s

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------------------------------------------------------------- atmosphère
// T en °C, P = pression de station en hPa (pas ramenée au niveau de la mer), RH en %.
export function atmosphere({ T, P, RH }) {
  const Tk = T + 273.15;
  const es = 6.1121 * Math.exp((18.678 - T / 234.5) * (T / (257.14 + T))); // hPa (Buck)
  const e = es * clamp(RH, 0, 100) / 100;                                  // pression de vapeur
  const rho = ((P - e) * 100 * 0.0289652 + e * 100 * 0.0180153) / (8.314462618 * Tk);
  const Tv = Tk / (1 - 0.378 * e / P);                                     // température virtuelle
  const c = 20.0468 * Math.sqrt(Tv);                                       // vitesse du son, m/s
  return { T, P, RH, rho, c };
}

// ---------------------------------------------------------------- traînée
function interp(M, C) {
  const n = M.length;
  return (m) => {
    if (m <= M[0]) return C[0];
    if (m >= M[n - 1]) return C[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (M[mid] <= m) lo = mid; else hi = mid; }
    return C[lo] + (C[hi] - C[lo]) * (m - M[lo]) / (M[hi] - M[lo]);
  };
}

// Renvoie k(mach, v) tel que a_traînée = -k * rho * |v| * v   (k en m²/kg ; v = vitesse de la balle par rapport à l'air, m/s).
// drag = { model:'G1'|'G7', bc }  (bc en lb/in²) ou, en multi-BC, { model, bands:[{ v, bc }, …] } :
// le BC d'un palier vaut pour une vitesse ≥ son seuil v (m/s), jusqu'au seuil du palier suivant ; sous le plus bas
// seuil, le palier le plus bas continue de s'appliquer. Un seul palier = un BC constant.
// Ou une courbe personnalisée { curve:[[mach, cd], …] } (Mach croissants) : Cd RÉEL de la balle, rapporté à sa section π·d²/4
// (mesure radar Doppler, par exemple). Elle n'a pas de BC : la formule prend la densité sectionnelle m/d² du profil (profile),
// c'est-à-dire un facteur de forme de 1. Interpolation linéaire ; hors de la table, le Cd de l'extrémité est repris. Elle
// prime sur le BC et sur les paliers.
export function makeDrag(drag, profile) {
  const kOf = (bc) => (Math.PI / 8) / (bc * LB_IN2);
  if (drag.curve && drag.curve.length) {
    const cdc = interp(drag.curve.map(r => r[0]), drag.curve.map(r => r[1]));
    const k0 = kOf(sectionalDensity(profile.mass, profile.diameter));
    return (mach) => k0 * cdc(mach);
  }
  const table = drag.model === 'G7' ? G7 : G1;
  const cd = interp(table.map(r => r[0]), table.map(r => r[1]));
  const bands = Array.isArray(drag.bands) && drag.bands.length ? drag.bands.slice().sort((a, b) => a.v - b.v) : null;
  if (!bands) { const k0 = kOf(drag.bc); return (mach) => k0 * cd(mach); }
  const ks = bands.map((b) => kOf(b.bc));
  return (mach, v) => {
    let i = bands.length - 1;
    while (i > 0 && v < bands[i].v) i--;
    return ks[i] * cd(mach);
  };
}

// Densité sectionnelle m/d² en lb/in² (l'unité du BC) : le BC d'une balle dont la traînée serait exactement celle du projectile de référence.
export const sectionalDensity = (mass, diameter) => mass / (diameter * diameter) / LB_IN2;

// ---------------------------------------------------------------- Coriolis
// Vecteur rotation de la Terre dans le repère du tireur (x = vers la cible, y = haut, z = droite), en rad/s.
// lat en degrés (nord > 0), az = cap de tir en degrés depuis le nord (90 = vers l'est).
// Accélération de Coriolis : a = −2 Ω × v. Hémisphère nord : déviation à droite ; tir vers l'est : la balle monte (Eötvös).
export function coriolisOmega(lat, az) {
  const l = lat * Math.PI / 180, a = az * Math.PI / 180;
  return [OMEGA * Math.cos(l) * Math.cos(a), OMEGA * Math.sin(l), -OMEGA * Math.cos(l) * Math.sin(a)];
}

// ---------------------------------------------------------------- intégration
// Intègre depuis la bouche jusqu'à x = xEnd. Renvoie l'état exact à xEnd.
export function fly(env, b, xEnd) {
  const { kd, rho, c, wx, wz, om } = env;
  const dt0 = env.dt || 0.0005;
  let x = 0, y = 0, z = 0, t = 0;
  let vx = env.v0 * Math.cos(b), vy = env.v0 * Math.sin(b), vz = 0;
  const acc = (vx_, vy_, vz_) => {
    const rx = vx_ - wx, rz = vz_ - wz;
    const rv = Math.sqrt(rx * rx + vy_ * vy_ + rz * rz);
    const f = kd(rv / c, rv) * rho * rv;
    const ax = -f * rx, ay = -f * vy_ - G0, az = -f * rz;
    if (!om) return [ax, ay, az];
    return [ax - 2 * (om[1] * vz_ - om[2] * vy_), ay - 2 * (om[2] * vx_ - om[0] * vz_), az - 2 * (om[0] * vy_ - om[1] * vx_)];
  };
  const step = (h) => {
    const a1 = acc(vx, vy, vz);
    const a2 = acc(vx + 0.5 * h * a1[0], vy + 0.5 * h * a1[1], vz + 0.5 * h * a1[2]);
    const a3 = acc(vx + 0.5 * h * a2[0], vy + 0.5 * h * a2[1], vz + 0.5 * h * a2[2]);
    const a4 = acc(vx + h * a3[0], vy + h * a3[1], vz + h * a3[2]);
    const nvx = vx + h / 6 * (a1[0] + 2 * a2[0] + 2 * a3[0] + a4[0]);
    const nvy = vy + h / 6 * (a1[1] + 2 * a2[1] + 2 * a3[1] + a4[1]);
    const nvz = vz + h / 6 * (a1[2] + 2 * a2[2] + 2 * a3[2] + a4[2]);
    return {
      x: x + h / 6 * (vx + 2 * (vx + 0.5 * h * a1[0]) + 2 * (vx + 0.5 * h * a2[0]) + (vx + h * a3[0])),
      y: y + h / 6 * (vy + 2 * (vy + 0.5 * h * a1[1]) + 2 * (vy + 0.5 * h * a2[1]) + (vy + h * a3[1])),
      z: z + h / 6 * (vz + 2 * (vz + 0.5 * h * a1[2]) + 2 * (vz + 0.5 * h * a2[2]) + (vz + h * a3[2])),
      vx: nvx, vy: nvy, vz: nvz, t: t + h
    };
  };
  const apply = (s) => { ({ x, y, z, vx, vy, vz, t } = s); };
  for (let i = 0; i < 200000; i++) {
    if (vx <= 1) break;                               // la balle ne progresse plus
    if (x + vx * dt0 < xEnd) { apply(step(dt0)); continue; }
    // dernier pas : on vise x = xEnd exactement (2 itérations de Newton)
    let h = (xEnd - x) / vx, s = step(h);
    h += (xEnd - s.x) / Math.max(s.vx, 1);
    s = step(h);
    apply(s);
    break;
  }
  return { x, y, z, vx, vy, vz, t, v: Math.sqrt(vx * vx + vy * vy + vz * vz) };
}

// Zéro de f (croissante) par régula falsi d'Illinois.
function solve(f, lo, hi) {
  let flo = f(lo), fhi = f(hi);
  for (let k = 0; k < 12 && flo > 0; k++) { lo -= 0.02; flo = f(lo); }
  for (let k = 0; k < 12 && fhi < 0; k++) { hi += 0.1; fhi = f(hi); }
  if (!(flo <= 0 && fhi >= 0)) return NaN;
  let side = 0;
  for (let i = 0; i < 60; i++) {
    const m = (lo * fhi - hi * flo) / (fhi - flo);
    const fm = f(m);
    if (Math.abs(fm) < 1e-7) return m;                // < 0.1 µm
    if (fm > 0) { hi = m; fhi = fm; if (side === 1) flo /= 2; side = 1; }
    else { lo = m; flo = fm; if (side === -1) fhi /= 2; side = -1; }
    if (hi - lo < 1e-12) return m;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------- profil
// profile = { drag:{model,bc} ou {model,bands:[{v,bc}]} ou {curve:[[mach,cd]]}, v0, tRef, tempSens, sightHeight(m), mass(kg), diameter(m), length(m),
//             twist(m par tour), spin(+1 rayures à droite, −1 à gauche, absent ou 0 : pas de dérive gyroscopique),
//             click:{value, unit:'mrad'|'moa'}, zero:{ dist, atm:{T,P,RH} } }
export function v0At(profile, T) {
  return profile.v0 + (profile.tempSens || 0) * (T - profile.tRef);
}

// coriolis = { lat, az } (degrés) ou absent. Le zéro n'en tient jamais compte (voir makeZero).
export function envFor(profile, atm, wind, coriolis) {
  const a = atmosphere(atm);
  const cor = coriolis && Number.isFinite(coriolis.lat) && Number.isFinite(coriolis.az);
  return {
    kd: makeDrag(profile.drag, profile), rho: a.rho, c: a.c,
    v0: v0At(profile, atm.T), wx: wind ? wind.x : 0, wz: wind ? wind.z : 0,
    om: cor ? coriolisOmega(coriolis.lat, coriolis.az) : null
  };
}

// Dérive gyroscopique (approximation de Litz, celle d'Applied Ballistics) : déport latéral en mètres, + = à droite.
// SD [pouces] = 1.25 · (Sg + 1.2) · t^1.83, t = temps de vol en s, Sg = facteur de stabilité de Miller dans l'atmosphère du tir.
// profile.spin = +1 (rayures à droite), −1 (à gauche) ou absent / 0 (désactivée). Formule empirique, établie pour des balles
// de fusil supersoniques correctement stabilisées : une estimation, pas une mesure.
export function spinDrift(profile, atm, t) {
  const dir = profile.spin > 0 ? 1 : profile.spin < 0 ? -1 : 0;
  if (!dir || !(t > 0)) return 0;
  return dir * 1.25 * (stability(profile, atm) + 1.2) * Math.pow(t, 1.83) * 0.0254;
}

// Angle de la ligne de visée relatif à l'axe du canon au zéro (rad). Le zéro est purement vertical : il ne tient compte ni de
// Coriolis ni de la dérive gyroscopique (comme JBM, Strelok, Applied Ballistics et py_ballisticcalc), et la dérive affichée est
// celle de la balle par rapport à l'axe du canon. Si l'on règle aussi la dérive en zérotant, ces effets sont déjà absorbés à la
// distance du zéro et le calcul les compte en trop d'autant : Coriolis 0.007 mrad (.308 à 100 m), dérive gyroscopique 0.025 mrad
// (.308 à 100 m) mais 0.075 mrad (0.8 clic) pour un .22 LR zéroté à 50 m.
export function makeZero(profile) {
  const h = profile.sightHeight, xz = profile.zero.dist;
  const env = envFor(profile, profile.zero.atm, null);
  const theta = solve((b) => fly(env, b, xz).y - h * Math.cos(b), -0.01, 0.05);
  return { theta, env };
}

// Vent : speed m/s, dir en degrés, sens horaire, 0 = vent de face, 90 = venant de la droite.
export function windVector(speed, dirDeg) {
  const a = dirDeg * Math.PI / 180;
  return { x: -speed * Math.cos(a), z: -speed * Math.sin(a) };
}

// Résout un tir à la distance de visée D (m) avec angle de site eps (rad, + = cible plus haute).
// cond = { atm:{T,P,RH}, wind:{speed,dir}, eps, coriolis?:{lat,az} }   (lat, az en degrés ; sans coriolis : Terre immobile)
export function shot(profile, zero, cond, D) {
  const eps = cond.eps || 0;
  const w = cond.wind ? windVector(cond.wind.speed || 0, cond.wind.dir || 0) : { x: 0, z: 0 };
  const env = envFor(profile, cond.atm, w, cond.coriolis);
  const h = profile.sightHeight;
  const xt = D * Math.cos(eps);
  const f = (b) => fly(env, b, xt).y - (h * Math.cos(b) + D * Math.sin(eps));
  const b = solve(f, eps - 0.01, eps + 0.05);
  if (!(b === b)) return { D, ok: false };
  const end = fly(env, b, xt);
  const phi = b - zero.theta - eps;                  // correction d'élévation (rad), + = vers le haut
  const sd = spinDrift(profile, cond.atm, end.t);    // déport dû à la rotation de la balle (m, + = à droite)
  const psi = -Math.atan2(end.z + sd, D);            // correction de dérive (rad), + = vers la droite
  const a = atmosphere(cond.atm);
  return {
    D, ok: true,
    elev: phi * 1000, wind: psi * 1000,              // mrad ; « wind » = toute la dérive : vent + Coriolis + dérive gyroscopique
    spin: -Math.atan2(sd, D) * 1000,                 // mrad : part de la dérive gyroscopique dans « wind » (0 si désactivée)
    elevCm: Math.tan(phi) * D * 100, windCm: Math.tan(psi) * D * 100,
    v: end.v, t: end.t,
    energy: 0.5 * profile.mass * end.v * end.v,
    mach: end.v / a.c
  };
}

// ---------------------------------------------------------------- conversions
export function clickMrad(click) {
  return click.unit === 'moa' ? click.value * MOA_MRAD : click.value;
}
export const mradToMoa = (m) => m / MOA_MRAD;
export const mradToClicks = (m, click) => m / clickMrad(click);

// Énergie initiale (J) et vitesse du son à la bouche, pour l'affichage.
export function muzzle(profile, atm) {
  const v = v0At(profile, atm.T);
  return { v, energy: 0.5 * profile.mass * v * v, c: atmosphere(atm).c };
}

// Facteur de stabilité gyroscopique (Miller), corrigé en vitesse et en atmosphère.
export function stability(profile, atm) {
  const IN = 0.0254;
  const mGr = profile.mass / GRAIN_KG;
  const d = profile.diameter / IN, l = profile.length / profile.diameter;
  const t = (profile.twist / IN) / d;
  const s = 30 * mGr / (t * t * d * d * d * l * (1 + l * l));
  const fps = v0At(profile, atm.T) / 0.3048;
  const tF = atm.T * 9 / 5 + 32;
  const pIn = atm.P / 33.8639;
  return s * Math.cbrt(fps / 2800) * (tF + 460) / 519 * 29.92 / pIn;
}

// Tableau de tir : liste de distances → lignes.
export function table(profile, zero, cond, dists) {
  return dists.map((D) => shot(profile, zero, cond, D));
}
