// GPX Export and Import utilities for TripWeather

function escapeXml(unsafe) {
  if (!unsafe) return '';
  return String(unsafe).replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

/**
 * Generate a GPX 1.1 XML string from route data
 * @param {string} routeName
 * @param {Array<object>} stops
 * @param {Array<[number, number]>} routeGeometry - [lat, lon] pairs
 * @param {object} routeInfo - Optional distance/duration info
 * @returns {string}
 */
export function generateGpx(routeName, stops = [], routeGeometry = [], routeInfo = null) {
  const title = routeName || 'Ruta TripWeather';
  const nowIso = new Date().toISOString();

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<gpx version="1.1" creator="TripWeather - https://github.com/chern007/TripWeather"\n`;
  xml += `  xmlns="http://www.topografix.com/GPX/1/1"\n`;
  xml += `  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n`;
  xml += `  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n`;

  xml += `  <metadata>\n`;
  xml += `    <name>${escapeXml(title)}</name>\n`;
  xml += `    <desc>Ruta exportada desde TripWeather con previsión meteorológica</desc>\n`;
  xml += `    <time>${nowIso}</time>\n`;
  xml += `  </metadata>\n\n`;

  // Waypoints for stops
  const resolvedStops = stops.filter(s => typeof s.lat === 'number' && typeof s.lon === 'number');
  resolvedStops.forEach((stop, index) => {
    const isStart = index === 0;
    const isEnd = index === resolvedStops.length - 1;
    const sym = isStart ? 'Flag, Green' : isEnd ? 'Flag, Red' : stop.isViaPoint ? 'Dot, Blue' : 'Waypoint';
    const label = stop.name || stop.input || (stop.isViaPoint ? `Punto de paso ${index}` : `Punto ${index + 1}`);
    const descPrefix = stop.isViaPoint ? 'Punto de paso' : `Parada ${index + 1}`;

    xml += `  <wpt lat="${stop.lat.toFixed(6)}" lon="${stop.lon.toFixed(6)}">\n`;
    xml += `    <name>${escapeXml(label)}</name>\n`;
    xml += `    <desc>${escapeXml(`${descPrefix}${stop.admin1 ? ` (${stop.admin1})` : ''}`)}</desc>\n`;
    xml += `    <sym>${sym}</sym>\n`;
    xml += `  </wpt>\n`;
  });

  // Track segment with full geometry if available
  if (routeGeometry && routeGeometry.length > 0) {
    xml += `\n  <trk>\n`;
    xml += `    <name>${escapeXml(title)}</name>\n`;
    if (routeInfo && routeInfo.distance) {
      xml += `    <desc>Distancia: ${(routeInfo.distance / 1000).toFixed(1)} km</desc>\n`;
    }
    xml += `    <trkseg>\n`;
    routeGeometry.forEach(pt => {
      xml += `      <trkpt lat="${Number(pt[0]).toFixed(6)}" lon="${Number(pt[1]).toFixed(6)}" />\n`;
    });
    xml += `    </trkseg>\n`;
    xml += `  </trk>\n`;
  }

  xml += `</gpx>`;
  return xml;
}

/**
 * Triggers browser download for a GPX string
 * @param {string} filename
 * @param {string} gpxContent
 */
export function downloadGpx(filename, gpxContent) {
  const safeFilename = (filename || 'ruta')
    .toLowerCase()
    .replace(/[^a-z0-9_\-\u00C0-\u017F]+/gi, '_')
    .replace(/^_+|_+$/g, '');

  const blob = new Blob([gpxContent], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeFilename || 'ruta'}.gpx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Parse a GPX XML file content into structured route and stop data
 * @param {string} gpxText
 * @returns {{ routeName: string, stops: Array<object>, coordinates: Array<[number, number]> }}
 */
export function parseGpx(gpxText) {
  if (!gpxText || typeof gpxText !== 'string') {
    throw new Error('El archivo GPX está vacío');
  }

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(gpxText, 'text/xml');

  // Check for XML parsing error
  const parserError = xmlDoc.querySelector('parsererror');
  if (parserError) {
    throw new Error('Formato XML de archivo GPX inválido');
  }

  // 1. Extract route name
  let routeName = '';
  const metadataName = xmlDoc.querySelector('metadata > name');
  const trkName = xmlDoc.querySelector('trk > name');
  const rteName = xmlDoc.querySelector('rte > name');

  if (metadataName && metadataName.textContent.trim()) {
    routeName = metadataName.textContent.trim();
  } else if (trkName && trkName.textContent.trim()) {
    routeName = trkName.textContent.trim();
  } else if (rteName && rteName.textContent.trim()) {
    routeName = rteName.textContent.trim();
  }

  // 2. Extract waypoints (<wpt>)
  const waypoints = [];
  const wptNodes = xmlDoc.querySelectorAll('wpt');
  wptNodes.forEach((node, i) => {
    const lat = parseFloat(node.getAttribute('lat'));
    const lon = parseFloat(node.getAttribute('lon'));
    if (!isNaN(lat) && !isNaN(lon)) {
      const nameNode = node.querySelector('name');
      const name = nameNode?.textContent?.trim() || `Parada ${i + 1} (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
      waypoints.push({
        lat,
        lon,
        name
      });
    }
  });

  // 3. Extract route points (<rtept>) if no waypoints
  if (waypoints.length === 0) {
    const rteptNodes = xmlDoc.querySelectorAll('rtept');
    rteptNodes.forEach((node, i) => {
      const lat = parseFloat(node.getAttribute('lat'));
      const lon = parseFloat(node.getAttribute('lon'));
      if (!isNaN(lat) && !isNaN(lon)) {
        const nameNode = node.querySelector('name');
        const name = nameNode?.textContent?.trim() || `Punto de ruta ${i + 1}`;
        waypoints.push({
          lat,
          lon,
          name
        });
      }
    });
  }

  // 4. Extract track points (<trkpt>)
  const trackPoints = [];
  const trkptNodes = xmlDoc.querySelectorAll('trkpt');
  trkptNodes.forEach(node => {
    const lat = parseFloat(node.getAttribute('lat'));
    const lon = parseFloat(node.getAttribute('lon'));
    if (!isNaN(lat) && !isNaN(lon)) {
      trackPoints.push([lat, lon]);
    }
  });

  // 5. If still no waypoints but trackPoints exist, extract start, end, and sample intermediate points
  if (waypoints.length === 0 && trackPoints.length >= 2) {
    // Start point
    waypoints.push({
      lat: trackPoints[0][0],
      lon: trackPoints[0][1],
      name: 'Inicio del Track'
    });

    // If long track, add intermediate point
    if (trackPoints.length >= 20) {
      const mid = Math.floor(trackPoints.length / 2);
      waypoints.push({
        lat: trackPoints[mid][0],
        lon: trackPoints[mid][1],
        name: 'Punto Intermedio'
      });
    }

    // End point
    const last = trackPoints[trackPoints.length - 1];
    waypoints.push({
      lat: last[0],
      lon: last[1],
      name: 'Fin del Track'
    });
  }

  if (waypoints.length < 2 && trackPoints.length < 2) {
    throw new Error('El archivo GPX no contiene suficientes puntos o waypoints para una ruta (mínimo 2).');
  }

  // Convert waypoints to stops format
  const stops = waypoints.map((wp, index) => ({
    id: `gpx-${Date.now()}-${index}-${Math.random().toString(36).substr(2, 5)}`,
    input: wp.name,
    name: wp.name,
    lat: wp.lat,
    lon: wp.lon,
    resolved: true,
    loading: false
  }));

  return {
    routeName,
    stops,
    trackCoordinates: trackPoints
  };
}
