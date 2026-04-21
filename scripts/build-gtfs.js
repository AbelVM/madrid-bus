const fs = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');

const projectRoot = path.resolve(__dirname, '..');
const rawDir = path.join(projectRoot, 'data_raw');
const processedDir = path.join(projectRoot, 'data');

const paths = {
  shapes: 'shapes.txt',
  trips: 'trips.txt',
  stopTimes: 'stop_times.txt',
  routes: 'routes.txt',
  stops: 'stops.txt',
  calendar: 'calendar.txt',
  calendarDates: 'calendar_dates.txt'
};

function normalizeField(value) {
  return typeof value === 'string' ? value.trim() : value;
}

let parseTimeToSec;
let rgbArrayToHex;
let stringToRgbArray;
let haversineDistance;
let mapToObject;
let nestedMapToObject;

async function loadSharedGtfsUtils() {
  const sharedPath = path.join(projectRoot, 'src', 'shared-gtfs-utils.mjs');
  const shared = await import(pathToFileURL(sharedPath).href);
  parseTimeToSec = shared.parseTimeToSec;
  rgbArrayToHex = shared.rgbArrayToHex;
  stringToRgbArray = shared.stringToRgbArray;
  haversineDistance = shared.haversineDistance;
  mapToObject = shared.mapToObject;
  nestedMapToObject = shared.nestedMapToObject;
}

function parseCsv(text) {
  const rows = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (rows.length === 0) return [];
  const headers = rows[0].split(',').map((header) => header.trim());
  return rows.slice(1).map((line) => {
    const fields = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(field);
        field = '';
      } else {
        field += ch;
      }
    }
    fields.push(field);
    const record = {};
    for (let j = 0; j < headers.length; j += 1) {
      record[headers[j]] = fields[j] !== undefined ? fields[j].trim() : '';
    }
    return record;
  });
}

function getShapeTimeRatios(points) {
  if (!Array.isArray(points) || points.length === 0) return [];
  if (points.length === 1) return [0];

  const distances = [0];
  let totalDist = 0;

  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    totalDist += haversineDistance(prev.lng, prev.lat, curr.lng, curr.lat);
    distances.push(totalDist);
  }

  if (totalDist <= 0) {
    return points.map((_, index) => index / (points.length - 1));
  }

  const invTotalDist = 1 / totalDist;
  return distances.map((dist) => dist * invTotalDist);
}


function deriveDirectionLabel(directionId, longName) {
  const direction = String(directionId).trim();
  const parts = String(longName || '').split(/\s*[–—\/-]\s*/).map((part) => part.trim()).filter(Boolean);
  if (direction === '0') {
    return parts[1] || parts[0] || 'A';
  }
  if (direction === '1') {
    return parts[0] || parts[1] || 'B';
  }
  return parts[0] || parts[1] || '';
}

async function readCsvRows(sourceName) {
  const filePath = path.join(rawDir, sourceName);
  const rawText = await fs.readFile(filePath, 'utf8');
  return parseCsv(rawText);
}

