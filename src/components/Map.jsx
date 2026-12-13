import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Polyline, Marker, Popup, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { getWeatherIcon, getWeatherDescription, getRainViewerRadarFrames } from '../services/api';
import './Map.css';

// Fix for default marker icons in React-Leaflet
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
});

// Format time as HH:MM
const formatTime = (date) => {
    return date.toLocaleTimeString('es-ES', {
        hour: '2-digit',
        minute: '2-digit'
    });
};

// Custom weather marker icon with time, day/night awareness, and driving-severity accent
function createWeatherIcon(weather, time) {
    const icon = weather ? getWeatherIcon(weather.weatherCode, weather.isDay !== false) : '📍';
    const temp = weather ? `${Math.round(weather.temperature)}°` : '';
    const timeStr = formatTime(time);
    const severity = weather?.condition?.severity || 'clear';
    const hasHighWind = (weather?.windGusts ?? 0) >= 50;
    const windBadge = hasHighWind ? `<span class="weather-wind-badge" title="Rachas de ${weather.windGusts} km/h">💨</span>` : '';

    return L.divIcon({
        className: 'weather-marker',
        html: `
      <div class="weather-marker-content severity-${severity}">
        <span class="weather-time">${timeStr}</span>
        <div class="weather-main">
          <span class="weather-icon">${icon}</span>
          <span class="weather-temp">${temp}</span>
          ${windBadge}
        </div>
      </div>
    `,
        iconSize: [74, 70],
        iconAnchor: [37, 70],
        popupAnchor: [0, -70],
    });
}

// Cached stop marker icons so React-Leaflet never calls marker.setIcon() mid-drag
// Use a null-prototype object instead of `new Map()` because the component is named `Map`
const stopIconCache = Object.create(null);
function getStopIcon(number, isStart, isEnd) {
    const cacheKey = `${number}-${isStart ? 1 : 0}-${isEnd ? 1 : 0}`;
    if (stopIconCache[cacheKey]) {
        return stopIconCache[cacheKey];
    }

    let bgColor = 'linear-gradient(135deg, #58a6ff 0%, #8b5cf6 100%)';
    if (isStart) bgColor = 'linear-gradient(135deg, #238636 0%, #2ea043 100%)';
    if (isEnd) bgColor = 'linear-gradient(135deg, #f85149 0%, #da3633 100%)';

    const icon = L.divIcon({
        className: 'stop-marker',
        html: `
      <div class="stop-marker-content" style="background: ${bgColor}">
        <span>${number}</span>
      </div>
    `,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        popupAnchor: [0, -20],
    });

    stopIconCache[cacheKey] = icon;
    return icon;
}

// Singleton via-point (route shaping) marker icon
const viaPointIcon = L.divIcon({
    className: 'via-point-marker',
    html: `<div class="via-point-content"></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -14],
});

// Singleton preview handle shown when hovering along the route line
const routeHoverIcon = L.divIcon({
    className: 'route-hover-marker',
    html: `<div class="route-hover-handle"><span class="route-hover-plus">+</span></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
});

function buildRubberBandPoints(prevStop, currentLatLng, nextStop) {
    const pts = [];
    if (prevStop) pts.push([prevStop.lat, prevStop.lon]);
    pts.push(currentLatLng);
    if (nextStop) pts.push([nextStop.lat, nextStop.lon]);
    return pts;
}

/**
 * Find the closest point on any route leg within tolerancePx screen pixels
 */
