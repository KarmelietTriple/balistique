// Photos des relevés du Terrain : IndexedDB (trop volumineuses pour localStorage, qui plafonne vers 5 Mo). Navigateur uniquement.
// Une photo = un Blob JPEG réduit (1600 px au plus), rangé sous l'identifiant de son relevé. Rien n'en sort de l'appareil.
const DB = 'balistique-photos', STORE = 'photos';

function open() {
  return new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('IndexedDB indisponible.'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error('Stockage des photos indisponible.'));
    r.onblocked = () => rej(new Error('Stockage des photos bloqué.'));
  });
}
async function run(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    let out;
    try { out = fn(t.objectStore(STORE)); } catch (e) { db.close(); return rej(e); }
    t.oncomplete = () => { db.close(); res(out && 'result' in out ? out.result : undefined); };
    t.onerror = t.onabort = () => { db.close(); rej(t.error || new Error('Écriture refusée (stockage plein ?).')); };
  });
}
export const put = (id, blob) => run('readwrite', (s) => s.put(blob, id));
export const get = (id) => run('readonly', (s) => s.get(id));
export const del = (id) => run('readwrite', (s) => s.delete(id));
export const keys = () => run('readonly', (s) => s.getAllKeys());
// Supprime les photos dont le relevé n'existe plus (relevé effacé, sauvegarde restaurée…). Renvoie les identifiants restants.
export async function purge(keep) {
  const have = await keys(), stale = have.filter((k) => !keep.has(k));
  await Promise.all(stale.map((k) => del(k)));
  return have.filter((k) => keep.has(k));
}

// Image (vidéo, bitmap, canvas) → JPEG de 1600 px au plus sur le grand côté. Renvoie { blob, w, h }.
export async function shrink(src, sw, sh, max = 1600, quality = 0.85) {
  const k = Math.min(1, max / Math.max(sw, sh)), w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(src, 0, 0, w, h);
  const blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('Image non enregistrée'))), 'image/jpeg', quality));
  return { blob, w, h };
}
