import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';
import { TripsLayer } from '@deck.gl/geo-layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import TripUIControl from './tripuicontrol.js';
import { getL10n } from './l10n_managerr.js';
import { parseYmdValue, stableSetKey, stringToRgbArray, getDefaultServiceDate, haversineDistance } from './utils.js';
import { PowerMemoizer } from 'performance-helpers/powerCache';

const CENTER = { 
  longitude: -3.7038, 
  latitude: 40.4168, 
  zoom: 15, 
  pitch: 45, 
  bearing: 0 
};

const DEFAULT_LOOP_LENGTH = 3600;
const INITIAL_DISPLAY_TIME = 8 * 3600;
const spinner = document.querySelector('.loading');
const EMPTY_ROUTE_COLLECTION = { type: 'FeatureCollection', features: [] };

const appState = {
  animationSpeed: 10,
  simTime: 0,
  loopStart: 0,
  loopDuration: DEFAULT_LOOP_LENGTH,
  animationFrameId: null,
  gtfsData: null,
  highlightedTrip: null,
  trailLength: 60,
  tripLayers: [],
  tripLayerUpdateTriggers: null,
  selectedRoutes: new Set(),
  selectedServiceIds: new Set(),
  selectedDate: '',
  serviceDates: [],
  routeOptions: [],
  tripUIControl: null,
  routeShapeMapByRouteId: new Map(),
  routeShapeMapByShapeId: new Map(),
  shapePathByShapeId: new Map(),
  shapeTimeRatiosByShapeId: new Map(),
  hoverPopup: null,
  hoveredStopId: null,
  sourceDataListenerAttached: false
};

const filterServiceIdsMemo = new PowerMemoizer(
  (dateYmd) => {
    const calendarMap = appState.gtfsData?.calendar ?? new Map();
    const calendarDates = appState.gtfsData?.calendarDates ?? new Map();
    if (!appState.gtfsData || !dateYmd) return null;

    const dateObj = parseYmdValue(dateYmd);
    if (!dateObj) return null;
    const weekday = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][dateObj.getDay()];
    const selected = new Set();

    for (const [serviceId, service] of calendarMap.entries()) {
      const exceptionMap = calendarDates.get(serviceId);
      if (exceptionMap && exceptionMap.has(dateYmd)) {
        if (exceptionMap.get(dateYmd) === '1') selected.add(serviceId);
        continue;
      }

      const start = parseYmdValue(service.start_date);
      const end = parseYmdValue(service.end_date);
      if (!start || !end || dateObj < start || dateObj > end) continue;
      if (service[weekday] === '1' || service[weekday] === 1) {
        selected.add(serviceId);
      }
    }

    return selected;
  },
  { keyResolver: (dateYmd) => String(dateYmd).trim() }
);

function animate() {
  appState.simTime = ((appState.simTime - appState.loopStart + appState.animationSpeed) % appState.loopDuration + appState.loopDuration) % appState.loopDuration + appState.loopStart;
  if (appState.tripUIControl) {
    appState.tripUIControl.setCurrentTime(appState.simTime);
  }
  updateTripLayerProps();
  appState.animationFrameId = window.requestAnimationFrame(animate);
}

function stopAnimationLoop() {
  if (appState.animationFrameId !== null) {
    cancelAnimationFrame(appState.animationFrameId);
    appState.animationFrameId = null;
  }
}

function updateLayerUpdateTriggers() {
  const selectedRoutesKey = stableSetKey(appState.selectedRoutes);
  const selectedServiceIdsKey = stableSetKey(appState.selectedServiceIds);
  appState.tripLayerUpdateTriggers = {
    getColor: [selectedRoutesKey, selectedServiceIdsKey],
    getWidth: [selectedRoutesKey, selectedServiceIdsKey]
  };
}

function getTripLayerUpdateTriggers() {
  return {
    ...appState.tripLayerUpdateTriggers,
    currentTime: [appState.simTime],
    trailLength: [appState.trailLength]
  };
}

function attachSourceDataListener() {
  if (appState.sourceDataListenerAttached) return;
  appState.sourceDataListenerAttached = true;
  map.on('sourcedata', (e) => {
    if (e.isSourceLoaded) {
      spinner.style.display = 'none';
    }
  });
}

