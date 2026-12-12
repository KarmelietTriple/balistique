// Validation du moteur balistique.  Usage : node test/validate.mjs
//   A. références Strelok Pro fournies pour le profil CZ457 / RWS Rifle Match 40 gr
//   B. recoupement avec une implémentation indépendante (py_ballisticcalc, voir gen_xcheck.py)
//   C. tests de bon sens physique (signes, cohérence, site)
//   D. étape 3 : Coriolis, dérive gyroscopique, multi-BC (recoupement py_ballisticcalc + formules exactes + propriétés)
import { readFileSync } from 'node:fs';
import * as B from '../js/ballistics.js';

const IN = 0.0254;
let fails = 0, total = 0;
const check = (ok, label, detail = '') => {
  total++; if (!ok) fails++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${detail ? '  — ' + detail : ''}`);
};
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const f = (x, n = 1) => (x === null || x === undefined ? '  –  ' : x.toFixed(n));

// ------------------------------------------------------------------ A. Strelok
const cz457 = {
  drag: { model: 'G1', bc: 0.132 }, v0: 330, tRef: 15, tempSens: 0,
  sightHeight: 0.05, mass: 0.002592, diameter: 0.00559, length: 0.01219, twist: 12 * IN,
  click: { value: 0.1, unit: 'mrad' }, zero: { dist: 50, atm: { T: 15, P: 1000, RH: 78 } }
};
const atm = { T: 15, P: 1000, RH: 78 };
const zero = B.makeZero(cz457);
const cond = { atm, wind: { speed: 0, dir: 0 }, eps: 0 };

console.log('\nA. Références Strelok Pro (CZ457, G1 0.132, V0 330, zéro 50 m, 15 °C / 1000 hPa / 78 %)');
console.log('  dist |  v moteur  v Strelok |  MOA moteur  MOA Strelok |  clics');
const REF = [[50, 300.2, 0], [60, 295.5, 1.2], [70, 291.1, 2.6], [80, 286.8, 4.2], [90, 282.8, 5.9],
  [100, 279.0, 7.6], [110, 275.3, 9.5], [120, 271.7, 11.4]];
let maxDv = 0, maxDm = 0;
for (const [d, vRef, moaRef] of REF) {
  const s = B.shot(cz457, zero, cond, d);
  const moa = B.mradToMoa(s.elev);
  maxDv = Math.max(maxDv, Math.abs(s.v - vRef)); maxDm = Math.max(maxDm, Math.abs(moa - moaRef));
  console.log(`  ${String(d).padStart(4)} | ${f(s.v).padStart(9)} ${f(vRef).padStart(10)} | ${f(moa, 2).padStart(10)} ${f(moaRef).padStart(11)} | ${f(B.mradToClicks(s.elev, cz457.click), 2)}`);
}
check(maxDv <= 0.3, 'vitesses 50–120 m : écart max ≤ 0.3 m/s', `écart max ${maxDv.toFixed(2)} m/s`);
check(maxDm <= 0.07, 'hauteurs 50–120 m : écart max ≤ 0.07 MOA (arrondi Strelok = ±0.05)', `écart max ${maxDm.toFixed(3)} MOA`);
const s100 = B.shot(cz457, zero, cond, 100), s150 = B.shot(cz457, zero, cond, 150);
const cl100 = B.mradToClicks(s100.elev, cz457.click), cl150 = B.mradToClicks(s150.elev, cz457.click);
check(Math.round(cl100) === 22, '100 m = 22 clics', `${cl100.toFixed(2)} clics`);
check(Math.round(cl150) === 51, '150 m = 51 clics (Strelok)', `${cl150.toFixed(2)} clics (valeur limite : 50.5 s\'arrondit à 51)`);
const m = B.muzzle(cz457, atm);
check(Math.abs(m.energy - 141) < 0.6, 'énergie à la bouche ≈ 141 J', `${m.energy.toFixed(1)} J`);
check(Math.abs(s100.energy - 101) < 0.6, 'énergie à 100 m ≈ 101 J', `${s100.energy.toFixed(1)} J`);
check(Math.abs(s100.t - 0.333) < 0.002, 'temps de vol à 100 m ≈ 0.333 s', `${s100.t.toFixed(3)} s`);
check(Math.abs(B.stability(cz457, atm) - 2.23) < 0.01, 'facteur de stabilité (Miller) = 2.23', B.stability(cz457, atm).toFixed(3));
check(Math.abs(B.atmosphere(atm).c - 341.5) < 0.5, 'vitesse du son ≈ 341.5 m/s', `${B.atmosphere(atm).c.toFixed(2)} m/s (écart de formule, effet < 0.02 MOA)`);

// ------------------------------------------------------------------ B. recoupement
console.log('\nB. Recoupement avec py_ballisticcalc (implémentation indépendante)');
const cases = JSON.parse(readFileSync(new URL('./xcheck-data.json', import.meta.url)));
const byName = Object.fromEntries(cases.map(c => [c.name, c]));
const mk = (c) => ({
  drag: { model: c.drag, bc: c.bc }, v0: c.v0, tRef: c.T, tempSens: 0, sightHeight: c.h_cm / 100,
  mass: c.mass_g / 1000, diameter: c.d_mm / 1000, length: c.l_mm / 1000, twist: c.twist_in * IN,
  click: { value: 0.1, unit: 'mrad' }, zero: { dist: c.zero_m, atm: { T: c.T, P: c.P, RH: c.RH } }
});
// Convention d'angle de vent de la bibliothèque : direction VERS laquelle souffle le vent (0 = vers la cible,
// 90 = vers la droite). Ici : direction D'OÙ vient le vent (0 = de face, 90 = de la droite) → décalage de 180°.
for (const c of cases) {
  const p = mk(c), z = B.makeZero(p);
  const base = c.wind ? byName['308 G7 standard'] : null;
  const isSlope = c.look_deg !== 0;
  let dv = 0, dm = 0, dw = 0, dt = 0, dmRaw = 0, dwRaw = 0;
  for (const r of c.rows) {
    const w = c.wind ? { speed: c.wind[0], dir: (c.wind[1] + 180) % 360 } : { speed: 0, dir: 0 };
    const s = B.shot(p, z, { atm: { T: c.T, P: c.P, RH: c.RH }, wind: w, eps: c.look_deg * Math.PI / 180 }, r.D);
    const moa = B.mradToMoa(s.elev);
    dv = Math.max(dv, Math.abs(s.v - r.v) / r.v);
    dm = Math.max(dm, Math.abs(moa - r.moa) - 0.005 * Math.abs(r.moa));   // écart absolu moins 0.5 % de la valeur
    dmRaw = Math.max(dmRaw, Math.abs(moa - r.moa));
    dt = Math.max(dt, Math.abs(s.t - r.t));
    if (base) {                                    // effet pur du vent = vent − (même cas sans vent)
      const pure = r.wind_moa - base.rows.find(x => x.D === r.D).wind_moa;  // la biblio. inclut la dérive gyro (étape 3)
      dw = Math.max(dw, Math.abs(B.mradToMoa(s.wind) - pure) - 0.01 * Math.abs(pure));
      dwRaw = Math.max(dwRaw, Math.abs(B.mradToMoa(s.wind) - pure));
    }
  }
  // Tir incliné : la bibliothèque sous-estime la perte de vitesse en montée (voir contrôle d'intégration brute plus bas).
  const vTol = isSlope ? 0.005 : 0.004;
  check(dv < vTol && dm < 0.05 && dt < 0.004 && (!base || dw < 0.05), c.name,
    `écarts max : vitesse ${(dv * 100).toFixed(2)} %  hauteur ${dmRaw.toFixed(3)} MOA  temps ${(dt * 1000).toFixed(1)} ms` + (base ? `  vent ${dwRaw.toFixed(3)} MOA` : ''));
}
// Intégration brute indépendante (Python, Heun, pas de 2 µs), G7 0.218, 800 m/s, 15 °C, 1013.25 hPa, canon à 15°,
// vitesse à x = 300 m : 598.8 m/s (le moteur RK4 doit la retrouver à 0.3 m/s près).
{
  const c = byName['308 G7 standard'], p = mk(c);
  const st = B.fly(B.envFor(p, { T: 15, P: 1013.25, RH: 0 }, null), 15 * Math.PI / 180, 300);
  check(Math.abs(st.v - 598.8) < 0.3, 'tir incliné (canon à 15°) : RK4 = intégration brute indépendante', `${st.v.toFixed(2)} contre 598.8 m/s`);
}

// ------------------------------------------------------------------ C. physique
console.log('\nC. Bon sens physique');
const at = (D, o = {}) => B.shot(cz457, zero, { atm, wind: { speed: 0, dir: 0 }, eps: 0, ...o }, D);
check(Math.abs(at(50).elev) < 1e-3, 'correction nulle à la distance de zéro', `${at(50).elev.toExponential(1)} mrad`);
check(at(25).elev < 0, 'cible plus proche que le zéro → correction vers le bas', `${at(25).elev.toFixed(3)} mrad`);
const right = at(100, { wind: { speed: 5, dir: 90 } }), left = at(100, { wind: { speed: 5, dir: 270 } });
check(right.wind > 0 && left.wind < 0 && Math.abs(right.wind + left.wind) < 1e-6,
  'vent de droite → correction à droite (+), vent de gauche → gauche (−), symétriques', `${right.wind.toFixed(3)} / ${left.wind.toFixed(3)} mrad`);
check(Math.abs(at(100, { wind: { speed: 5, dir: 0 } }).wind) < 1e-9, 'vent de face → pas de dérive latérale');
check(at(100, { wind: { speed: 5, dir: 0 } }).elev > at(100).elev && at(100, { wind: { speed: 5, dir: 180 } }).elev < at(100).elev,
  'vent de face → plus haut, vent arrière → plus bas');
const cold = at(100, { atm: { T: -5, P: 1000, RH: 78 } }), hot = at(100, { atm: { T: 35, P: 1000, RH: 78 } });
check(cold.elev > at(100).elev && hot.elev < at(100).elev, 'air froid (plus dense) → plus haut ; air chaud → plus bas');
const ps = { ...cz457, tempSens: 1.0 };
const zs = B.makeZero(ps);
const sCold = B.shot(ps, zs, { atm: { T: 0, P: 1000, RH: 78 }, wind: { speed: 0, dir: 0 }, eps: 0 }, 100);
const s0 = B.shot(cz457, zero, { atm: { T: 0, P: 1000, RH: 78 }, wind: { speed: 0, dir: 0 }, eps: 0 }, 100);
check(sCold.v < s0.v && Math.abs(B.v0At(ps, 0) - 315) < 1e-9, 'sensibilité de la poudre : 1 m/s/°C à 0 °C → V0 = 315 m/s, balle plus lente');
// angle de site : règle du cosinus (distance horizontale équivalente), tolérance 3 %
const e10 = 10 * Math.PI / 180, inc = at(100, { eps: e10 }), flat = at(100 * Math.cos(e10));
check(Math.abs(inc.elev / flat.elev - 1) < 0.03, 'site +10° ≈ règle du cosinus (±3 %)', `${inc.elev.toFixed(3)} vs ${flat.elev.toFixed(3)} mrad`);
check(Math.abs(at(100, { eps: -e10 }).elev - inc.elev) < 0.01 * Math.abs(inc.elev), 'site −10° ≈ site +10° (symétrie)');


// ------------------------------------------------------------------ D. étape 3
console.log('\nD. Étape 3 : Coriolis, dérive gyroscopique, multi-BC');
const C0 = 340.294;                     // vitesse du son standard de la bibliothèque (15 °C), pour convertir ses seuils en Mach
const cases3 = JSON.parse(readFileSync(new URL('./xcheck-step3.json', import.meta.url)));
const mk3 = (c) => ({
  ...mk(c), twist: Math.abs(c.twist_in) * IN, spin: c.twist_in < 0 ? -1 : 1,
  drag: c.curve ? { curve: c.curve } : c.bands ? { model: c.drag, bands: c.bands.map(([bc, m]) => ({ bc, v: m * C0 })) } : { model: c.drag, bc: c.bc }
});
for (const c of cases3) {
  const p = mk3(c), z = B.makeZero(p);
  let dv = 0, dm = 0, dmRaw = 0, dw = 0, dwRaw = 0, dt = 0;
  for (const r of c.rows) {
    const cond = { atm: { T: c.T, P: c.P, RH: c.RH }, eps: 0, wind: c.wind ? { speed: c.wind[0], dir: (c.wind[1] + 180) % 360 } : { speed: 0, dir: 0 },
      coriolis: c.lat !== null ? { lat: c.lat, az: c.az } : undefined };
    const s = B.shot(p, z, cond, r.D), moa = B.mradToMoa(s.elev), wmoa = B.mradToMoa(s.wind);
    dv = Math.max(dv, Math.abs(s.v - r.v) / r.v); dt = Math.max(dt, Math.abs(s.t - r.t));
    dm = Math.max(dm, Math.abs(moa - r.moa) - 0.005 * Math.abs(r.moa)); dmRaw = Math.max(dmRaw, Math.abs(moa - r.moa));
    dw = Math.max(dw, Math.abs(wmoa - r.wind_moa) - 0.01 * Math.abs(r.wind_moa)); dwRaw = Math.max(dwRaw, Math.abs(wmoa - r.wind_moa));
  }
  const detail = `écarts max : vitesse ${(dv * 100).toFixed(2)} %  hauteur ${dmRaw.toFixed(3)} MOA  dérive ${dwRaw.toFixed(3)} MOA  temps ${(dt * 1000).toFixed(1)} ms`;
  if (c.native) check(dv < 0.003 && dmRaw < 0.25 && dwRaw < 0.02 && dt < 0.004, c.name + ' [corroboration]', detail + ' — la bibliothèque lisse l\'échelon sur un pas de table (≈ 17 m/s)');
  else check(dv < 0.004 && dm < 0.05 && dw < 0.02 && dt < 0.004, c.name, detail);
}
// Dérive gyroscopique : les cas sans vent de la partie B (la bibliothèque l'y inclut) avec la rayure à droite activée.
{
  let worst = 0, n = 0;
  for (const c of cases.filter((x) => !x.wind && !x.look_deg)) {
    const p = { ...mk(c), spin: 1 }, z = B.makeZero(p);
    for (const r of c.rows) {
      const s = B.shot(p, z, { atm: { T: c.T, P: c.P, RH: c.RH }, wind: { speed: 0, dir: 0 }, eps: 0 }, r.D);
      worst = Math.max(worst, Math.abs(B.mradToMoa(s.wind) - r.wind_moa) - 0.01 * Math.abs(r.wind_moa)); n++;
    }
  }
  check(worst < 0.01, `dérive gyroscopique (Litz) : ${n} points .22 LR, .308, 6.5, froid/altitude, recoupés`, `écart max ${worst.toFixed(4)} MOA au-delà de 1 %`);
}

// Coriolis : formules exactes. Sans traînée (BC 10^6) la balle garde sa vitesse : dérive = ω·sin(lat)·D·T, Eötvös = ω·cos(lat)·sin(cap)·D·T.
{
  const base = mk(byName['308 G7 standard']), dry = { ...base, drag: { model: 'G7', bc: 1e6 } };
  const zd = B.makeZero(dry), T15 = { T: 15, P: 1013.25, RH: 0 }, Dm = 1000;
  const sh = (p, z, co) => B.shot(p, z, { atm: T15, wind: { speed: 0, dir: 0 }, eps: 0, coriolis: co }, Dm);
  const o0 = sh(dry, zd), n45 = sh(dry, zd, { lat: 45, az: 0 }), e45 = sh(dry, zd, { lat: 45, az: 90 });
  const Tf = o0.t, zExp = B.OMEGA * Math.sin(45 * Math.PI / 180) * Dm * Tf * 100;          // cm
  const dzCm = -(n45.windCm - o0.windCm), dyCm = -(e45.elevCm - o0.elevCm);
  check(Math.abs(dzCm / zExp - 1) < 0.015, 'sans traînée, 45° N, tir au nord à 1000 m : déviation = ω·sin(lat)·D·T (±1.5 %)', `${dzCm.toFixed(2)} cm contre ${zExp.toFixed(2)} cm, T = ${Tf.toFixed(3)} s`);
  const yExp = B.OMEGA * Math.cos(45 * Math.PI / 180) * Dm * Tf * 100;
  check(Math.abs(dyCm / yExp - 1) < 0.015, 'sans traînée, 45° N, tir à l\'est à 1000 m : Eötvös = ω·cos(lat)·D·T (±1.5 %), balle plus haute', `${dyCm.toFixed(2)} cm contre ${yExp.toFixed(2)} cm`);
}
{
  const p = { ...mk(byName['308 G7 standard']), spin: 0 }, z = B.makeZero(p), A = { T: 15, P: 1013.25, RH: 0 };
  const at = (co, D = 1000) => B.shot(p, z, { atm: A, wind: { speed: 0, dir: 0 }, eps: 0, coriolis: co }, D);
  const o = at(undefined);
  const dz = (co) => at(co).wind - o.wind, dy = (co) => at(co).elev - o.elev;
  // pas d'antisymétrie parfaite : le terme −2·Ωx·vy (vitesse verticale) a le même signe dans les deux hémisphères (≈ 1 %, la bibliothèque aussi)
  check(dz({ lat: 45, az: 0 }) < 0 && dz({ lat: -45, az: 0 }) > 0 && Math.abs(dz({ lat: 45, az: 0 }) + dz({ lat: -45, az: 0 })) < 0.03 * Math.abs(dz({ lat: 45, az: 0 })),
    'hémisphère nord : la balle dévie à droite (correction à gauche, −) ; hémisphère sud : l\'inverse, à 3 % près', `${dz({ lat: 45, az: 0 }).toFixed(4)} / ${dz({ lat: -45, az: 0 }).toFixed(4)} mrad`);
  check(Math.abs(dz({ lat: 0, az: 90 })) < 1e-6 && Math.abs(dz({ lat: 0, az: 0 })) < 0.003, 'à l\'équateur : aucune déviation horizontale en tirant vers l\'est ; négligeable vers le nord', `${dz({ lat: 0, az: 90 }).toExponential(1)} / ${dz({ lat: 0, az: 0 }).toExponential(1)} mrad`);
  check(Math.abs(dz({ lat: 45, az: 0 }) / dz({ lat: 45, az: 90 }) - 1) < 0.02 && Math.abs(dz({ lat: 45, az: 0 }) / dz({ lat: 45, az: 225 }) - 1) < 0.02, 'la déviation horizontale ne dépend pas du cap (±2 %)');
  check(Math.abs(dz({ lat: 30, az: 0 }) / dz({ lat: 60, az: 0 }) - Math.sin(Math.PI / 6) / Math.sin(Math.PI / 3)) < 0.01, 'la déviation horizontale est proportionnelle à sin(latitude)', (dz({ lat: 30, az: 0 }) / dz({ lat: 60, az: 0 })).toFixed(3));
  const east = dy({ lat: 45, az: 90 }), west = dy({ lat: 45, az: 270 });
  check(east < 0 && west > 0 && Math.abs(east + west) < 0.02 * Math.abs(east), 'Eötvös : tir vers l\'est → balle plus haute (correction −), vers l\'ouest → plus basse (+), symétriques', `${east.toFixed(4)} / ${west.toFixed(4)} mrad`);
  check(Math.abs(dy({ lat: 45, az: 0 })) < 0.02 * Math.abs(east) && Math.abs(dy({ lat: 45, az: 180 })) < 0.02 * Math.abs(east), 'tir vers le nord ou le sud : pas d\'effet vertical', `${dy({ lat: 45, az: 0 }).toExponential(1)} mrad`);
  check(Math.abs(dy({ lat: 90, az: 90 })) < 1e-3 * Math.abs(east) && Math.abs(dy({ lat: 0, az: 90 })) > Math.abs(east), 'Eötvös nul au pôle, maximal à l\'équateur');
  const om = B.coriolisOmega(45, 0), om2 = B.coriolisOmega(0, 90);
  check(near(om[0], B.OMEGA * Math.SQRT1_2, 1e-12) && near(om[1], B.OMEGA * Math.SQRT1_2, 1e-12) && Math.abs(om[2]) < 1e-18 && near(om2[2], -B.OMEGA, 1e-12) && Math.abs(om2[0]) < 1e-12 && Math.abs(om2[1]) < 1e-18,
    'vecteur rotation : (devant, haut, droite) = ω·(cos lat·cos cap, sin lat, −cos lat·sin cap)');
  const same = (a, b) => a.elev === b.elev && a.wind === b.wind && a.v === b.v;
  check(same(at({ lat: NaN, az: 0 }), o) && same(at({ lat: 45, az: undefined }), o) && same(at(null), o), 'latitude ou cap invalides : Coriolis ignoré, jamais de NaN');
  check(Math.abs(B.shot(p, z, { atm: A, wind: { speed: 0, dir: 0 }, eps: 0, coriolis: { lat: 45, az: 90 } }, 100).elev) < 0.01, 'le zéro ignore Coriolis : à 100 m (zéro), l\'effet est < 0.01 mrad');
}
// Dérive gyroscopique : signes, symétrie, indépendance du zéro
{
  const p0 = { ...mk(byName['308 G7 standard']), spin: 0 }, z0 = B.makeZero(p0), A = { T: 15, P: 1013.25, RH: 0 };
  const cnd = { atm: A, wind: { speed: 0, dir: 0 }, eps: 0 };
  const off = B.shot(p0, z0, cnd, 800), rh = B.shot({ ...p0, spin: 1 }, z0, cnd, 800), lh = B.shot({ ...p0, spin: -1 }, z0, cnd, 800);
  check(off.wind === 0 && off.spin === 0, 'dérive gyroscopique désactivée : aucune dérive sans vent', `${off.wind} mrad`);
  check(rh.wind < 0 && lh.wind > 0 && near(rh.wind, -lh.wind, 1e-12), 'rayures à droite : la balle dérive à droite (correction à gauche, −) ; à gauche : l\'inverse', `${rh.wind.toFixed(4)} / ${lh.wind.toFixed(4)} mrad`);
  check(near(rh.wind, rh.spin, 1e-12) && rh.elev === off.elev && rh.v === off.v, 'sans vent, « spin » = toute la dérive ; la hauteur et la vitesse ne changent pas');
  const w = { ...cnd, wind: { speed: 5, dir: 90 } };
  const a = B.shot({ ...p0, spin: 1 }, z0, w, 800), b = B.shot(p0, z0, w, 800);
  check(Math.abs((a.wind - b.wind) / rh.spin - 1) < 1e-3, 'avec du vent : la dérive gyroscopique s\'ajoute à celle du vent (à 0.1 % près : le vent change un peu le temps de vol)', `${(a.wind - b.wind).toFixed(5)} contre ${rh.spin.toFixed(5)} mrad`);
  const r5 = B.shot({ ...p0, spin: 1 }, z0, cnd, 500), r10 = B.shot({ ...p0, spin: 1 }, z0, cnd, 1000);
  check(near(r10.windCm / r5.windCm, Math.pow(r10.t / r5.t, 1.83), 1e-3), 'la dérive croît comme t^1.83 (Litz)', `${(r10.windCm / r5.windCm).toFixed(3)} contre ${Math.pow(r10.t / r5.t, 1.83).toFixed(3)}`);
  check(B.makeZero({ ...p0, spin: 1 }).theta === z0.theta, 'le zéro ne dépend pas de la dérive gyroscopique');
}

// Multi-BC
{
  const p = mk(byName['308 G7 standard']), A = { T: 15, P: 1013.25, RH: 0 }, cnd = { atm: A, wind: { speed: 0, dir: 0 }, eps: 0 };
  const one = (bc) => ({ ...p, drag: { model: 'G7', bc } }), multi = (bands) => ({ ...p, drag: { model: 'G7', bands } });
  const run = (pp, D) => B.shot(pp, B.makeZero(pp), cnd, D);
  const kd = B.makeDrag({ model: 'G1', bands: [{ v: 0, bc: 0.2 }, { v: 600, bc: 0.3 }, { v: 400, bc: 0.25 }] });
  check(kd(1, 600) === kd(1, 700) && kd(1, 599.9) === kd(1, 400) && kd(1, 399.9) === kd(1, 100) && kd(1, 700) < kd(1, 500) && kd(1, 500) < kd(1, 300),
    'palier : le BC d\'un seuil vaut pour v ≥ seuil (inclus) jusqu\'au seuil suivant ; sous le plus bas, le plus bas continue', 'seuils 600 / 400 / 0 m/s');
  const kd1 = B.makeDrag({ model: 'G7', bands: [{ v: 300, bc: 0.22 }] }), kdS = B.makeDrag({ model: 'G7', bc: 0.22 });
  check(kd1(1.5, 100) === kdS(1.5, 100) && kd1(1.5, 900) === kdS(1.5, 900), 'un seul palier = BC unique');
  const s1 = run(one(0.23), 100), sm = run(multi([{ v: 600, bc: 0.23 }, { v: 1, bc: 0.20 }]), 100);
  check(sm.elev === s1.elev && sm.v === s1.v && sm.t === s1.t, 'tant que la vitesse reste ≥ au seuil, le palier bas n\'a aucun effet (100 m : identique au BC unique, à l\'octet près)', `v = ${s1.v.toFixed(1)} m/s > 600`);
  const hi = run(one(0.23), 1000), lo = run(one(0.20), 1000), mid = run(multi([{ v: 600, bc: 0.23 }, { v: 1, bc: 0.20 }]), 1000);
  check(hi.elev < mid.elev && mid.elev < lo.elev && hi.v > mid.v && mid.v > lo.v, '1000 m : le multi-BC est entre les deux BC uniques (haut plus fort, vitesse plus faible)', `${hi.elev.toFixed(2)} < ${mid.elev.toFixed(2)} < ${lo.elev.toFixed(2)} mrad`);
  const shuffled = run(multi([{ v: 1, bc: 0.20 }, { v: 600, bc: 0.23 }]), 1000);
  check(shuffled.elev === mid.elev, 'l\'ordre des paliers n\'a pas d\'importance');
  const zA = B.makeZero(multi([{ v: 600, bc: 0.23 }, { v: 1, bc: 0.20 }]));
  const z1 = B.makeZero(one(0.23)), zl = B.makeZero(one(0.20));
  const pz = (pp) => ({ ...pp, zero: { ...pp.zero, dist: 900 } });
  const zFar = B.makeZero(pz(multi([{ v: 600, bc: 0.23 }, { v: 1, bc: 0.20 }]))), zFar1 = B.makeZero(pz(one(0.23))), zFarL = B.makeZero(pz(one(0.20)));
  check(zA.theta === z1.theta && zFar.theta > zFar1.theta && zFar.theta < zFarL.theta, 'le zéro utilise aussi les paliers (zéro à 900 m entre les deux BC uniques ; à 100 m identique)');
}


// Courbe de traînée personnalisée : identités exactes (indépendantes de toute bibliothèque)
console.log('\nE. Courbe de traînée personnalisée : identités exactes');
{
  const { G7 } = await import('../js/drag-tables.js');
  const p = mk(byName['308 G7 standard']), A = { T: 15, P: 1013.25, RH: 0 }, cnd = { atm: A, wind: { speed: 0, dir: 0 }, eps: 0 };
  const sd = B.sectionalDensity(p.mass, p.diameter), bc = 0.218;
  const withCurve = (curve) => ({ ...p, drag: { curve } }), run = (pp, D) => B.shot(pp, B.makeZero(pp), cnd, D);
  const asCd = G7.map(([m, cd]) => [m, cd * sd / bc]);                       // Cd réel d'une balle de BC 0.218 vs G7
  const same = (a, b) => ['elev', 'wind', 'v', 't'].every((k) => Math.abs(a[k] - b[k]) <= 1e-9 * Math.max(1, Math.abs(b[k])));
  check([100, 500, 1000].every((D) => same(run(withCurve(asCd), D), run(p, D))), 'table G7 convertie en Cd réel (× m/d² / BC) = le même résultat que « G7 + BC 0.218 » (100, 500, 1000 m)', `sd = ${sd.toFixed(4)} lb/in²`);
  const half = asCd.map(([m, cd]) => [m, cd / 2]);
  check(same(run(withCurve(half), 800), run({ ...p, drag: { model: 'G7', bc: 2 * bc } }, 800)), 'Cd divisé par 2 = BC multiplié par 2');
  const junk = { curve: asCd, model: 'G1', bc: 0.05, bands: [{ v: 600, bc: 0.9 }, { v: 1, bc: 0.1 }] };
  check(same(run({ ...p, drag: junk }, 1000), run(withCurve(asCd), 1000)), 'la courbe prime sur le modèle, le BC et les paliers');
  const clip = asCd.filter(([m]) => m >= 0.6 && m <= 2.2), ext = [[0, clip[0][1]], ...clip, [5, clip.at(-1)[1]]];
  check(same(run(withCurve(clip), 1000), run(withCurve(ext), 1000)) && run(withCurve(clip), 1000).ok, 'hors de la table, le Cd de l\'extrémité est repris (table 0.6–2.2 = table prolongée à plat de 0 à 5)', `${clip.length} points`);
  const up = run(withCurve(asCd.map(([m, cd]) => [m, cd * 1.1])), 1000), mid = run(withCurve(asCd), 1000);
  check(up.elev > mid.elev && up.v < mid.v, 'Cd +10 % → plus de chute et moins de vitesse à 1000 m', `${mid.elev.toFixed(2)} → ${up.elev.toFixed(2)} mrad`);
  const far = (curve) => B.makeZero({ ...withCurve(curve), zero: { ...p.zero, dist: 900 } }).theta;
  check(far(asCd.map(([m, cd]) => [m, cd * 1.1])) > far(asCd), 'le zéro utilise aussi la courbe (zéro à 900 m : Cd +10 % → il faut relever davantage le canon)');
}

console.log(`\n${total - fails}/${total} contrôles réussis${fails ? ' — ' + fails + ' ÉCHEC(S)' : ''}`);
process.exit(fails ? 1 : 0);
