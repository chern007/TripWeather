// API Services for Weather Route App

const OSRM_BASE_URL = 'https://router.project-osrm.org';
const OPEN_METEO_GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const OPEN_METEO_WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const RAINVIEWER_API_URL = 'https://api.rainviewer.com/public/weather-maps.json';

const NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';

/**
 * Available Open-Meteo weather models well-suited for Spain & Europe
 */
export const WEATHER_MODELS = [
  { id: 'best_match', label: 'Automático (ICON-EU / ECMWF)' },
  { id: 'icon_eu', label: 'ICON-EU (7 km · Europa)' },
  { id: 'ecmwf_ifs025', label: 'ECMWF IFS (Europeo)' },
  { id: 'meteofrance_seamless', label: 'Météo-France (ARPEGE/AROME)' }
];

/**
 * Geocode a location name or full street address to coordinates using Nominatim (OpenStreetMap)
 * with automatic fallback to Open-Meteo Geocoding.
 * Supports street addresses (e.g. "Calle Madres de la Plaza de Mayo número 10, Rivas-Vaciamadrid")
 * @param {string} query - Full address, street, city or location name
 * @returns {Promise<{lat: number, lon: number, name: string, country: string, admin1: string} | null>}
 */
export async function geocodeLocation(query) {
  if (!query || !query.trim()) return null;

  const rawQuery = query.trim();

  // Normalize Spanish address expressions like "número 10", "nº 10", "num 10" into "10"
  const cleanedQuery = rawQuery
    .replace(/(?:^|\s)(?:número|numero|núm\.?|num\.?|nº|n°)\s*(\d+)/gi, ' $1')
    .trim();

  // 1. Try Nominatim (OpenStreetMap) for precise street-level & city geocoding
  try {
    const nominatimUrl = `${NOMINATIM_BASE_URL}/search?format=json&q=${encodeURIComponent(cleanedQuery)}&addressdetails=1&limit=5&accept-language=es`;
    const response = await fetch(nominatimUrl, {
      headers: {
        'User-Agent': 'TripWeatherApp/1.0 (https://github.com/chern007/TripWeather)'
      }
    });

    if (response.ok) {
      const results = await response.json();
      if (results && results.length > 0) {
        const r = results[0];
        const addr = r.address || {};
        const street = addr.road || addr.pedestrian || addr.street || addr.footway || addr.cycleway || addr.path || '';
        const houseNumber = addr.house_number || '';
        const city = addr.city || addr.town || addr.village || addr.municipality || addr.hamlet || addr.suburb || '';
        const state = addr.state || addr.province || addr.region || '';
        const country = addr.country || '';

        let name = '';
        if (street) {
          name = `${houseNumber ? houseNumber + ', ' : ''}${street}${city ? ', ' + city : ''}`;
        } else if (city) {
          name = `${city}${state && state !== city ? ', ' + state : ''}`;
        } else if (r.name) {
          name = `${r.name}${city ? ', ' + city : ''}`;
        } else {
          name = r.display_name.split(',').slice(0, 2).join(',').trim();
        }

        return {
          lat: parseFloat(r.lat),
          lon: parseFloat(r.lon),
          name: name || rawQuery,
          displayName: r.display_name,
          country,
          admin1: state
        };
      }
    }
  } catch (err) {
    console.warn('Nominatim geocoding failed, trying Open-Meteo fallback:', err);
  }

  // 2. Fallback to Open-Meteo Geocoding API for general city/locality names
  try {
    let fallbackQuery = rawQuery;
    if (fallbackQuery.includes(',')) {
      const parts = fallbackQuery.split(',').map(p => p.trim()).filter(Boolean);
      // Try last part as city if multiple parts exist
      fallbackQuery = parts[parts.length - 1] || rawQuery;
    }

    const openMeteoResponse = await fetch(
      `${OPEN_METEO_GEOCODING_URL}?name=${encodeURIComponent(fallbackQuery)}&count=5&language=es&format=json`
    );
    if (openMeteoResponse.ok) {
      const data = await openMeteoResponse.json();
      if (data.results && data.results.length > 0) {
        const result = data.results[0];
        return {
          lat: result.latitude,
          lon: result.longitude,
          name: result.name,
          country: result.country || '',
          admin1: result.admin1 || ''
        };
      }
    }
  } catch (fallbackErr) {
    console.error('Open-Meteo fallback geocoding error:', fallbackErr);
  }

  return null;
}

/**
 * Reverse geocode coordinates to a human-friendly name using Nominatim
 * @param {number} lat
 * @param {number} lon
 * @returns {Promise<{name: string, country: string, admin1: string} | null>}
 */
export async function reverseGeocodeLocation(lat, lon) {
  try {
    const url = `${NOMINATIM_BASE_URL}/reverse?format=json&lat=${lat}&lon=${lon}&zoom=16&addressdetails=1&accept-language=es`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'TripWeatherApp/1.0 (https://github.com/chern007/TripWeather)'
      }
    });
    if (res.ok) {
      const data = await res.json();
      const addr = data.address || {};
      const street = addr.road || addr.pedestrian || addr.street || '';
      const city = addr.city || addr.town || addr.village || addr.municipality || '';
      const state = addr.state || addr.province || '';
      let name = '';
      if (street) {
        name = `${street}${city ? ', ' + city : ''}`;
      } else if (city) {
        name = `${city}${state && state !== city ? ', ' + state : ''}`;
      } else if (data.name) {
        name = data.name;
      } else {
        name = data.display_name?.split(',').slice(0, 2).join(',').trim() || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
      }
      return {
        name,
        country: addr.country || '',
        admin1: state
      };
    }
  } catch (err) {
    console.warn('Reverse geocode error:', err);
  }
  return null;
}


