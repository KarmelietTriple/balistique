// État de l'application, profils et sauvegarde locale (localStorage). Aucune dépendance.
export const KEY = 'ballistique.v1';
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
    zeroDist: 50, zeroT: 15, zeroP: 1000, zeroRH: 78
  };
}

export function defaults() {
  const p = czProfile();
  const spot = { id: uid(), name: 'Emplacement 1', targets: [
    { id: uid(), name: 'Gong 1', dist: 100 }, { id: uid(), name: 'Gong 2', dist: 150 }] };
  const folder = { id: uid(), name: 'Dossier 1', spots: [spot] };
  return {
    v: 1, profiles: [p], activeId: p.id,
    weather: { T: 15, P: 1000, RH: 78, at: Date.now() },
    wind: { speed: 0, dir: 0 }, site: 0, dist: 100, unit: 'clicks',
    presets: [50, 75, 100, 125, 150],
    folders: [folder], folderId: folder.id, spotId: spot.id,
    table: { from: 50, to: 120, step: 10, cols: ['v', 'up', 'side'] },
    theme: 'dark', wake: true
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

// Profil « terrain » → profil du moteur (unités SI).
export function toEngine(p) {
  const IN = 0.0254;
  return {
    drag: { model: p.bcModel, bc: p.bc }, v0: p.v0, tRef: p.vTemp, tempSens: p.tempSens,
    sightHeight: p.sightCm / 100, mass: p.massG / 1000, diameter: p.diaMm / 1000, length: p.lenMm / 1000,
    twist: p.twistIn * IN, click: { value: p.clickVal, unit: p.clickUnit },
    zero: { dist: p.zeroDist, atm: { T: p.zeroT, P: p.zeroP, RH: p.zeroRH } }
  };
}
