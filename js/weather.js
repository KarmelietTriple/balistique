// Météo par position (Open-Meteo, sans clé ni compte) — module pur, sans DOM.
// Seules les coordonnées, arrondies à 0.01° (≈ 1 km), sont envoyées au service, et seulement quand
// l'utilisateur choisit « Ma position » ou appuie sur « Actualiser ».
export const API = 'https://api.open-meteo.com/v1/forecast';
const CURRENT = 'temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m';

export class WeatherError extends Error {}

export const round2 = (x) => Math.round(x * 100) / 100;

export function url(lat, lon) {
  const q = new URLSearchParams({
    latitude: round2(lat).toFixed(2), longitude: round2(lon).toFixed(2),
    current: CURRENT, wind_speed_unit: 'ms', timezone: 'auto'
  });
  return `${API}?${q}`;
}

const inRange = (x, a, b) => typeof x === 'number' && Number.isFinite(x) && x >= a && x <= b;

// Réponse Open-Meteo → conditions du calcul. T en °C, P = pression de station en hPa, RH en %.
// Le vent (10 m, maille de plusieurs km) n'est qu'indicatif ; direction = d'où il vient, depuis le nord.
export function parse(json) {
  const c = json && json.current;
  if (!c || typeof c !== 'object') throw new WeatherError('Réponse du service météo inattendue.');
  const { temperature_2m: T, relative_humidity_2m: RH, surface_pressure: P } = c;
  if (!inRange(T, -50, 60) || !inRange(RH, 0, 100) || !inRange(P, 300, 1100)) throw new WeatherError('Le service météo a renvoyé des valeurs incomplètes.');
  const wOk = inRange(c.wind_speed_10m, 0, 100) && inRange(c.wind_direction_10m, 0, 360);
  return {
    T: Math.round(T * 10) / 10, P: Math.round(P * 10) / 10, RH: Math.round(RH),
    windSpeed: wOk ? Math.round(c.wind_speed_10m * 10) / 10 : null,
    windDir: wOk ? Math.round(c.wind_direction_10m) % 360 : null,
    elev: inRange(json.elevation, -500, 9000) ? Math.round(json.elevation) : null,
    time: typeof c.time === 'string' ? c.time : null          // heure locale du point (timezone=auto)
  };
}

export async function fetchWeather(lat, lon, { fetchFn = globalThis.fetch, timeoutMs = 10000 } = {}) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try { r = await fetchFn(url(lat, lon), { signal: ctl.signal }); }
  catch { throw new WeatherError('Pas de connexion au service météo. Les dernières valeurs sont conservées.'); }
  finally { clearTimeout(timer); }
  if (!r.ok) throw new WeatherError(`Service météo indisponible (code ${r.status}).`);
  let json;
  try { json = await r.json(); } catch { throw new WeatherError('Réponse du service météo illisible.'); }
  return parse(json);
}

// Direction du vent dans le repère du calculateur : 0 = de face, 90 = de la droite.
// windFrom = d'où vient le vent (° depuis le nord), azimuth = cap de tir (° depuis le nord).
export const relWind = (windFrom, azimuth) => ((Math.round(windFrom - azimuth) % 360) + 360) % 360;

const POINTS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
export const compassName = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