/**
 * Parse coordinates from string format "lat, lon" or "lat,lon"
 * @param {string} input 
 * @returns {{lat: number, lon: number} | null}
 */
export function parseCoordinates(input) {
  const match = input.match(/^(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)$/);
  if (match) {
    const lat = parseFloat(match[1]);
    const lon = parseFloat(match[2]);
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return { lat, lon, name: `${lat.toFixed(4)}, ${lon.toFixed(4)}` };
    }
  }
  return null;
}

/**
 * Snap a geographic coordinate to the nearest drivable road using OSRM Nearest service
 * @param {number} lat
 * @param {number} lon
 * @returns {Promise<{lat: number, lon: number, roadName: string, distance: number} | null>}
 */
export async function snapToRoad(lat, lon) {
  try {
    const response = await fetch(
      `${OSRM_BASE_URL}/nearest/v1/driving/${lon},${lat}?number=1`
    );
    if (!response.ok) return null;
    const data = await response.json();

    if (data.code === 'Ok' && data.waypoints && data.waypoints.length > 0) {
      const wp = data.waypoints[0];
      return {
        lat: wp.location[1],
        lon: wp.location[0],
        roadName: wp.name || '',
        distance: typeof wp.distance === 'number' ? wp.distance : 0
      };
    }
    return null;
  } catch (error) {
    console.warn('OSRM snapToRoad error:', error);
    return null;
  }
}

/**
 * Get route from OSRM between waypoints
 * @param {Array<{lat: number, lon: number}>} waypoints 
 * @returns {Promise<{geometry: Array, legGeometries: Array, legs: Array, duration: number, distance: number} | null>}
 */
export async function getRoute(waypoints) {
  if (waypoints.length < 2) return null;

  try {
    const coordinates = waypoints.map(wp => `${wp.lon},${wp.lat}`).join(';');
    const response = await fetch(
      `${OSRM_BASE_URL}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=true`
    );
    const data = await response.json();

    if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      const overviewGeometry = route.geometry.coordinates.map(coord => [coord[1], coord[0]]); // Convert [lon, lat] to [lat, lon]

      // Extract per-leg geometries AND real cumulative step durations/distances from OSRM steps
      const legGeometries = [];
      const timedGeometry = [];
      const cumulativeDurations = []; // Raw OSRM seconds at each vertex of timedGeometry
      const cumulativeDistances = []; // Kilometers at each vertex of timedGeometry
      let accDuration = 0;
      let accDistance = 0;

      for (const leg of route.legs || []) {
        const legCoords = [];
        if (leg.steps && leg.steps.length > 0) {
          for (const step of leg.steps) {
            const stepCoords = step.geometry?.coordinates || [];
            if (stepCoords.length === 0) continue;

            const stepPoints = stepCoords.map(c => [c[1], c[0]]);
            const stepSegDists = [];
            let stepTotalDist = 0;
            for (let k = 1; k < stepPoints.length; k++) {
              const d = haversineDistance(
                stepPoints[k - 1][0], stepPoints[k - 1][1],
                stepPoints[k][0], stepPoints[k][1]
              );
              stepSegDists.push(d);
              stepTotalDist += d;
            }

            const stepDur = typeof step.duration === 'number' ? step.duration : 0;

            for (let k = 0; k < stepPoints.length; k++) {
              const [lat, lon] = stepPoints[k];
              const prevLeg = legCoords[legCoords.length - 1];
              if (!prevLeg || prevLeg[0] !== lat || prevLeg[1] !== lon) {
                legCoords.push([lat, lon]);
              }

              if (k === 0) {
                const prevTimed = timedGeometry[timedGeometry.length - 1];
                if (!prevTimed || prevTimed[0] !== lat || prevTimed[1] !== lon) {
                  timedGeometry.push([lat, lon]);
                  cumulativeDurations.push(accDuration);
                  cumulativeDistances.push(accDistance);
                }
              } else {
                const segDist = stepSegDists[k - 1];
                const segDur = stepTotalDist > 0
                  ? stepDur * (segDist / stepTotalDist)
                  : stepDur / (stepPoints.length - 1);
                accDuration += segDur;
                accDistance += segDist;

                const prevTimed = timedGeometry[timedGeometry.length - 1];
                if (!prevTimed || prevTimed[0] !== lat || prevTimed[1] !== lon) {
                  timedGeometry.push([lat, lon]);
                  cumulativeDurations.push(accDuration);
                  cumulativeDistances.push(accDistance);
                } else {
                  cumulativeDurations[cumulativeDurations.length - 1] = accDuration;
                  cumulativeDistances[cumulativeDistances.length - 1] = accDistance;
                }
              }
            }
          }
        }
        legGeometries.push(legCoords);
      }

      const useTimed = timedGeometry.length >= 2 && accDuration > 0;
      const finalGeometry = useTimed ? timedGeometry : overviewGeometry;

      // Build fallback cumulative distances/durations if steps geometry was unavailable
      let finalCumDistances = cumulativeDistances;
      let finalCumDurations = cumulativeDurations;
      if (!useTimed) {
        finalCumDistances = [0];
        for (let i = 1; i < finalGeometry.length; i++) {
          const d = haversineDistance(
            finalGeometry[i - 1][0], finalGeometry[i - 1][1],
            finalGeometry[i][0], finalGeometry[i][1]
          );
          finalCumDistances.push(finalCumDistances[i - 1] + d);
        }
        const totalDist = finalCumDistances[finalCumDistances.length - 1] || 1;
        finalCumDurations = finalCumDistances.map(d => (d / totalDist) * route.duration);
      }

      return {
        geometry: finalGeometry,
        cumulativeDurations: finalCumDurations,
        cumulativeDistances: finalCumDistances,
        legGeometries: legGeometries.some(g => g.length >= 2) ? legGeometries : [finalGeometry],
        legs: route.legs,
        duration: route.duration, // in seconds
        distance: route.distance // in meters
      };
    }
    return null;
  } catch (error) {
    console.error('Routing error:', error);
    return null;
  }
}

