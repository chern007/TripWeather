import { useState, useRef } from 'react';
import './Sidebar.css';

export default function Sidebar({
    stops,
    onAddStop,
    onRemoveStop,
    onMoveStop,
    startTime,
    onStartTimeChange,
    onCalculateRoute,
    isLoading,
    timeMultiplier = 1.0,
    onTimeMultiplierChange,
    weatherModel = 'best_match',
    onWeatherModelChange,
    weatherModels = [],
    lastUpdated,
    onExportGpx,
    onImportGpx,
    onOpenSavedRoutes,
    onClearRoute,
    savedRoutesCount = 0
}) {
    const [newStop, setNewStop] = useState('');
    const [error, setError] = useState('');
    const fileInputRef = useRef(null);

    const handleAddStop = () => {
        if (newStop.trim()) {
            onAddStop(newStop.trim());
            setNewStop('');
            setError('');
        } else {
            setError('Introduce una dirección, ciudad o coordenadas');
        }
    };

    const handleKeyPress = (e) => {
        if (e.key === 'Enter') {
            handleAddStop();
        }
    };

    const handleFileChange = (e) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                const text = event.target?.result;
                if (text && onImportGpx) {
                    onImportGpx(text);
                }
            };
            reader.readAsText(file);
            e.target.value = ''; // Reset input
        }
    };

    // Format date to local datetime-local format (YYYY-MM-DDTHH:MM)
    const formatDateTime = (date) => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        return `${year}-${month}-${day}T${hours}:${minutes}`;
    };

    const handleTimeChange = (e) => {
        // Parse the local datetime value correctly
        const [datePart, timePart] = e.target.value.split('T');
        const [year, month, day] = datePart.split('-').map(Number);
        const [hours, minutes] = timePart.split(':').map(Number);
        const newDate = new Date(year, month - 1, day, hours, minutes, 0, 0);
        onStartTimeChange(newDate);
    };

    const hasStops = stops && stops.length > 0;
    const hasCalculatedRoute = stops && stops.filter(s => s.resolved).length >= 2;

    return (
        <aside className="sidebar custom-scrollbar">
            {/* Hidden file input for GPX load */}
            <input
                type="file"
                ref={fileInputRef}
                accept=".gpx,application/gpx+xml,text/xml"
                style={{ display: 'none' }}
                onChange={handleFileChange}
            />

            <div className="sidebar-content">
                <div className="section-header">
                    <h1>Planificador de Ruta</h1>
                    <p>Ajusta tu viaje</p>
                </div>

                {/* Route Actions Bar: Mis Rutas, Cargar GPX, Exportar GPX, Limpiar */}
                <div className="route-toolbar">
                    <button
                        className="toolbar-btn"
                        onClick={onOpenSavedRoutes}
                        title="Ver rutas guardadas"
                    >
                        <span className="material-symbols-outlined">bookmark</span>
                        <span>Rutas</span>
                        {savedRoutesCount > 0 && (
                            <span className="toolbar-badge">{savedRoutesCount}</span>
                        )}
                    </button>

                    <button
                        className="toolbar-btn"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isLoading}
                        title="Importar archivo GPX"
                    >
                        <span className="material-symbols-outlined">upload_file</span>
                        <span>Cargar GPX</span>
                    </button>

                    <button
                        className="toolbar-btn"
                        onClick={onExportGpx}
                        disabled={!hasCalculatedRoute || isLoading}
                        title="Exportar ruta a archivo GPX"
                    >
                        <span className="material-symbols-outlined">download</span>
                        <span>Exportar</span>
                    </button>

                    {hasStops && (
                        <button
                            className="toolbar-btn clear-btn"
                            onClick={onClearRoute}
                            title="Limpiar todas las paradas"
                        >
                            <span className="material-symbols-outlined">delete_sweep</span>
                            <span>Limpiar</span>
                        </button>
                    )}
                </div>

                <div className="input-group">
                    <label className="input-label">Añadir Paradas</label>
                    <div className="input-wrapper add-input-group">
                        <span className="material-symbols-outlined input-icon">add_location_alt</span>
                        <input
                            type="text"
                            value={newStop}
                            onChange={(e) => setNewStop(e.target.value)}
                            onKeyPress={handleKeyPress}
                            placeholder="Añadir punto de ruta..."
                            className="text-input text-input-with-button"
                            disabled={isLoading}
                        />
                        <button
                            onClick={handleAddStop}
                            className="add-btn"
                            disabled={isLoading}
                        >
                            <span className="material-symbols-outlined">add</span>
                        </button>
                    </div>
                    {error && <p className="error-message">{error}</p>}

                    <ul className="stops-list">
                        {stops.map((stop, index) => {
                            const isStart = index === 0;
                            const isEnd = index > 0 && index === stops.length - 1;
                            const isVia = Boolean(stop.isViaPoint) && !isStart && !isEnd;

                            let dotClass = 'middle';
                            if (isStart) dotClass = 'start';
                            else if (isEnd) dotClass = 'end';
                            else if (isVia) dotClass = 'via';

                            return (
                                <li key={stop.id} className={`stop-item ${isVia ? 'is-via' : ''} ${stop.loading || stop.snapping ? 'loading' : ''} ${stop.error ? 'has-error' : ''}`}>
                                    <div className="stop-content">
                                        <div className={`stop-dot ${dotClass}`}></div>
                                        <div className="stop-info">
                                            <div className="stop-title-row">
                                                <p title={stop.name || stop.input}>
                                                    {stop.loading ? (
                                                        <span className="stop-loading-text">Buscando dirección...</span>
                                                    ) : stop.snapping ? (
                                                        <span className="stop-loading-text">Ajustando a carretera...</span>
                                                    ) : (
                                                        stop.name || stop.input
                                                    )}
                                                </p>
                                                {isVia && !stop.snapping && (
                                                    <span className="stop-via-badge" title="Punto de paso arrastrable en el mapa">Paso</span>
                                                )}
                                            </div>
                                            {stop.error && <span className="stop-error-tag">{stop.error}</span>}
                                        </div>
                                    </div>
                                    <div className="stop-actions">
                                        <button
                                            onClick={() => onMoveStop(index, 'up')}
                                            disabled={index === 0}
                                            className="icon-action-btn"
                                            title="Mover arriba"
                                        >
                                            <span className="material-symbols-outlined">arrow_upward</span>
                                        </button>
                                        <button
                                            onClick={() => onMoveStop(index, 'down')}
                                            disabled={index === stops.length - 1}
                                            className="icon-action-btn"
                                            title="Mover abajo"
                                        >
                                            <span className="material-symbols-outlined">arrow_downward</span>
                                        </button>
                                        <button
                                            onClick={() => onRemoveStop(stop.id)}
                                            className="icon-action-btn"
                                            title="Eliminar"
                                        >
                                            <span className="material-symbols-outlined">close</span>
                                        </button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>

                    {hasCalculatedRoute && (
                        <div className="route-edit-tip">
                            <span className="material-symbols-outlined">edit_road</span>
                            <span>Haz clic en la ruta para añadir un punto intermedio o arrastra cualquier punto a otra carretera para desviarla.</span>
                        </div>
                    )}
                </div>

                <div className="input-group">
                    <label className="input-label">Hora de Salida</label>
                    <div className="input-wrapper">
                        <span className="material-symbols-outlined input-icon">schedule</span>
                        <input
                            type="datetime-local"
                            value={formatDateTime(startTime)}
                            onChange={handleTimeChange}
                            className="text-input"
                        />
                    </div>
                </div>

                <div className="input-group">
                    <div className="slider-header">
                        <label className="input-label">Velocidad media del viaje</label>
                        <span className="slider-value">{Math.round((1 / timeMultiplier) * 100)}%</span>
                    </div>
                    <div className="slider-wrapper">
                        <input
                            type="range"
                            min="50"
                            max="150"
                            step="5"
                            value={(1 / timeMultiplier) * 100}
                            onChange={(e) => {
                                const speedPercent = parseFloat(e.target.value);
                                onTimeMultiplierChange(1 / (speedPercent / 100));
                            }}
                            className="range-slider"
                        />
                        <div className="slider-labels">
                            <span>Lento (50%)</span>
                            <span>Normal (100%)</span>
                            <span>Rápido (150%)</span>
                        </div>
                    </div>
                </div>

                {weatherModels.length > 0 && onWeatherModelChange && (
                    <div className="input-group">
                        <label className="input-label">Modelo meteorológico</label>
                        <div className="input-wrapper">
                            <span className="material-symbols-outlined input-icon">cloud_sync</span>
                            <select
                                value={weatherModel}
                                onChange={(e) => onWeatherModelChange(e.target.value)}
                                className="text-input select-input"
                                disabled={isLoading}
                            >
                                {weatherModels.map(m => (
                                    <option key={m.id} value={m.id}>
                                        {m.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                )}

                <div className="sidebar-actions">
                    <button
                        onClick={() => onCalculateRoute()}
                        disabled={stops.length < 2 || isLoading}
                        className="primary-btn"
                    >
                        {isLoading ? (
                            <>
                                <span className="spinner"></span>
                                Actualizando...
                            </>
                        ) : (
                            <>
                                <span className="material-symbols-outlined">refresh</span>
                                Refrescar Ruta
                            </>
                        )}
                    </button>

                    {hasCalculatedRoute && (
                        <button
                            onClick={onOpenSavedRoutes}
                            className="secondary-btn"
                            disabled={isLoading}
                        >
                            <span className="material-symbols-outlined">bookmark_add</span>
                            Guardar Ruta
                        </button>
                    )}

                    {lastUpdated && (
                        <p className="refresh-info">
                            Actualizado: {lastUpdated.toLocaleDateString()} {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                    )}
                </div>
            </div>
        </aside>
    );
}
