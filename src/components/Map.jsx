import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Polyline, Marker, Popup, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { getWeatherIcon, getWeatherDescription } from '../services/api';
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

// Custom weather marker icon with time displayed
function createWeatherIcon(weather, time) {
    const icon = weather ? getWeatherIcon(weather.weatherCode) : '📍';
    const temp = weather ? `${Math.round(weather.temperature)}°` : '';
    const timeStr = formatTime(time);

    return L.divIcon({
        className: 'weather-marker',
        html: `
      <div class="weather-marker-content">
        <span class="weather-time">${timeStr}</span>
        <div class="weather-main">
          <span class="weather-icon">${icon}</span>
          <span class="weather-temp">${temp}</span>
        </div>
      </div>
    `,
        iconSize: [70, 70],
        iconAnchor: [35, 70],
        popupAnchor: [0, -70],
    });
}

// Custom stop marker icon (start, regular stop, destination)
function createStopIcon(number, isStart, isEnd) {
    let bgColor = 'linear-gradient(135deg, #58a6ff 0%, #8b5cf6 100%)';
    if (isStart) bgColor = 'linear-gradient(135deg, #238636 0%, #2ea043 100%)';
    if (isEnd) bgColor = 'linear-gradient(135deg, #f85149 0%, #da3633 100%)';

    return L.divIcon({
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
}

// Custom via-point (route shaping) marker icon
function createViaPointIcon() {
    return L.divIcon({
        className: 'via-point-marker',
        html: `<div class="via-point-content"></div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
        popupAnchor: [0, -14],
    });
}

// Custom preview handle shown when hovering along the route line
const routeHoverIcon = L.divIcon({
    className: 'route-hover-marker',
    html: `<div class="route-hover-handle"><span class="route-hover-plus">+</span></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
});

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
                best = {
                    legIndex: legIdx,
                    lat: a[0] + t * (b[0] - a[0]),
                    lon: a[1] + t * (b[1] - a[1]),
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

// Component for interactive route hover, click-to-insert, and direct drag-to-reshape
function RouteShaper({
    legGeometries,
    resolvedStops,
    draggingStop,
    onInsertViaPoint,
    lastRouteInteractionRef
}) {
    const map = useMap();
    const [hoverPoint, setHoverPoint] = useState(null);
    // Keep dragOrigin frozen during drag so React never resets Leaflet's Marker position mid-drag
    const [dragOrigin, setDragOrigin] = useState(null);
    const [draggingPreviewPos, setDraggingPreviewPos] = useState(null);

    const isDraggingPreviewRef = useRef(false);
    const didDragPreviewRef = useRef(false);
    const lastInsertTsRef = useRef(0);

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
            if (isDraggingPreviewRef.current || draggingStop || !legGeometries || legGeometries.length === 0) {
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
            if (!isDraggingPreviewRef.current) {
                setHoverPoint(null);
            }
        },
        dragstart: () => {
            if (!isDraggingPreviewRef.current) {
                setHoverPoint(null);
            }
        },
        zoomstart: () => {
            if (!isDraggingPreviewRef.current) {
                setHoverPoint(null);
            }
        }
    });

    // Build live rubber-band dashed preview polyline when dragging either a new point or an existing stop
    const previewLinePositions = useMemo(() => {
        if (dragOrigin && draggingPreviewPos) {
            const prevStop = resolvedStops[dragOrigin.legIndex];
            const nextStop = resolvedStops[dragOrigin.legIndex + 1];
            const pts = [];
            if (prevStop) pts.push([prevStop.lat, prevStop.lon]);
            pts.push(draggingPreviewPos);
            if (nextStop) pts.push([nextStop.lat, nextStop.lon]);
            return pts.length >= 2 ? pts : null;
        }
        if (draggingStop) {
            const prevStop = draggingStop.index > 0 ? resolvedStops[draggingStop.index - 1] : null;
            const nextStop = draggingStop.index < resolvedStops.length - 1 ? resolvedStops[draggingStop.index + 1] : null;
            const pts = [];
            if (prevStop) pts.push([prevStop.lat, prevStop.lon]);
            pts.push(draggingStop.pos);
            if (nextStop) pts.push([nextStop.lat, nextStop.lon]);
            return pts.length >= 2 ? pts : null;
        }
        return null;
    }, [dragOrigin, draggingPreviewPos, draggingStop, resolvedStops]);

    const activePreviewMarker = dragOrigin || (!draggingStop ? hoverPoint : null);

    return (
        <>
            {/* Wide transparent hit polylines per leg for reliable click/tap insertion (desktop & mobile) */}
            {legGeometries && legGeometries.map((legPositions, legIdx) => (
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

            {/* Dashed live preview polyline while dragging a point */}
            {previewLinePositions && (
                <Polyline
                    positions={previewLinePositions}
                    interactive={false}
                    pathOptions={{
                        color: '#38bdf8',
                        weight: 4,
                        opacity: 0.95,
                        dashArray: '8, 10',
                        lineCap: 'round',
                        lineJoin: 'round'
                    }}
                />
            )}

            {/* Draggable hover handle along the route (click to insert OR drag directly to reshape) */}
            {activePreviewMarker && (
                <Marker
                    position={[activePreviewMarker.lat, activePreviewMarker.lon]}
                    icon={routeHoverIcon}
                    draggable={true}
                    zIndexOffset={700}
                    eventHandlers={{
                        click: (e) => {
                            L.DomEvent.stopPropagation(e);
                            if (didDragPreviewRef.current) return;
                            const { legIndex, lat, lon } = activePreviewMarker;
                            setHoverPoint(null);
                            triggerInsertViaPoint(legIndex, lat, lon, { snap: false, wasDragged: false });
                        },
                        dragstart: () => {
                            isDraggingPreviewRef.current = true;
                            didDragPreviewRef.current = true;
                            setDragOrigin({
                                legIndex: activePreviewMarker.legIndex,
                                lat: activePreviewMarker.lat,
                                lon: activePreviewMarker.lon
                            });
                            setDraggingPreviewPos([activePreviewMarker.lat, activePreviewMarker.lon]);
                        },
                        drag: (e) => {
                            const latlng = e.target.getLatLng();
                            setDraggingPreviewPos([latlng.lat, latlng.lng]);
                        },
                        dragend: (e) => {
                            const latlng = e.target.getLatLng();
                            const targetLegIndex = dragOrigin ? dragOrigin.legIndex : activePreviewMarker.legIndex;
                            isDraggingPreviewRef.current = false;
                            setDragOrigin(null);
                            setDraggingPreviewPos(null);
                            setHoverPoint(null);
                            triggerInsertViaPoint(targetLegIndex, latlng.lat, latlng.lng, {
                                snap: true,
                                wasDragged: true
                            });
                            setTimeout(() => {
                                didDragPreviewRef.current = false;
                            }, 50);
                        }
                    }}
                >
                    {!dragOrigin && (
                        <Tooltip direction="top" offset={[0, -14]} className="route-shaper-tooltip">
                            Clic para añadir punto · Arrastra para desviar
                        </Tooltip>
                    )}
                </Marker>
            )}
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
    suppressAutoFitRef,
    isMapClickEnabled,
    setIsMapClickEnabled,
    showSidebar,
    isMobile
}) {
    const mapRef = useRef(null);
    const lastRouteInteractionRef = useRef(0);
    const [draggingStop, setDraggingStop] = useState(null);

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

    // Precompute stop numbering so via-points stay compact dots while main stops keep sequential numbers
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
                displayNumber: regularCounter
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

                {/* Interactive route shaper: click on route to add via-point or drag directly to detour */}
                {resolvedStops.length >= 2 && effectiveLegGeometries.length > 0 && (
                    <RouteShaper
                        legGeometries={effectiveLegGeometries}
                        resolvedStops={resolvedStops}
                        draggingStop={draggingStop}
                        onInsertViaPoint={onInsertViaPoint}
                        lastRouteInteractionRef={lastRouteInteractionRef}
                    />
                )}

                {/* Stop & Via-Point markers (all draggable to reshape route onto any road) */}
                {stopMarkersData.map(({ stop, index, isStart, isEnd, isVia, displayNumber }) => (
                    <Marker
                        key={`stop-${stop.id}`}
                        position={[stop.lat, stop.lon]}
                        draggable={true}
                        zIndexOffset={isVia ? 600 : 500}
                        icon={isVia
                            ? createViaPointIcon()
                            : createStopIcon(displayNumber, isStart, isEnd)
                        }
                        eventHandlers={{
                            dragstart: () => {
                                setDraggingStop({
                                    id: stop.id,
                                    index,
                                    pos: [stop.lat, stop.lon]
                                });
                            },
                            drag: (e) => {
                                const latlng = e.target.getLatLng();
                                setDraggingStop(prev => prev ? {
                                    ...prev,
                                    pos: [latlng.lat, latlng.lng]
                                } : null);
                            },
                            dragend: (e) => {
                                const latlng = e.target.getLatLng();
                                setDraggingStop(null);
                                lastRouteInteractionRef.current = Date.now();
                                onMoveStopPosition?.(stop.id, latlng.lat, latlng.lng);
                            },
                            contextmenu: (e) => {
                                if (isVia) {
                                    L.DomEvent.preventDefault(e);
                                    L.DomEvent.stopPropagation(e);
                                    onRemoveStop?.(stop.id);
                                }
                            }
                        }}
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
                ))}

                {/* Weather markers with time */}
                {weatherPoints && weatherPoints.map((point, index) => (
                    <Marker
                        key={`weather-${index}`}
                        position={[point.lat, point.lon]}
                        icon={createWeatherIcon(point.weather, point.time)}
                    >
                        <Popup className="custom-popup">
                            <div className="popup-content weather-popup">
                                <div className="popup-time">
                                    <span className="popup-date">{formatDate(point.time)}</span>
                                    <span className="popup-hour">{formatTime(point.time)}</span>
                                </div>
                                {point.weather ? (
                                    <>
                                        <div className="popup-weather-main">
                                            <span className="popup-icon">{getWeatherIcon(point.weather.weatherCode)}</span>
                                            <span className="popup-temp">{Math.round(point.weather.temperature)}°C</span>
                                        </div>
                                        <p className="popup-description">
                                            {getWeatherDescription(point.weather.weatherCode)}
                                        </p>
                                        <p className="popup-precipitation">
                                            💧 Precipitación: {point.weather.precipitation} mm
                                        </p>
                                        {point.significantReason && (
                                            <p className="popup-reason">
                                                {point.significantReason === 'rain_start' && '⚠️ Comienza la lluvia'}
                                                {point.significantReason === 'rain_end' && '✓ Termina la lluvia'}
                                                {point.significantReason === 'temp_change' && '🌡️ Cambio de temperatura'}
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
                ))}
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

            {/* Legend - Show on PC always, show on Mobile ONLY if sidebar is closed */}
            {(!isMobile || !showSidebar) && !isMapClickEnabled && (
                <div className="map-legend">
                    <h4 className="legend-title">Precipitación (mm)</h4>
                    <div className="legend-items">
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#22c55e' }}></div>
                            <span className="legend-label">0 (Seco)</span>
                        </div>
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#fbbf24' }}></div>
                            <span className="legend-label">&lt; 0.5 (Chispea)</span>
                        </div>
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#f97316' }}></div>
                            <span className="legend-label">0.5 - 2 (Lluvia)</span>
                        </div>
                        <div className="legend-item">
                            <div className="legend-color" style={{ background: '#ef4444' }}></div>
                            <span className="legend-label">&gt; 2 (Intensa)</span>
                        </div>
                    </div>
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