function findClosestPointOnRoute(map, cursorPt, cursorLatLng, legGeometries, legBounds, tolerancePx = 18) {
    if (!legGeometries || legGeometries.length === 0) return null;

    // Convert pixel tolerance to approximate lat/lon padding for fast bbox rejection
    const topLeft = map.containerPointToLatLng(L.point(cursorPt.x - tolerancePx, cursorPt.y - tolerancePx));
    const bottomRight = map.containerPointToLatLng(L.point(cursorPt.x + tolerancePx, cursorPt.y + tolerancePx));
    const latTol = Math.abs(topLeft.lat - bottomRight.lat) * 0.65;
    const lonTol = Math.abs(bottomRight.lng - topLeft.lng) * 0.65;

    let best = null;
    let bestDistPx = tolerancePx;

    for (let legIdx = 0; legIdx < legGeometries.length; legIdx++) {
        const coords = legGeometries[legIdx];
        const bounds = legBounds[legIdx];
        if (!coords || coords.length < 2 || !bounds) continue;

        if (
            cursorLatLng.lat < bounds.minLat - latTol ||
            cursorLatLng.lat > bounds.maxLat + latTol ||
            cursorLatLng.lng < bounds.minLon - lonTol ||
            cursorLatLng.lng > bounds.maxLon + lonTol
        ) {
            continue;
        }

        for (let i = 0; i < coords.length - 1; i++) {
            const a = coords[i];
            const b = coords[i + 1];

            const minSegLat = a[0] < b[0] ? a[0] : b[0];
            const maxSegLat = a[0] > b[0] ? a[0] : b[0];
            const minSegLon = a[1] < b[1] ? a[1] : b[1];
            const maxSegLon = a[1] > b[1] ? a[1] : b[1];

            if (
                cursorLatLng.lat < minSegLat - latTol ||
                cursorLatLng.lat > maxSegLat + latTol ||
                cursorLatLng.lng < minSegLon - lonTol ||
                cursorLatLng.lng > maxSegLon + lonTol
            ) {
                continue;
            }

            const pa = map.latLngToContainerPoint(a);
            const pb = map.latLngToContainerPoint(b);
            const dx = pb.x - pa.x;
            const dy = pb.y - pa.y;
            const lenSq = dx * dx + dy * dy;

            let t = 0;
            if (lenSq > 0) {
                t = ((cursorPt.x - pa.x) * dx + (cursorPt.y - pa.y) * dy) / lenSq;
                if (t < 0) t = 0;
                else if (t > 1) t = 1;
            }

            const projX = pa.x + t * dx;
            const projY = pa.y + t * dy;
            const distPx = Math.hypot(cursorPt.x - projX, cursorPt.y - projY);

            if (distPx < bestDistPx) {
                bestDistPx = distPx;
                const lat = a[0] + t * (b[0] - a[0]);
                const lon = a[1] + t * (b[1] - a[1]);
                best = {
                    legIndex: legIdx,
                    lat,
                    lon,
                    position: [lat, lon],
                    distPx
                };
            }
        }
    }

    return best;
}

// Component to recenter on route (skipped when editing directly on the map)
function MapController({ routeGeometry, stops, suppressAutoFitRef }) {
    const map = useMap();
    const prevStopsRef = useRef("");

    useEffect(() => {
        const stopsSignature = stops
            ? stops.filter(s => typeof s.lat === 'number' && typeof s.lon === 'number')
                .map(s => `${s.id}-${s.lat.toFixed(4)}-${s.lon.toFixed(4)}`).join('|')
            : "";

        if (prevStopsRef.current === stopsSignature) {
            return;
        }

        prevStopsRef.current = stopsSignature;

        // Preserve user's current zoom/pan when adding/dragging/removing points directly on the map
        if (suppressAutoFitRef?.current) {
            suppressAutoFitRef.current = false;
            return;
        }

        if (stops && stops.length > 0) {
            const resolvedStops = stops.filter(s => s.resolved);
            if (resolvedStops.length > 0) {
                const bounds = L.latLngBounds(resolvedStops.map(s => [s.lat, s.lon]));
                if (routeGeometry && routeGeometry.length > 0) {
                    bounds.extend(L.latLngBounds(routeGeometry));
                }
                map.fitBounds(bounds, { padding: [50, 50] });
            }
        }
    }, [stops, routeGeometry, map, suppressAutoFitRef]);

    return null;
}

// Component to handle map clicks for adding waypoints (appends stop at end)
function MapClickHandler({ onMapClick, lastRouteInteractionRef }) {
    useMapEvents({
        click: (e) => {
            // Ignore clicks that were already handled by clicking/dragging the route line
            if (lastRouteInteractionRef?.current && Date.now() - lastRouteInteractionRef.current < 250) {
                return;
            }
            if (onMapClick) {
                onMapClick(e.latlng.lat, e.latlng.lng);
            }
        },
    });
    return null;
}