/**
 * Fetch available live rain radar frames (past ~2 hours) from RainViewer (free, CORS-open).
 * Uses 512px tiles with Universal Blue (color=2) and maxNativeZoom=7 (free tier cap).
 * @returns {Promise<Array<{tileUrl: string, timestamp: number}> | null>}
 */
export async function getRainViewerRadarFrames() {
  try {
    const response = await fetch(RAINVIEWER_API_URL);
    if (!response.ok) return null;
    const data = await response.json();
    const pastFrames = data?.radar?.past;
    if (!data?.host || !Array.isArray(pastFrames) || pastFrames.length === 0) {
      return null;
    }
    return pastFrames.map(frame => ({
      tileUrl: `${data.host}${frame.path}/512/{z}/{x}/{y}/2/1_1.png`,
      timestamp: frame.time
    }));
  } catch (error) {
    console.warn('RainViewer radar fetch error:', error);
    return null;
  }
}

/**
 * Classify driving conditions & severity from rich Open-Meteo weather metrics.
 * Single source of truth for route segment colors, alerts, and marker filtering.
 */
export function classifyDrivingCondition(weather) {
  if (!weather) {
    return {
      severity: 'clear',
      rank: 0,
      color: '#22c55e',
      label: 'Sin datos',
      alerts: []
    };
  }

  const code = weather.weatherCode;
  const precip = weather.precipitation ?? 0;
  const snowfall = weather.snowfall ?? 0;
  const temp = weather.temperature ?? 15;
  const gusts = weather.windGusts ?? 0;
  const visibility = weather.visibility;

  const alerts = [];

  const isStorm = [95, 96, 97, 99].includes(code);
  const isSnowOrFreezing = [56, 57, 66, 67, 71, 73, 75, 77, 85, 86].includes(code) || snowfall > 0;
  const isIceRisk = temp <= 1.5 && (precip > 0 || code >= 45);
  const isHeavyRain = precip >= 2.5;
  const isVeryStrongWind = gusts >= 70;
  const isStrongWind = gusts >= 50 && gusts < 70;
  const isFog = code === 45 || code === 48 || (typeof visibility === 'number' && visibility < 1000);
  const isModerateRain = precip >= 0.5 || [61, 63, 65, 80, 81, 82].includes(code);
  const isLightRain = precip > 0 || [51, 53, 55].includes(code);

  if (isStorm) alerts.push({ type: 'storm', icon: '⛈️', text: 'Tormenta' });
  if (isSnowOrFreezing) alerts.push({ type: 'snow', icon: '❄️', text: 'Nieve / lluvia helada' });
  if (isIceRisk && !isSnowOrFreezing) alerts.push({ type: 'ice', icon: '🧊', text: 'Riesgo de hielo en calzada' });
  if (isHeavyRain) alerts.push({ type: 'heavy_rain', icon: '🌧️', text: 'Lluvia intensa' });
  if (isVeryStrongWind) alerts.push({ type: 'wind_danger', icon: '💨', text: `Rachas muy fuertes (${Math.round(gusts)} km/h)` });
  else if (isStrongWind) alerts.push({ type: 'wind_strong', icon: '💨', text: `Rachas fuertes (${Math.round(gusts)} km/h)` });
  if (isFog) {
    const visText = typeof visibility === 'number' && visibility < 1000
      ? `Niebla (visib. ${Math.round(visibility)} m)`
      : 'Niebla / baja visibilidad';
    alerts.push({ type: 'fog', icon: '🌫️', text: visText });
  }

  if (isStorm || isSnowOrFreezing || isIceRisk || isHeavyRain || isVeryStrongWind) {
    return {
      severity: 'danger',
      rank: 4,
      color: '#ef4444',
      label: alerts[0]?.text || 'Condiciones adversas',
      alerts
    };
  }

  if (isModerateRain || isStrongWind) {
    return {
      severity: 'rain',
      rank: 3,
      color: '#f97316',
      label: isModerateRain ? 'Lluvia moderada' : `Viento fuerte (${Math.round(gusts)} km/h)`,
      alerts
    };
  }

  if (isFog) {
    return {
      severity: 'fog',
      rank: 2,
      color: '#a855f7',
      label: 'Niebla / baja visibilidad',
      alerts
    };
  }

  if (isLightRain) {
    return {
      severity: 'light',
      rank: 1,
      color: '#fbbf24',
      label: 'Llovizna / chispea',
      alerts
    };
  }

  return {
    severity: 'clear',
    rank: 0,
    color: '#22c55e',
    label: 'Seco / sin avisos',
    alerts
  };
}

