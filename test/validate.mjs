// Validation du moteur balistique.  Usage : node test/validate.mjs
//   A. références Strelok Pro fournies pour le profil CZ457 / RWS Rifle Match 40 gr
//   B. recoupement avec une implémentation indépendante (py_ballisticcalc, voir gen_xcheck.py)
//   C. tests de bon sens physique (signes, cohérence, site)
import { readFileSync } from 'node:fs';
import * as B from '../js/ballistics.js';

const IN = 0.0254;
let fails = 0, total = 0;
const check = (ok, label, detail = '') => {
  total++; if (!ok) fails++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${detail ? '  — ' + detail : ''}`);
};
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

console.log(`\n${total - fails}/${total} contrôles réussis${fails ? ' — ' + fails + ' ÉCHEC(S)' : ''}`);
process.exit(fails ? 1 : 0);
