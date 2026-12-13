import { useState, useCallback, useEffect, useRef } from 'react';
import Sidebar from './components/Sidebar';
import Map from './components/Map';
import SavedRoutesModal from './components/SavedRoutesModal';
import {
  geocodeLocation,
  reverseGeocodeLocation,
  parseCoordinates,
  snapToRoad,
  getRoute,
  sampleRoutePoints,
  getWeatherForRoute,
  filterSignificantWeatherPoints,
  createRouteSegments,
  WEATHER_MODELS
} from './services/api';
import {
  loadActiveSession,
  saveActiveSession,
  clearActiveSession,
  getSavedRoutes,
  saveRoute,
  deleteSavedRoute
} from './services/storage';
import {
  generateGpx,
  downloadGpx,
  parseGpx
} from './services/gpx';
import './App.css';

function App() {
  // Restore active session or initialize defaults
  const [stops, setStops] = useState(() => {
    const session = loadActiveSession();
    return session?.stops || [];
  });

  const [routeName, setRouteName] = useState(() => {
    const session = loadActiveSession();
    return session?.routeName || '';
  });

  const [timeMultiplier, setTimeMultiplier] = useState(() => {
    const session = loadActiveSession();
    return session?.timeMultiplier ?? 1.0;
  });

  const [weatherModel, setWeatherModel] = useState(() => {
    const session = loadActiveSession();
    return session?.weatherModel || 'best_match';
  });

  const [startTime, setStartTime] = useState(() => {
    const session = loadActiveSession();
    if (session?.startTime) {
      const parsedDate = new Date(session.startTime);
      const now = new Date();
      // If the saved date is older than 24h, adjust to today at same hour/minute
      if (now.getTime() - parsedDate.getTime() > 24 * 3600 * 1000) {
        const adjustedDate = new Date();
        adjustedDate.setHours(parsedDate.getHours(), parsedDate.getMinutes(), 0, 0);
        if (adjustedDate < now) {
          adjustedDate.setDate(adjustedDate.getDate() + 1);
        }
        return adjustedDate;
      }
      return parsedDate;
    }
    const now = new Date();
    now.setMinutes(0, 0, 0);
    now.setHours(now.getHours() + 1);
    return now;
  });

  const [routeGeometry, setRouteGeometry] = useState(null);
  const [legGeometries, setLegGeometries] = useState([]);
  const [weatherPoints, setWeatherPoints] = useState([]);
  const [routeInfo, setRouteInfo] = useState(null);
  const [routeSegments, setRouteSegments] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);

  // Track edits made directly on the map so we don't hijack zoom/pan with fitBounds
  const suppressAutoFitRef = useRef(false);
  // Track per-stop async edit versions to avoid stale snap/reverse-geocode overwrites
  const stopEditVersionsRef = useRef({});

  // Saved routes & modal state
  const [savedRoutes, setSavedRoutes] = useState(() => getSavedRoutes());
  const [isSavedRoutesModalOpen, setIsSavedRoutesModalOpen] = useState(false);

  // Toast feedback state
  const [toast, setToast] = useState(null);
  const toastTimeoutRef = useRef(null);

  const showToast = useCallback((message, type = 'success') => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast({ message, type });
    toastTimeoutRef.current = setTimeout(() => {
      setToast(null);
    }, 3500);
  }, []);

  const generateId = () => `stop-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

  // Save active session automatically whenever stops, times, model, or name change
  useEffect(() => {
    if (stops && stops.length > 0) {
      saveActiveSession({
        stops,
        startTime,
        timeMultiplier,
        weatherModel,
        routeName
      });
    } else {
      clearActiveSession();
    }
  }, [stops, startTime, timeMultiplier, weatherModel, routeName]);

  const handleAddStop = useCallback(async (input) => {
    const id = generateId();

    // Add stop immediately with loading state
    setStops(prev => [...prev, {
      id,
      input,
      name: input,
      resolved: false,
      loading: true
    }]);

    // Try to parse as coordinates first
    const coords = parseCoordinates(input);
    if (coords) {
      setStops(prev => prev.map(stop =>
        stop.id === id
          ? { ...stop, ...coords, resolved: true, loading: false }
          : stop
      ));
      return;
    }

    // Otherwise, geocode the location (supports full street addresses)
    const result = await geocodeLocation(input);
    if (result) {
      setStops(prev => prev.map(stop =>
        stop.id === id
          ? {
            ...stop,
            lat: result.lat,
            lon: result.lon,
            name: result.name,
            country: result.country,
            admin1: result.admin1,
            resolved: true,
            loading: false
          }
          : stop
      ));
    } else {
      setStops(prev => prev.map(stop =>
        stop.id === id
          ? { ...stop, error: 'No se encontró la dirección o localidad', loading: false }
          : stop
      ));
      showToast('No se encontró la dirección indicada', 'error');
    }
  }, [showToast]);

  const handleRemoveStop = useCallback((id) => {
    setStops(prev => prev.filter(stop => stop.id !== id));
  }, []);

  const handleMoveStop = useCallback((index, direction) => {
    setStops(prev => {
      const newStops = [...prev];
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= newStops.length) return prev;
      [newStops[index], newStops[targetIndex]] = [newStops[targetIndex], newStops[index]];
      return newStops;
    });
  }, []);

  // Handle click on map to add a waypoint, with reverse geocoding
  const handleMapClick = useCallback(async (lat, lon) => {
    const id = generateId();
    const defaultName = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    suppressAutoFitRef.current = true;
    setStops(prev => [...prev, {
      id,
      input: defaultName,
      name: defaultName,
      lat,
      lon,
      resolved: true,
      loading: false
    }]);

    // Reverse geocode asynchronously for a better location label
    const reverseResult = await reverseGeocodeLocation(lat, lon);
    if (reverseResult && reverseResult.name) {
      setStops(prev => prev.map(s => s.id === id ? {
        ...s,
        name: reverseResult.name,
        country: reverseResult.country,
        admin1: reverseResult.admin1
      } : s));
    }
  }, []);

  // Insert an intermediate via-point into a specific leg of the route (by clicking or dragging the route line)
  const handleInsertViaPoint = useCallback(async (legIndex, lat, lon, options = {}) => {
    const { snap = true, wasDragged = false } = options;
    const id = generateId();
    const version = 1;
    stopEditVersionsRef.current[id] = version;
    const defaultName = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

    suppressAutoFitRef.current = true;
    setStops(prev => {
      const resolved = prev.filter(s => s.resolved);
      const nextResolvedStop = resolved[legIndex + 1];
      let insertIdx = nextResolvedStop
        ? prev.findIndex(s => s.id === nextResolvedStop.id)
        : prev.length;

      if (insertIdx <= 0) {
        insertIdx = Math.min(prev.length, Math.max(1, legIndex + 1));
      }

      const newViaStop = {
        id,
        input: defaultName,
        name: wasDragged ? 'Ajustando a carretera...' : 'Punto de paso',
        lat,
        lon,
        resolved: true,
        loading: false,
        snapping: snap,
        isViaPoint: true
      };

      const next = [...prev];
      next.splice(insertIdx, 0, newViaStop);
      return next;
    });

    if (!wasDragged) {
      showToast('Punto intermedio añadido. Arrástralo a la carretera que quieras.', 'info');
    }

    let finalLat = lat;
    let finalLon = lon;
    let snappedRoadName = '';

    if (snap) {
      const snapped = await snapToRoad(lat, lon);
      if (stopEditVersionsRef.current[id] !== version) return;

      if (snapped) {
        finalLat = snapped.lat;
        finalLon = snapped.lon;
        snappedRoadName = snapped.roadName || '';
        if (wasDragged && snapped.distance > 1500) {
          showToast('Punto ajustado a la carretera más cercana', 'info');
        }
      }

      suppressAutoFitRef.current = true;
      setStops(prev => prev.map(s => s.id === id ? {
        ...s,
        lat: finalLat,
        lon: finalLon,
        name: snappedRoadName || `${finalLat.toFixed(4)}, ${finalLon.toFixed(4)}`,
        snapping: false
      } : s));
    }

    // Reverse geocode asynchronously for a human-friendly road/locality label
    const reverseResult = await reverseGeocodeLocation(finalLat, finalLon);
    if (stopEditVersionsRef.current[id] !== version) return;

    const resolvedName = reverseResult?.name || snappedRoadName || `${finalLat.toFixed(4)}, ${finalLon.toFixed(4)}`;
    setStops(prev => prev.map(s => s.id === id ? {
      ...s,
      name: resolvedName,
      country: reverseResult?.country ?? s.country,
      admin1: reverseResult?.admin1 ?? s.admin1
    } : s));
  }, [showToast]);

  // Reposition any existing stop or via-point after dragging it on the map, snapping to the nearest road
  const handleMoveStopPosition = useCallback(async (stopId, lat, lon) => {
    const version = (stopEditVersionsRef.current[stopId] || 0) + 1;
    stopEditVersionsRef.current[stopId] = version;

    // Optimistically move marker immediately and pause recalculation until snapped to road
    suppressAutoFitRef.current = true;
    setStops(prev => prev.map(s => s.id === stopId ? {
      ...s,
      lat,
      lon,
      snapping: true
    } : s));

    const snapped = await snapToRoad(lat, lon);
    if (stopEditVersionsRef.current[stopId] !== version) return;

    const finalLat = snapped ? snapped.lat : lat;
    const finalLon = snapped ? snapped.lon : lon;
    const snappedRoadName = snapped?.roadName || '';

    if (snapped && snapped.distance > 1500) {
      showToast('Punto ajustado a la carretera más cercana', 'info');
    }

    suppressAutoFitRef.current = true;
    setStops(prev => prev.map(s => s.id === stopId ? {
      ...s,
      lat: finalLat,
      lon: finalLon,
      name: snappedRoadName || `${finalLat.toFixed(4)}, ${finalLon.toFixed(4)}`,
      snapping: false
    } : s));

    // Reverse geocode asynchronously for a readable street/locality label
    const reverseResult = await reverseGeocodeLocation(finalLat, finalLon);
    if (stopEditVersionsRef.current[stopId] !== version) return;

    const resolvedName = reverseResult?.name || snappedRoadName || `${finalLat.toFixed(4)}, ${finalLon.toFixed(4)}`;
    setStops(prev => prev.map(s => s.id === stopId ? {
      ...s,
      name: resolvedName,
      country: reverseResult?.country ?? s.country,
      admin1: reverseResult?.admin1 ?? s.admin1
    } : s));
  }, [showToast]);

  // Remove a stop/via-point directly from the map while preserving map viewport
  const handleRemoveStopFromMap = useCallback((stopId) => {
    suppressAutoFitRef.current = true;
    setStops(prev => prev.filter(s => s.id !== stopId));
    showToast('Punto eliminado de la ruta', 'info');
  }, [showToast]);

  const lastCalculatedSignatureRef = useRef('');
  const calculationRequestIdRef = useRef(0);

  const handleCalculateRoute = useCallback(async (currentResolvedStops, isAutoRefresh = false, force = false) => {
    const resolvedStops = currentResolvedStops || stops.filter(s => s.resolved);

    if (resolvedStops.length < 2) {
      setRouteGeometry(null);
      setLegGeometries([]);
      setWeatherPoints([]);
      setRouteSegments([]);
      setRouteInfo(null);
      lastCalculatedSignatureRef.current = '';
      return;
    }

    const signature = resolvedStops.map(s => `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`).join(';') +
      `|${timeMultiplier}|${startTime.getTime()}|${weatherModel}`;

    // Skip if nothing changed and not forced
    if (!force && !isAutoRefresh && lastCalculatedSignatureRef.current === signature) {
      return;
    }

    const requestId = ++calculationRequestIdRef.current;
    setIsLoading(true);

    try {
      // 1. Get route from OSRM
      const route = await getRoute(resolvedStops.map(s => ({ lat: s.lat, lon: s.lon })));

      // Ignore stale responses if a newer calculation started
      if (requestId !== calculationRequestIdRef.current) return;

      if (!route) {
        if (!isAutoRefresh) {
          showToast('No se pudo calcular la ruta por carretera entre los puntos indicados.', 'error');
        }
        return;
      }

      setRouteGeometry(route.geometry);
      setLegGeometries(route.legGeometries || [route.geometry]);
      setRouteInfo({
        distance: route.distance,
        duration: route.duration,
        adjustedDuration: route.duration * timeMultiplier
      });

      const adjustedDuration = route.duration * timeMultiplier;

      // 2. Sample points densely using real OSRM step durations (every ~15 min)
      const sampledPoints = sampleRoutePoints(
        route,
        adjustedDuration,
        startTime,
        15,
        timeMultiplier
      );

      // 3. Get rich weather for all sampled points in a single Open-Meteo batch request
      const allWeatherData = await getWeatherForRoute(sampledPoints, weatherModel);

      if (requestId !== calculationRequestIdRef.current) return;

      // 4. Create colored route segments from dense weather points (distance-accurate midpoint splitting)
      const segments = createRouteSegments(
        route.geometry,
        allWeatherData,
        route.cumulativeDistances
      );
      setRouteSegments(segments);

      // 5. Show filtered significant weather markers so the map stays clean & readable
      const visibleWeatherMarkers = filterSignificantWeatherPoints(allWeatherData, 9);
      setWeatherPoints(visibleWeatherMarkers);
      setLastUpdated(new Date());
      lastCalculatedSignatureRef.current = signature;

    } catch (error) {
      if (requestId !== calculationRequestIdRef.current) return;
      console.error('Error calculating route:', error);
      if (!isAutoRefresh) {
        showToast('Error al obtener la información de la ruta', 'error');
      }
    } finally {
      if (requestId === calculationRequestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [stops, timeMultiplier, startTime, weatherModel, showToast]);

  // Automatic route calculation effect
  useEffect(() => {
    const resolvedStops = stops.filter(s => s.resolved);

    // Update Route Name with safety checks
    if (resolvedStops.length >= 2) {
      try {
        const start = resolvedStops[0].name ? resolvedStops[0].name.split(',')[0] : 'Inicio';
        const end = resolvedStops[resolvedStops.length - 1].name ? resolvedStops[resolvedStops.length - 1].name.split(',')[0] : 'Destino';
        setRouteName(`Ruta de ${start} a ${end}`);
      } catch (e) {
        console.error("Error setting route name:", e);
      }
    } else {
      setRouteName('');
    }

    // Trigger calculation if we have enough stops and not currently loading or snapping coordinates
    if (resolvedStops.length >= 2 && !stops.some(s => s.loading || s.snapping)) {
      handleCalculateRoute(resolvedStops);
    } else if (resolvedStops.length < 2) {
      setRouteGeometry(null);
      setLegGeometries([]);
      setWeatherPoints([]);
      setRouteSegments([]);
      setRouteInfo(null);
      lastCalculatedSignatureRef.current = '';
    }
  }, [stops, timeMultiplier, startTime, weatherModel, handleCalculateRoute]);

  // Auto-refresh interval (every 10 minutes — weather models update hourly, avoids rate limits)
  useEffect(() => {
    if (!routeGeometry || stops.length < 2) return;

    const intervalId = setInterval(() => {
      const resolved = stops.filter(s => s.resolved);
      if (resolved.length >= 2) {
        handleCalculateRoute(resolved, true, true);
      }
    }, 600000);

    return () => clearInterval(intervalId);
  }, [routeGeometry, stops, handleCalculateRoute]);

  // Reset / Clear Route
  const handleClearRoute = useCallback(() => {
    setStops([]);
    setRouteGeometry(null);
    setLegGeometries([]);
    setWeatherPoints([]);
    setRouteSegments([]);
    setRouteInfo(null);
    setRouteName('');
    lastCalculatedSignatureRef.current = '';
    clearActiveSession();
    showToast('Ruta reiniciada', 'info');
  }, [showToast]);

  // Saved Routes Management
  const handleSaveCurrentRoute = useCallback((customName) => {
    const resolved = stops.filter(s => s.resolved);
    if (resolved.length < 2) {
      showToast('Se necesitan al menos 2 paradas para guardar una ruta', 'error');
      return;
    }
    const finalName = customName || routeName || `Ruta ${new Date().toLocaleDateString('es-ES')}`;
    try {
      saveRoute({
        name: finalName,
        stops: resolved,
        timeMultiplier,
        distance: routeInfo?.distance,
        duration: routeInfo?.adjustedDuration
      });
      setSavedRoutes(getSavedRoutes());
      showToast(`Ruta "${finalName}" guardada en tu navegador`);
    } catch (err) {
      console.error('Error saving route:', err);
      showToast('Error al guardar la ruta', 'error');
    }
  }, [stops, routeName, timeMultiplier, routeInfo, showToast]);

  const handleLoadSavedRoute = useCallback((route) => {
    if (!route || !route.stops || route.stops.length === 0) return;
    setStops(route.stops);
    if (route.name) setRouteName(route.name);
    if (route.timeMultiplier) setTimeMultiplier(route.timeMultiplier);
    showToast(`Ruta "${route.name}" cargada`);
  }, [showToast]);

  const handleDeleteSavedRoute = useCallback((id) => {
    const updated = deleteSavedRoute(id);
    setSavedRoutes(updated);
    showToast('Ruta eliminada de guardadas', 'info');
  }, [showToast]);

  // GPX Export and Import
  const handleExportGpx = useCallback((routeToExport = null) => {
    try {
      const targetStops = routeToExport ? routeToExport.stops : stops;
      const targetName = routeToExport ? routeToExport.name : routeName;
      const targetGeometry = routeToExport ? [] : (routeGeometry || []);
      const targetInfo = routeToExport ? { distance: routeToExport.distance, duration: routeToExport.duration } : routeInfo;

      const validStops = targetStops.filter(s => s.resolved);
      if (validStops.length < 2) {
        showToast('Se necesitan al menos 2 paradas para exportar un archivo GPX', 'error');
        return;
      }

      const gpxContent = generateGpx(targetName, validStops, targetGeometry, targetInfo);
      downloadGpx(targetName || 'ruta_viaje', gpxContent);
      showToast('Ruta GPX exportada con éxito');
    } catch (err) {
      console.error('Error exporting GPX:', err);
      showToast('Error al generar el archivo GPX', 'error');
    }
  }, [stops, routeName, routeGeometry, routeInfo, showToast]);

  const handleImportGpx = useCallback((gpxText) => {
    try {
      setIsLoading(true);
      const parsed = parseGpx(gpxText);
      if (parsed.stops && parsed.stops.length >= 2) {
        setStops(parsed.stops);
        if (parsed.routeName) {
          setRouteName(parsed.routeName);
        }
        showToast(`Ruta GPX cargada (${parsed.stops.length} paradas)`);
      } else {
        showToast('El archivo GPX no contiene suficientes paradas (mínimo 2)', 'error');
      }
    } catch (err) {
      console.error('Error importing GPX:', err);
      showToast(err.message || 'Error al importar el archivo GPX', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  // Map Click Mode State
  const [isMapClickEnabled, setIsMapClickEnabled] = useState(false);

  // Responsive state
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [showSidebar, setShowSidebar] = useState(!isMobile);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (!mobile) setShowSidebar(true);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const hasCalculatedRoute = stops && stops.filter(s => s.resolved).length >= 2;

  return (
    <div className={`app ${isMobile ? 'is-mobile' : ''}`}>
      <header className="app-header">
        <div className="header-brand">
          {isMobile && (
            <button
              className="icon-btn menu-btn"
              onClick={() => setShowSidebar(!showSidebar)}
              title="Abrir/Cerrar menú"
            >
              <span className="material-symbols-outlined">
                {showSidebar ? 'close' : 'menu'}
              </span>
            </button>
          )}
          <div className="brand-icon">
            <span className="material-symbols-outlined">route</span>
          </div>
          <h2 className="brand-title">
            {routeName || 'El Tiempo en mi Viaje'}
          </h2>
        </div>

        {/* Top Header Quick Actions on Desktop */}
        {!isMobile && (
          <div className="header-actions">
            <button
              className="header-action-btn"
              onClick={() => setIsSavedRoutesModalOpen(true)}
              title="Ver rutas guardadas"
            >
              <span className="material-symbols-outlined">bookmark</span>
              <span>Rutas Guardadas</span>
              {savedRoutes.length > 0 && (
                <span className="header-badge">{savedRoutes.length}</span>
              )}
            </button>

            {hasCalculatedRoute && (
              <button
                className="header-action-btn primary"
                onClick={() => handleExportGpx()}
                title="Descargar ruta en formato GPX"
              >
                <span className="material-symbols-outlined">download</span>
                <span>Exportar GPX</span>
              </button>
            )}
          </div>
        )}
      </header>

      <div className="app-content">
        <div className={`sidebar-wrapper ${showSidebar ? 'open' : 'closed'}`}>
          <Sidebar
            stops={stops}
            onAddStop={handleAddStop}
            onRemoveStop={handleRemoveStop}
            onMoveStop={handleMoveStop}
            startTime={startTime}
            onStartTimeChange={setStartTime}
            onCalculateRoute={() => handleCalculateRoute(null, false, true)}
            isLoading={isLoading}
            timeMultiplier={timeMultiplier}
            onTimeMultiplierChange={setTimeMultiplier}
            weatherModel={weatherModel}
            onWeatherModelChange={setWeatherModel}
            weatherModels={WEATHER_MODELS}
            lastUpdated={lastUpdated}
            onExportGpx={() => handleExportGpx()}
            onImportGpx={handleImportGpx}
            onOpenSavedRoutes={() => setIsSavedRoutesModalOpen(true)}
            onClearRoute={handleClearRoute}
            savedRoutesCount={savedRoutes.length}
          />
        </div>
        <Map
          routeGeometry={routeGeometry}
          legGeometries={legGeometries}
          weatherPoints={weatherPoints}
          stops={stops}
          routeInfo={routeInfo}
          routeSegments={routeSegments}
          isLoading={isLoading}
          onMapClick={handleMapClick}
          onInsertViaPoint={handleInsertViaPoint}
          onMoveStopPosition={handleMoveStopPosition}
          onRemoveStop={handleRemoveStopFromMap}
          onNotify={showToast}
          suppressAutoFitRef={suppressAutoFitRef}
          isMapClickEnabled={isMapClickEnabled}
          setIsMapClickEnabled={setIsMapClickEnabled}
          showSidebar={showSidebar}
          isMobile={isMobile}
        />
      </div>

      {/* Saved Routes Modal */}
      <SavedRoutesModal
        isOpen={isSavedRoutesModalOpen}
        onClose={() => setIsSavedRoutesModalOpen(false)}
        savedRoutes={savedRoutes}
        onLoadRoute={handleLoadSavedRoute}
        onDeleteRoute={handleDeleteSavedRoute}
        onExportGpx={handleExportGpx}
        currentStops={stops}
        currentRouteName={routeName}
        onSaveCurrentRoute={handleSaveCurrentRoute}
        routeInfo={routeInfo}
      />

      {/* Toast Notification */}
      {toast && (
        <div className={`toast-notification toast-${toast.type}`}>
          <span className="material-symbols-outlined toast-icon">
            {toast.type === 'error' ? 'error' : toast.type === 'info' ? 'info' : 'check_circle'}
          </span>
          <span className="toast-text">{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