// Memoized draggable marker so async stop updates (e.g. reverse geocoding name) never reset position mid-drag
function DraggableStopMarker({
    stop,
    prevStop,
    nextStop,
    isStart,
    isEnd,
    isVia,
    displayNumber,
    icon,
    activeDragRef,
    lastRouteInteractionRef,
    clearHoverPoint,
    updateRubberBand,
    clearRubberBand,
    onMoveStopPosition,
    onRemoveStop
}) {
    // Only create a new position tuple when numeric coordinates actually change
    const position = useMemo(() => [stop.lat, stop.lon], [stop.lat, stop.lon]);

    const eventHandlers = useMemo(() => ({
        dragstart: (e) => {
            activeDragRef.current = true;
            e.target.closeTooltip();
            e.target.closePopup();
            clearHoverPoint();
            updateRubberBand(buildRubberBandPoints(prevStop, [stop.lat, stop.lon], nextStop));
        },
        drag: (e) => {
            const { lat, lng } = e.target.getLatLng();
            updateRubberBand(buildRubberBandPoints(prevStop, [lat, lng], nextStop));
        },
        dragend: (e) => {
            const { lat, lng } = e.target.getLatLng();
            activeDragRef.current = false;
            clearRubberBand();
            if (lastRouteInteractionRef) {
                lastRouteInteractionRef.current = Date.now();
            }
            onMoveStopPosition?.(stop.id, lat, lng);
        },
        contextmenu: (e) => {
            if (isVia) {
                L.DomEvent.preventDefault(e);
                L.DomEvent.stopPropagation(e);
                onRemoveStop?.(stop.id);
            }
        }
    }), [
        activeDragRef,
        clearHoverPoint,
        clearRubberBand,
        isVia,
        lastRouteInteractionRef,
        nextStop,
        onMoveStopPosition,
        onRemoveStop,
        prevStop,
        stop.id,
        stop.lat,
        stop.lon,
        updateRubberBand
    ]);

    return (
        <Marker
            position={position}
            draggable={true}
            zIndexOffset={isVia ? 600 : 500}
            icon={icon}
            eventHandlers={eventHandlers}
        >
            <Tooltip direction="top" offset={[0, isVia ? -12 : -18]} className="route-shaper-tooltip">
                {isVia
                    ? `${stop.name} · Arrastra para mover (clic dcho. borrar)`
                    : `${stop.name} · Arrastra para mover`
                }
            </Tooltip>
            <Popup className="custom-popup">
                <div className="popup-content stop-popup">
                    <span className={`popup-stop-badge ${isStart ? 'start' : isEnd ? 'end' : isVia ? 'via' : 'middle'}`}>
                        {isStart ? 'Inicio' : isEnd ? 'Destino' : isVia ? 'Punto de paso' : `Parada ${displayNumber}`}
                    </span>
                    <h3>{stop.name}</h3>
                    <p className="popup-coords">
                        {stop.lat.toFixed(4)}, {stop.lon.toFixed(4)}
                    </p>
                    {stop.admin1 && <p className="popup-region">{stop.admin1}, {stop.country}</p>}
                    <p className="popup-drag-hint">
                        Arrastra este marcador a otra carretera para recalcular la ruta
                    </p>
                    {onRemoveStop && (
                        <button
                            type="button"
                            className="popup-delete-btn"
                            onClick={() => onRemoveStop(stop.id)}
                        >
                            <span className="material-symbols-outlined">delete</span>
                            <span>Eliminar punto</span>
                        </button>
                    )}
                </div>
            </Popup>
        </Marker>
    );
}

/**
 * Handles all interactive route shaping and draggable stop/via-point markers.
 * Uses an imperative Leaflet polyline for the dashed rubber-band preview during drags
 * so dragging never triggers React re-renders or resets Marker positions/icons.
 */
