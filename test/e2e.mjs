// Test de bout en bout dans un vrai navigateur (Chromium via Playwright), avec géolocalisation et API météo simulées.
//   node test/e2e.mjs              (SHOTS=dossier pour enregistrer des captures d'écran)
// Playwright n'est pas une dépendance du projet : sans lui, ce test est ignoré. Le matériel réel (GPS, boussole,
// caméra, feuille de partage d'Android) ne se teste que sur le téléphone ; ici la feuille de partage est simulée.
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
catch { console.log('Playwright absent : test de bout en bout ignoré.'); process.exit(0); }

const ROOT = fileURLToPath(new URL('..', import.meta.url)), SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = createServer((req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let f = join(ROOT, p); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!f.startsWith(ROOT) || !existsSync(f)) { res.writeHead(404).end('404'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

let fails = 0, total = 0;
const check = (ok, label, detail = '') => { total++; if (!ok) fails++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${detail ? '  — ' + detail : ''}`); };
const REPLY = { latitude: 48.86, longitude: 2.35, elevation: 38, current: { time: '2026-12-11T17:30', interval: 900, temperature_2m: 7.24, relative_humidity_2m: 81, surface_pressure: 1008.46, wind_speed_10m: 3.26, wind_direction_10m: 250 } };

// caméra factice (motif de test) et autorisation automatique : l'étape 4 se teste sans matériel ; capteurs et GPS sont simulés par les tests
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const problems = [];
async function open({ geo = true, offline = false, sw = false, share = false, mock = 'ok' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, acceptDownloads: true, serviceWorkers: sw ? 'allow' : 'block',
    permissions: ['camera', ...(geo ? ['geolocation'] : [])],
    ...(geo ? { geolocation: { latitude: 48.856613, longitude: 2.352222, accuracy: 25 } } : {})
  });
  const page = await ctx.newPage();
  const net = { weather: [], other: [] };
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) problems.push('console: ' + m.text()); });
  page.on('request', (r) => { const u = new URL(r.url()); if (u.hostname === 'api.open-meteo.com') net.weather.push(r.url()); else if (!/^(127\.0\.0\.1|localhost)$/.test(u.hostname) && u.protocol.startsWith('http')) net.other.push(r.url()); });
  await ctx.route('https://api.open-meteo.com/**', (r) => {
    if (mock === 'fail') return r.abort('failed');
    if (mock === '503') return r.fulfill({ status: 503, body: 'x', headers: { 'access-control-allow-origin': '*' } });
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(REPLY) });
  });
  if (share) await page.addInitScript(() => {
    window.__shared = [];
    navigator.canShare = (d) => !!(d && d.files && d.files.length);
    navigator.share = async (d) => { window.__shared.push({ name: d.files[0].name, type: d.files[0].type, size: d.files[0].size }); };
  });
  await page.goto(BASE);
  await page.waitForSelector('nav');
  return { ctx, page, net };
}
const tab = (page, t) => page.click(`nav [data-v=${t}]`);
const state = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ballistique.v1')));
const patchState = async (page, fn) => {
  await page.evaluate(async (src) => {
    const { defaults } = await import('./js/store.js');
    const s = JSON.parse(localStorage.getItem('ballistique.v1') || 'null') || defaults();
    new Function('s', src)(s); localStorage.setItem('ballistique.v1', JSON.stringify(s));
  }, fn.toString().replace(/^[^{]*\{|\}$/g, ''));
  await page.reload(); await page.waitForSelector('nav');
};
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png') }); };
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && [...document.querySelectorAll('.screen, dialog[open]')].every((e) => e.scrollWidth <= e.clientWidth + 1));
const text = (page, sel) => page.locator(sel).first().innerText();

// ------------------------------------------------------------------ 1. démarrage
console.log('\n1. Démarrage');
{
  const { ctx, page, net } = await open();
  check((await page.locator('nav button').count()) === 6 && (await page.locator('nav button').allInnerTexts()).join() === 'Tir,Cibles,Terrain,Tableau,Météo,Plus', '6 onglets : Tir, Cibles, Terrain, Tableau, Météo, Plus');
  check((await text(page, '.card.link')).includes('Saisie manuelle'), 'météo par défaut : saisie manuelle');
  check(net.weather.length === 0 && net.other.length === 0, 'aucune requête réseau au démarrage');
  await shot(page, '01-tir');
  check(await noOverflow(page), 'pas de débordement horizontal (Tir)');
  await ctx.close();
}

// ------------------------------------------------------------------ 2. météo par position
console.log('\n2. Météo par position');
{
  const { ctx, page, net } = await open();
  const before = await text(page, '.big .alt');
  await tab(page, 'meteo');
  const manualView = await text(page, '.screen');
  check(/Ma position/.test(manualView) && /Open-Meteo/.test(manualView) && /arrondies/.test(manualView), 'la source « Ma position » est disponible et dit ce qu\'elle envoie');
  check(await page.locator('[data-act=src][data-v=gps]').isEnabled(), 'plus de badge « ÉTAPE 2 », option activée');
  await shot(page, '02-meteo-manuel');
  await page.click('[data-act=src][data-v=gps]');
  await page.waitForSelector('text=Relevé du modèle');
  check(net.weather.length === 1 && /latitude=48\.86&longitude=2\.35/.test(net.weather[0]) && !/48\.8566|2\.3522/.test(net.weather[0]), 'une seule requête, coordonnées arrondies', net.weather[0]?.replace(/^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/, ''));
  const s = await state(page);
  check(s.weather.src === 'gps' && s.weather.T === 7.2 && s.weather.P === 1008.5 && s.weather.RH === 81, 'conditions du modèle enregistrées', JSON.stringify({ T: s.weather.T, P: s.weather.P, RH: s.weather.RH }));
  check(s.weather.pos.lat === 48.86 && s.weather.pos.lon === 2.35 && s.weather.model.elev === 38, 'position arrondie et altitude du modèle gardées');
  const view = await text(page, '.screen');
  check((await page.locator('.vals .ro b').allInnerTexts()).join('|') === '7.2|1008.5|81' && /altitude du modèle 38 m/.test(view) && /17:30/.test(view), 'valeurs, heure du relevé et altitude affichées', (await page.locator('.vals .ro b').allInnerTexts()).join('|'));
  check(/3\.3 m\/s/.test(view) && /250° \(ouest\)/.test(view) && /Indicatif/.test(view), 'vent du modèle présenté comme indicatif');
  check(await page.locator('[data-act=wxWind]').isDisabled(), '« Appliquer au vent » grisé tant que le cap de tir est vide');
  check(net.other.length === 0, 'aucune requête vers un autre service');
  await shot(page, '03-meteo-position');
  check(await noOverflow(page), 'pas de débordement horizontal (Météo)');

  await tab(page, 'tir');
  check((await text(page, '.card.link')).includes('Ma position · modèle en ligne'), 'écran Tir : source indiquée');
  check((await text(page, '.big .alt')) !== before, 'corrections recalculées avec les nouvelles conditions', `${before.replace(/\n/g, ' ')} → ${(await text(page, '.big .alt')).replace(/\n/g, ' ')}`);
  const wind0 = (await state(page)).wind;
  check(wind0.speed === 0, "le vent n'est PAS modifié automatiquement");

  await tab(page, 'meteo');
  await page.fill('[data-bind=azimuth]', '90'); await page.locator('[data-bind=azimuth]').blur();
  await page.waitForSelector('[data-act=wxWind]:not([disabled])');
  await page.click('[data-act=wxWind]');
  const w = (await state(page)).wind;
  check(w.speed === 3.3 && w.dir === 160 && (await state(page)).azimuth === 90, 'cap 90° (est), vent du 250° → 160° dans le repère du tireur', JSON.stringify(w));
  check(/Vent réglé : 3\.3 m\/s, 160°/.test(await text(page, '.screen')), 'confirmation affichée');

  await page.click('[data-act=src][data-v=manual]');
  const inputs = await page.locator('[data-bind="weather.T"]').inputValue();
  check(inputs === '7.2' && (await state(page)).weather.src === 'manual', '« Saisie manuelle » reprend les valeurs du modèle', 'T = ' + inputs);
  await page.fill('[data-bind="weather.P"]', '990'); await page.locator('[data-bind="weather.P"]').blur();
  check((await state(page)).weather.P === 990 && (await state(page)).weather.src === 'manual', 'modification manuelle de la pression');
  await ctx.close();
}

// ------------------------------------------------------------------ 3. échecs
console.log('\n3. Échecs de la météo');
{
  let { ctx, page } = await open({ mock: 'fail' });
  await tab(page, 'meteo'); await page.click('[data-act=src][data-v=gps]');
  await page.waitForSelector('.err:has-text("conservées")');
  let s = await state(page);
  check(s.weather.src === 'manual' && s.weather.T === 15 && s.weather.P === 1000 && s.weather.RH === 78 && !s.weather.pos, 'réseau coupé : source et valeurs inchangées, message clair');
  check(await page.locator('[data-act=src][data-v=manual]').getAttribute('aria-checked') === 'true', 'la saisie manuelle reste la source affichée');
  await shot(page, '04-meteo-echec');
  await ctx.close();

  ({ ctx, page } = await open({ mock: '503' }));
  await tab(page, 'meteo'); await page.click('[data-act=src][data-v=gps]');
  await page.waitForSelector('.err:has-text("503")');
  check((await state(page)).weather.src === 'manual', 'service en panne (503) : message avec le code, source inchangée');
  await ctx.close();

  ({ ctx, page } = await open({ geo: false }));
  await tab(page, 'meteo'); await page.click('[data-act=src][data-v=gps]');
  await page.waitForSelector('.err');
  check(/Localisation refusée/.test(await text(page, '.err')) && (await state(page)).weather.src === 'manual', 'position refusée : message qui explique quoi faire');
  await ctx.close();

  // échec APRÈS un succès : on garde les dernières valeurs du modèle, avec leur âge
  ({ ctx, page } = await open());
  await tab(page, 'meteo'); await page.click('[data-act=src][data-v=gps]'); await page.waitForSelector('text=Relevé du modèle');
  await ctx.unroute('https://api.open-meteo.com/**'); await ctx.route('https://api.open-meteo.com/**', (r) => r.abort('failed'));
  await page.click('[data-act=wxRefresh]'); await page.waitForSelector('.err:has-text("conservées")');
  s = await state(page);
  check(s.weather.src === 'gps' && s.weather.T === 7.2, 'actualisation échouée : dernières valeurs du modèle conservées');
  await tab(page, 'tir');
  check(/actualisation échouée/.test(await text(page, '.card.link')), 'écran Tir : signale que l\'actualisation a échoué');
  await ctx.close();
}

// ------------------------------------------------------------------ 4. actualisation automatique
console.log('\n4. Actualisation automatique');
{
  const old = () => { s.weather.src = 'gps'; s.weather.at = Date.now() - 2 * 3600e3; s.weather.T = 20; s.weather.pos = { lat: 1, lon: 2, acc: 3 }; s.weather.model = { time: null, elev: null, windSpeed: null, windDir: null }; };
  let { ctx, page, net } = await open();
  await patchState(page, old);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('ballistique.v1')).weather.T === 7.2, null, { timeout: 5000 }).catch(() => {});
  check(net.weather.length >= 1 && (await state(page)).weather.T === 7.2, 'données de 2 h + position déjà autorisée → mise à jour à l\'ouverture');
  await ctx.close();

  ({ ctx, page, net } = await open({ geo: false }));
  await patchState(page, old); await page.waitForTimeout(800);
  check(net.weather.length === 0 && (await state(page)).weather.T === 20, 'position non autorisée → aucune demande surprise, aucune requête');
  await ctx.close();

  ({ ctx, page, net } = await open());
  await patchState(page, () => { s.weather.src = 'gps'; s.weather.at = Date.now() - 5 * 60e3; s.weather.T = 20; s.weather.pos = { lat: 1, lon: 2, acc: 3 }; s.weather.model = {}; });
  await page.waitForTimeout(800);
  check(net.weather.length === 0, 'données de moins de 30 min → pas de requête');
  await ctx.close();

  ({ ctx, page, net } = await open());
  await patchState(page, () => { s.weather.src = 'manual'; s.weather.at = Date.now() - 5 * 3600e3; });
  await page.waitForTimeout(800);
  check(net.weather.length === 0, 'saisie manuelle → jamais de requête automatique');
  await ctx.close();
}

// ------------------------------------------------------------------ 5. réticule
console.log('\n5. Réticule générique');
{
  const { ctx, page } = await open();
  await patchState(page, () => { s.wind = { speed: 4, dir: 90 }; });
  const linkTxt = await text(page, '[data-act=reticle]');
  check(/Cible 2\.2 mrad sous le centre · \d\.\d mrad à gauche/.test(linkTxt), 'écran Tir : lien « réticule » avec la correction à tenir', linkTxt.replace(/\n/g, ' | '));
  await page.click('[data-act=reticle]');
  await page.waitForSelector('dialog[open] svg[data-hold]');
  const hold0 = await page.locator('dialog svg[data-hold]').getAttribute('data-hold');
  check(/^-\d\.\d+,-2\.\d+$/.test(hold0), 'repère : sous le centre, à gauche (vent de droite)', hold0);
  check(/pose la cible sur le repère cerclé/.test(await text(page, '#retTxt')), 'consigne en toutes lettres');
  await shot(page, '05-reticule-traits');
  await page.selectOption('select[name=unit]', 'moa');
  const holdMoa = (await page.locator('dialog svg[data-hold]').getAttribute('data-hold')).split(',').map(Number);
  check(Math.abs(holdMoa[1] / parseFloat(hold0.split(',')[1]) - 3.4377) < 0.01, 'passage en MOA : ×3.438', holdMoa.join(','));
  await page.selectOption('select[name=style]', 'grid');
  check((await page.locator('dialog svg[data-hold] circle').count()) > 100, 'dessin « grille » : grille de points');
  await shot(page, '06-reticule-grille-moa');
  await page.click('dialog [type=submit]');
  check((await state(page)).profiles[0].reticle.unit === 'moa' && (await state(page)).profiles[0].reticle.style === 'grid', 'réglages enregistrés dans le profil');
  check(/MOA/.test(await text(page, '[data-act=reticle]')), 'le lien utilise la nouvelle unité');

  // SFP : sans grossissements, pas de repère inventé
  await patchState(page, () => { s.profiles[0].focal = 'SFP'; });
  check(/Grossissements à renseigner/.test(await text(page, '[data-act=reticle]')), 'lunette SFP sans grossissements : « à renseigner », pas de valeur');
  await page.click('[data-act=reticle]');
  check((await page.locator('dialog svg[data-hold]').getAttribute('data-hold')) === '' && /grossissements/.test(await text(page, '#retTxt')), 'SFP : dessin sans repère');
  await page.click('dialog [type=submit]');
  check(/Grossissements/.test(await text(page, 'dialog .err')) && await page.locator('dialog[open]').count() === 1, 'SFP : enregistrement refusé sans les deux grossissements');
  await page.fill('input[name=mag]', '10'); await page.fill('input[name=magRef]', '20');
  const holdSfp = (await page.locator('dialog svg[data-hold]').getAttribute('data-hold')).split(',').map(Number);
  check(Math.abs(holdSfp[1] / holdMoa[1] - 0.5) < 0.01, 'SFP à 10× pour un réticule juste à 20× : lecture à la moitié', holdSfp.join(','));
  await shot(page, '07-reticule-sfp');
  await page.click('dialog [type=submit]');
  const r = (await state(page)).profiles[0].reticle;
  check(r.mag === 10 && r.magRef === 20, 'grossissements enregistrés');
  await ctx.close();
}
{
  // thèmes : le réticule reprend les couleurs du thème
  for (const th of ['red', 'eink']) {
    const { ctx, page } = await open();
    await page.evaluate(async (t) => { const { defaults } = await import('./js/store.js'); const s = defaults(); s.theme = t; localStorage.setItem('ballistique.v1', JSON.stringify(s)); }, th);
    await page.reload(); await page.waitForSelector('nav');
    await page.click('[data-act=reticle]'); await page.waitForSelector('dialog[open] svg');
    await shot(page, `08-reticule-${th}`);
    check(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg') !== '' && document.documentElement.dataset.theme !== 'dark'), `thème ${th} appliqué`);
    await ctx.close();
  }
}

// ------------------------------------------------------------------ 6. export
console.log('\n6. Export');
{
  const { ctx, page } = await open();
  await tab(page, 'tableau');
  await page.click('[data-act=exportSheet]');
  check((await page.locator('dialog [data-how=share]').count()) === 0 && (await page.locator('dialog [data-how=download]').count()) === 2, 'sans feuille de partage (ordinateur) : seulement « Télécharger »');
  await shot(page, '09-export');
  let [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-kind=png][data-how=download]')]);
  const pngPath = join(SHOTS || '/tmp', 'e2e-tableau.png'); if (!SHOTS) mkdirSync('/tmp', { recursive: true });
  await dl.saveAs(pngPath);
  const png = readFileSync(pngPath);
  check(/^tableau-cz457-22-lr-\d{8}\.png$/.test(dl.suggestedFilename()), 'nom de fichier', dl.suggestedFilename());
  check(png.subarray(1, 4).toString() === 'PNG' && png.readUInt32BE(16) === 1080 && png.readUInt32BE(20) > 600, 'PNG valide de 1080 px de large', `${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`);
  // le fond doit être blanc et le texte noir (impression) : on décode via un canvas dans la page
  const px = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let dark = 0, white = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] < 60 && d[i + 1] < 60) dark++; else if (d[i] > 250 && d[i + 1] > 250) white++; }
    return { dark, white, total: d.length / 4 };
  }, png.toString('base64'));
  check(px.white / px.total > 0.8 && px.dark > 2000, 'image sur fond blanc avec du texte noir', `${(100 * px.white / px.total).toFixed(0)} % blanc, ${px.dark} px noirs`);
  [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-kind=csv][data-how=download]')]);
  const csvPath = join(SHOTS || '/tmp', 'e2e-tableau.csv'); await dl.saveAs(csvPath);
  const csv = readFileSync(csvPath, 'utf8');
  check(csv.charCodeAt(0) === 0xFEFF && /Distance \(m\);Cible;Vitesse/.test(csv) && /\r\n100;Gong 1;/.test(csv) && /\r\n50;Zéro;/.test(csv), 'CSV : BOM, en-tête, lignes Zéro et Gong 1', csv.split('\r\n').slice(0, 2).join(' / '));
  check(/téléchargé/.test(await text(page, '#exst')), 'état affiché dans la feuille', await text(page, '#exst'));
  await ctx.close();
}
{
  const { ctx, page } = await open({ share: true });
  await tab(page, 'tableau'); await page.click('[data-act=exportSheet]');
  check((await page.locator('dialog [data-how=share]').count()) === 2, 'avec feuille de partage (Android) : « Partager » proposé');
  await page.click('dialog [data-kind=png][data-how=share]');
  await page.waitForFunction(() => window.__shared.length === 1);
  const sh = await page.evaluate(() => window.__shared[0]);
  check(sh.type === 'image/png' && sh.size > 5000 && /\.png$/.test(sh.name), 'PNG transmis à la feuille de partage', JSON.stringify(sh));
  await page.click('dialog [data-kind=csv][data-how=share]');
  await page.waitForFunction(() => window.__shared.length === 2);
  check((await page.evaluate(() => window.__shared[1])).type === 'text/csv', 'CSV transmis avec un type simple (text/csv)');
  await ctx.close();
}
{
  // colonnes choisies et unité reprises par l'image
  const { ctx, page } = await open();
  await patchState(page, () => { s.table = { from: 50, to: 150, step: 25, cols: ['up', 'tof', 'mach', 'energy', 'v', 'side'] }; s.unit = 'moa'; });
  await tab(page, 'tableau'); await page.click('[data-act=exportSheet]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-kind=png][data-how=download]')]);
  const p = join(SHOTS || '/tmp', 'e2e-tableau-6col.png'); await dl.saveAs(p);
  const png = readFileSync(p);
  check(png.readUInt32BE(16) === 1080 && png.readUInt32BE(20) > 500, 'image à 6 colonnes générée', `${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`);
  await ctx.close();
}

// ------------------------------------------------------------------ 7. sauvegarde et restauration
console.log('\n7. Sauvegarde et restauration');
{
  const { ctx, page } = await open();
  await tab(page, 'meteo'); await page.click('[data-act=src][data-v=gps]'); await page.waitForSelector('text=Relevé du modèle');
  await tab(page, 'plus');
  await page.click('[data-act=backup]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-act=doBackup][data-how=download]')]);
  const p = join(SHOTS || '/tmp', 'e2e-sauvegarde.json'); await dl.saveAs(p);
  const txt = readFileSync(p, 'utf8'), file = JSON.parse(txt);
  check(/^balistique-sauvegarde-\d{8}\.json$/.test(dl.suggestedFilename()) && file.app === 'balistique' && file.data.profiles.length === 1, 'fichier de sauvegarde', dl.suggestedFilename());
  check(!/48\.86|"pos"|"model"/.test(txt) && file.data.weather.src === 'manual', 'la position GPS (utilisée juste avant) n\'est PAS dans le fichier');
  await shot(page, '10-sauvegarde');
  await page.click('dialog [data-act=closeSheet]');

  // on modifie des choses, puis on restaure
  await patchState(page, () => { s.profiles[0].name = 'Autre profil'; s.theme = 'red'; });
  await tab(page, 'plus');
  check((await text(page, '.screen')).includes('Autre profil'), 'profil modifié avant restauration');
  await page.click('[data-act=backup]');
  await page.setInputFiles('dialog input[type=file]', p);
  await page.waitForSelector('#rst:has-text("Sauvegarde valide")');
  check(/1 profil\(s\), 1 dossier\(s\), 2 cible\(s\)/.test(await text(page, '#rst')), 'résumé avant remplacement', await text(page, '#rst'));
  await page.click('dialog [type=submit]');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  check((await text(page, '.screen')).includes('CZ457') && !(await text(page, '.screen')).includes('Autre profil') && (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'données restaurées (profil et thème)');
  await page.reload(); await page.waitForSelector('nav'); await tab(page, 'plus');
  check((await text(page, '.screen')).includes('CZ457'), 'restauration conservée après rechargement');

  // fichiers invalides : refus, rien n'est écrasé
  const bad = join(SHOTS || '/tmp', 'e2e-mauvais.json');
  for (const [content, expect] of [['pas du json', /illisible/], ['{"v":1,"profiles":[{"name":"x","bc":0}]}', /positi/], ['{"hello":1}', /pas une sauvegarde/]]) {
    writeFileSync(bad, content);
    await page.click('[data-act=backup]');
    await page.setInputFiles('dialog input[type=file]', bad);
    await page.waitForSelector('dialog .err:not(:empty)');
    const msg = await text(page, 'dialog .err');
    await page.click('dialog [type=submit]');
    check(expect.test(msg) && await page.locator('dialog[open]').count() === 1, `fichier invalide refusé : « ${content.slice(0, 22)} »`, msg);
    await page.click('dialog [data-act=closeSheet]');
  }
  check((await text(page, '.screen')).includes('CZ457'), 'données intactes après les refus');
  await ctx.close();
}

// ------------------------------------------------------------------ 8. hors-ligne (service worker)
console.log('\n8. Hors-ligne');
{
  const { ctx, page } = await open({ sw: true });
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cached = await page.evaluate(async () => { const k = await caches.keys(); const c = await caches.open(k[0]); return { name: k[0], n: (await c.keys()).length }; });
  const expected = readFileSync(join(ROOT, 'sw.js'), 'utf8').match(/const FILES = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g).length;
  check(cached.name === readFileSync(join(ROOT, 'sw.js'), 'utf8').match(/VERSION = '([^']+)'/)[1] && cached.n === expected, 'tous les fichiers (nouveaux modules compris) sont en cache', `${cached.n}/${expected} dans ${cached.name}`);
  await ctx.unroute('https://api.open-meteo.com/**');      // plus de simulation : la requête part pour de bon, et le réseau est coupé
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('nav');
  check(/Correction à/.test(await text(page, '.screen')), "l'application démarre sans réseau");
  await tab(page, 'meteo'); await page.click('[data-act=src][data-v=gps]');
  await page.waitForSelector('.err:has-text("conservées")');
  check((await state(page)).weather.src !== 'gps', 'hors-ligne : « Ma position » échoue proprement, valeurs conservées');
  await tab(page, 'tableau'); await page.click('[data-act=exportSheet]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-kind=csv][data-how=download]')]);
  check(/\.csv$/.test(dl.suggestedFilename()), "l'export fonctionne hors-ligne");
  await page.click('dialog [data-act=closeSheet]');
  await page.click('nav [data-v=tir]'); await page.click('[data-act=reticle]');
  check((await page.locator('dialog svg[data-hold]').count()) === 1, 'le réticule fonctionne hors-ligne');
  await ctx.close();
}

// ------------------------------------------------------------------ 9. petit écran
console.log('\n9. Petit écran (320 px) et captures');
{
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, geolocation: { latitude: 48.85, longitude: 2.35 }, permissions: ['geolocation'], serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await ctx.route('https://api.open-meteo.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(REPLY) }));
  await page.goto(BASE); await page.waitForSelector('nav');
  await tab(page, 'meteo'); await page.click('[data-act=src][data-v=gps]'); await page.waitForSelector('text=Relevé du modèle');
  check(await noOverflow(page), 'Météo « Ma position » : pas de débordement à 320 px'); await shot(page, '11-meteo-320');
  await tab(page, 'tir'); check(await noOverflow(page), 'Tir : pas de débordement à 320 px'); await shot(page, '12-tir-320');
  await page.click('[data-act=reticle]'); check(await noOverflow(page), 'Réticule : pas de débordement à 320 px'); await shot(page, '13-reticule-320');
  await page.click('dialog [data-act=closeSheet]'); await tab(page, 'tableau'); await page.click('[data-act=exportSheet]');
  check(await noOverflow(page), 'Export : pas de débordement à 320 px');
  await ctx.close();
}

// ------------------------------------------------------------------ 10. thèmes
console.log('\n10. Thèmes');
{
  const rgb = (h) => { const x = h.replace('#', ''); const f = x.length === 3 ? [...x].map((c) => c + c).join('') : x; return `rgb(${parseInt(f.slice(0, 2), 16)}, ${parseInt(f.slice(2, 4), 16)}, ${parseInt(f.slice(4, 6), 16)})`; };
  const EXPECT = { dark: '#06080A', red: '#000000', eink: '#FFFFFF', kaki: '#2F3622', ambre: '#000000', sable: '#E3D6B4', marine: '#0A1630' };
  const { ctx, page } = await open();
  await tab(page, 'plus');
  check((await page.locator('.sw').count()) === 7, '7 pastilles de thème dans l\'écran Plus');
  const sw = await page.locator('.sw').evaluateAll((els) => els.map((e) => ({ t: e.dataset.theme, bg: getComputedStyle(e).backgroundColor, fg: getComputedStyle(e).color })));
  check(new Set(sw.map((x) => x.bg + x.fg)).size === 7 && sw.every((x) => x.bg === rgb(EXPECT[x.t])), 'chaque pastille est dessinée dans les couleurs de son propre thème', sw.map((x) => x.t).join(','));
  await shot(page, '14-plus-themes');
  for (const [t, bg] of Object.entries(EXPECT)) {
    await page.click(`.sw[data-v=${t}]`);
    const got = await page.evaluate(() => ({ th: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, meta: document.querySelector('meta[name=theme-color]').content, pressed: [...document.querySelectorAll('.sw[aria-pressed=true]')].map((e) => e.dataset.theme) }));
    check(got.th === t && got.bg === rgb(bg) && got.meta.toLowerCase() === bg.toLowerCase() && got.pressed.join() === t, `thème ${t} : fond, barre du navigateur et pastille active`, `${got.bg} / ${got.meta}`);
    if (!['dark', 'red', 'eink'].includes(t)) { await tab(page, 'tir'); await shot(page, `15-tir-${t}`); await tab(page, 'plus'); }
  }
  await page.click('.sw[data-v=sable]'); await page.reload(); await page.waitForSelector('nav');
  check((await page.evaluate(() => document.documentElement.dataset.theme)) === 'sable' && (await state(page)).theme === 'sable', 'le thème choisi est conservé après rechargement');
  check(await noOverflow(page), 'pas de débordement avec le sélecteur de thèmes (390 px)');
  await ctx.close();
  const small = await browser.newContext({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' });
  const pg = await small.newPage(); await pg.goto(BASE); await pg.waitForSelector('nav'); await tab(pg, 'plus');
  check(await noOverflow(pg) && (await pg.locator('.sw').evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1))), 'pastilles lisibles et sans débordement à 320 px (« Marine & jaune » comprise)');
  await shot(pg, '16-plus-themes-320'); await small.close();
}


// ------------------------------------------------------------------ 11. étape 3 : Coriolis, dérive gyroscopique, multi-BC
console.log('\n11. Étape 3 : Coriolis, dérive gyroscopique, multi-BC');
{
  const SB = await import('../js/store.js'), EB = await import('../js/ballistics.js');
  // .308 G7 à 1000 m (là où ces effets comptent), air standard sec, correction affichée en mrad
  const rifle = () => {
    Object.assign(s.profiles[0], { name: '308 · G7', ammo: 'test', bcModel: 'G7', bc: 0.218, v0: 800, vTemp: 15, massG: 10.89, diaMm: 7.82, lenMm: 31, twistIn: 11, clickVal: 0.1, clickUnit: 'mrad', sightCm: 4, sightOk: true, zeroDist: 100, zeroT: 15, zeroP: 1013.25, zeroRH: 0 });
    s.weather = { T: 15, P: 1013.25, RH: 0, at: Date.now(), src: 'manual' }; s.dist = 1000; s.unit = 'mrad'; s.wind = { speed: 0, dir: 0 }; s.azimuth = null;
  };
  const { ctx, page, net } = await open();
  await patchState(page, rifle);
  const vals = async () => (await page.locator('.big .val').allInnerTexts()).map((t) => parseFloat(t.replace('−', '-')));
  const base = await vals();
  check(base.length === 2 && base[0] > 10 && base[1] === 0, '.308 à 1000 m : correction de base affichée, sans dérive', base.join(' / ') + ' mrad');
  check((await page.locator('text=Inclus dans les corrections').count()) === 0, 'rien d\'activé : aucune carte « Inclus dans les corrections » (écran Tir inchangé)');

  // --- Coriolis : feuille, GPS, aperçu, enregistrement
  await tab(page, 'plus');
  check(/Désactivé/.test(await text(page, '[data-act=coriolis]')), 'Plus : Coriolis « Désactivé » par défaut');
  await page.click('[data-act=coriolis]'); await page.waitForSelector('dialog[open] #gps');
  check(/Renseigne la latitude et le cap/.test(await text(page, '#corTxt')), 'sans latitude ni cap : l\'aperçu le dit au lieu d\'inventer');
  await page.click('#gps');
  await page.waitForFunction(() => document.querySelector('dialog [name=lat]').value === '48.9');
  await page.fill('dialog [name=az]', '90');
  const prev = await text(page, '#corTxt');
  check(/À 1000 m \(profil actif\), Coriolis modifie la correction de : dérive \d\.\d\d mrad à gauche ; hauteur \d\.\d\d mrad plus bas\./.test(prev), 'aperçu en direct : hémisphère nord → dérive à gauche, tir vers l\'est → plus bas', prev);
  check(await noOverflow(page), 'feuille Coriolis : pas de débordement (390 px)'); await shot(page, '17-coriolis');
  await page.fill('dialog [name=lat]', '95'); await page.click('dialog button[type=submit]');
  check(/entre −90° et 90°/.test(await text(page, 'dialog .err')) && (await page.locator('dialog[open]').count()) === 1, 'latitude hors plage refusée, la feuille reste ouverte');
  await page.fill('dialog [name=lat]', '48.9'); await page.check('dialog [name=on]');
  await page.fill('dialog [name=az]', ''); await page.click('dialog button[type=submit]');
  check(/renseigne la latitude et le cap/.test(await text(page, 'dialog .err')), 'activer sans cap de tir : refusé avec un message');
  await page.fill('dialog [name=az]', '90'); await page.click('dialog button[type=submit]');
  await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => {});
  let st = await state(page);
  check(st.coriolis.on === true && st.coriolis.lat === 48.9 && st.azimuth === 90, 'réglage enregistré : actif, latitude 48.9°, cap 90°', JSON.stringify(st.coriolis));
  check(net.weather.length === 0 && net.other.length === 0, 'le GPS de la feuille Coriolis ne contacte aucun service');
  check(/Actif · 48\.9° N · cap 90°/.test(await text(page, '[data-act=coriolis]')), 'Plus : état « Actif · 48.9° N · cap 90° »');

  await tab(page, 'tir');
  const cor = await vals(), un = await page.locator('.big .un').allInnerTexts();
  check(cor[0] < base[0] && cor[1] > 0 && /à gauche/.test(un[1]), 'écran Tir : correction plus basse (tir vers l\'est) et dérive à gauche (hémisphère nord)', `${base[0]} → ${cor[0]} mrad ; dérive ${cor[1]} ${un[1].replace(/\n/g, ' ')}`);
  const adv = await text(page, 'text=Inclus dans les corrections >> xpath=ancestor::button');
  check(/Coriolis : \d\.\d\d mrad à gauche · \d\.\d\d mrad plus bas/.test(adv) && !/Dérive gyroscopique|BC par vitesse/.test(adv), 'carte « Inclus dans les corrections » : part de Coriolis seule', adv.replace(/\n/g, ' | '));
  await shot(page, '18-tir-coriolis');

  // --- Coriolis activé mais cap manquant : jamais appliqué en silence
  await patchState(page, () => { s.azimuth = null; });
  const half = await vals();
  check(half[0] === base[0] && half[1] === base[1] && /non appliqué/.test(await text(page, 'text=Inclus dans les corrections >> xpath=ancestor::button')), 'cap de tir effacé : Coriolis non appliqué, et la carte le signale');
  await tab(page, 'plus');
  check(/le cap de tir manque : non appliqué/.test(await text(page, '[data-act=coriolis]')), 'Plus : « le cap de tir manque : non appliqué »');
  await patchState(page, () => { s.azimuth = 90; });

  // --- profil : dérive gyroscopique et paliers de BC
  await tab(page, 'plus'); await page.click('[data-act=editProfile]'); await page.waitForSelector('dialog [name=spin]');
  check((await page.locator('dialog [name=spin]').inputValue()) === 'off' && (await page.locator('dialog [name=b0bc]').inputValue()) === '', 'fiche du profil : dérive gyroscopique « Désactivée », paliers vides');
  await page.selectOption('dialog [name=spin]', 'right');
  const fill = async (i, bc, v) => { await page.fill(`dialog [name=b${i}bc]`, bc); await page.fill(`dialog [name=b${i}v]`, v); };
  await fill(0, '0.215', '612'); await page.click('dialog button[type=submit]');
  check(/Un seul palier/.test(await text(page, 'dialog .err')), 'un seul palier : refusé');
  await fill(1, '0.225', '612'); await page.click('dialog button[type=submit]');
  check(/même vitesse/.test(await text(page, 'dialog .err')), 'deux paliers à la même vitesse : refusé');
  await fill(1, '0.225', ''); await page.click('dialog button[type=submit]');
  check(/Palier 2 : renseigne le BC et la vitesse/.test(await text(page, 'dialog .err')), 'palier à moitié rempli : refusé');
  await fill(1, '0.225', '748'); await fill(2, '0.205', '1');                 // saisis dans le désordre : triés à l'enregistrement
  check(await noOverflow(page), 'fiche du profil avec paliers : pas de débordement (390 px)'); await shot(page, '19-profil-paliers');
  await page.click('dialog button[type=submit]'); await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => {});
  st = await state(page);
  check(st.profiles[0].spin === 'right' && JSON.stringify(st.profiles[0].bcBands) === '[{"v":748,"bc":0.225},{"v":612,"bc":0.215},{"v":1,"bc":0.205}]', 'profil enregistré : dérive gyro à droite, 3 paliers triés par vitesse décroissante', JSON.stringify(st.profiles[0].bcBands));
  check(/multi-BC ×3/.test(await text(page, '.screen')) && /dérive gyro à droite/.test(await text(page, '.screen')), 'Plus : le profil indique « multi-BC ×3 » et « dérive gyro à droite »');

  await tab(page, 'tir');
  const all = await vals(), lines = await text(page, 'text=Inclus dans les corrections >> xpath=ancestor::button');
  check(/BC par vitesse : 3 paliers/.test(lines) && /Dérive gyroscopique : \d\.\d\d mrad à gauche/.test(lines) && /Coriolis :/.test(lines), 'carte « Inclus » : les trois effets', lines.replace(/\n/g, ' | '));
  // l'écran doit afficher exactement ce que calcule le moteur pour cet état (câblage interface ↔ moteur)
  const S3 = await state(page), e3 = SB.toEngine(S3.profiles[0]), ci = SB.coriolisOf(S3);
  const exp = EB.shot(e3, EB.makeZero(e3), { atm: { T: S3.weather.T, P: S3.weather.P, RH: S3.weather.RH }, wind: S3.wind, eps: 0, coriolis: ci.active ? { lat: ci.lat, az: ci.az } : undefined }, S3.dist);
  check(all[0] === Math.abs(+exp.elev.toFixed(2)) && all[1] === Math.abs(+exp.wind.toFixed(2)), 'l\'écran Tir affiche exactement le résultat du moteur (paliers + dérive gyro + Coriolis)', `${all.join(' / ')} contre ${Math.abs(exp.elev).toFixed(2)} / ${Math.abs(exp.wind).toFixed(2)} mrad`);
  check(all[1] > cor[1] && /à gauche/.test((await page.locator('.big .un').allInnerTexts())[1]), 'la dérive gyroscopique s\'ajoute : plus de correction à gauche qu\'avec Coriolis seul', `${cor[1]} → ${all[1]} mrad`);
  await shot(page, '20-tir-complet');

  // --- tableau et exports : disent ce qui est compris, jamais la latitude
  await tab(page, 'tableau'); await page.click('[data-act=exportSheet]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-kind=csv][data-how=download]')]);
  const cp = join(SHOTS || '/tmp', 'e2e-etape3.csv'); await dl.saveAs(cp);
  const csv = readFileSync(cp, 'utf8');
  check(/inclus : BC par vitesse, dérive gyroscopique, Coriolis/.test(csv.split('\r\n')[1]) && !/48[.,]9/.test(csv), 'CSV : la deuxième ligne liste les effets compris, sans la latitude', csv.split('\r\n')[1]);
  await page.click('dialog [data-act=closeSheet]');

  // --- sauvegarde : « activé » oui, latitude non ; restauration sans latitude
  const bk = await page.evaluate(async () => {
    const { exportData, sanitize } = await import('./js/store.js');
    const S = JSON.parse(localStorage.getItem('ballistique.v1')), txt = JSON.stringify(exportData(S));
    return { txt, back: sanitize(JSON.parse(txt)).coriolis, az: sanitize(JSON.parse(txt)).azimuth, spin: sanitize(JSON.parse(txt)).profiles[0].spin };
  });
  check(!/48\.9|"lat"/.test(bk.txt) && bk.back.on === true && bk.back.lat === null && bk.az === 90 && bk.spin === 'right', 'sauvegarde : Coriolis « activé » conservé, latitude absente du fichier et après restauration', JSON.stringify(bk.back));

  // --- retour au calcul de base : tout désactivé redonne exactement les chiffres du départ
  await patchState(page, () => { s.coriolis = { on: false, lat: null }; s.profiles[0].spin = 'off'; s.profiles[0].bcBands = []; });
  const back = await vals();
  check(back[0] === base[0] && back[1] === base[1] && (await page.locator('text=Inclus dans les corrections').count()) === 0, 'tout désactivé : les chiffres de départ reviennent, la carte disparaît', back.join(' / '));

  // --- anciens profils (sans les champs de l'étape 3) : l'application les lit sans erreur
  await patchState(page, () => { delete s.profiles[0].spin; delete s.profiles[0].bcBands; delete s.coriolis; });
  const old = await vals();
  await tab(page, 'plus'); await page.click('[data-act=editProfile]'); await page.waitForSelector('dialog [name=spin]');
  check(old[0] === base[0] && (await page.locator('dialog [name=spin]').inputValue()) === 'off', 'profil enregistré avant l\'étape 3 : mêmes chiffres, dérive gyroscopique « Désactivée »');
  await ctx.close();

  // --- petit écran (320 px)
  const small = await browser.newContext({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' });
  const pg = await small.newPage(); await pg.goto(BASE); await pg.waitForSelector('nav'); await tab(pg, 'plus');
  await pg.click('[data-act=coriolis]'); await pg.waitForSelector('dialog[open] #gps');
  check(await noOverflow(pg), 'feuille Coriolis : pas de débordement à 320 px'); await shot(pg, '21-coriolis-320');
  await pg.click('dialog [data-act=closeSheet]'); await pg.click('[data-act=editProfile]'); await pg.waitForSelector('dialog [name=b0bc]');
  await pg.locator('dialog [name=b3v]').scrollIntoViewIfNeeded();
  check(await noOverflow(pg), 'fiche du profil avec paliers : pas de débordement à 320 px'); await shot(pg, '22-profil-320');
  await small.close();
}

// ------------------------------------------------------------------ 12. courbe de traînée personnalisée
console.log('\n12. Courbe de traînée personnalisée');
{
  const SB = await import('../js/store.js'), EB = await import('../js/ballistics.js'), { G7 } = await import('../js/drag-tables.js');
  const rifle = () => {
    Object.assign(s.profiles[0], { name: '308 · G7', ammo: 'test', bcModel: 'G7', bc: 0.218, v0: 800, vTemp: 15, massG: 10.89, diaMm: 7.82, lenMm: 31, twistIn: 11, clickVal: 0.1, clickUnit: 'mrad', sightCm: 4, sightOk: true, zeroDist: 100, zeroT: 15, zeroP: 1013.25, zeroRH: 0 });
    s.weather = { T: 15, P: 1013.25, RH: 0, at: Date.now(), src: 'manual' }; s.dist = 1000; s.unit = 'mrad'; s.wind = { speed: 0, dir: 0 }; s.azimuth = null;
  };
  const { ctx, page, net } = await open();
  await patchState(page, rifle);
  const vals = async () => (await page.locator('.big .val').allInnerTexts()).map((t) => parseFloat(t.replace('−', '-')));
  const base = await vals();
  const e0 = SB.toEngine((await state(page)).profiles[0]), sd = EB.sectionalDensity(e0.mass, e0.diameter);
  // Cd réel d'une balle de BC G7 0.218 : table G7 × (m/d²) / BC. Doit redonner EXACTEMENT les chiffres du profil « G7 + BC ».
  const g7txt = G7.map(([m, cd]) => `${m} ${cd * sd / 0.218}`).join('\n');
  const openProfile = async () => { await tab(page, 'plus'); await page.click('[data-act=editProfile]'); await page.waitForSelector('dialog [name=curve]'); };
  const submit = () => page.click('dialog button[type=submit]');
  const err = () => text(page, 'dialog .err');
  const note = () => text(page, 'dialog #curveNote');

  await openProfile();
  check(/COURBE DE TRAÎNÉE PERSONNALISÉE/.test(await text(page, 'dialog')) && (await page.locator('dialog [name=curve]').inputValue()) === '' && /Aucune courbe/.test(await note()), 'fiche du profil : zone « courbe de traînée » vide, note « Aucune courbe »');
  check(await noOverflow(page), 'fiche du profil avec la zone de courbe : pas de débordement (390 px)'); await shot(page, '23-profil-courbe');

  // --- saisie : note en direct, refus avec message, la feuille reste ouverte
  await page.fill('dialog [name=curve]', '0.5 0.15\n0.9 0.17\n1 0.4');
  check(/au moins 5 points/.test(await note()), 'note en direct : moins de 5 points signalé', await note());
  await submit();
  check(/^Courbe de traînée : .*au moins 5 points/.test(await err()) && (await page.locator('dialog[open]').count()) === 1, 'enregistrer avec 3 points : refusé, la feuille reste ouverte');
  await page.fill('dialog [name=curve]', '0.5 0.15\n0.9 x\n1 0.4\n1.5 0.38\n2 0.33');
  check(/Ligne 2/.test(await note()), 'note en direct : la ligne illisible est désignée (ligne 2)', await note());
  await submit(); check(/Ligne 2/.test(await err()), 'enregistrer avec une ligne illisible : refusé avec le numéro de ligne');
  await page.fill('dialog [name=curve]', '0.5 0.15\n0.9 0.17\n1 0.4\n1.5 0.38\n2 0.33');
  check(/5 points · Mach 0\.5 à 2 · V0 ≈ Mach 2\.35\..*dépasse la table.*Mach 2/.test(await note()), 'note en direct : table qui s\'arrête avant la vitesse initiale → avertissement', await note());
  check((await state(page)).profiles[0].dragCurve === undefined || (await state(page)).profiles[0].dragCurve.length === 0, 'rien n\'est enregistré tant qu\'on n\'a pas validé');
  await page.press('dialog [name=curve]', 'End'); await page.press('dialog [name=curve]', 'Enter');
  check((await page.locator('dialog[open]').count()) === 1 && (await page.locator('dialog [name=curve]').inputValue()).endsWith('\n'), 'Entrée dans la zone de saisie : nouvelle ligne, pas d\'envoi du formulaire');

  // --- table G7 convertie en Cd réel : mêmes chiffres que « G7 + BC »
  await page.fill('dialog [name=curve]', g7txt);
  check(new RegExp(`${G7.length} points · Mach 0 à 5 · V0 ≈ Mach 2\\.35\\.$`).test(await note()), 'table complète : « N points · Mach 0 à 5 », aucun avertissement', await note());
  await submit(); await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => {});
  let st = await state(page);
  check(st.profiles[0].dragCurve.length === G7.length && st.profiles[0].dragCurve[0].m === 0 && Object.keys(st.profiles[0].dragCurve[0]).sort().join() === 'cd,m', 'courbe enregistrée dans le profil (Mach, Cd)', `${st.profiles[0].dragCurve.length} points`);
  check(new RegExp(`courbe perso \\(${G7.length} pts\\)`).test(await text(page, '.screen')), 'Plus : le profil indique « courbe perso (N pts) »');
  await tab(page, 'tir');
  const same = await vals();
  check(same[0] === base[0] && same[1] === base[1], 'écran Tir : la table G7 en Cd réel donne exactement les chiffres de « G7 + BC 0.218 »', `${same.join(' / ')} contre ${base.join(' / ')} mrad`);
  const card = await text(page, 'text=Inclus dans les corrections >> xpath=ancestor::button');
  check(new RegExp(`Courbe de traînée perso : ${G7.length} points`).test(card), 'carte « Inclus dans les corrections » : courbe perso', card.replace(/\n/g, ' | '));

  // --- une vraie courbe différente : l'écran = le moteur ; la courbe prime sur les paliers
  const coarse = [[0.5, 0.15], [0.9, 0.17], [1, 0.4], [1.5, 0.38], [2, 0.33], [2.5, 0.3], [3, 0.29]];
  await patchState(page, () => { s.profiles[0].dragCurve = [[0.5, 0.15], [0.9, 0.17], [1, 0.4], [1.5, 0.38], [2, 0.33], [2.5, 0.3], [3, 0.29]].map(([m, cd]) => ({ m, cd })); s.profiles[0].bcBands = [{ v: 700, bc: 0.3 }, { v: 400, bc: 0.25 }]; });
  const cv = await vals(), S3 = await state(page), e3 = SB.toEngine(S3.profiles[0]);
  const exp = EB.shot(e3, EB.makeZero(e3), { atm: { T: S3.weather.T, P: S3.weather.P, RH: S3.weather.RH }, wind: S3.wind, eps: 0 }, S3.dist);
  check(e3.drag.curve && !e3.drag.bands && cv[0] === Math.abs(+exp.elev.toFixed(2)) && cv[0] !== base[0], 'autre courbe (avec des paliers aussi saisis) : l\'écran Tir affiche exactement le résultat du moteur, calculé avec la courbe', `${cv[0]} mrad contre ${base[0]} avec G7 + BC`);
  const card2 = await text(page, 'text=Inclus dans les corrections >> xpath=ancestor::button');
  check(/Courbe de traînée perso : 7 points/.test(card2) && !/BC par vitesse/.test(card2), 'la courbe prime : la carte n\'annonce pas les paliers', card2.replace(/\n/g, ' | '));
  await tab(page, 'tableau'); await page.click('[data-act=exportSheet]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-kind=csv][data-how=download]')]);
  const cp = join(SHOTS || '/tmp', 'e2e-courbe.csv'); await dl.saveAs(cp);
  const csv = readFileSync(cp, 'utf8');
  check(/inclus : courbe de traînée perso/.test(csv.split('\r\n')[1]) && !/BC par vitesse/.test(csv), 'CSV : la deuxième ligne annonce la courbe de traînée perso', csv.split('\r\n')[1]);
  await page.click('dialog [data-act=closeSheet]');

  // --- lecture d'un fichier : CSV avec en-tête, « ; » et décimale « , »
  await openProfile();
  const fileTxt = 'Mach;Cd\n' + coarse.map(([m, cd]) => `${String(m).replace('.', ',')};${String(cd).replace('.', ',')}`).join('\r\n') + '\r\n';
  await page.setInputFiles('dialog #curveFile', { name: 'lapua.csv', mimeType: 'text/csv', buffer: Buffer.from(fileTxt) });
  await page.waitForFunction(() => document.querySelector('dialog [name=curve]').value.includes('Mach;Cd'));
  check(/^7 points · Mach 0\.5 à 3 · V0 ≈ Mach 2\.35\./.test(await note()) && !(await err()), 'fichier CSV (en-tête, « ; », décimale « , ») : la zone est remplie et la note le lit', await note());
  await page.setInputFiles('dialog #curveFile', { name: 'gros.txt', mimeType: 'text/plain', buffer: Buffer.alloc(120e3, '1 ') });
  await page.waitForFunction(() => document.querySelector('dialog .err').textContent !== '');
  check(/trop volumineux/.test(await err()) && /^7 points/.test(await note()), 'fichier trop gros : refusé, la saisie en cours est conservée');
  await page.fill('dialog [name=curve]', ''); await submit(); await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => {});
  st = await state(page);
  check(st.profiles[0].dragCurve.length === 0 && st.profiles[0].bcBands.length === 2, 'zone vidée puis enregistrée : plus de courbe (les paliers redeviennent actifs)');
  await tab(page, 'tir');
  check(/BC par vitesse : 2 paliers/.test(await text(page, 'text=Inclus dans les corrections >> xpath=ancestor::button')), 'écran Tir : les paliers sont de nouveau annoncés');

  // --- sauvegarde, ancien profil, retour au départ
  await patchState(page, () => { s.profiles[0].bcBands = []; s.profiles[0].dragCurve = [[0.5, 0.15], [0.9, 0.17], [1, 0.4], [1.5, 0.38], [2, 0.33]].map(([m, cd]) => ({ m, cd })); });
  const bk = await page.evaluate(async () => {
    const { exportData, sanitize } = await import('./js/store.js');
    const S = JSON.parse(localStorage.getItem('ballistique.v1')), txt = JSON.stringify(exportData(S)), back = sanitize(JSON.parse(txt));
    return { same: JSON.stringify(back.profiles[0]) === JSON.stringify(S.profiles[0]), n: back.profiles[0].dragCurve.length };
  });
  check(bk.same && bk.n === 5, 'sauvegarde : la courbe fait l\'aller-retour sans changement');
  await patchState(page, () => { delete s.profiles[0].dragCurve; });
  const old = await vals();
  await openProfile();
  check(old[0] === base[0] && (await page.locator('dialog [name=curve]').inputValue()) === '' && /Aucune courbe/.test(await note()), 'profil enregistré avant la courbe : mêmes chiffres que G7 + BC, zone vide');
  await ctx.close();

  // --- petit écran (320 px)
  const small = await browser.newContext({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' });
  const pg = await small.newPage(); await pg.goto(BASE); await pg.waitForSelector('nav'); await tab(pg, 'plus');
  await pg.click('[data-act=editProfile]'); await pg.waitForSelector('dialog [name=curve]');
  await pg.fill('dialog [name=curve]', g7txt); await pg.locator('dialog #curveNote').scrollIntoViewIfNeeded();
  check(await noOverflow(pg), 'fiche du profil avec une longue courbe : pas de débordement à 320 px'); await shot(pg, '24-profil-courbe-320');
  await small.close();
}

// ------------------------------------------------------------------ 13. étape 4 : Terrain
console.log('\n13. Étape 4 : Terrain (caméra factice, capteurs et GPS simulés)');
const orient = (page, [a, b, g]) => page.evaluate(([x, y, z]) => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: x, beta: y, gamma: z, absolute: true })), [a, b, g]);
const lastSurvey = (page) => state(page).then((s) => s.surveys[s.surveys.length - 1]);
// ouvre le viseur, simule les capteurs (par défaut : debout vers l'est, α = 270°) et déclenche
async function capture(page, ori = [270, 90, 0]) {
  await tab(page, 'terrain'); await page.click('[data-act=newSurvey]');
  await page.waitForSelector('#cam[open]');
  await page.waitForFunction(() => document.querySelector('#camVideo').videoWidth > 0);
  for (let i = 0; i < 5; i++) await orient(page, ori);
  await page.waitForFunction(() => /Cap \d+°/.test(document.querySelector('#camInfo').textContent) && /± \d+ m/.test(document.querySelector('#camGps').textContent));
  await page.click('#camShoot');
  await page.waitForSelector('.shot img[src]');
}
// touche la photo à l'endroit où apparaît la direction (az, el) ; fov : champ de vision « réel » si différent de celui du relevé
async function tapAt(page, az, el, fov) {
  const pos = await page.evaluate(async ({ az, el, fov }) => {
    const T = await import('./js/terrain.js'), S = JSON.parse(localStorage.getItem('ballistique.v1')), sv = S.surveys[S.surveys.length - 1];
    return T.project({ ...sv, ...(fov ? { fov } : {}) }, az, el);
  }, { az, el, fov });
  const box = await page.locator('.shot').boundingBox();
  await page.locator('.shot').click({ position: { x: pos.u * box.width, y: pos.v * box.height } });
}
const idbKeys = (page) => page.evaluate(() => new Promise((res, rej) => {
  const r = indexedDB.open('balistique-photos', 1);
  r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('photos')) { db.close(); return res([]); } const q = db.transaction('photos').objectStore('photos').getAllKeys(); q.onsuccess = () => { db.close(); res(q.result); }; };
  r.onerror = () => rej(r.error);
}));
const idbBlob = (page, id) => page.evaluate((k) => new Promise((res) => {
  const r = indexedDB.open('balistique-photos', 1);
  r.onsuccess = () => { const q = r.result.transaction('photos').objectStore('photos').get(k); q.onsuccess = () => { r.result.close(); res(q.result ? { size: q.result.size, type: q.result.type } : null); }; };
}), id);
const pixels = (page, buf) => page.evaluate(async (b64) => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data; let dark = 0, white = 0, green = 0;
  for (let i = 0; i < d.length; i += 4) { if (d[i] < 60 && d[i + 1] < 60 && d[i + 2] < 60) dark++; else if (d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250) white++; else if (d[i + 1] > 100 && d[i] < 100) green++; }
  const last = g.getImageData(0, c.height - 1, c.width, 1).data; let lastWhite = true; for (let i = 0; i < last.length; i += 4) if (last[i] < 250) lastWhite = false;
  return { w: c.width, h: c.height, dark, white, green, total: d.length / 4, lastWhite };
}, buf.toString('base64'));
const saveDl = async (page, sel, name) => { const [dl] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); const p = join(SHOTS || '/tmp', name); await dl.saveAs(p); return { dl, buf: readFileSync(p) }; };

{
  const { ctx, page, net } = await open({ share: false });
  await tab(page, 'terrain');
  check(/Aucun relevé/.test(await text(page, '.screen')) && (await page.locator('[data-act=newSurvey]').count()) === 1 && /66/.test(await text(page, '[data-act=fovSheet]')), 'onglet Terrain : explication, bouton « Nouveau relevé », champ de vision 66°');
  await shot(page, '30-terrain-vide');

  // --- viseur et capture : capteurs, position, photo en IndexedDB
  await page.click('[data-act=newSurvey]'); await page.waitForSelector('#cam[open]');
  await page.waitForFunction(() => document.querySelector('#camVideo').videoWidth > 0);
  check(await page.evaluate(() => { const v = document.querySelector('#camVideo'); return v.videoWidth >= 320 && !v.paused && !!v.srcObject; }), 'viseur : la caméra arrière démarre (caméra factice)');
  for (let i = 0; i < 5; i++) await orient(page, [270, 90, 0]);
  await page.waitForFunction(() => /Cap 90° est/.test(document.querySelector('#camInfo').textContent));
  check(/Cap 90° est · inclinaison \+?0\.0° · roulis 0\.0°/.test(await text(page, '#camInfo')) && /± 25 m/.test(await text(page, '#camGps')), 'viseur : cap, inclinaison, roulis et précision GPS affichés', `${await text(page, '#camInfo')} | ${await text(page, '#camGps')}`);
  await shot(page, '31-viseur');
  await orient(page, [270, 100, 0]); await orient(page, [270, 100, 0]); await orient(page, [270, 100, 0]);
  await page.waitForFunction(() => /instable/.test(document.querySelector('#camInfo').textContent));
  check(/instable/.test(await text(page, '#camInfo')), 'viseur : lectures qui varient → « instable »');
  for (let i = 0; i < 8; i++) await orient(page, [270, 90, 0]);
  await page.waitForFunction(() => !/instable/.test(document.querySelector('#camInfo').textContent));
  await page.click('#camShoot'); await page.waitForSelector('.shot img[src]');
  let sv = await lastSurvey(page);
  check(sv.src === 'sensors' && Math.abs(sv.heading - 90) < 0.5 && Math.abs(sv.pitch) < 0.5 && Math.abs(sv.roll) < 0.5 && sv.fov === 66 && sv.w <= 1600 && sv.h <= 1600 && sv.marks.length === 0, 'relevé enregistré : cap 90°, inclinaison 0°, roulis 0°, champ 66°, photo ≤ 1600 px', JSON.stringify({ h: sv.heading, p: sv.pitch, r: sv.roll, w: sv.w, hh: sv.h }));
  check(sv.pos && sv.pos.acc === 25 && Math.abs(sv.pos.lat - 48.85661) < 1e-5 && Math.abs(sv.pos.lon - 2.35222) < 1e-5, 'position GPS et précision enregistrées avec le relevé', JSON.stringify(sv.pos));
  const blob = await idbBlob(page, sv.id);
  check(blob && blob.type === 'image/jpeg' && blob.size > 2000, 'photo JPEG rangée dans IndexedDB (pas dans localStorage)', JSON.stringify(blob));
  check(!(await page.evaluate(() => localStorage.getItem('ballistique.v1').includes('data:image'))) && (await page.evaluate(() => localStorage.getItem('ballistique.v1').length)) < 20000, 'localStorage ne contient aucune image');
  check(!(await page.evaluate(() => document.querySelector('#cam').open)) && (await page.evaluate(() => !document.querySelector('#camVideo') || !document.querySelector('#camVideo').srcObject)), 'le viseur est fermé et la caméra libérée après le déclenchement');
  check(net.other.length === 0 && net.weather.length === 0, 'aucune requête réseau pendant tout le relevé');
  check(/Gong 1/.test(await text(page, '.tpick [aria-pressed=true]')) && /Touche « Gong 1 »/.test(await text(page, '.screen')), 'la première cible à placer est déjà choisie');
  await shot(page, '32-releve-vide');

  // --- placer deux cibles : direction retrouvée, cible suivante choisie toute seule
  await tapAt(page, 95, 4); await tapAt(page, 80, 1);
  sv = await lastSurvey(page);
  const aim = await page.evaluate(async (sv) => { const T = await import('./js/terrain.js'); return sv.marks.map((m) => T.aim(sv, m.u, m.v)); }, sv);
  check(sv.marks.length === 2 && sv.marks[0].tid !== sv.marks[1].tid, 'deux cibles placées en touchant la photo (la deuxième s\'est choisie toute seule)');
  check(Math.abs(aim[0].az - 95) < 0.4 && Math.abs(aim[0].el - 4) < 0.4 && Math.abs(aim[1].az - 80) < 0.4 && Math.abs(aim[1].el - 1) < 0.4, 'direction retrouvée à moins de 0.4° (précision d\'un toucher)', aim.map((a) => `${a.az.toFixed(2)}° / ${a.el.toFixed(2)}°`).join(' ; '));
  const cardTxt = await text(page, '.card:has([data-act=delMark])');
  check(/Gong 1/.test(cardTxt) && /DISTANCE\s*100/.test(cardTxt) && new RegExp(`CAP\\s*${Math.round(aim[0].az)}°`).test(cardTxt) && /SITE\s*\+[34]\.\d°/.test(cardTxt) && /DÉNIVELÉ\s*\+[67]\.\dm/.test(cardTxt), 'fiche de la cible : distance du télémètre, cap, site et dénivelé D·sin(site)', cardTxt.replace(/\s+/g, ' '));
  check((await page.locator('.tpick button:has-text("✓")').count()) === 2, 'les deux cibles sont cochées dans la liste');
  check((await page.locator('svg[data-kind=top] circle.pt').count()) === 2 && (await page.locator('svg[data-kind=profile] circle.pt').count()) === 2, 'vue de dessus et profil dessinés avec les deux cibles');
  await shot(page, '33-releve-croquis');
  check(await noOverflow(page), 'pas de débordement horizontal (relevé)');

  // --- zoom : le toucher reste juste
  const w1 = (await page.locator('.shot').boundingBox()).width;
  await page.click('[data-act=zoom][data-v="2"]');
  const w2 = (await page.locator('.shot').boundingBox()).width;
  await page.click('.tpick [data-act=pickTarget]'); await tapAt(page, 95, 4);
  sv = await lastSurvey(page);
  const a2 = await page.evaluate(async (sv) => { const T = await import('./js/terrain.js'); return T.aim(sv, sv.marks.find((m) => m.tid === sv.marks[sv.marks.length - 1].tid).u, sv.marks[sv.marks.length - 1].v); }, sv);
  check(Math.abs(w2 / w1 - 2) < 0.05 && Math.abs(a2.az - 95) < 0.3 && Math.abs(a2.el - 4) < 0.3, 'zoom ×2 : la photo double de largeur et la cible est replacée à ±0.3°', `${w1.toFixed(0)} → ${w2.toFixed(0)} px, ${a2.az.toFixed(2)}° / ${a2.el.toFixed(2)}°`);
  await page.click('[data-act=zoom][data-v="1"]');
  await page.click('[data-act=delMark] >> nth=1');
  check((await lastSurvey(page)).marks.length === 1, '« Retirer » enlève une cible du relevé');
  await tapAt(page, 80, 1);                                  // la cible retirée est de nouveau choisie : on la replace

  // --- étalonnage : deux points, écart réel et distance → champ de vision
  await page.click('[data-act=calibStart]');
  check(/point A/.test(await text(page, '.screen')), 'étalonnage : la consigne demande le point A');
  await tapAt(page, 90 - 20, 0, 70); await tapAt(page, 90 + 20, 0, 70);
  await page.waitForSelector('dialog[open] [name=size]');
  await page.fill('dialog [name=size]', '7.2794'); await page.fill('dialog [name=dist]', '10');
  await page.waitForFunction(() => /Champ de vision calculé/.test(document.querySelector('dialog #calTxt').textContent));
  const calTxt = await text(page, 'dialog #calTxt');
  await page.click('dialog button[type=submit]');
  sv = await lastSurvey(page); const st1 = await state(page);
  check(Math.abs(sv.fov - 70) < 1 && st1.terrain.fov === sv.fov, 'étalonnage : un champ de vision de 70° est retrouvé (± 1°), enregistré pour le relevé et par défaut', `${calTxt} → ${sv.fov}°`);
  await page.click('[data-act=calibStart]'); await tapAt(page, 90 - 2, 0); await tapAt(page, 90 + 2, 0);
  await page.waitForSelector('dialog[open] [name=size]');
  await page.fill('dialog [name=size]', '1'); await page.fill('dialog [name=dist]', '10'); await page.click('dialog button[type=submit]');
  check(/trop proches/.test(await text(page, 'dialog .err')), 'étalonnage : deux points trop proches sur la photo → refusé avec une explication');
  await page.fill('dialog [name=size]', '500'); await page.fill('dialog [name=dist]', '1');
  await page.click('dialog [data-act=closeSheet]');
  check(!(await page.evaluate(() => document.querySelector('dialog').open)) && (await state(page)).terrain.fov === sv.fov, 'étalonnage annulé : rien ne change');
  await page.click('[data-act=calibStart]');
  check(/Annuler/.test(await text(page, '[data-act=calibStart]')), 'pendant l\'étalonnage le bouton propose d\'annuler');
  await page.click('[data-act=calibStart]');

  // --- réglages du relevé
  await page.click('[data-act=surveySheet]');
  await page.fill('dialog [name=name]', 'Pas de tir nord'); await page.fill('dialog [name=heading]', '95'); await page.fill('dialog [name=fov]', '10');
  await page.click('dialog button[type=submit]');
  check(/champ de vision doit être entre 20° et 120°/.test(await text(page, 'dialog .err')), 'réglages : champ de vision hors plage refusé');
  await page.fill('dialog [name=fov]', String(sv.fov)); await page.click('dialog button[type=submit]');
  sv = await lastSurvey(page);
  check(sv.name === 'Pas de tir nord' && sv.heading === 95 && /Pas de tir nord/.test(await text(page, 'h1')), 'réglages : nom et cap modifiés, croquis recalculé', `cap ${sv.heading}°`);
  await page.click('[data-act=surveySheet]'); await page.fill('dialog [name=heading]', '90'); await page.click('dialog button[type=submit]');

  // --- lien avec Cibles : case « utiliser l'angle du croquis »
  sv = await lastSurvey(page);
  await page.click('.tpick [data-act=pickTarget] >> nth=0'); await tapAt(page, 90, 12);          // Gong 1 à +12° de site
  const site12 = await page.evaluate(async (id) => { const T = await import('./js/terrain.js'); const S = JSON.parse(localStorage.getItem('ballistique.v1')); const v = S.surveys.find((x) => x.id === id); const t = S.folders[0].spots[0].targets[0]; return T.sketchSite(S.surveys, v.spotId, t.id).site; }, sv.id);
  await tab(page, 'cibles');
  const before = await text(page, '.card.tgt:has-text("Gong 1")');
  check(!/croquis/.test(before), 'Cibles : sans la case cochée, l\'angle du croquis n\'est pas utilisé (désactivé par défaut)');
  await tab(page, 'terrain');                                  // le relevé ouvert le reste quand on change d'onglet
  check(/Pas de tir nord/.test(await text(page, 'h1')) && !(await page.locator('input[data-act=useSketch]').first().isChecked()), 'le relevé ouvert le reste après un détour par Cibles ; la case « utiliser l\'angle » est décochée par défaut');
  await page.locator('input[data-act=useSketch]').first().click();
  await tab(page, 'cibles');
  const after = await text(page, '.card.tgt:has-text("Gong 1")');
  const expect = await page.evaluate(async (site) => {
    const B = await import('./js/ballistics.js'), St = await import('./js/store.js'), S = JSON.parse(localStorage.getItem('ballistique.v1')), p = S.profiles[0], e = St.toEngine(p), z = B.makeZero(e);
    const r = B.shot(e, z, { atm: { T: S.weather.T, P: S.weather.P, RH: S.weather.RH }, wind: S.wind, eps: site * Math.PI / 180 }, 100), r0 = B.shot(e, z, { atm: { T: S.weather.T, P: S.weather.P, RH: S.weather.RH }, wind: S.wind, eps: 0 }, 100);
    return { clicks: Math.round(B.mradToClicks(r.elev, e.click)), clicks0: Math.round(B.mradToClicks(r0.elev, e.click)) };
  }, site12);
  const shown = +(after.match(/HAUT\s*([−\d]+)/)[1].replace('−', '-'));
  check(/Site \+1[12]\.\d° d'après le croquis/.test(after) && shown === expect.clicks && expect.clicks !== expect.clicks0, 'Cibles : avec la case cochée, la correction utilise l\'angle du croquis (identique au moteur) et le dit', `${expect.clicks0} → ${shown} clics, site ${site12.toFixed(1)}°`);
  check(!/croquis/.test(await text(page, '.card.tgt:has-text("Gong 2")')) && !/croquis/.test(await text(page, '.card:has-text("Zéro")')), 'Cibles : les autres cibles et le zéro gardent l\'angle du réglage Tir');
  await shot(page, '34-cibles-croquis');
  await page.reload(); await page.waitForSelector('nav'); await tab(page, 'cibles');
  check(/d'après le croquis/.test(await text(page, '.card.tgt:has-text("Gong 1")')), 'la case cochée est conservée après rechargement');
  await ctx.close();
}

{
  // --- exports, persistance, sauvegarde, suppression
  const { ctx, page } = await open();
  await capture(page, [270, 90, 0]); await tapAt(page, 95, 4); await tapAt(page, 80, -2);
  const sv0 = await lastSurvey(page);
  await page.click('[data-act=surveyExport]');
  check((await page.locator('dialog [data-how=download]').count()) === 3 && (await page.locator('dialog [data-how=share]').count()) === 0, 'export : trois images, « Télécharger » seulement sans feuille de partage');
  let r = await saveDl(page, 'dialog [data-kind=top][data-how=download]', 'e2e-dessus.png');
  let px = await pixels(page, r.buf);
  check(/^terrain-releve-de-\d{2}-\d{2}-\d{8}-dessus\.png$/.test(r.dl.suggestedFilename()) && r.buf.readUInt32BE(16) === 1080 && px.white / px.total > 0.7 && px.dark > 1500, 'vue de dessus en PNG : 1080 px, fond blanc, tracé noir (imprimable)', `${r.dl.suggestedFilename()} ${px.w}×${px.h}, ${(100 * px.white / px.total).toFixed(0)} % blanc`);
  r = await saveDl(page, 'dialog [data-kind=profile][data-how=download]', 'e2e-profil.png'); px = await pixels(page, r.buf);
  check(/-profil\.png$/.test(r.dl.suggestedFilename()) && px.w === 1080 && px.white / px.total > 0.7 && px.dark > 1000, 'profil en PNG : fond blanc, tracé noir', `${px.w}×${px.h}`);
  r = await saveDl(page, 'dialog [data-kind=photo][data-how=download]', 'e2e-photo.png'); px = await pixels(page, r.buf);
  check(/-photo\.png$/.test(r.dl.suggestedFilename()) && px.w === sv0.w && px.h > sv0.h && px.h < sv0.h * 1.2 && px.green / px.total > 0.3 && px.dark > 1500 && px.lastWhite, 'photo annotée en PNG : taille de la photo + bandeau blanc, repères et étiquettes ajoutés', `${px.w}×${px.h} (photo ${sv0.w}×${sv0.h}), ${px.dark} px sombres`);
  check(/téléchargé/.test(await text(page, '#exst')), 'état de l\'export affiché');
  await page.click('dialog [data-act=closeSheet]');

  // --- persistance : le relevé et sa photo survivent au rechargement
  await page.reload(); await page.waitForSelector('nav'); await tab(page, 'terrain');
  check(/2\/2 cible\(s\) placée\(s\)/.test(await text(page, '.screen')) && !/photo absente/.test(await text(page, '.screen')), 'après rechargement : le relevé est dans la liste, photo présente');
  await page.click('[data-act=openSurvey]'); await page.waitForSelector('.shot img[src^="blob:"]');
  check(await page.evaluate(() => { const i = document.querySelector('.shot img'); return i.complete && i.naturalWidth > 100; }), 'après rechargement : la photo se réaffiche depuis IndexedDB');
  await page.click('[data-act=closeSurvey]');

  // --- sauvegarde : relevés oui, position et photo non
  await tab(page, 'plus'); await page.click('[data-act=backup]');
  const bk = await saveDl(page, 'dialog [data-act=doBackup][data-how=download]', 'e2e-terrain-backup.json');
  const raw = bk.buf.toString('utf8'), j = JSON.parse(raw);
  check(j.data.surveys.length === 1 && j.data.surveys[0].marks.length === 2 && !('pos' in j.data.surveys[0]) && !/48\.85|2\.352/.test(raw) && !/data:image|blob:/.test(raw) && raw.length < 20000, 'sauvegarde : relevés et cibles placées incluses ; ni position GPS ni photo', `${raw.length} octets`);
  await page.click('dialog [data-act=closeSheet]');
  const dup = join(SHOTS || '/tmp', 'e2e-terrain-backup.json');

  // restauration sur le même appareil : les photos restent liées (même identifiant)
  await tab(page, 'plus'); await page.click('[data-act=backup]'); await page.setInputFiles('dialog [name=file]', dup);
  await page.waitForFunction(() => /1 relevé\(s\) du Terrain/.test(document.querySelector('dialog #rst').textContent));
  await page.click('dialog button[type=submit]');
  await page.waitForTimeout(300);
  check((await idbKeys(page)).length === 1, 'restauration sur le même appareil : la photo du relevé est conservée');
  await tab(page, 'terrain');
  check(!/photo absente/.test(await text(page, '.screen')), 'restauration sur le même appareil : le relevé retrouve sa photo');

  // restauration d'une sauvegarde sans ce relevé : sa photo orpheline est effacée
  const j2 = JSON.parse(raw); j2.data.surveys = []; const p2 = join(SHOTS || '/tmp', 'e2e-terrain-backup-sans.json'); writeFileSync(p2, JSON.stringify(j2));
  await tab(page, 'plus'); await page.click('[data-act=backup]'); await page.setInputFiles('dialog [name=file]', p2); await page.waitForFunction(() => /0 relevé/.test(document.querySelector('dialog #rst').textContent));
  await page.click('dialog button[type=submit]'); await page.waitForFunction(() => true);
  await page.waitForTimeout(300);
  check((await idbKeys(page)).length === 0 && (await state(page)).surveys.length === 0, 'restauration d\'une sauvegarde sans relevé : relevés et photos orphelines effacés');
  await ctx.close();

  // autre téléphone : relevé sans photo, croquis consultable, export photo refusé proprement
  const c2 = await open();
  await tab(c2.page, 'plus'); await c2.page.click('[data-act=backup]'); await c2.page.setInputFiles('dialog [name=file]', dup);
  await c2.page.waitForFunction(() => /1 relevé\(s\)/.test(document.querySelector('dialog #rst').textContent)); await c2.page.click('dialog button[type=submit]');
  await tab(c2.page, 'terrain');
  check(/photo absente/.test(await text(c2.page, '.screen')), 'autre appareil : le relevé est listé, « photo absente »');
  await c2.page.click('[data-act=openSurvey]');
  check(/Photo absente/.test(await text(c2.page, '.shot')) && (await c2.page.locator('svg[data-kind=top] circle.pt').count()) === 2 && (await c2.page.locator('[data-act=shotTap]').count()) === 0, 'sans photo : vue de dessus et profil complets, mais plus de placement possible');
  await c2.page.click('[data-act=surveyExport]');
  await c2.page.click('dialog [data-kind=photo][data-how=download]');
  await c2.page.waitForFunction(() => /Export impossible/.test(document.querySelector('#exst').textContent));
  check(/photo absente/.test(await text(c2.page, '#exst')), 'export de la photo annotée sans photo : message clair');
  const top2 = await saveDl(c2.page, 'dialog [data-kind=top][data-how=download]', 'e2e-dessus2.png');
  check(top2.buf.subarray(1, 4).toString() === 'PNG', 'la vue de dessus s\'exporte sans la photo');
  await c2.ctx.close();
}
{
  // --- partage (Android), suppression en deux appuis, garde-fous
  const { ctx, page } = await open({ share: true });
  await capture(page); await tapAt(page, 92, 1);
  await page.click('[data-act=surveyExport]');
  check((await page.locator('dialog [data-how=share]').count()) === 3, 'avec feuille de partage : « Partager » proposé pour les trois images');
  for (const k of ['top', 'profile', 'photo']) await page.click(`dialog [data-kind=${k}][data-how=share]`);
  await page.waitForFunction(() => window.__shared.length === 3);
  const shared = await page.evaluate(() => window.__shared);
  check(shared.every((f) => f.type === 'image/png' && f.size > 4000), 'les trois PNG sont transmis à la feuille de partage', shared.map((f) => `${f.name.slice(-12)} ${f.size}`).join(' ; '));
  await page.click('dialog [data-act=closeSheet]');

  // une cible supprimée disparaît du croquis
  await tab(page, 'cibles'); await page.click('[data-act=editTarget] >> nth=0'); await page.click('dialog [data-act=delTarget]');
  check((await lastSurvey(page)).marks.length === 0, 'supprimer une cible retire sa position de tous les relevés');
  // un emplacement qui contient des relevés ne se supprime pas en silence
  await page.click('[data-act=pick][data-kind=spot]'); await page.fill('dialog [name=name]', 'Emplacement 2'); await page.click('dialog [data-act=pickNew]');
  await page.click('[data-act=pick][data-kind=spot]'); await page.click('dialog [data-act=pickSet] >> nth=0'); 
  await page.click('[data-act=pick][data-kind=spot]'); await page.click('dialog [data-act=pickDel]');
  check(/contient des relevés du Terrain/.test(await text(page, 'dialog .err')) && (await state(page)).folders[0].spots.length === 2, 'un emplacement qui contient des relevés refuse d\'être supprimé');
  await page.click('dialog [data-act=closeSheet]');
  await tab(page, 'terrain');
  check(/Relevé de/.test(await text(page, '.screen')), 'les relevés sont rattachés à leur emplacement');

  // suppression d'un relevé : deux appuis, la photo est effacée
  await page.click('[data-act=openSurvey]'); const id = (await lastSurvey(page)).id;
  await page.click('[data-act=surveySheet]'); await page.click('dialog [data-act=delSurvey]');
  check((await state(page)).surveys.length === 1 && /encore/.test(await text(page, 'dialog [data-act=delSurvey]')), 'suppression : le premier appui ne supprime rien et demande confirmation');
  await page.click('dialog [data-act=delSurvey]');
  await page.waitForTimeout(200);
  check((await state(page)).surveys.length === 0 && !(await idbKeys(page)).includes(id) && /Aucun relevé/.test(await text(page, '.screen')), 'suppression confirmée : relevé et photo effacés');
  await ctx.close();
}
{
  // --- repli sans caméra ni capteurs : photo du téléphone + cap saisi à la main
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await ctx.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })); });
  const page = await ctx.newPage(); page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  await page.goto(BASE); await page.waitForSelector('nav'); await tab(page, 'terrain'); await page.click('[data-act=newSurvey]');
  await page.waitForSelector('#cam .cam-m:not(:empty)');
  check(/Caméra refusée/.test(await text(page, '.cam-m')) && (await page.locator('#camShoot').isDisabled()), 'caméra refusée : message clair, déclenchement désactivé, repli proposé');
  await shot(page, '35-camera-refusee');
  await page.waitForFunction(() => /indisponibles/.test(document.querySelector('#camInfo').textContent), null, { timeout: 4000 });
  const b64 = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 800, 600); return c.toDataURL('image/png').split(',')[1]; });
  await page.setInputFiles('#cam input[capture]', { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await page.waitForSelector('dialog[open] [name=heading]');
  await page.fill('dialog [name=heading]', '400'); await page.click('dialog button[type=submit]');
  check(/cap doit être entre/.test(await text(page, 'dialog .err')), 'cap saisi hors plage refusé');
  await page.fill('dialog [name=heading]', '45'); await page.fill('dialog [name=pitch]', '3'); await page.click('dialog button[type=submit]');
  await page.waitForSelector('.shot img[src]');
  const sv = await lastSurvey(page);
  check(sv.src === 'manual' && sv.heading === 45 && sv.pitch === 3 && sv.roll === 0 && sv.pos === null && sv.w === 800 && /Cap saisi à la main/.test(await text(page, '.screen')), 'repli : relevé créé avec le cap saisi, sans position, avec un avertissement', JSON.stringify({ s: sv.src, h: sv.heading, p: sv.pitch }));
  await tapAt(page, 50, 3);
  check(/CAP\s*50°/.test(await text(page, '.card:has([data-act=delMark])')) && /SITE\s*\+3\.\d°/.test(await text(page, '.card:has([data-act=delMark])')), 'repli : les directions se calculent à partir du cap saisi');
  await ctx.close();
}
{
  // --- hors-ligne (service worker)
  const { ctx, page } = await open({ sw: true });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await capture(page); await tapAt(page, 92, 2);
  await ctx.unroute('https://api.open-meteo.com/**'); await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('nav'); await tab(page, 'terrain');
  await page.click('[data-act=openSurvey]'); await page.waitForSelector('.shot img[src^="blob:"]');
  check((await page.locator('svg[data-kind=top] circle.pt').count()) === 1 && await page.evaluate(() => document.querySelector('.shot img').naturalWidth > 100), 'hors-ligne : relevé, photo et croquis disponibles');
  await page.click('[data-act=surveyExport]'); const o = await saveDl(page, 'dialog [data-kind=top][data-how=download]', 'e2e-offline.png');
  check(o.buf.subarray(1, 4).toString() === 'PNG', 'hors-ligne : l\'export fonctionne');
  await ctx.close();
}
{
  // --- petit écran (320 px) : barre de 6 onglets lisible, écrans du Terrain sans débordement
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, permissions: ['camera', 'geolocation'], geolocation: { latitude: 48.85, longitude: 2.35, accuracy: 30 }, serviceWorkers: 'block' });
  const page = await ctx.newPage(); page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  await page.goto(BASE); await page.waitForSelector('nav');
  const clipped = await page.evaluate(() => [...document.querySelectorAll('nav button')].filter((b) => b.scrollWidth > b.clientWidth + 0.5).map((b) => b.textContent));
  const widths = await page.evaluate(() => [...document.querySelectorAll('nav button')].map((b) => Math.round(b.getBoundingClientRect().width)));
  check(clipped.length === 0 && (await noOverflow(page)), 'barre de 6 onglets à 320 px : aucun libellé coupé', `${widths.join(' / ')} px`);
  await tab(page, 'terrain'); check(await noOverflow(page), 'Terrain (liste vide) : pas de débordement à 320 px'); await shot(page, '36-terrain-320');
  await capture(page); await tapAt(page, 95, 3); await tapAt(page, 85, -1);
  check(await noOverflow(page), 'relevé avec deux cibles : pas de débordement à 320 px'); await shot(page, '37-releve-320');
  await page.click('[data-act=calibStart]'); await tapAt(page, 60, 0); await tapAt(page, 120, 0); await page.waitForSelector('dialog [name=size]');
  check(await noOverflow(page), 'feuille d\'étalonnage : pas de débordement à 320 px');
  await page.click('dialog [data-act=closeSheet]');
  await page.click('[data-act=surveyExport]'); check(await noOverflow(page), 'feuille d\'export : pas de débordement à 320 px');
  await ctx.close();
}
{
  // --- thèmes : les dessins reprennent les couleurs du thème (variables CSS), rien ne déborde
  for (const [name, fn] of [['rouge', () => { s.theme = 'red'; }], ['e-ink', () => { s.theme = 'eink'; }], ['sable', () => { s.theme = 'sable'; }]]) {
    const { ctx, page } = await open(); await patchState(page, fn);
    await capture(page); await tapAt(page, 94, 3); await tapAt(page, 84, -1);
    const col = await page.evaluate(() => { const c = document.querySelector('svg[data-kind=top] circle.pt'); return getComputedStyle(c).fill; });
    check(await noOverflow(page) && /^rgb/.test(col), `thème ${name} : relevé affiché sans débordement, repères aux couleurs du thème`, col);
    await shot(page, `38-releve-${name}`);
    await ctx.close();
  }
}

console.log('\n14. Boussole (réglages) : cadran, étalonnage sur un cap connu ou une carte, effet sur le Terrain');
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
{
  const { ctx, page } = await open();
  await tab(page, 'plus');
  check(/Non étalonnée/.test(await text(page, '[data-act=compass]')) && /BOUSSOLE/.test(await text(page, '.screen')), 'Plus : rubrique Boussole, « non étalonnée » par défaut');
  await page.click('[data-act=compass]'); await page.waitForSelector('dialog[open] #dialRot');
  for (let i = 0; i < 5; i++) await orient(page, [270, 0, 0]);                     // à plat, haut de l'écran vers l'est
  await page.waitForFunction(() => /^90° est/.test(document.querySelector('#cmpHead').textContent));
  check(/^90° est/.test(await text(page, '#cmpHead')) && (await page.getAttribute('#dialRot', 'transform')) === 'rotate(-90)' && /capteur 90°/.test(await text(page, '#cmpSub')) && !/correction/.test(await text(page, '#cmpSub')), 'cadran : à plat, haut de l\'écran vers l\'est → 90° est, rose tournée de −90°');
  check(await page.evaluate(() => [...document.querySelectorAll('#dialRot text')].every((t) => /^rotate\(90 /.test(t.getAttribute('transform')))), 'cadran : les lettres N E S O restent droites quand la rose tourne');
  await shot(page, '40-boussole');
  for (let i = 0; i < 8; i++) await orient(page, [270, 90, 0]);                     // debout, caméra vers l'est : même cap
  check(/^90° est/.test(await text(page, '#cmpHead')), 'cadran : debout, caméra vers l\'est → toujours 90°');
  for (let i = 0; i < 8; i++) await orient(page, [300, 0, 0]);
  await page.waitForFunction(() => /^60° /.test(document.querySelector('#cmpHead').textContent));
  check(/^60° /.test(await text(page, '#cmpHead')) && (await page.getAttribute('#dialRot', 'transform')) === 'rotate(-60)', 'cadran : suit le téléphone (300° → cap 60°)');

  // --- étalonnage sur un cap connu : le capteur lit 84°, la référence est 87°
  for (let i = 0; i < 8; i++) await orient(page, [276, 0, 0]);
  await page.click('#cmpKnown'); await page.waitForFunction(() => /^84\.0°/.test(document.querySelector('#cmpRaw').textContent));
  await shot(page, '41-boussole-cap-connu');
  await page.click('#cmpGo'); check(/entre 0° et 360°/.test(await text(page, 'dialog .err')), 'cap connu : référence absente → message, rien n\'est enregistré');
  for (let i = 0; i < 4; i++) { await orient(page, [276, 0, 0]); await orient(page, [286, 0, 0]); }
  await page.fill('dialog [name=ref]', '87'); await page.click('#cmpGo');
  check(/bouge/.test(await text(page, 'dialog .err')) && (await state(page)).compass.src === '', 'cap connu : capteur instable (± 5°) → refusé, tiens le téléphone immobile');
  for (let i = 0; i < 8; i++) await orient(page, [276, 0, 0]);
  await page.click('#cmpGo');
  await page.waitForFunction(() => document.querySelector('#cmpStat'));
  let c = (await state(page)).compass;
  check(c.src === 'known' && c.offset === 3 && c.err === null && c.at > 0, 'cap connu 87° (capteur 84°) : correction +3.0° enregistrée', JSON.stringify(c));
  await page.waitForFunction(() => /^87° /.test(document.querySelector('#cmpHead').textContent));
  check(/capteur 84° · correction \+3\.0°/.test(await text(page, '#cmpSub')) && /Étalonnée : \+3\.0°/.test(await text(page, '#cmpStat')) && /Étalonnée : \+3\.0°/.test(await text(page, '[data-act=compass]')), 'cadran et rubrique Plus : 87° affiché, « capteur 84° · correction +3.0° »');

  // --- une grosse correction demande une confirmation
  await page.click('#cmpKnown'); await page.fill('dialog [name=ref]', '130'); await page.click('#cmpGo');
  check(/Correction de \+46\.0°/.test(await text(page, 'dialog .err')) && (await state(page)).compass.offset === 3, 'correction de +46° : demande de confirmation, ancien étalonnage conservé');
  await page.fill('dialog [name=ref]', '131'); await page.click('#cmpGo');
  check(/Correction de \+47\.0°/.test(await text(page, 'dialog .err')) && (await state(page)).compass.offset === 3, 'la référence change → la confirmation est redemandée');
  await page.click('#cmpGo'); await page.waitForFunction(() => document.querySelector('#cmpStat'));
  check((await state(page)).compass.offset === 47, 'confirmation → correction +47° appliquée');
  await page.click('#cmpReset');
  check((await state(page)).compass.src === '' && /Non étalonnée/.test(await text(page, '#cmpStat')) && (await page.locator('#cmpReset').count()) === 0, 'remise à zéro : cap brut du capteur, bouton retiré');

  // --- étalonnage sur un repère de la carte : GPS simulé (48.856613, 2.352222 ± 25 m), repère à 1000 m au cap 87.3°
  const mark = await page.evaluate(async () => { const C = await import('./js/compass.js'); return C.destination({ lat: 48.856613, lon: 2.352222 }, 87.3, 1000); });
  const txt = `${mark.lat.toFixed(6)}, ${mark.lon.toFixed(6)}`;
  await page.click('#cmpMap');
  await page.fill('dialog [name=mark]', 'abc');
  check(/illisibles/.test(await text(page, '#cmpMarkInfo')), 'repère : coordonnées illisibles signalées pendant la saisie');
  await page.fill('dialog [name=mark]', txt);
  await page.waitForFunction(() => /à 1000 m, cap réel 87\.3°/.test(document.querySelector('#cmpMarkInfo').textContent));
  check(/Position : ± 25 m/.test(await text(page, '#cmpGps')) && /± 1\.[45]°/.test(await text(page, '#cmpMarkInfo')), 'repère : distance, cap réel et erreur attendue calculés depuis la position GPS', await text(page, '#cmpMarkInfo'));
  await shot(page, '42-boussole-carte');
  await page.click('#cmpGo'); check(/Vise d'abord/.test(await text(page, 'dialog .err')), 'repère : étalonner sans avoir visé → message');
  await page.click('#cmpAim'); await page.waitForSelector('#cam[open]');
  await page.waitForFunction(() => document.querySelector('#camVideo').videoWidth > 0);
  check(/Viser le repère/.test(await text(page, '#cam .cam-h')) && (await page.locator('#cam input[type=file]').count()) === 0 && /Fixer le cap/.test(await text(page, '#camShoot')), 'viseur de visée : titre « Viser le repère », pas de photo ni de galerie, bouton « Fixer le cap »');
  for (let i = 0; i < 6; i++) await orient(page, [275.9, 90, 0]);                   // le capteur lit 84.1° pour un cap réel de 87.3°
  await page.waitForFunction(() => /Cap du capteur 84°/.test(document.querySelector('#camInfo').textContent) && /± \d+ m/.test(document.querySelector('#camGps').textContent));
  await shot(page, '43-viseur-reperage');
  await page.click('#camShoot'); await page.waitForFunction(() => !document.querySelector('#cam').open);
  check(/84\.1°/.test(await text(page, '#cmpRaw')) && /Fixé · dispersion ± 0\.0°/.test(await text(page, '#cmpFix')) && (await state(page)).surveys.length === 0, 'visée : cap brut 84.1° fixé, aucun relevé ni photo créés');
  await page.click('#cmpGo'); await page.waitForFunction(() => document.querySelector('#cmpStat'));
  c = (await state(page)).compass;
  check(c.src === 'map' && c.offset === 3.2 && c.err > 1.4 && c.err < 1.7, 'repère sur la carte : correction +3.2° (± 1.5° attendu) enregistrée', JSON.stringify(c));
  check(/repère sur la carte \(nord géographique\)/.test(await text(page, '#cmpStat')) && /nord géographique/.test(await text(page, 'dialog .sub[role=status]')), 'la feuille dit que les relevés indiquent désormais le nord géographique');
  await page.click('dialog [data-act=closeSheet]');

  // --- le relevé du Terrain utilise le cap corrigé et le dit
  await capture(page, [270, 90, 0]);                                                // capteur : 90° brut → 93.2° corrigé
  let sv = await lastSurvey(page);
  check(near(sv.heading, 93.2, 0.02) && sv.geo === true && sv.src === 'sensors', 'relevé : cap enregistré corrigé (90° brut → 93.2°), marqué « nord géographique »', `${sv.heading}`);
  await tapAt(page, 94, 3);
  check(/nord géographique/.test(await page.locator('svg[data-kind=top]').innerHTML()) && !/nord magnétique/.test(await page.locator('svg[data-kind=top]').innerHTML()), 'vue de dessus : « nord géographique »');
  await page.click('[data-act=surveySheet]');
  check(/nord géographique/.test(await text(page, 'dialog .sub')), 'réglages du relevé : cap « depuis le nord géographique »');
  await page.click('dialog [data-act=closeSheet]');
  await page.click('[data-act=surveyExport]');
  check(/nord géographique/.test(await text(page, 'dialog')), 'export : « nord géographique » annoncé');
  await page.click('dialog [data-act=closeSheet]');

  // --- sauvegarde : l'étalonnage reste dans l'appareil, le relevé garde sa mention
  await page.click('[data-act=closeSurvey]'); await tab(page, 'plus'); await page.click('[data-act=backup]');
  const bk = await saveDl(page, 'dialog [data-act=doBackup][data-how=download]', 'e2e-boussole-backup.json');
  const raw = bk.buf.toString('utf8'), j = JSON.parse(raw);
  check(!/compass|"offset"/.test(raw) && j.data.surveys.length === 1 && j.data.surveys[0].geo === true, 'sauvegarde : pas d\'étalonnage de boussole (propre à l\'appareil), le relevé garde « géographique »');
  await page.click('dialog [data-act=closeSheet]');
  await page.click('[data-act=backup]'); await page.setInputFiles('dialog [name=file]', join(SHOTS || '/tmp', 'e2e-boussole-backup.json'));
  await page.waitForFunction(() => /relevé\(s\) du Terrain/.test(document.querySelector('dialog #rst').textContent));
  await page.click('dialog button[type=submit]'); await page.waitForTimeout(300);
  c = (await state(page)).compass;
  check(c.src === 'map' && c.offset === 3.2 && (await state(page)).surveys[0].geo === true && /Étalonnée : \+3\.2°/.test(await text(page, '[data-act=compass]')), 'restauration : l\'étalonnage de cet appareil est conservé, le relevé aussi', JSON.stringify(c));

  // --- rechargement : l'étalonnage persiste ; remise à zéro → relevés suivants en nord magnétique
  await page.reload(); await page.waitForSelector('nav'); await tab(page, 'plus');
  check(/Étalonnée : \+3\.2°/.test(await text(page, '[data-act=compass]')), 'après rechargement : étalonnage conservé');
  await page.click('[data-act=compass]'); await page.waitForSelector('#cmpReset'); await page.click('#cmpReset'); await page.click('dialog [data-act=closeSheet]');
  await capture(page, [270, 90, 0]); sv = await lastSurvey(page);
  await tapAt(page, 94, 3);
  check(near(sv.heading, 90, 0.02) && !('geo' in sv) && /nord magnétique/.test(await page.locator('svg[data-kind=top]').innerHTML()), 'sans étalonnage : cap brut (90°), pas de mention géographique, « nord magnétique »');
  await ctx.close();
}
{
  // --- repli sans caméra : compte à rebours de 3 s, puis cap fixé ; repère trop proche refusé
  const { ctx, page } = await open();
  await tab(page, 'plus'); await page.click('[data-act=compass]'); await page.waitForSelector('dialog[open] #dialRot');
  const near_ = await page.evaluate(async () => { const C = await import('./js/compass.js'); return C.destination({ lat: 48.856613, lon: 2.352222 }, 10, 120); });
  await page.waitForFunction(() => /indisponibles/.test(document.querySelector('#cmpSub').textContent), null, { timeout: 5000 });
  check(/Capteurs d'orientation indisponibles/.test(await text(page, '#cmpSub')), 'sans capteur d\'orientation : message clair dans la boussole');
  await page.click('#cmpMap'); await page.fill('dialog [name=mark]', `${near_.lat.toFixed(6)}, ${near_.lon.toFixed(6)}`);
  await page.click('#cmpNoCam'); await page.waitForTimeout(3300);
  check(/indisponibles/.test(await text(page, 'dialog .err')) && (await page.locator('#cmpNoCam').isEnabled()), 'repli sans caméra : pas de capteur → message, bouton réutilisable');
  for (let i = 0; i < 6; i++) await orient(page, [350, 90, 0]);                     // capteur : 10° brut
  await page.click('#cmpNoCam');
  check(/^3$/.test((await text(page, '#cmpNoCam')).trim()), 'repli sans caméra : compte à rebours de 3 secondes (le doigt ne fait pas bouger le cap)');
  await page.waitForFunction(() => /Fixé/.test(document.querySelector('#cmpFix').textContent), null, { timeout: 6000 });
  await page.click('#cmpGo');
  check(/trop proche/.test(await text(page, 'dialog .err')) && /plus de 310 m/.test(await text(page, 'dialog .err')) && (await state(page)).compass.src === '', 'repère à 120 m avec un GPS à ± 25 m : refusé, « plus de 310 m »', await text(page, 'dialog .err'));
  await page.click('#cmpBack'); await page.click('dialog [data-act=closeSheet]');
  await ctx.close();
}
{
  // --- petit écran et thèmes
  const small = await browser.newContext({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block', permissions: ['camera', 'geolocation'], geolocation: { latitude: 48.85, longitude: 2.35, accuracy: 30 } });
  const page = await small.newPage();
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  await page.goto(BASE); await page.waitForSelector('nav');
  await patchState(page, () => { s.theme = 'sable'; });
  await tab(page, 'plus'); await page.click('[data-act=compass]'); await page.waitForSelector('#dialRot');
  for (let i = 0; i < 5; i++) await orient(page, [270, 0, 0]);
  const fill = await page.evaluate(() => getComputedStyle(document.querySelector('#dialRot text')).fill);
  check(await noOverflow(page) && /^rgb/.test(fill), 'boussole à 320 px, thème sable : rien ne déborde, cadran aux couleurs du thème', fill);
  await shot(page, '44-boussole-sable-320');
  await page.click('#cmpKnown'); const o1 = await noOverflow(page);
  await page.click('#cmpBack'); await page.click('#cmpMap'); const o2 = await noOverflow(page);
  await page.click('#cmpAim'); await page.waitForSelector('#cam[open]');
  const o3 = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.querySelector('#cam').scrollWidth <= window.innerWidth);
  check(o1 && o2 && o3, 'cap connu, repère de la carte et viseur de visée à 320 px : pas de débordement');
  await small.close();
}

console.log(`\n${problems.length ? 'Erreurs de page :\n  ' + problems.join('\n  ') + '\n' : ''}`);
check(problems.length === 0, 'aucune erreur JavaScript ni erreur console pendant tout le parcours');
await browser.close(); server.close();
console.log(`\n${total - fails}/${total} contrôles réussis${fails ? ' — ' + fails + ' ÉCHEC(S)' : ''}`);
process.exit(fails ? 1 : 0);
