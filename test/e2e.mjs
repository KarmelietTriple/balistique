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

const browser = await chromium.launch();
const problems = [];
async function open({ geo = true, offline = false, sw = false, share = false, mock = 'ok' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, acceptDownloads: true, serviceWorkers: sw ? 'allow' : 'block',
    ...(geo ? { geolocation: { latitude: 48.856613, longitude: 2.352222, accuracy: 25 }, permissions: ['geolocation'] } : {})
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
  check((await page.locator('nav button').count()) === 5, "5 onglets (aucun onglet ajouté : l'étape 4 passera à 6)");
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

console.log(`\n${problems.length ? 'Erreurs de page :\n  ' + problems.join('\n  ') + '\n' : ''}`);
check(problems.length === 0, 'aucune erreur JavaScript ni erreur console pendant tout le parcours');
await browser.close(); server.close();
console.log(`\n${total - fails}/${total} contrôles réussis${fails ? ' — ' + fails + ' ÉCHEC(S)' : ''}`);
process.exit(fails ? 1 : 0);
