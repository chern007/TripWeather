import { useState } from 'react';
import './SavedRoutesModal.css';

export default function SavedRoutesModal({
  isOpen,
  onClose,
  savedRoutes,
  onLoadRoute,
  onDeleteRoute,
  onExportGpx,
  currentStops,
  currentRouteName,
  onSaveCurrentRoute
}) {
  const [newRouteName, setNewRouteName] = useState('');
  const [isSavingCurrent, setIsSavingCurrent] = useState(false);

  if (!isOpen) return null;

  const canSaveCurrent = currentStops && currentStops.filter(s => s.resolved).length >= 2;

  const handleSave = (e) => {
    e.preventDefault();
    const finalName = newRouteName.trim() || currentRouteName || 'Mi Ruta';
    onSaveCurrentRoute(finalName);
    setNewRouteName('');
    setIsSavingCurrent(false);
  };

  const formatDate = (isoString) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString('es-ES', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '';
    }
  };

  const formatDistance = (meters) => {
    if (!meters) return null;
    return `${(meters / 1000).toFixed(1)} km`;
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-wrapper">
            <span className="material-symbols-outlined modal-icon">bookmark</span>
            <div>
              <h2 className="modal-title">Rutas Guardadas</h2>
              <p className="modal-subtitle">Gestiona y recupera tus itinerarios de viaje</p>
            </div>
          </div>
          <button className="icon-btn close-btn" onClick={onClose} title="Cerrar">
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="modal-body custom-scrollbar">
          {/* Quick save current route card if 2 or more stops */}
          {canSaveCurrent && (
            <div className="save-current-card">
              <div className="save-current-header">
                <span className="material-symbols-outlined text-primary">add_road</span>
                <span className="save-current-title">Guardar ruta actual</span>
              </div>
              {isSavingCurrent ? (
                <form onSubmit={handleSave} className="save-form">
                  <input
                    type="text"
                    value={newRouteName}
                    onChange={(e) => setNewRouteName(e.target.value)}
                    placeholder={currentRouteName || "Nombre de la ruta..."}
                    className="text-input"
                    autoFocus
                  />
                  <div className="save-form-buttons">
                    <button type="submit" className="primary-btn btn-sm">
                      <span className="material-symbols-outlined">save</span>
                      Guardar
                    </button>
                    <button
                      type="button"
                      className="secondary-btn btn-sm"
                      onClick={() => setIsSavingCurrent(false)}
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              ) : (
                <div className="save-current-action">
                  <span className="current-route-preview">
                    {currentRouteName || `${currentStops.length} paradas seleccionadas`}
                  </span>
                  <button
                    className="primary-btn btn-sm"
                    onClick={() => {
                      setNewRouteName(currentRouteName || '');
                      setIsSavingCurrent(true);
                    }}
                  >
                    <span className="material-symbols-outlined">bookmark_add</span>
                    Guardar esta ruta
                  </button>
                </div>
              )}
            </div>
          )}

          {/* List of saved routes */}
          {savedRoutes.length === 0 ? (
            <div className="empty-state">
              <span className="material-symbols-outlined empty-icon">folder_open</span>
              <h3>No tienes rutas guardadas</h3>
              <p>
                Diseña un itinerario con origen y destino y haz clic en "Guardar ruta" para tenerlo siempre a mano.
              </p>
            </div>
          ) : (
            <div className="saved-routes-list">
              {savedRoutes.map((route) => {
                const stopNames = route.stops?.map(s => s.name?.split(',')[0] || s.input).filter(Boolean);
                const summaryText = stopNames?.join(' → ') || 'Sin paradas';

                return (
                  <div key={route.id} className="saved-route-card">
                    <div className="saved-route-main">
                      <div className="saved-route-info">
                        <h4 className="saved-route-name">{route.name}</h4>
                        <p className="saved-route-summary">{summaryText}</p>
                        <div className="saved-route-meta">
                          <span className="meta-badge">
                            <span className="material-symbols-outlined meta-icon">location_on</span>
                            {route.stops?.length || 0} paradas
                          </span>
                          {route.distance && (
                            <span className="meta-badge">
                              <span className="material-symbols-outlined meta-icon">straighten</span>
                              {formatDistance(route.distance)}
                            </span>
                          )}
                          <span className="meta-date">{formatDate(route.createdAt)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="saved-route-actions">
                      <button
                        className="route-action-btn load-btn"
                        onClick={() => {
                          onLoadRoute(route);
                          onClose();
                        }}
                        title="Cargar ruta en el mapa"
                      >
                        <span className="material-symbols-outlined">play_arrow</span>
                        Cargar
                      </button>

                      <button
                        className="route-action-btn gpx-btn"
                        onClick={() => onExportGpx(route)}
                        title="Descargar archivo GPX"
                      >
                        <span className="material-symbols-outlined">download</span>
                        GPX
                      </button>

                      <button
                        className="route-action-btn delete-btn"
                        onClick={() => {
                          if (window.confirm(`¿Eliminar la ruta "${route.name}"?`)) {
                            onDeleteRoute(route.id);
                          }
                        }}
                        title="Eliminar de guardadas"
                      >
                        <span className="material-symbols-outlined">delete</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