function handleVisibilityChange() {
  if (document.hidden || document.visibilityState !== 'visible') {
    stopAnimationLoop();
    return;
  }
  if (appState.animationFrameId === null) {
    appState.animationFrameId = window.requestAnimationFrame(animate);
  }
}

function updateTripLayerProps() {
  if (!appState.tripLayers.length || !appState.tripLayerUpdateTriggers) {
    overlay.setProps({ layers: [] });
    return;
  }

  const visibleLayers = appState.tripLayers.filter((layer) => appState.selectedRoutes.has(layer.id));
  const updateTriggers = getTripLayerUpdateTriggers();
  visibleLayers.forEach((layer, index) => {
    const fadeTrail = appState.trailLength > 0;
    if (typeof layer.setProps === 'function') {
      layer.setProps({
        currentTime: appState.simTime,
        trailLength: appState.trailLength,
        fadeTrail,
        updateTriggers
      });
    } else {
      visibleLayers[index] = layer.clone({
        currentTime: appState.simTime,
        trailLength: appState.trailLength,
        fadeTrail,
        updateTriggers
      });
    }
  });

  overlay.setProps({ layers: visibleLayers });
}

function parseJsonIfNeeded(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  const firstChar = trimmed[0];
  if (firstChar !== '[' && firstChar !== '{') return value;

  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function normalizeStopFeature(feature) {
  if (!feature || typeof feature !== 'object' || !feature.properties) return;
  const props = feature.properties;
  if (!Array.isArray(props.routes)) {
    props.routes = parseJsonIfNeeded(props.routes) ?? [];
  }
  props.route_ids = toRouteIdArray(props.route_ids ?? []);
}

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Failed to fetch processed GTFS asset ${path}: ${response.status} ${response.statusText}`);
  }
  return response.json();
}

async function loadProcessedGTFS() {
  const base = './data';
  const [
    trips,
    routes,
    calendar,
    calendarDates,
    serviceDates,
    metadata,
    stopsGeoJSON,
    routeShapes
  ] = await Promise.all([
    fetchJson(`${base}/trips.json`),
    fetchJson(`${base}/routes.json`),
    fetchJson(`${base}/calendar.json`),
    fetchJson(`${base}/calendarDates.json`),
    fetchJson(`${base}/serviceDates.json`),
    fetchJson(`${base}/metadata.json`),
    fetchJson(`${base}/stopsGeoJSON.json`),
    fetchJson(`${base}/routeShapes.json`)
  ]);

  return {
    trips,
    routes: new Map(Object.entries(routes ?? {})),
    calendar: new Map(Object.entries(calendar ?? {})),
    calendarDates: new Map(
      Object.entries(calendarDates ?? {}).map(([serviceId, dates]) => [serviceId, new Map(Object.entries(dates ?? {}))])
    ),
    serviceDates,
    earliest: metadata?.earliest ?? 0,
    latest: metadata?.latest ?? 86400,
    stopsGeoJSON,
    routeShapes
  };
}

function toRouteIdArray(value) {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => toRouteIdArray(entry));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        return JSON.parse(trimmed).flatMap((item) => toRouteIdArray(item));
      } catch (err) {
        // fallback below
      }
    }
    return trimmed.split(/[;,\s]+/).map((item) => item.trim()).filter(Boolean);
  }
  if (typeof value === 'number') {
    return [String(value)];
  }
  return [];
}

function getPathTimeRatios(path) {
  if (!Array.isArray(path) || path.length === 0) return [];
  if (path.length === 1) return [0];

  const distances = [0];
  let totalDist = 0;

  for (let i = 1; i < path.length; i += 1) {
    const [lon1, lat1] = path[i - 1];
    const [lon2, lat2] = path[i];
    totalDist += haversineDistance(lon1, lat1, lon2, lat2);
    distances.push(totalDist);
  }

  if (totalDist <= 0) {
    return path.map((_, index) => index / (path.length - 1));
  }

  const invTotal = 1 / totalDist;
  return distances.map((dist) => dist * invTotal);
}

function getTripTimestamps(trip) {
  if (!trip) return [];
  if (Array.isArray(trip.timestamps) && trip.timestamps.length) return trip.timestamps;

  const ratios =
    appState.shapeTimeRatiosByShapeId.get(trip.shapeId) ??
    getPathTimeRatios(trip.path || []);
  if (!ratios.length) return [];

  const start = Number(trip.start) || 0;
  const end = Number(trip.end) || start + 600;
  const duration = Math.max(1, end - start);
  const timestamps = ratios.map((ratio) => start + ratio * duration);
  trip.timestamps = timestamps;
  return timestamps;
}

function normalizeRouteId(value) {
  if (!value && value !== 0) return '';
  if (typeof value === 'number') return String(value);
  let text = String(value).trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/^\["|"\]$/g, '').trim();
}

function createStopPopupContent(stopFeature, routes = []) {
  const wrapper = document.createElement('div');
  wrapper.className = 'stop-popup-content';

  const title = document.createElement('div');
  title.className = 'stop-popup-title';
  title.textContent = stopFeature.properties?.stop_name ?? 'Stop';
  wrapper.appendChild(title);

  const normalizedRoutes = Array.isArray(routes) ? routes : parseJsonIfNeeded(routes) ?? [];
  const routeItems = Array.isArray(normalizedRoutes) ? normalizedRoutes : [normalizedRoutes];
  const routeList = document.createElement('ul');
  routeList.className = 'stop-popup-route-list';

  if (routeItems.length === 0) {
    const emptyItem = document.createElement('div');
    emptyItem.className = 'stop-popup-route-empty';
    emptyItem.textContent = 'No route info available';
    wrapper.appendChild(emptyItem);
    return wrapper;
  }

  routeItems.forEach((entry) => {
    const route = entry && typeof entry === 'object' ? entry.route ?? entry : {};
    const item = document.createElement('li');
    item.className = 'stop-popup-route-item';

    const swatch = document.createElement('span');
    swatch.className = 'stop-popup-route-swatch';
    swatch.style.backgroundColor = route.color ?? '#ffffff';
    item.appendChild(swatch);

    const label = document.createElement('span');
    label.className = 'stop-popup-route-label';
    label.innerHTML = `<b>${route.shortname || ''}${route.shortname ? ' ' : ''}</b> -> ${route.direction || ''}`.trim();
    item.appendChild(label);

    routeList.appendChild(item);
  });

  wrapper.appendChild(routeList);
  return wrapper;
}

function setRoutesLayerData(ids, { mode = 'route' } = {}) {
  const features = [];
  const missing = [];
  ids.forEach((id) => {
    let routeFeatures = null;
    if (mode === 'shape') {
      routeFeatures = appState.routeShapeMapByShapeId.get(id);
    }
    if (!routeFeatures) {
      routeFeatures = appState.routeShapeMapByRouteId.get(id);
    }
    if (Array.isArray(routeFeatures) && routeFeatures.length) {
      features.push(...routeFeatures);
    } else {
      missing.push(id);
    }
  });

  if (missing.length) {
    console.warn('[Main] route layer missing features for ids', missing, 'mode', mode);
  }

  const source = map.getSource('routes');
  if (source) {
    source.setData({ type: 'FeatureCollection', features });
  }

  if (map.getLayer('routes')) {
    map.setLayoutProperty('routes', 'visibility', features.length ? 'visible' : 'none');
  }
}

function clearRoutesLayer() {
  const source = map.getSource('routes');
  if (source) {
    source.setData(EMPTY_ROUTE_COLLECTION);
  }

  if (map.getLayer('routes')) {
    map.setLayoutProperty('routes', 'visibility', 'none');
  }
}

function handleRouteHover(routeIds) {
  if (!routeIds) return;
  const ids = Array.isArray(routeIds) ? routeIds : [routeIds];
  setRoutesLayerData(new Set(ids));
}

function handleRouteHoverLeave() {
  clearRoutesLayer();
}

function filterServiceIdsForDate(dateYmd) {
  return filterServiceIdsMemo.run(dateYmd);
}

function onControlChange({ date, time, speed, trailLength: newTrailLength, routeIds, routes, showBuildings }) {
  if (typeof speed === 'number') {
    appState.animationSpeed = speed;
  }
  if (typeof newTrailLength === 'number') {
    appState.trailLength = newTrailLength;
  }
  if (typeof time === 'number') {
    appState.simTime = time;
  }
  if (date) {
    const serviceIdsForDate = filterServiceIdsForDate(date);
    if (serviceIdsForDate !== null) {
      appState.selectedDate = date;
      appState.selectedServiceIds = serviceIdsForDate;
    } else {
      console.warn('[Main] Ignoring invalid service date:', date);
    }
  }
  if (routeIds instanceof Set) {
    appState.selectedRoutes = routeIds;
  } else if (Array.isArray(routeIds)) {
    appState.selectedRoutes = new Set(routeIds);
  } else if (routes instanceof Set) {
    appState.selectedRoutes = routes;
  } else if (Array.isArray(routes)) {
    appState.selectedRoutes = new Set(routes);
  }
  if (typeof showBuildings === 'boolean' && map.getLayer('3d-buildings')) {
    map.setLayoutProperty('3d-buildings', 'visibility', showBuildings ? 'visible' : 'none');
  }
  updateLayerUpdateTriggers();
  updateTripLayerProps();
}

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://api.maptiler.com/maps/dataviz-v4-dark/style.json?key=14pGsuZUnf0Y98AevmDA',
  center: [CENTER.longitude, CENTER.latitude],
  zoom: CENTER.zoom,
  pitch: CENTER.pitch
});

map.addControl(new maplibregl.NavigationControl({
  visualizePitch: true,
  visualizeRoll: true,
  showZoom: true,
  showCompass: true
}));

const overlay = new MapboxOverlay({ interleaved: true });


map.on('load', async () => {

  const baselayers = map.getStyle().layers;

  let labelLayerId;
  for (let i = 0; i < baselayers.length; i++) {
    if (baselayers[i].type === 'symbol' && baselayers[i].layout['text-field']) {
      labelLayerId = baselayers[i].id;
      break;
    }
  }

  map.addSource('buildings', {
    type: 'vector',
    url:
      'https://api.maptiler.com/tiles/buildings/tiles.json?key=14pGsuZUnf0Y98AevmDA'
  });

  map.addLayer(
    {
      'id': '3d-buildings',
      'source': 'buildings',
      'source-layer': 'building',
      'type': 'fill-extrusion',
      'minzoom': 13,
      'paint': {
        'fill-extrusion-color': '#111111',
        'fill-extrusion-vertical-gradient': true,
        'fill-extrusion-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13, 0,
          14, 0.8
        ],
        'fill-extrusion-height': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13, 0,
          15, ['get', 'height']
        ],
        'fill-extrusion-base': ['case',
          ['>=', ['get', 'zoom'], 13],
          ['get', 'height_min'], 0
        ]
      }
    },
    labelLayerId
  );

  try {
    appState.gtfsData = await loadProcessedGTFS();
  } catch (error) {
    console.error('[Main] Failed to load GTFS data:', error);
    spinner.textContent = getL10n().errorLoadingTransitData;
    return;
  }
  if (appState.gtfsData && typeof appState.gtfsData.earliest === 'number') {
    appState.loopStart = appState.gtfsData.earliest;
    appState.loopDuration = Math.max(DEFAULT_LOOP_LENGTH, Math.ceil(appState.gtfsData.latest - appState.gtfsData.earliest + 60));
    appState.simTime = Math.min(Math.max(INITIAL_DISPLAY_TIME, appState.gtfsData.earliest), appState.gtfsData.latest - 1);
  }
  appState.serviceDates = Array.isArray(appState.gtfsData?.serviceDates) ? appState.gtfsData.serviceDates : [];
  appState.selectedDate = getDefaultServiceDate(appState.serviceDates);
  const calendarMap = appState.gtfsData?.calendar ?? new Map();
  appState.selectedServiceIds = appState.selectedDate ? filterServiceIdsForDate(appState.selectedDate) : new Set(calendarMap.keys());

  appState.routeOptions = [];
  for (const route of appState.gtfsData?.routes?.values() ?? []) {
    appState.routeOptions.push({
      id: route.route_id,
      shortName: route.shortName ?? route.route_id,
      longName: route.longName ?? route.shortName ?? route.route_id,
      color: stringToRgbArray(route.route_id, 255)
    });
  }
  appState.selectedRoutes = new Set(appState.routeOptions.map((route) => route.id));
  updateLayerUpdateTriggers();

  appState.routeShapeMapByRouteId = new Map();
  appState.routeShapeMapByShapeId = new Map();
  appState.shapePathByShapeId = new Map();
  appState.shapeTimeRatiosByShapeId = new Map();
  (appState.gtfsData?.routeShapes?.features ?? []).forEach((feature) => {
    const routeId = String(feature?.properties?.routeId ?? feature?.properties?.route_id ?? '').trim();
    const shapeId = String(feature?.properties?.shapeId ?? feature?.properties?.shape_id ?? '').trim();
    const coordinates = feature?.geometry?.coordinates ?? [];
    if (shapeId) {
      if (!appState.routeShapeMapByShapeId.has(shapeId)) appState.routeShapeMapByShapeId.set(shapeId, []);
      appState.routeShapeMapByShapeId.get(shapeId).push(feature);
      appState.shapePathByShapeId.set(shapeId, coordinates);
      const ratios = Array.isArray(feature?.properties?.shapeRatios) ? feature.properties.shapeRatios : [];
      appState.shapeTimeRatiosByShapeId.set(shapeId, ratios);
    }
    if (routeId) {
      if (!appState.routeShapeMapByRouteId.has(routeId)) appState.routeShapeMapByRouteId.set(routeId, []);
      appState.routeShapeMapByRouteId.get(routeId).push(feature);
    }
  });
  console.log(
    '[Main] routeShapeMap size:', appState.routeShapeMapByRouteId.size,
    'shapeMap size:', appState.routeShapeMapByShapeId.size,
    'stops features:', appState.gtfsData?.stopsGeoJSON?.features?.length || 0
  );

  if (Array.isArray(appState.gtfsData?.stopsGeoJSON?.features)) {
    appState.gtfsData.stopsGeoJSON.features.forEach(normalizeStopFeature);
  }

  map.addSource('stops', {
    type: 'geojson',
    data: appState.gtfsData?.stopsGeoJSON || EMPTY_ROUTE_COLLECTION
  });

  map.addSource('routes', {
    type: 'geojson',
    data: EMPTY_ROUTE_COLLECTION
  });

  map.addLayer(
    {
      id: 'routes',
      type: 'line',
      source: 'routes',
      layout: {
        visibility: 'none',
        'line-join': 'round',
        'line-cap': 'round'
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 0.5,
        'line-gap-width': 3,
        'line-opacity': 1
      }
    },
    '3d-buildings'
  );

  map.addLayer(
    {
      id: 'stops',
      type: 'circle',
      source: 'stops',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          12, 4,
          18, 16],
        'circle-color': '#ffffff',
        'circle-opacity': 0,
        'circle-stroke-width': 0
      }
    },
    '3d-buildings'
  );

  map.addLayer(
    {
      id: 'stops-2',
      type: 'circle',
      source: 'stops',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          12, 1,
          18, 4],
        'circle-color': '#ffffff',
        'circle-opacity': 0.95
      }
    },
    labelLayerId
  );

/*   map.addLayer(
    {
      id: 'stops',
      type: 'circle',
      source: 'stops',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          12, 1,
          18, 6],
        'circle-color': '#ffffff',
        'circle-opacity': 0.95,
        'circle-stroke-color': 'rgba(255, 255, 255, 0.25)',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'],
          12, 1,
          18, 6]
      }
    },
    labelLayerId
  ); */

  map.on('mouseenter', 'stops', (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    map.getCanvas().style.cursor = 'pointer';
    appState.hoveredStopId = feature.properties?.stop_name || null;

    if (appState.hoverPopup) {
      appState.hoverPopup.remove();
      appState.hoverPopup = null;
    }

    const routeEntries = Array.isArray(feature.properties?.routes)
      ? feature.properties.routes
      : parseJsonIfNeeded(feature.properties?.routes) ?? [];
    appState.hoverPopup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      className: 'stop-popup'
    })
      .setDOMContent(createStopPopupContent(feature, routeEntries))
      .setLngLat(feature.geometry.coordinates)
      .addTo(map);

    const routeIds = new Set();
    const shapeIds = new Set();
    routeEntries.forEach((entry) => {
      const route = entry && typeof entry === 'object' ? entry.route ?? entry : entry;
      const routeId = normalizeRouteId(route?.id ?? route?.route_id ?? route?.routeId);
      const shapeId = normalizeRouteId(route?.shapeId ?? route?.shape_id);
      if (routeId) routeIds.add(routeId);
      if (shapeId) shapeIds.add(shapeId);
    });

    const routeIdsFromProps = new Set(feature.properties?.route_ids ?? []);
    routeIdsFromProps.forEach((routeId) => {
      if (routeId) routeIds.add(normalizeRouteId(routeId));
    });

    if (shapeIds.size) {
      setRoutesLayerData(shapeIds, { mode: 'shape' });
      return;
    }

    if (routeIds.size) {
      const missing = [];
      routeIds.forEach((routeId) => {
        if (!appState.routeShapeMapByRouteId.has(routeId)) missing.push(routeId);
      });
      if (missing.length) {
        console.warn('[Main] hovered stop route ids with no shape data', missing, 'all route ids', Array.from(routeIds));
      }
      setRoutesLayerData(routeIds);
      return;
    }

    console.warn('[Main] no routes found for stop', feature.properties?.stop_id || feature.properties?.stop_name, feature.properties?.routes);
    clearRoutesLayer();
  });

  map.on('mousemove', 'stops', () => {
    map.getCanvas().style.cursor = 'pointer';
  });

  map.on('mouseleave', 'stops', () => {
    map.getCanvas().style.cursor = '';
    if (appState.hoverPopup) {
      appState.hoverPopup.remove();
      appState.hoverPopup = null;
    }
    clearRoutesLayer();
    appState.hoveredStopId = null;
  });

  appState.tripUIControl = new TripUIControl({
    serviceDates: appState.serviceDates,
    routeOptions: appState.routeOptions,
    onChange: onControlChange,
    onHoverRoute: handleRouteHover,
    onLeaveRoute: handleRouteHoverLeave
  });
  map.addControl(appState.tripUIControl, 'top-left');

  console.log(
    '[Main] Current simulated time (s):', appState.simTime,
    'loop start:', appState.loopStart,
    'duration:', appState.loopDuration
  );
  const tripsArr = Array.isArray(appState.gtfsData?.trips) ? appState.gtfsData.trips : [];
  const routeColorMap = new Map(appState.routeOptions.map((route) => [route.id, route.color]));
  console.log(`[Main] GTFS trips count: ${tripsArr.length}`);

  for (const trip of tripsArr) {
    if (!trip) continue;
    trip.path = appState.shapePathByShapeId.get(trip.shapeId) || [];
    const ratios =
      appState.shapeTimeRatiosByShapeId.get(trip.shapeId) ??
      getPathTimeRatios(trip.path);
    const start = Number(trip.start) || 0;
    const end = Number(trip.end) || start + 600;
    const duration = Math.max(1, end - start);
    trip.timestamps = ratios.length ? ratios.map((ratio) => start + ratio * duration) : [];
    trip.color = Array.isArray(trip.color) && trip.color.length >= 3 ? trip.color : routeColorMap.get(trip.routeId) ?? stringToRgbArray(trip.routeId, 255);
  }

  const tripsByRoute = new Map();
  for (const trip of tripsArr) {
    if (!trip || typeof trip.routeId !== 'string') continue;
    if (!tripsByRoute.has(trip.routeId)) tripsByRoute.set(trip.routeId, []);
    tripsByRoute.get(trip.routeId).push(trip);
  }
  appState.tripLayers = Array.from(tripsByRoute, ([routeId, trips]) => {
    return new TripsLayer({
      id: routeId,
      data: trips,
      getPath: (d) => d.path || [],
      getTimestamps: (d) => d.timestamps || [],
      getColor: (d) => {
        if (!appState.selectedServiceIds.has(d.serviceId)) {
          return [0, 0, 0, 0];
        }
        return d.color;
      },
      getWidth: (d) =>
        appState.selectedServiceIds.has(d.serviceId)
          ? d.tripId === appState.highlightedTrip
            ? 6
            : 3
          : 0,
      updateTriggers: appState.tripLayerUpdateTriggers,
      jointRounded: true,
      capRounded: true,
      pickable: false,
      trailLength: appState.trailLength,
      currentTime: appState.simTime,
      fadeTrail: true,
      visible: true,
      opacity: 1,
      widthUnits: 'pixels',
      beforeId: '3d-buildings'
    });
  });

  map.addControl(overlay);
  attachSourceDataListener();
  updateTripLayerProps();

  appState.animationFrameId = window.requestAnimationFrame(animate);

  window.addEventListener('beforeunload', stopAnimationLoop);
  window.addEventListener('pagehide', stopAnimationLoop);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  map.on('remove', stopAnimationLoop);
});