function RouteInteractionLayer({
    legGeometries,
    resolvedStops,
    stopMarkersData,
    onInsertViaPoint,
    onMoveStopPosition,
    onRemoveStop,
    lastRouteInteractionRef
}) {
    const map = useMap();
    const [hoverPoint, setHoverPoint] = useState(null);

    const activeDragRef = useRef(false);
    const didDragPreviewRef = useRef(false);
    const dragLegIndexRef = useRef(0);
    const lastInsertTsRef = useRef(0);
    const rubberBandLineRef = useRef(null);

    const clearRubberBand = useCallback(() => {
        if (rubberBandLineRef.current) {
            rubberBandLineRef.current.remove();
            rubberBandLineRef.current = null;
        }
    }, []);

    const updateRubberBand = useCallback((points) => {
        if (!points || points.length < 2) {
            clearRubberBand();
            return;
        }
        if (!rubberBandLineRef.current) {
            rubberBandLineRef.current = L.polyline(points, {
                color: '#38bdf8',
                weight: 4,
                opacity: 0.95,
                dashArray: '8, 10',
                lineCap: 'round',
                lineJoin: 'round',
                interactive: false
            }).addTo(map);
        } else {
            rubberBandLineRef.current.setLatLngs(points);
        }
    }, [map, clearRubberBand]);

    // Ensure rubber-band polyline is always cleaned up on unmount
    useEffect(() => {
        return () => clearRubberBand();
    }, [clearRubberBand]);

    // Precompute bounding boxes for each leg to keep mousemove fast even on long routes
    const legBounds = useMemo(() => {
        return (legGeometries || []).map(coords => {
            if (!coords || coords.length === 0) return null;
            let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
            for (const pt of coords) {
                if (pt[0] < minLat) minLat = pt[0];
                if (pt[0] > maxLat) maxLat = pt[0];
                if (pt[1] < minLon) minLon = pt[1];
                if (pt[1] > maxLon) maxLon = pt[1];
            }
            return { minLat, maxLat, minLon, maxLon };
        });
    }, [legGeometries]);

    const triggerInsertViaPoint = useCallback((legIndex, lat, lon, options) => {
        const now = Date.now();
        if (now - lastInsertTsRef.current < 200) return;
        lastInsertTsRef.current = now;
        if (lastRouteInteractionRef) {
            lastRouteInteractionRef.current = now;
        }
        onInsertViaPoint?.(legIndex, lat, lon, options);
    }, [lastRouteInteractionRef, onInsertViaPoint]);

    useMapEvents({
        mousemove: (e) => {
            if (activeDragRef.current || !legGeometries || legGeometries.length === 0) {
                return;
            }

            // Don't show route hover handle right on top of an existing stop/via marker
            for (const stop of resolvedStops) {
                const stopPt = map.latLngToContainerPoint([stop.lat, stop.lon]);
                const distToStop = Math.hypot(e.containerPoint.x - stopPt.x, e.containerPoint.y - stopPt.y);
                if (distToStop < 24) {
                    setHoverPoint(prev => (prev ? null : prev));
                    return;
                }
            }

            const closest = findClosestPointOnRoute(
                map,
                e.containerPoint,
                e.latlng,
                legGeometries,
                legBounds,
                18
            );

            if (closest) {
                setHoverPoint(closest);
            } else {
                setHoverPoint(prev => (prev ? null : prev));
            }
        },
        mouseout: () => {
            if (!activeDragRef.current) {
                setHoverPoint(null);
            }
        },
        dragstart: () => {
            if (!activeDragRef.current) {
                setHoverPoint(null);
            }
        },
        zoomstart: () => {
            if (!activeDragRef.current) {
                setHoverPoint(null);
            }
        }
    });

    const clearHoverPoint = useCallback(() => {
        setHoverPoint(prev => (prev ? null : prev));
    }, []);

    const hasRoute = resolvedStops.length >= 2 && legGeometries && legGeometries.length > 0;

    return (
        <>
            {/* Wide transparent hit polylines per leg for reliable click/tap insertion (desktop & mobile) */}
            {hasRoute && legGeometries.map((legPositions, legIdx) => (
                legPositions && legPositions.length >= 2 && (
                    <Polyline
                        key={`leg-hit-${legIdx}`}
                        positions={legPositions}
                        pathOptions={{
                            color: '#ffffff',
                            weight: 22,
                            opacity: 0,
                            className: 'route-hit-line'
                        }}
                        eventHandlers={{
                            click: (e) => {
                                L.DomEvent.stopPropagation(e);
                                const closest = findClosestPointOnRoute(
                                    map,
                                    e.containerPoint,
                                    e.latlng,
                                    [legPositions],
                                    [legBounds[legIdx]],
                                    40
                                );
                                const lat = closest ? closest.lat : e.latlng.lat;
                                const lon = closest ? closest.lon : e.latlng.lng;
                                setHoverPoint(null);
                                triggerInsertViaPoint(legIdx, lat, lon, { snap: false, wasDragged: false });
                            }
                        }}
                    />
                )
            ))}

            {/* Draggable hover handle along the route (click to insert OR drag directly to reshape) */}
            {hasRoute && hoverPoint && (
                <Marker
                    position={hoverPoint.position}
                    icon={routeHoverIcon}
                    draggable={true}
                    zIndexOffset={700}
                    eventHandlers={{
                        click: (e) => {
                            L.DomEvent.stopPropagation(e);
                            if (didDragPreviewRef.current) return;
                            const { legIndex, lat, lon } = hoverPoint;
                            setHoverPoint(null);
                            triggerInsertViaPoint(legIndex, lat, lon, { snap: false, wasDragged: false });
                        },
                        dragstart: (e) => {
                            activeDragRef.current = true;
                            didDragPreviewRef.current = true;
                            dragLegIndexRef.current = hoverPoint.legIndex;
                            e.target.closeTooltip();
                            const prevStop = resolvedStops[hoverPoint.legIndex];
                            const nextStop = resolvedStops[hoverPoint.legIndex + 1];
                            updateRubberBand(buildRubberBandPoints(prevStop, [hoverPoint.lat, hoverPoint.lon], nextStop));
                        },
                        drag: (e) => {
                            const { lat, lng } = e.target.getLatLng();
                            const legIdx = dragLegIndexRef.current;
                            const prevStop = resolvedStops[legIdx];
                            const nextStop = resolvedStops[legIdx + 1];
                            updateRubberBand(buildRubberBandPoints(prevStop, [lat, lng], nextStop));
                        },
                        dragend: (e) => {
                            const { lat, lng } = e.target.getLatLng();
                            const targetLegIndex = dragLegIndexRef.current;
                            activeDragRef.current = false;
                            clearRubberBand();
                            setHoverPoint(null);
                            triggerInsertViaPoint(targetLegIndex, lat, lng, {
                                snap: true,
                                wasDragged: true
                            });
                            setTimeout(() => {
                                didDragPreviewRef.current = false;
                            }, 50);
                        }
                    }}
                >
                    <Tooltip direction="top" offset={[0, -14]} className="route-shaper-tooltip">
                        Clic para añadir punto · Arrastra para desviar
                    </Tooltip>
                </Marker>
            )}

            {/* Stop & Via-Point markers (all draggable to reshape route onto any road) */}
            {stopMarkersData.map(({ stop, index, isStart, isEnd, isVia, displayNumber, icon }) => (
                <DraggableStopMarker
                    key={`stop-${stop.id}`}
                    stop={stop}
                    prevStop={index > 0 ? resolvedStops[index - 1] : null}
                    nextStop={index < resolvedStops.length - 1 ? resolvedStops[index + 1] : null}
                    isStart={isStart}
                    isEnd={isEnd}
                    isVia={isVia}
                    displayNumber={displayNumber}
                    icon={icon}
                    activeDragRef={activeDragRef}
                    lastRouteInteractionRef={lastRouteInteractionRef}
                    clearHoverPoint={clearHoverPoint}
                    updateRubberBand={updateRubberBand}
                    clearRubberBand={clearRubberBand}
                    onMoveStopPosition={onMoveStopPosition}
                    onRemoveStop={onRemoveStop}
                />
            ))}
        </>
    );
}

