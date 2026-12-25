import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { haversineKm } from '../analytics.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const categories = [
  'Garbage Overflow',
  'Pothole / Road Damage',
  'Water Leakage',
  'Streetlight Outage',
  'Drainage Blockage',
  'Stray Animal Hazard',
];

export const sources = ['Citizen App', 'Telegram', 'Call Center'];

// Approximate Chennai locality centroids for demo presets, backed by OpenStreetMap
// Nominatim lookups. This 20-entry list lives in one place,
// src/data/fallbackLocalities.json, and is shared with the frontend
// (src/data/chennaiLocalities.ts) so both runtimes stay in sync.
// The authoritative 200-ward Greater Chennai Corporation (GCC) hierarchy is
// loaded separately from server/data/chennai_wards.json (polygon centroids from
// datameet/Municipal_Spatial_Data).
const fallbackLocalitiesPath = path.join(__dirname, '../../src/data/fallbackLocalities.json');
export const localities = JSON.parse(fs.readFileSync(fallbackLocalitiesPath, 'utf-8'));

// Maximum distance (km) from the nearest Chennai preset/GCC ward centroid for
// GPS coordinates to be treated as inside the Chennai / GCC service area.
// All 200 GCC wards lie within 24.6 km of central Chennai (13.0827, 80.2707).
// Coordinates outside this radius are still accepted worldwide as ward = 0
// with geocoded area names instead of being falsely assigned to a GCC ward.
export const CHENNAI_MAX_DISTANCE_KM = 25;

export function getLocalityByWard(ward) {
  return localities.find((item) => item.ward === Number(ward)) ?? localities[7];
}

export function findLocalityByWard(ward) {
  const numericWard = Number(ward);
  if (!Number.isInteger(numericWard)) return null;
  return localities.find((item) => item.ward === numericWard) ?? null;
}

export function getLocalityByName(name) {
  const normalized = String(name ?? '').trim().toLowerCase();
  return localities.find((item) => item.locality.toLowerCase() === normalized) ?? null;
}

function isValidCoordinatePair(lat, lng) {
  return Number.isFinite(lat)
    && Number.isFinite(lng)
    && lat >= -90
    && lat <= 90
    && lng >= -180
    && lng <= 180;
}

export function findNearestLocality(lat, lng, maxDistanceKm = CHENNAI_MAX_DISTANCE_KM) {
  const originLat = Number(lat);
  const originLng = Number(lng);
  if (!isValidCoordinatePair(originLat, originLng)) return null;

  let nearest = null;
  let nearestDistanceKm = Infinity;

  for (const item of localities) {
    const distanceKm = haversineKm(
      { lat: originLat, lng: originLng },
      { lat: item.lat, lng: item.lng },
    );
    if (distanceKm < nearestDistanceKm) {
      nearestDistanceKm = distanceKm;
      nearest = item;
    }
  }

  if (!nearest) return null;

  return {
    locality: nearest,
    distanceKm: nearestDistanceKm,
    withinServiceArea: nearestDistanceKm <= maxDistanceKm,
  };
}

export function getLocalityByCoordinates(lat, lng, maxDistanceKm = CHENNAI_MAX_DISTANCE_KM) {
  const match = findNearestLocality(lat, lng, maxDistanceKm);
  if (!match || !match.withinServiceArea) return null;
  return match.locality;
}

export function formatAreaLabel(ward, locality) {
  const area = String(locality ?? '').trim() || 'Unknown area';
  return Number(ward) > 0 ? `Ward ${ward} (${area})` : area;
}

// --- Real Greater Chennai Corporation (GCC) zone / ward reference ---
//
// server/data/chennai_wards.json contains all 200 GCC wards across 15 zones,
// with exact area-weighted polygon centroids computed from DataMeet's open
// Municipal Spatial Data (Chennai/Wards.geojson, WGS84 / EPSG:4326).
const chennaiWardsPath = path.join(__dirname, 'chennai_wards.json');

let wardReferenceCache = null;