/**
 * Interpolate instantaneous and preceding-hour accumulated Open-Meteo hourly variables
 * at an exact Date timestamp (UTC unixtime — immune to Peninsula/Canarias/DST offsets).
 */
function extractWeatherAtTimestamp(hourly, targetDate) {
  if (!hourly || !Array.isArray(hourly.time) || hourly.time.length === 0) {
    return null;
  }

  const times = hourly.time; // Unix timestamps in seconds (UTC)
  const targetTs = targetDate.getTime() / 1000;

  // Find bracketing indices i0 <= targetTs <= i1
  let i0 = 0;
  if (targetTs <= times[0]) {
    i0 = 0;
  } else if (targetTs >= times[times.length - 1]) {
    i0 = times.length - 1;
  } else {
    for (let i = 0; i < times.length - 1; i++) {
      if (times[i] <= targetTs && targetTs <= times[i + 1]) {
        i0 = i;
        break;
      }
    }
  }
  const i1 = Math.min(i0 + 1, times.length - 1);
  const span = times[i1] - times[i0];
  const frac = span > 0 ? Math.max(0, Math.min(1, (targetTs - times[i0]) / span)) : 0;

  const lerp = (arr) => {
    if (!Array.isArray(arr)) return null;
    const v0 = arr[i0];
    const v1 = arr[i1];
    if (v0 == null && v1 == null) return null;
    if (v0 == null) return v1;
    if (v1 == null) return v0;
    return v0 + frac * (v1 - v0);
  };

  // In Open-Meteo, hourly precipitation/snowfall are sums over the PRECEDING hour (T_{k-1}, T_k].
  // So if passing between 14:05 and 15:00, the active precipitation bucket is index i1 (15:00).
  const accumIdx = (frac > 0.05 && i1 > i0) ? i1 : i0;
  const nearestIdx = frac >= 0.5 ? i1 : i0;

  const temperature = lerp(hourly.temperature_2m);
  if (temperature == null) return null;

  const apparentTemperature = lerp(hourly.apparent_temperature);
  const windSpeed = lerp(hourly.wind_speed_10m);
  const windGusts = lerp(hourly.wind_gusts_10m);
  const visibility = lerp(hourly.visibility);

  const precipitation = hourly.precipitation?.[accumIdx] ?? hourly.precipitation?.[i0] ?? 0;
  const snowfall = hourly.snowfall?.[accumIdx] ?? hourly.snowfall?.[i0] ?? 0;
  const precipitationProbability = hourly.precipitation_probability?.[accumIdx]
    ?? hourly.precipitation_probability?.[nearestIdx]
    ?? null;
  const weatherCode = hourly.weather_code?.[accumIdx] ?? hourly.weather_code?.[nearestIdx] ?? 0;
  const isDayRaw = hourly.is_day?.[nearestIdx];
  const isDay = isDayRaw == null ? true : Boolean(isDayRaw);

  const weather = {
    temperature,
    apparentTemperature: apparentTemperature ?? temperature,
    precipitation: Number(precipitation.toFixed(2)),
    snowfall: Number(snowfall.toFixed(2)),
    precipitationProbability: precipitationProbability != null ? Math.round(precipitationProbability) : null,
    weatherCode,
    windSpeed: windSpeed != null ? Math.round(windSpeed) : null,
    windGusts: windGusts != null ? Math.round(windGusts) : null,
    visibility: visibility != null ? Math.round(visibility) : null,
    isDay
  };

  return {
    ...weather,
    condition: classifyDrivingCondition(weather)
  };
}

/**
 * Fetch a batch of coordinates from Open-Meteo in a single HTTP request
 */