export default function Map({
    routeGeometry,
    legGeometries,
    weatherPoints,
    stops,
    routeInfo,
    routeSegments,
    isLoading,
    onMapClick,
    onInsertViaPoint,
    onMoveStopPosition,
    onRemoveStop,
    onNotify,
    suppressAutoFitRef,
    isMapClickEnabled,
    setIsMapClickEnabled,
    showSidebar,
    isMobile
}) {
    const mapRef = useRef(null);
    const lastRouteInteractionRef = useRef(0);
    const [radarEnabled, setRadarEnabled] = useState(false);
    const [radarFrames, setRadarFrames] = useState([]);
    const [radarFrameIdx, setRadarFrameIdx] = useState(0);
    const [isRadarPlaying, setIsRadarPlaying] = useState(false);
    const [isRadarLoading, setIsRadarLoading] = useState(false);

    const handleToggleRadar = useCallback(async () => {
        if (radarEnabled) {
            setRadarEnabled(false);
            setIsRadarPlaying(false);
            return;
        }
        setIsRadarLoading(true);
        const frames = await getRainViewerRadarFrames();
        setIsRadarLoading(false);
        if (frames && frames.length > 0) {
            const latestIdx = frames.length - 1;
            setRadarFrames(frames);
            setRadarFrameIdx(latestIdx);
            setRadarEnabled(true);
            const radarTime = new Date(frames[latestIdx].timestamp * 1000);
            onNotify?.(`Radar de lluvia activado (${formatTime(radarTime)})`, 'info');
        } else {
            onNotify?.('No se pudo cargar la capa de radar de lluvia', 'error');
        }
    }, [radarEnabled, onNotify]);

    // Animate radar frames across the last 2 hours when Play is active
    useEffect(() => {
        if (!radarEnabled || !isRadarPlaying || radarFrames.length < 2) return;
        const id = setInterval(() => {
            setRadarFrameIdx(prev => (prev + 1) % radarFrames.length);
        }, 700);
        return () => clearInterval(id);
    }, [radarEnabled, isRadarPlaying, radarFrames.length]);

    const activeRadarFrame = radarEnabled && radarFrames.length > 0
        ? radarFrames[Math.min(radarFrameIdx, radarFrames.length - 1)]
        : null;

    // Center on Spain by default
    const defaultCenter = [40.4168, -3.7038]; // Madrid
    const defaultZoom = 6;

    const resolvedStops = useMemo(
        () => (stops ? stops.filter(s => s.resolved) : []),
        [stops]
    );

    const effectiveLegGeometries = useMemo(() => {
        if (legGeometries && legGeometries.length > 0) return legGeometries;
        if (routeGeometry && routeGeometry.length >= 2) return [routeGeometry];
        return [];
    }, [legGeometries, routeGeometry]);

    // Precompute stop numbering, stable position tuples, and cached icons
    const stopMarkersData = useMemo(() => {
        const result = [];
        let regularCounter = 0;
        for (let index = 0; index < resolvedStops.length; index++) {
            const stop = resolvedStops[index];
            const isStart = index === 0;
            const isEnd = index > 0 && index === resolvedStops.length - 1;
            const isVia = Boolean(stop.isViaPoint) && !isStart && !isEnd;
            if (!isVia) {
                regularCounter += 1;
            }
            result.push({
                stop,
                index,
                isStart,
                isEnd,
                isVia,
                displayNumber: regularCounter,
                position: [stop.lat, stop.lon],
                icon: isVia ? viaPointIcon : getStopIcon(regularCounter, isStart, isEnd)
            });
        }
        return result;
    }, [resolvedStops]);

    const formatDate = (date) => {
        return date.toLocaleDateString('es-ES', {
            weekday: 'short',
            day: 'numeric',
            month: 'short'
        });
    };

    const formatDuration = (seconds) => {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        if (hours > 0) {
            return `${hours}h ${minutes}min`;
        }
        return `${minutes}min`;
    };

    const formatDistance = (meters) => {
        const km = meters / 1000;
        return `${km.toFixed(1)} km`;
    };

    const showControls = !isMobile || !showSidebar;

    return (
        <div className="map-container">
            <MapContainer
                ref={mapRef}
                center={defaultCenter}
                zoom={defaultZoom}
                className={`leaflet-map ${isMapClickEnabled ? 'click-mode' : ''}`}
                scrollWheelZoom={true}
                zoomControl={true}
            >
                {/* Visualización estándar de OpenStreetMap (mejor para rutas) */}
                <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />

                {/* Optional Live Rain Radar Overlay (RainViewer — maxNativeZoom=7 upscaled cleanly with 512px tiles) */}
                {activeRadarFrame?.tileUrl && (
                    <TileLayer
                        key={activeRadarFrame.tileUrl}
                        url={activeRadarFrame.tileUrl}
                        tileSize={256}
                        maxNativeZoom={7}
                        maxZoom={19}
                        opacity={0.78}
                        zIndex={250}
                        className="radar-tile-layer"
                        attribution='Radar: <a href="https://www.rainviewer.com/" target="_blank" rel="noreferrer">RainViewer</a>'
                    />
                )}

                <MapController
                    routeGeometry={routeGeometry}
                    stops={stops}
                    suppressAutoFitRef={suppressAutoFitRef}
                />

                {/* Click handler for adding waypoints - Only active if enabled */}
                {isMapClickEnabled && (
                    <MapClickHandler
                        onMapClick={onMapClick}
                        lastRouteInteractionRef={lastRouteInteractionRef}
                    />
                )}

                {/* Route segments with precipitation coloring */}
                {routeSegments && routeSegments.length > 0 ? (
                    routeSegments.map((segment, index) => (
                        <Polyline
                            key={`segment-${index}`}
                            positions={segment.positions}
                            interactive={false}
                            pathOptions={{
                                color: segment.color,
                                weight: 6,
                                opacity: 0.9,
                                lineCap: 'round',
                                lineJoin: 'round'
                            }}
                        />
                    ))
                ) : (
                    /* Fallback: single polyline if no segments */
                    routeGeometry && routeGeometry.length > 0 && (
                        <Polyline
                            positions={routeGeometry}
                            interactive={false}
                            pathOptions={{
                                color: '#2b7cee',
                                weight: 5,
                                opacity: 0.8,
                                lineCap: 'round',
                                lineJoin: 'round'
                            }}
                        />
                    )
                )}

                {/* Interactive route shaper + draggable stop/via-point markers */}
                <RouteInteractionLayer
                    legGeometries={effectiveLegGeometries}
                    resolvedStops={resolvedStops}
                    stopMarkersData={stopMarkersData}
                    onInsertViaPoint={onInsertViaPoint}
                    onMoveStopPosition={onMoveStopPosition}
                    onRemoveStop={onRemoveStop}
                    lastRouteInteractionRef={lastRouteInteractionRef}
                />

                {/* Weather markers with time & rich driving metrics */}
                {weatherPoints && weatherPoints.map((point, index) => {
                    const w = point.weather;
                    const alerts = w?.condition?.alerts || [];
                    const showVisibility = typeof w?.visibility === 'number' && w.visibility < 5000;
                    const visLabel = showVisibility
                        ? (w.visibility >= 1000 ? `${(w.visibility / 1000).toFixed(1)} km` : `${w.visibility} m`)
                        : null;

                    return (
                        <Marker
                            key={`weather-${index}-${point.geometryIndex ?? index}`}
                            position={[point.lat, point.lon]}
                            icon={createWeatherIcon(w, point.time)}
                        >
                            <Popup className="custom-popup">
                                <div className="popup-content weather-popup">
                                    <div className="popup-time">
                                        <span className="popup-date">{formatDate(point.time)}</span>
                                        <span className="popup-hour">{formatTime(point.time)}</span>
                                    </div>
                                    {w ? (
                                        <>
                                            <div className="popup-weather-main">
                                                <span className="popup-icon">{getWeatherIcon(w.weatherCode, w.isDay !== false)}</span>
                                                <div className="popup-temp-block">
                                                    <span className="popup-temp">{Math.round(w.temperature)}°C</span>
                                                    {w.apparentTemperature != null && Math.abs(w.apparentTemperature - w.temperature) >= 1.5 && (
                                                        <span className="popup-feels-like">
                                                            Sensación {Math.round(w.apparentTemperature)}°C
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <p className="popup-description">
                                                {getWeatherDescription(w.weatherCode)}
                                            </p>

                                            <div className="popup-metrics">
                                                <div className="popup-metric-row">
                                                    <span>💧 Precipitación</span>
                                                    <strong>
                                                        {w.precipitation} mm/h
                                                        {w.precipitationProbability != null ? ` (${w.precipitationProbability}%)` : ''}
                                                    </strong>
                                                </div>
                                                {w.windSpeed != null && (
                                                    <div className={`popup-metric-row ${(w.windGusts ?? 0) >= 50 ? 'metric-warn' : ''}`}>
                                                        <span>💨 Viento</span>
                                                        <strong>
                                                            {w.windSpeed} km/h
                                                            {w.windGusts != null && w.windGusts > w.windSpeed + 5
                                                                ? ` (rachas ${w.windGusts})`
                                                                : ''}
                                                        </strong>
                                                    </div>
                                                )}
                                                {visLabel && (
                                                    <div className={`popup-metric-row ${w.visibility < 1000 ? 'metric-warn' : ''}`}>
                                                        <span>👁️ Visibilidad</span>
                                                        <strong>{visLabel}</strong>
                                                    </div>
                                                )}
                                            </div>

                                            {alerts.length > 0 && (
                                                <div className="popup-alerts">
                                                    {alerts.map((al, alIdx) => (
                                                        <span key={alIdx} className={`popup-alert-pill severity-${w.condition.severity}`}>
                                                            {al.icon} {al.text}
                                                        </span>
                                                    ))}
                                                </div>
                                            )}

                                            {point.significantReason && !['start', 'end', 'interval'].includes(point.significantReason) && (
                                                <p className="popup-reason">
                                                    {point.significantReason === 'danger_start' && '🚨 Tramo con condiciones adversas'}
                                                    {point.significantReason === 'rain_start' && '⚠️ Comienza la lluvia'}
                                                    {point.significantReason === 'rain_end' && '✓ Termina la lluvia'}
                                                    {point.significantReason === 'fog_start' && '🌫️ Entrada en zona de niebla'}
                                                    {point.significantReason === 'fog_end' && '✓ Mejora la visibilidad'}
                                                    {point.significantReason === 'wind_start' && '💨 Comienzan rachas fuertes'}
                                                    {point.significantReason === 'temp_change' && '🌡️ Cambio notable de temperatura'}
                                                    {point.significantReason === 'weather_change' && '🔄 Cambio de tiempo'}
                                                </p>
                                            )}
                                        </>
                                    ) : (
                                        <p className="popup-no-data">Sin datos meteorológicos</p>
                                    )}
                                </div>
                            </Popup>
                        </Marker>
                    );
                })}
            </MapContainer>

            {/* Recalculating indicator on the map */}
            {isLoading && (
                <div className="map-recalculating-badge">
                    <span className="map-spinner"></span>
                    <span>Recalculando ruta...</span>
                </div>
            )}

            {/* Custom Map Controls UI - Visible on Desktop OR when Mobile Sidebar is closed */}
            {showControls && (
                <div className="map-controls-ui">
                    <button
                        className={`map-control-btn ${isMapClickEnabled ? 'primary' : ''}`}
                        onClick={() => setIsMapClickEnabled(prev => !prev)}
                        title={isMapClickEnabled ? "Desactivar añadir puntos" : "Activar añadir puntos"}
                    >
                        <span className="material-symbols-outlined">
                            {isMapClickEnabled ? 'touch_app' : 'do_not_touch'}
                        </span>
                    </button>
                    <button
                        className={`map-control-btn ${radarEnabled ? 'primary' : ''}`}
                        onClick={handleToggleRadar}
                        disabled={isRadarLoading}
                        title={radarEnabled ? "Ocultar radar de lluvia en directo" : "Mostrar radar de lluvia en directo (RainViewer)"}
                    >
                        <span className="material-symbols-outlined">
                            {radarEnabled ? 'radar' : 'water_drop'}
                        </span>
                    </button>
                </div>
            )}

            {/* Route info overlay - Redesigned */}
            {routeInfo && (
                <div className="route-info-overlay">
                    <div className="route-info-card">
                        <div className="info-main">
                            <span className="info-title">Tiempo Estimado</span>
                            <p className="info-time">
                                <span>{formatDuration(routeInfo.adjustedDuration)}</span>
                            </p>
                        </div>
                        <div className="info-divider"></div>
                        <div className="info-secondary">
                            <span className="info-label">Distancia</span>
                            <div className="info-value">{formatDistance(routeInfo.distance)}</div>
                        </div>
                    </div>
                </div>
            )}

            {/* Legend - Show on PC always, show on Mobile ONLY if sidebar is closed and radar bar is hidden */}
            {(!isMobile || (!showSidebar && !activeRadarFrame)) && !isMapClickEnabled && (
                <div className="map-legend">
                    <h4 className="legend-title">Condiciones en Ruta</h4>
                    <div className="legend-items">
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#22c55e' }}></div>
                            <span className="legend-label">Seco / Sin avisos</span>
                        </div>
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#fbbf24' }}></div>
                            <span className="legend-label">Chispea (&lt; 0.5 mm)</span>
                        </div>
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#f97316' }}></div>
                            <span className="legend-label">Lluvia / Viento fuerte</span>
                        </div>
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#a855f7' }}></div>
                            <span className="legend-label">Niebla / Baja visib.</span>
                        </div>
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#ef4444' }}></div>
                            <span className="legend-label">Intensa / Tormenta / Hielo</span>
                        </div>
                    </div>
                </div>
            )}

            {/* Live Rain Radar timeline bar when radar overlay is active */}
            {(!isMobile || !showSidebar) && activeRadarFrame && !isMapClickEnabled && (
                <div className="radar-control-bar">
                    <button
                        type="button"
                        className="radar-play-btn"
                        onClick={() => setIsRadarPlaying(prev => !prev)}
                        title={isRadarPlaying ? 'Pausar animación del radar' : 'Reproducir últimas 2 horas'}
                    >
                        <span className="material-symbols-outlined">
                            {isRadarPlaying ? 'pause' : 'play_arrow'}
                        </span>
                    </button>
                    <div className="radar-timeline-info">
                        <span className="radar-label">Radar lluvia</span>
                        <span className="radar-time">
                            {formatTime(new Date(activeRadarFrame.timestamp * 1000))}
                        </span>
                    </div>
                    {radarFrames.length > 1 && (
                        <input
                            type="range"
                            min={0}
                            max={radarFrames.length - 1}
                            value={radarFrameIdx}
                            onChange={(e) => {
                                setIsRadarPlaying(false);
                                setRadarFrameIdx(Number(e.target.value));
                            }}
                            className="radar-slider"
                            aria-label="Hora del radar de lluvia"
                        />
                    )}
                </div>
            )}

            {/* Click hint - Show on Mobile/PC only when enabled and sidebar closed (on mobile) */}
            {(!isMobile || !showSidebar) && isMapClickEnabled && (
                <div className="map-click-hint">
                    <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>touch_app</span>
                    <span>Modo añadir puntos ACTIVO</span>
                </div>
            )}
        </div>
    );
}