/**
 * Loads the ward reference data once and caches it for the process lifetime.
 * Returns { wards, source } where source is 'chennai_wards.json' when the real
 * GCC file is present and parses, or 'fallback-20-locality' otherwise.
 */
export function loadWardReference() {
  if (wardReferenceCache) return wardReferenceCache;

  if (fs.existsSync(chennaiWardsPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(chennaiWardsPath, 'utf-8'));
      if (Array.isArray(raw) && raw.length > 0) {
        wardReferenceCache = { wards: raw, source: 'chennai_wards.json' };
        return wardReferenceCache;
      }
    } catch (error) {
      console.warn(`[ward-reference] server/data/chennai_wards.json failed to parse (${error.message}) — falling back to 20-locality demo table. Ward-level data will not reflect real GCC administrative boundaries.`);
    }
  }

  if (!wardReferenceCache) {
    console.warn('[ward-reference] server/data/chennai_wards.json not found — falling back to 20-locality demo table. Ward-level data will not reflect real GCC administrative boundaries.');
    wardReferenceCache = {
      wards: localities.map((item) => ({
        ward_no: item.ward,
        ward_name: item.locality,
        circle: null,
        zone: null,
        lat: item.lat,
        lng: item.lng,
      })),
      source: 'fallback-20-locality',
    };
  }

  return wardReferenceCache;
}

/**
 * Syncs the loaded GCC ward reference into the `ghmc_wards` SQLite table
 * (table name retained for schema compatibility). Clears stale rows from any
 * prior city reference before upserting so no Hyderabad entries linger.
 */
export function populateWardReferenceTable(database) {
  const { wards, source } = loadWardReference();
  if (source !== 'chennai_wards.json') return;

  const upsert = database.prepare(`
    INSERT INTO ghmc_wards (ward_no, ward_name, circle, zone, lat, lng)
    VALUES (@ward_no, @ward_name, @circle, @zone, @lat, @lng)
    ON CONFLICT(ward_no) DO UPDATE SET
      ward_name = excluded.ward_name,
      circle = excluded.circle,
      zone = excluded.zone,
      lat = excluded.lat,
      lng = excluded.lng
  `);

  const replaceAll = database.transaction((rows) => {
    database.prepare('DELETE FROM ghmc_wards').run();
    for (const row of rows) {
      upsert.run({
        ward_no: row.ward_no,
        ward_name: row.ward_name,
        circle: row.circle,
        zone: row.zone,
        lat: row.lat ?? null,
        lng: row.lng ?? null,
      });
    }
  });

  replaceAll(wards);
}

/**
 * Resolves the real GCC zone/circle/ward_name for a given (lat, lng) by finding
 * the nearest polygon centroid in chennai_wards.json within CHENNAI_MAX_DISTANCE_KM.
 * Returns nulls for coordinates outside Chennai so non-Chennai areas are never
 * falsely assigned to a GCC ward.
 */
export function resolveWardForLocation(lat, lng, maxDistanceKm = CHENNAI_MAX_DISTANCE_KM) {
  const { wards, source } = loadWardReference();

  if (source !== 'chennai_wards.json') {
    return { circle: null, zone: null, ward_name: null };
  }

  const originLat = Number(lat);
  const originLng = Number(lng);
  if (!isValidCoordinatePair(originLat, originLng)) {
    return { circle: null, zone: null, ward_name: null };
  }

  let nearestWard = null;
  let nearestDistanceKm = Infinity;

  for (const ward of wards) {
    if (!Number.isFinite(ward.lat) || !Number.isFinite(ward.lng)) continue;
    const distanceKm = haversineKm(
      { lat: originLat, lng: originLng },
      { lat: ward.lat, lng: ward.lng },
    );
    if (distanceKm < nearestDistanceKm) {
      nearestDistanceKm = distanceKm;
      nearestWard = ward;
    }
  }

  if (!nearestWard || nearestDistanceKm > maxDistanceKm) {
    return { circle: null, zone: null, ward_name: null };
  }

  return {
    circle: nearestWard.circle,
    zone: nearestWard.zone,
    ward_name: nearestWard.ward_name,
  };
}
