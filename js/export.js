// Export : CSV, image PNG, sauvegarde JSON, et livraison du fichier (partage Android ou téléchargement).
// csv() et slug() sont purs ; png() et deliver() demandent un navigateur.
// L'étape 4 (croquis du terrain) réutilise deliver() pour exporter ses images.

// ---------------------------------------------------------------- utilitaires
export const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'export';
export const stamp = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

// ---------------------------------------------------------------- CSV
// Ouvrable tel quel dans Excel ou Sheets en français : séparateur « ; », virgule décimale, BOM UTF-8.
// rows : [{ dist, name?, ok, v, energy, t, mach, e:{clicks,mrad,moa,cm}, w:{…} }] ; meta : lignes d'en-tête (conditions).
const CSV_COLS = [
  ['Distance (m)', (r) => String(r.dist).replace('.', ',')], ['Cible', (r) => r.name || ''],
  ['Vitesse (m/s)', (r) => r.v, 1], ['Énergie (J)', (r) => r.energy, 0], ['Temps de vol (s)', (r) => r.t, 3], ['Mach', (r) => r.mach, 2],
  ['Haut (clics)', (r) => r.e.clicks, 1], ['Haut (mrad)', (r) => r.e.mrad, 2], ['Haut (MOA)', (r) => r.e.moa, 1], ['Haut (cm)', (r) => r.e.cm, 1],
  ['Dérive (clics)', (r) => r.w.clicks, 1], ['Dérive (mrad)', (r) => r.w.mrad, 2], ['Dérive (MOA)', (r) => r.w.moa, 1], ['Dérive (cm)', (r) => r.w.cm, 1]
];
const cell = (v, d) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(d ?? 1).replace('.', ',').replace(/^-0(,0*)?$/, '0$1') : '';
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;          // pas de formule interprétée par le tableur
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function csv(meta, rows) {
  const head = CSV_COLS.map((c) => c[0]).join(';');
  const body = rows.map((r) => CSV_COLS.map(([, get, d], i) => (r.ok || i < 2 ? cell(get(r), d) : '')).join(';'));   // calcul impossible : distance et nom seulement
  return '﻿' + [...meta.map((m) => cell(m)), '', head, ...body].join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- image PNG du tableau
// Toujours sur fond blanc, texte noir : lisible une fois imprimée ou collée sur la crosse.
// card = { title, lines:[…], cols:[{h, unit, align?, color?}], rows:[{dist, name?, cells:[…]}], foot:[…] }
export async function png(card) {
  const W = 1080, PAD = 48, RH = 64, HEAD = 84;
  await Promise.all(['600 30px "IBM Plex Sans"', '400 22px "IBM Plex Sans"', '500 30px "IBM Plex Mono"', '600 30px "IBM Plex Mono"'].map((f) => document.fonts.load(f).catch(() => {})));
  const SANS = '"IBM Plex Sans", system-ui, sans-serif', MONO = '"IBM Plex Mono", ui-monospace, monospace';
  const lineH = 34, top = PAD + 56 + card.lines.length * lineH + 18;
  const H = top + HEAD + card.rows.length * RH + 24 + card.foot.length * 30 + PAD;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'; g.textBaseline = 'alphabetic';
  g.font = `600 44px ${SANS}`; g.fillText(card.title, PAD, PAD + 40);
  g.font = `400 24px ${SANS}`; g.fillStyle = '#222';
  card.lines.forEach((l, i) => g.fillText(l, PAD, PAD + 56 + (i + 1) * lineH - 6));

  const x0 = PAD, innerW = W - 2 * PAD, dW = 210, cW = (innerW - dW) / card.cols.length;
  const xr = (i) => x0 + dW + (i + 1) * cW - 14;                 // bord droit de la colonne i
  g.fillStyle = '#000'; g.fillRect(x0, top, innerW, 3);
  g.font = `600 20px ${SANS}`; g.fillStyle = '#333'; g.textAlign = 'left';
  g.fillText('DIST.', x0 + 12, top + 34); g.font = `400 20px ${SANS}`; g.fillText('m', x0 + 12, top + 60);
  card.cols.forEach((c, i) => {
    g.textAlign = 'right'; g.font = `600 20px ${SANS}`; g.fillText(c.h, xr(i), top + 34);
    g.font = `400 20px ${SANS}`; g.fillText(c.unit || '', xr(i), top + 60);
  });
  g.fillStyle = '#000'; g.fillRect(x0, top + HEAD - 2, innerW, 2);
  card.rows.forEach((r, k) => {
    const y = top + HEAD + k * RH;
    if (r.name) { g.fillStyle = '#EDEDED'; g.fillRect(x0, y, innerW, RH); }
    g.fillStyle = '#BDBDBD'; g.fillRect(x0, y + RH - 1, innerW, 1);
    g.fillStyle = '#000'; g.textAlign = 'left';
    g.font = `600 34px ${MONO}`; g.fillText(String(r.dist), x0 + 12, y + (r.name ? 36 : 43));
    if (r.name) { g.font = `400 20px ${SANS}`; g.fillStyle = '#333'; g.fillText(r.name.slice(0, 16), x0 + 12, y + 57); g.fillStyle = '#000'; }
    g.textAlign = 'right'; g.font = `500 32px ${MONO}`;
    r.cells.forEach((v, i) => { g.font = `${card.cols[i].bold ? 600 : 500} 32px ${MONO}`; g.fillText(v, xr(i), y + 43); });
  });
  g.textAlign = 'left'; g.font = `400 20px ${SANS}`; g.fillStyle = '#333';
  card.foot.forEach((l, i) => g.fillText(l, PAD, top + HEAD + card.rows.length * RH + 40 + i * 30));
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('Image non générée'))), 'image/png'));
}

// ---------------------------------------------------------------- livraison
export const canShareFiles = () => {
  try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [new File([''], 'a.txt', { type: 'text/plain' })] })); } catch { return false; }
};

// how = 'share' (feuille de partage Android : Drive, messagerie, Fichiers…) ou 'download'.
// Renvoie 'partagé' | 'téléchargé' | 'annulé'.
export async function deliver(blob, filename, how = 'download') {
  if (how === 'share') {
    const file = new File([blob], filename, { type: (blob.type || '').split(';')[0] });   // « text/csv », sans « ;charset=… »
    let can = false; try { can = !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); } catch { /* non pris en charge */ }
    if (can) {
      try { await navigator.share({ files: [file], title: filename }); return 'partagé'; }
      catch (e) { if (e && e.name === 'AbortError') return 'annulé'; /* sinon : repli sur le téléchargement */ }
    }
  }
  const a = document.createElement('a'), href = URL.createObjectURL(blob);
  a.href = href; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
  return 'téléchargé';
}