async function ensureDirectory(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function writeJsonFile(filename, data) {
  await fs.writeFile(path.join(processedDir, filename), JSON.stringify(data));
}

async function writeJsonArrayFile(filename, array) {
  const filePath = path.join(processedDir, filename);
  const handle = await fs.open(filePath, 'w');
  try {
    await handle.write('[');
    for (let i = 0; i < array.length; i += 1) {
      if (i > 0) await handle.write(',');
      await handle.write(JSON.stringify(array[i]));
    }
    await handle.write(']');
  } finally {
    await handle.close();
  }
}

async function writeFeatureCollectionFile(filename, features) {
  const filePath = path.join(processedDir, filename);
  const handle = await fs.open(filePath, 'w');
  try {
    await handle.write('{"type":"FeatureCollection","features":[');
    for (let i = 0; i < features.length; i += 1) {
      if (i > 0) await handle.write(',');
      await handle.write(JSON.stringify(features[i]));
    }
    await handle.write(']}');
  } finally {
    await handle.close();
  }
}

async function main() {
  await ensureDirectory(processedDir);

  await loadSharedGtfsUtils();
  const [shapes, trips, stopTimes, routes, stops, calendar, calendarDates] = await Promise.all([
    readCsvRows(paths.shapes),
    readCsvRows(paths.trips),
    readCsvRows(paths.stopTimes),
    readCsvRows(paths.routes),
    readCsvRows(paths.stops),
    readCsvRows(paths.calendar),
    readCsvRows(paths.calendarDates)
  ]);

  const shapesMap = new Map();
  shapes.forEach((row) => {
    const shapeId = normalizeField(row.shape_id);
    const seq = parseInt(row.shape_pt_sequence || '0', 10);
    const lat = parseFloat(row.shape_pt_lat);
    const lng = parseFloat(row.shape_pt_lon);
    if (!shapeId || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (!shapesMap.has(shapeId)) shapesMap.set(shapeId, []);
    shapesMap.get(shapeId).push({ seq, lat, lng });
  });
  for (const points of shapesMap.values()) {
    points.sort((a, b) => a.seq - b.seq);
  }

  const routesMap = new Map();
  routes.forEach((row) => {
    const routeId = normalizeField(row.route_id);
    if (!routeId) return;
    routesMap.set(routeId, {
      route_id: routeId,
      shortName: normalizeField(row.route_short_name),
      longName: normalizeField(row.route_long_name) || ''
    });
  });

  const stopsMap = new Map();
  stops.forEach((row) => {
    const stopId = normalizeField(row.stop_id);
    if (!stopId) return;
    stopsMap.set(stopId, {
      lat: parseFloat(row.stop_lat),
      lng: parseFloat(row.stop_lon),
      name: normalizeField(row.stop_name)
    });
  });

  const calendarMap = new Map();
  calendar.forEach((row) => {
    const serviceId = normalizeField(row.service_id);
    if (!serviceId) return;
    calendarMap.set(serviceId, {
      monday: row.monday || '0',
      tuesday: row.tuesday || '0',
      wednesday: row.wednesday || '0',
      thursday: row.thursday || '0',
      friday: row.friday || '0',
      saturday: row.saturday || '0',
      sunday: row.sunday || '0',
      start_date: row.start_date,
      end_date: row.end_date
    });
  });

  const calendarDatesMap = new Map();
  const serviceDatesSet = new Set();
  calendar.forEach((row) => {
    if (row.start_date) serviceDatesSet.add(row.start_date);
    if (row.end_date) serviceDatesSet.add(row.end_date);
  });
  calendarDates.forEach((row) => {
    const serviceId = normalizeField(row.service_id);
    const date = row.date;
    const exceptionType = row.exception_type;
    if (!serviceId) return;
    if (!calendarDatesMap.has(serviceId)) calendarDatesMap.set(serviceId, new Map());
    calendarDatesMap.get(serviceId).set(date, exceptionType);
    serviceDatesSet.add(date);
  });

  const tripInfo = new Map();
  trips.forEach((row) => {
    const tripId = normalizeField(row.trip_id);
    if (!tripId) return;
    tripInfo.set(tripId, {
      shape_id: normalizeField(row.shape_id),
      service_id: normalizeField(row.service_id),
      route_id: normalizeField(row.route_id),
      direction_id: normalizeField(row.direction_id),
      trip_headsign: normalizeField(row.trip_headsign)
    });
  });

  const tripTimes = new Map();
  stopTimes.forEach((row) => {
    const tripId = normalizeField(row.trip_id);
    if (!tripId) return;
    const t = parseTimeToSec(row.arrival_time || row.departure_time || '');
    if (!tripTimes.has(tripId)) {
      tripTimes.set(tripId, { start: t, end: t });
    }
    const stats = tripTimes.get(tripId);
    if (t < stats.start) stats.start = t;
    if (t > stats.end) stats.end = t;
  });

  const routeShapeMap = new Map();
  trips.forEach((row) => {
    const routeId = normalizeField(row.route_id);
    const shapeId = normalizeField(row.shape_id);
    if (!routeId || !shapeId) return;
    const shapePoints = shapesMap.get(shapeId);
    if (!shapePoints || shapePoints.length < 2) return;
    if (!routeShapeMap.has(routeId)) routeShapeMap.set(routeId, new Map());
    const shapeMap = routeShapeMap.get(routeId);
    if (!shapeMap.has(shapeId)) shapeMap.set(shapeId, shapePoints);
  });

  const stopRouteKeys = new Set();
  const stopRoutes = new Map();
  stopTimes.forEach((row) => {
    const tripId = normalizeField(row.trip_id);
    const stopId = normalizeField(row.stop_id);
    const trip = tripInfo.get(tripId);
    if (!trip || !trip.route_id || !stopId) return;
    const route = routesMap.get(trip.route_id);
    if (!route) return;
    const directionId = normalizeField(row.direction_id) || trip.direction_id || '';
    const key = `${trip.route_id}|${directionId}|${stopId}`;
    if (stopRouteKeys.has(key)) return;
    stopRouteKeys.add(key);

    const routeColor = rgbArrayToHex(stringToRgbArray(trip.route_id, 255));
    const directionLabel = deriveDirectionLabel(directionId, route.longName);
    const stopRouteEntry = {
      route: {
        id: trip.route_id,
        color: routeColor,
        shortname: route.shortName || trip.route_id,
        direction: directionLabel,
        shapeId: normalizeField(trip.shape_id),
        directionId
      }
    };

    if (!stopRoutes.has(stopId)) stopRoutes.set(stopId, []);
    stopRoutes.get(stopId).push(stopRouteEntry);
  });

  const tripsNormalized = [];
  let earliest = Infinity;
  let latest = -Infinity;

  for (const [tripId, info] of tripInfo.entries()) {
    if (!info.shape_id) continue;
    const shapePoints = shapesMap.get(info.shape_id);
    if (!shapePoints || shapePoints.length < 2) continue;
    const times = tripTimes.get(tripId) || { start: 0, end: 600 };
    let duration = times.end - times.start;
    if (duration <= 0) duration = 600;

    tripsNormalized.push({
      tripId,
      routeId: info.route_id,
      serviceId: info.service_id || null,
      shapeId: info.shape_id,
      start: times.start,
      end: times.end
    });

    earliest = Math.min(earliest, times.start);
    latest = Math.max(latest, times.end);
  }

  const routeShapes = [];
  routeShapeMap.forEach((shapeMap, routeId) => {
    const route = routesMap.get(routeId);
    const color = rgbArrayToHex(stringToRgbArray(routeId, 255));
    for (const [shapeId, points] of shapeMap.entries()) {
      if (!Array.isArray(points) || points.length < 2) continue;
      const shapeRatios = getShapeTimeRatios(points);
      routeShapes.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: points.map((point) => [point.lng, point.lat])
        },
        properties: {
          routeId,
          shapeId,
          color,
          shapeRatios
        }
      });
    }
  });

  const stopFeatures = [];
  stopsMap.forEach((stop, stopId) => {
    const stopEntries = stopRoutes.get(stopId) || [];
    const distinctRouteIds = Array.from(new Set(stopEntries.map((entry) => String(entry.route?.id || '').trim()).filter(Boolean)));
    stopFeatures.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [stop.lng, stop.lat]
      },
      properties: {
        stop_id: stopId,
        stop_name: stop.name || '',
        route_ids: distinctRouteIds,
        routes: stopEntries
      }
    });
  });

  console.log('building processed JSON files');
  console.log('trips count', tripsNormalized.length);
  console.log('routeShapes count', routeShapes.length);
  console.log('stops count', stopsMap.size);
  console.log('routes count', routesMap.size);
  await writeJsonArrayFile('trips.json', tripsNormalized);
  console.log('wrote trips.json');
  await writeJsonFile('routes.json', mapToObject(routesMap));
  console.log('wrote routes.json');
  await writeJsonFile('calendar.json', mapToObject(calendarMap));
  console.log('wrote calendar.json');
  await writeJsonFile('calendarDates.json', nestedMapToObject(calendarDatesMap));
  console.log('wrote calendarDates.json');
  await writeJsonFile('serviceDates.json', Array.from(serviceDatesSet).sort());
  console.log('wrote serviceDates.json');
  await writeJsonFile('metadata.json', {
    earliest: Number.isFinite(earliest) ? earliest : 0,
    latest: Number.isFinite(latest) ? latest : 86400
  });
  console.log('wrote metadata.json');
  await writeFeatureCollectionFile('routeShapes.json', routeShapes);
  console.log('wrote routeShapes.json');
  await writeFeatureCollectionFile('stopsGeoJSON.json', stopFeatures);
  console.log('wrote stopsGeoJSON.json');

  console.log('GTFS processing complete. Files written to', processedDir);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