async function fetchOpenMeteoBatch(chunkPoints, startDateUtc, endDateUtc, model) {
  const latitudes = chunkPoints.map(p => p.lat.toFixed(4)).join(',');
  const longitudes = chunkPoints.map(p => p.lon.toFixed(4)).join(',');
  const hourlyVars = [
    'temperature_2m',
    'apparent_temperature',
    'precipitation',
    'precipitation_probability',
    'weather_code',
    'wind_speed_10m',
    'wind_gusts_10m',
    'visibility',
    'snowfall',
    'is_day'
  ].join(',');

  let url = `${OPEN_METEO_WEATHER_URL}?latitude=${latitudes}&longitude=${longitudes}` +
    `&hourly=${hourlyVars}&start_date=${startDateUtc}&end_date=${endDateUtc}` +
    `&timeformat=unixtime&timezone=UTC`;

  if (model && model !== 'best_match') {
    url += `&models=${encodeURIComponent(model)}`;
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Open-Meteo HTTP ${response.status}`);
  }
  const data = await response.json();
  return Array.isArray(data) ? data : [data];
}

/**
 * Get weather for multiple points along a route using Open-Meteo's multi-location batch API
 * (1 single HTTP request for almost all routes instead of N parallel requests).
 * Automatically falls back to best_match if a regional model has no coverage for the target dates.
 * @param {Array<{lat: number, lon: number, time: Date}>} points
 * @param {string} model - Open-Meteo model ID (default 'best_match')
 * @returns {Promise<Array<{lat: number, lon: number, time: Date, weather: object}>>}
 */
export async function getWeatherForRoute(points, model = 'best_match') {
  if (!points || points.length === 0) return [];

  // Compute UTC date range with ±1 day buffer for midnight/timezone safety
  const timestamps = points.map(p => p.time.getTime());
  const minDate = new Date(Math.min(...timestamps) - 24 * 3600 * 1000);
  const maxDate = new Date(Math.max(...timestamps) + 24 * 3600 * 1000);
  const startDateUtc = minDate.toISOString().slice(0, 10);
  const endDateUtc = maxDate.toISOString().slice(0, 10);

  const CHUNK_SIZE = 45;
  const results = [];

  for (let start = 0; start < points.length; start += CHUNK_SIZE) {
    const chunk = points.slice(start, start + CHUNK_SIZE);
    try {
      let locations = await fetchOpenMeteoBatch(chunk, startDateUtc, endDateUtc, model);
      let chunkWeather = chunk.map((point, idx) =>
        extractWeatherAtTimestamp(locations[idx]?.hourly, point.time)
      );

      // If a specific regional model (e.g. icon_eu 5-day horizon) returned no data, retry with best_match
      if (model && model !== 'best_match' && chunkWeather.every(w => w === null)) {
        locations = await fetchOpenMeteoBatch(chunk, startDateUtc, endDateUtc, 'best_match');
        chunkWeather = chunk.map((point, idx) =>
          extractWeatherAtTimestamp(locations[idx]?.hourly, point.time)
        );
      }

      for (let idx = 0; idx < chunk.length; idx++) {
        results.push({
          ...chunk[idx],
          weather: chunkWeather[idx]
        });
      }
    } catch (error) {
      console.error('Batch weather error:', error);
      for (const point of chunk) {
        results.push({ ...point, weather: null });
      }
    }
  }

  return results;
}

/**
 * Sample points along the route using real OSRM step durations (not constant-speed approximation).
 * @param {object|Array<[number, number]>} routeOrGeometry - Full route object from getRoute() or [lat, lon] array
 * @param {number} adjustedDuration - Total adjusted duration in seconds
 * @param {Date} startTime - Trip start time
 * @param {number} intervalMinutes - Target sampling interval in minutes (default 15)
 * @param {number} timeMultiplier - Speed multiplier applied to step durations (default 1.0)
 * @returns {Array<{lat: number, lon: number, time: Date, elapsedSec: number, distanceKm: number, geometryIndex: number}>}
 */
export function sampleRoutePoints(routeOrGeometry, adjustedDuration, startTime, intervalMinutes = 15, timeMultiplier = 1.0) {
  const isRouteObj = routeOrGeometry && !Array.isArray(routeOrGeometry);
  const geometry = isRouteObj ? routeOrGeometry.geometry : routeOrGeometry;
  if (!geometry || geometry.length < 2) return [];

  let cumulativeDistances = isRouteObj && routeOrGeometry.cumulativeDistances?.length === geometry.length
    ? routeOrGeometry.cumulativeDistances
    : null;

  if (!cumulativeDistances) {
    cumulativeDistances = [0];
    for (let i = 1; i < geometry.length; i++) {
      const dist = haversineDistance(
        geometry[i - 1][0], geometry[i - 1][1],
        geometry[i][0], geometry[i][1]
      );
      cumulativeDistances.push(cumulativeDistances[i - 1] + dist);
    }
  }

  const totalDistanceKm = cumulativeDistances[cumulativeDistances.length - 1];

  // Build scaled cumulative travel times at every geometry vertex
  let scaledCumDurations;
  if (isRouteObj && routeOrGeometry.cumulativeDurations?.length === geometry.length) {
    const rawTotal = routeOrGeometry.cumulativeDurations[routeOrGeometry.cumulativeDurations.length - 1];
    const scale = rawTotal > 0 ? adjustedDuration / rawTotal : timeMultiplier;
    scaledCumDurations = routeOrGeometry.cumulativeDurations.map(t => t * scale);
  } else {
    const denom = totalDistanceKm > 0 ? totalDistanceKm : 1;
    scaledCumDurations = cumulativeDistances.map(d => (d / denom) * adjustedDuration);
  }

  // Adaptive interval: keep short trips detailed (>= 3 points) and ultra-long trips within ~50 points
  const totalMinutes = adjustedDuration / 60;
  let effectiveIntervalMin = intervalMinutes;
  if (totalMinutes < intervalMinutes * 2 && totalMinutes > 10) {
    effectiveIntervalMin = Math.max(5, Math.floor(totalMinutes / 3));
  } else if (totalMinutes / intervalMinutes > 50) {
    effectiveIntervalMin = Math.ceil(totalMinutes / 50);
  }

  const intervalSeconds = effectiveIntervalMin * 60;
  const numIntervals = Math.floor(adjustedDuration / intervalSeconds);
  const points = [];

  // Always include start point
  points.push({
    lat: geometry[0][0],
    lon: geometry[0][1],
    time: new Date(startTime),
    elapsedSec: 0,
    distanceKm: 0,
    geometryIndex: 0,
    isStart: true
  });

  // Sample at each real-time interval along scaledCumDurations
  let searchIdx = 1;
  for (let i = 1; i <= numIntervals; i++) {
    const elapsedSec = i * intervalSeconds;
    if (elapsedSec >= adjustedDuration) break;

    while (searchIdx < scaledCumDurations.length - 1 && scaledCumDurations[searchIdx] < elapsedSec) {
      searchIdx++;
    }

    const t0 = scaledCumDurations[searchIdx - 1];
    const t1 = scaledCumDurations[searchIdx];
    const frac = t1 > t0 ? Math.max(0, Math.min(1, (elapsedSec - t0) / (t1 - t0))) : 0;

    const lat = geometry[searchIdx - 1][0] + frac * (geometry[searchIdx][0] - geometry[searchIdx - 1][0]);
    const lon = geometry[searchIdx - 1][1] + frac * (geometry[searchIdx][1] - geometry[searchIdx - 1][1]);
    const distanceKm = cumulativeDistances[searchIdx - 1] +
      frac * (cumulativeDistances[searchIdx] - cumulativeDistances[searchIdx - 1]);

    points.push({
      lat,
      lon,
      time: new Date(startTime.getTime() + elapsedSec * 1000),
      elapsedSec,
      distanceKm,
      geometryIndex: frac >= 0.5 ? searchIdx : searchIdx - 1
    });
  }

  // Always include exact end point
  const lastGeometry = geometry[geometry.length - 1];
  const endTime = new Date(startTime.getTime() + adjustedDuration * 1000);
  const lastPoint = points[points.length - 1];
  const distToEnd = haversineDistance(lastPoint.lat, lastPoint.lon, lastGeometry[0], lastGeometry[1]);

  if (distToEnd > 1.5 || points.length === 1) {
    points.push({
      lat: lastGeometry[0],
      lon: lastGeometry[1],
      time: endTime,
      elapsedSec: adjustedDuration,
      distanceKm: totalDistanceKm,
      geometryIndex: geometry.length - 1,
      isEnd: true
    });
  } else {
    lastPoint.isEnd = true;
    lastPoint.lat = lastGeometry[0];
    lastPoint.lon = lastGeometry[1];
    lastPoint.time = endTime;
    lastPoint.elapsedSec = adjustedDuration;
    lastPoint.distanceKm = totalDistanceKm;
    lastPoint.geometryIndex = geometry.length - 1;
  }

  return points;
}

/**
 * Filter dense weather points to show only the most informative, non-overlapping markers on the map.
 * Keeps start, end, driving severity transitions (rain/fog/wind/storm/snow/ice),
 * temperature jumps >= 3.5°C, and evenly spaced reference checkpoints.
 * @param {Array} weatherPoints - Dense sampled weather points
 * @param {number} maxPoints - Target max markers to show (default 9)
 * @returns {Array} Filtered significant weather points
 */
export function filterSignificantWeatherPoints(weatherPoints, maxPoints = 9) {
  if (!weatherPoints || weatherPoints.length <= 4) return weatherPoints || [];

  const totalDistKm = weatherPoints[weatherPoints.length - 1]?.distanceKm ?? 0;
  // Minimum physical separation between intermediate markers to prevent overlapping cards
  const minSpacingKm = Math.max(10, totalDistKm / (maxPoints + 2));

  const candidates = [];

  for (let i = 0; i < weatherPoints.length; i++) {
    const point = weatherPoints[i];
    const prevPoint = i > 0 ? weatherPoints[i - 1] : null;
    const cond = point.weather?.condition;
    const prevCond = prevPoint?.weather?.condition;

    if (point.isStart) {
      candidates.push({ ...point, significantReason: 'start', priority: 0 });
      continue;
    }
    if (point.isEnd) {
      candidates.push({ ...point, significantReason: 'end', priority: 0 });
      continue;
    }

    if (!point.weather || !prevPoint?.weather) continue;

    let reason = '';
    let priority = 99;

    const sev = cond?.severity || 'clear';
    const prevSev = prevCond?.severity || 'clear';

    if (sev !== prevSev) {
      if (sev === 'danger') {
        reason = 'danger_start';
        priority = 1;
      } else if (sev === 'rain' && prevSev !== 'danger') {
        reason = 'rain_start';
        priority = 2;
      } else if (sev === 'fog') {
        reason = 'fog_start';
        priority = 2;
      } else if (sev === 'light' && prevSev === 'clear') {
        reason = 'rain_start';
        priority = 3;
      } else if (sev === 'clear' && (prevSev === 'rain' || prevSev === 'danger' || prevSev === 'light')) {
        reason = 'rain_end';
        priority = 3;
      } else if (sev === 'clear' && prevSev === 'fog') {
        reason = 'fog_end';
        priority = 4;
      } else {
        reason = 'weather_change';
        priority = 4;
      }
    }

    // Check for strong wind onset even within same severity
    const gusts = point.weather.windGusts ?? 0;
    const prevGusts = prevPoint.weather.windGusts ?? 0;
    if (!reason && gusts >= 50 && prevGusts < 50) {
      reason = 'wind_start';
      priority = 3;
    }

    if (reason) {
      candidates.push({ ...point, significantReason: reason, priority });
    }
  }

  // Also detect significant temperature jumps (>= 3.5°C) relative to the last kept point
  let lastTempRef = weatherPoints[0]?.weather?.temperature;
  for (let i = 1; i < weatherPoints.length - 1; i++) {
    const p = weatherPoints[i];
    if (p.weather?.temperature == null || lastTempRef == null) continue;
    if (Math.abs(p.weather.temperature - lastTempRef) >= 3.5) {
      if (!candidates.some(c => c.geometryIndex === p.geometryIndex)) {
        candidates.push({ ...p, significantReason: 'temp_change', priority: 5 });
      }
      lastTempRef = p.weather.temperature;
    }
  }

  // Sort by priority (most important first) and greedily pick well-spaced markers
  candidates.sort((a, b) => a.priority - b.priority || a.elapsedSec - b.elapsedSec);

  const selected = [];
  for (const cand of candidates) {
    if (selected.length >= maxPoints && cand.priority > 0) continue;

    if (cand.priority === 0) {
      selected.push(cand);
      continue;
    }

    const tooClose = selected.some(existing => {
      const d = Math.abs((existing.distanceKm ?? 0) - (cand.distanceKm ?? 0));
      // Allow slightly tighter spacing for critical danger/rain transitions
      const threshold = cand.priority <= 2 ? minSpacingKm * 0.55 : minSpacingKm;
      return d < threshold;
    });

    if (!tooClose) {
      selected.push(cand);
    }
  }

  selected.sort((a, b) => a.elapsedSec - b.elapsedSec);

  // Fill large gaps (> ~60 min or > 28% of route) with clean interval reference checkpoints
  const targetMinMarkers = Math.min(maxPoints, Math.max(3, Math.min(6, Math.round(weatherPoints.length / 3) + 1)));
  if (selected.length < targetMinMarkers) {
    const desiredSlots = targetMinMarkers - 1;
    const totalElapsed = weatherPoints[weatherPoints.length - 1].elapsedSec || 1;
    for (let slot = 1; slot < desiredSlots; slot++) {
      if (selected.length >= maxPoints) break;
      const targetElapsed = (slot / desiredSlots) * totalElapsed;
      // Pick closest weatherPoint to targetElapsed
      let closest = weatherPoints[1];
      let bestDiff = Infinity;
      for (let i = 1; i < weatherPoints.length - 1; i++) {
        const diff = Math.abs(weatherPoints[i].elapsedSec - targetElapsed);
        if (diff < bestDiff) {
          bestDiff = diff;
          closest = weatherPoints[i];
        }
      }
      const tooClose = selected.some(existing =>
        Math.abs((existing.distanceKm ?? 0) - (closest.distanceKm ?? 0)) < minSpacingKm * 0.7
      );
      if (!tooClose) {
        selected.push({ ...closest, significantReason: 'interval', priority: 6 });
      }
    }
    selected.sort((a, b) => a.elapsedSec - b.elapsedSec);
  }

  return selected;
}

/**
 * Create colored route segments from densely sampled weather points.
 * Uses exact geometryIndex, splits transitions by geographic distance midpoint (not vertex count),
 * and merges consecutive segments with the same color.
 * @param {Array<[number, number]>} geometry - Full route geometry
 * @param {Array} weatherPoints - Dense weather points with .weather.condition
 * @param {Array<number>} [cumulativeDistances] - Optional precomputed cumulative km at each geometry vertex
 * @returns {Array<{positions: Array, color: string, severity: string, weather: object}>}
 */
export function createRouteSegments(geometry, weatherPoints, cumulativeDistances = null) {
  if (!geometry || geometry.length < 2) return [];
  if (!weatherPoints || weatherPoints.length < 2) {
    return [{ positions: geometry, color: '#58a6ff', severity: 'clear' }];
  }

  let cumDist = cumulativeDistances;
  if (!cumDist || cumDist.length !== geometry.length) {
    cumDist = [0];
    for (let i = 1; i < geometry.length; i++) {
      const dist = haversineDistance(
        geometry[i - 1][0], geometry[i - 1][1],
        geometry[i][0], geometry[i][1]
      );
      cumDist.push(cumDist[i - 1] + dist);
    }
  }

  const rawParts = [];

  for (let i = 0; i < weatherPoints.length - 1; i++) {
    const startPoint = weatherPoints[i];
    const endPoint = weatherPoints[i + 1];

    const startIdx = Math.max(0, Math.min(geometry.length - 1, startPoint.geometryIndex ?? 0));
    const endIdx = Math.max(startIdx, Math.min(geometry.length - 1, endPoint.geometryIndex ?? geometry.length - 1));

    if (endIdx <= startIdx) continue;

    const cond1 = startPoint.weather?.condition || classifyDrivingCondition(startPoint.weather);
    const cond2 = endPoint.weather?.condition || classifyDrivingCondition(endPoint.weather);

    if (cond1.color === cond2.color) {
      rawParts.push({
        positions: geometry.slice(startIdx, endIdx + 1),
        color: cond1.color,
        severity: cond1.severity,
        weather: startPoint.weather
      });
    } else {
      // Split at the true geographic distance midpoint (not vertex count)
      const midDist = (cumDist[startIdx] + cumDist[endIdx]) / 2;
      let splitIdx = startIdx;
      while (splitIdx < endIdx && cumDist[splitIdx] < midDist) {
        splitIdx++;
      }
      if (splitIdx <= startIdx) splitIdx = Math.min(endIdx, startIdx + 1);
      if (splitIdx >= endIdx) splitIdx = Math.max(startIdx, endIdx - 1);

      const part1 = geometry.slice(startIdx, splitIdx + 1);
      const part2 = geometry.slice(splitIdx, endIdx + 1);

      if (part1.length >= 2) {
        rawParts.push({
          positions: part1,
          color: cond1.color,
          severity: cond1.severity,
          weather: startPoint.weather
        });
      }
      if (part2.length >= 2) {
        rawParts.push({
          positions: part2,
          color: cond2.color,
          severity: cond2.severity,
          weather: endPoint.weather
        });
      }
    }
  }

  if (rawParts.length === 0) {
    return [{ positions: geometry, color: '#58a6ff', severity: 'clear' }];
  }

  // Merge consecutive sub-segments that share the exact same color for cleaner polylines
  const merged = [rawParts[0]];
  for (let i = 1; i < rawParts.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = rawParts[i];
    if (prev.color === curr.color) {
      // Skip duplicate join vertex
      const firstCurr = curr.positions[0];
      const lastPrev = prev.positions[prev.positions.length - 1];
      const toAppend = (lastPrev && firstCurr && lastPrev[0] === firstCurr[0] && lastPrev[1] === firstCurr[1])
        ? curr.positions.slice(1)
        : curr.positions;
      prev.positions = prev.positions.concat(toAppend);
    } else {
      merged.push(curr);
    }
  }

  return merged;
}

/**
 * Calculate haversine distance between two points in km
 */
export function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Get weather icon based on WMO weather code and day/night status
 * @param {number} code
 * @param {boolean} [isDay=true]
 */
export function getWeatherIcon(code, isDay = true) {
  if (!isDay) {
    if (code === 0 || code === 1) return '🌙';
    if (code === 2) return '☁️';
  }

  const icons = {
    0: '☀️', // Clear sky
    1: '🌤️', // Mainly clear
    2: '⛅', // Partly cloudy
    3: '☁️', // Overcast
    45: '🌫️', // Fog
    48: '🌫️', // Depositing rime fog
    51: '🌧️', // Light drizzle
    53: '🌧️', // Moderate drizzle
    55: '🌧️', // Dense drizzle
    56: '🌧️', // Light freezing drizzle
    57: '🌧️', // Dense freezing drizzle
    61: '🌧️', // Slight rain
    63: '🌧️', // Moderate rain
    65: '🌧️', // Heavy rain
    66: '🌧️', // Light freezing rain
    67: '🌧️', // Heavy freezing rain
    71: '🌨️', // Slight snow
    73: '🌨️', // Moderate snow
    75: '🌨️', // Heavy snow
    77: '🌨️', // Snow grains
    80: '🌦️', // Slight rain showers
    81: '🌦️', // Moderate rain showers
    82: '🌦️', // Violent rain showers
    85: '🌨️', // Slight snow showers
    86: '🌨️', // Heavy snow showers
    95: '⛈️', // Thunderstorm
    96: '⛈️', // Thunderstorm with slight hail
    97: '⛈️', // Thunderstorm with heavy hail
    99: '⛈️', // Thunderstorm with heavy hail
  };
  return icons[code] || '❓';
}

/**
 * Get weather description based on WMO weather code
 */
export function getWeatherDescription(code) {
  const descriptions = {
    0: 'Cielo despejado',
    1: 'Mayormente despejado',
    2: 'Parcialmente nublado',
    3: 'Nublado',
    45: 'Niebla',
    48: 'Niebla con escarcha',
    51: 'Llovizna ligera',
    53: 'Llovizna moderada',
    55: 'Llovizna intensa',
    56: 'Llovizna helada ligera',
    57: 'Llovizna helada intensa',
    61: 'Lluvia ligera',
    63: 'Lluvia moderada',
    65: 'Lluvia intensa',
    66: 'Lluvia helada ligera',
    67: 'Lluvia helada intensa',
    71: 'Nevada ligera',
    73: 'Nevada moderada',
    75: 'Nevada intensa',
    77: 'Granos de nieve',
    80: 'Chubascos ligeros',
    81: 'Chubascos moderados',
    82: 'Chubascos violentos',
    85: 'Chubascos de nieve ligeros',
    86: 'Chubascos de nieve intensos',
    95: 'Tormenta',
    96: 'Tormenta con granizo ligero',
    99: 'Tormenta con granizo intenso',
  };
  return descriptions[code] || 'Desconocido';
}

/**
 * Get precipitation color for legend (Consistent with route coloring)
 */
export function getPrecipitationColor(precipitation) {
  if (precipitation === 0) return '#22c55e'; // Green
  if (precipitation < 0.5) return '#fbbf24'; // Yellow
  if (precipitation < 2.0) return '#f97316'; // Orange
  return '#ef4444'; // Red
}
