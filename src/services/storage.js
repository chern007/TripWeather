// LocalStorage management for TripWeather

const ACTIVE_SESSION_KEY = 'tripweather_active_session';
const SAVED_ROUTES_KEY = 'tripweather_saved_routes';

/**
 * Load the currently active session from localStorage
 * @returns {object | null}
 */
export function loadActiveSession() {
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data;
  } catch (err) {
    console.error('Error loading active session from localStorage:', err);
    return null;
  }
}

/**
 * Save current planner state into active session in localStorage
 * @param {object} session
 */
export function saveActiveSession(session) {
  try {
    if (!session || !session.stops || session.stops.length === 0) {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      return;
    }
    const serialized = {
      stops: session.stops.map(s => ({
        id: s.id,
        input: s.input,
        name: s.name,
        lat: s.lat,
        lon: s.lon,
        resolved: s.resolved,
        isViaPoint: Boolean(s.isViaPoint),
        country: s.country,
        admin1: s.admin1
      })),
      startTime: session.startTime instanceof Date ? session.startTime.toISOString() : session.startTime,
      timeMultiplier: session.timeMultiplier ?? 1.0,
      weatherModel: session.weatherModel || 'best_match',
      routeName: session.routeName || '',
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(serialized));
  } catch (err) {
    console.error('Error saving active session to localStorage:', err);
  }
}

/**
 * Clear the active session from localStorage
 */
export function clearActiveSession() {
  try {
    localStorage.removeItem(ACTIVE_SESSION_KEY);
  } catch (err) {
    console.error('Error clearing active session:', err);
  }
}

/**
 * Get all saved routes from localStorage
 * @returns {Array<object>}
 */
export function getSavedRoutes() {
  try {
    const raw = localStorage.getItem(SAVED_ROUTES_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch (err) {
    console.error('Error getting saved routes:', err);
    return [];
  }
}

/**
 * Save a new route to the saved routes list in localStorage
 * @param {object} route
 * @returns {object} The saved route with id and timestamp
 */
export function saveRoute(route) {
  try {
    const routes = getSavedRoutes();
    const newRoute = {
      id: `saved-route-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      name: route.name || 'Ruta sin nombre',
      stops: route.stops.map(s => ({
        id: s.id,
        input: s.input,
        name: s.name,
        lat: s.lat,
        lon: s.lon,
        resolved: s.resolved,
        isViaPoint: Boolean(s.isViaPoint),
        country: s.country,
        admin1: s.admin1
      })),
      timeMultiplier: route.timeMultiplier ?? 1.0,
      distance: route.distance,
      duration: route.duration,
      createdAt: new Date().toISOString()
    };
    // Prepend to list
    const updated = [newRoute, ...routes.filter(r => r.name !== newRoute.name)];
    localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(updated));
    return newRoute;
  } catch (err) {
    console.error('Error saving route to localStorage:', err);
    throw err;
  }
}

/**
 * Delete a saved route by ID
 * @param {string} id
 */
export function deleteSavedRoute(id) {
  try {
    const routes = getSavedRoutes();
    const updated = routes.filter(r => r.id !== id);
    localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(updated));
    return updated;
  } catch (err) {
    console.error('Error deleting saved route:', err);
    return [];
  }
}
