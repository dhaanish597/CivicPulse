const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const USER_AGENT = 'CivicPulse/1.0 (https://civicpulse-steel.vercel.app)';
const GEOCODE_TIMEOUT_MS = 4500;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const reverseCache = new Map();
const searchCache = new Map();

export function formatCoordinates(lat, lng) {
  return `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
}

function isValidLatLng(lat, lng) {
  return Number.isFinite(lat)
    && Number.isFinite(lng)
    && lat >= -90
    && lat <= 90
    && lng >= -180
    && lng <= 180;
}

function getCached(map, key) {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(map, key, value) {
  if (map.size > 500) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
  map.set(key, { at: Date.now(), value });
}

function buildCompactLocality(address, fallbackName) {
  if (!address || typeof address !== 'object') return fallbackName;

  const neighborhood =
    address.suburb
    || address.neighbourhood
    || address.quarter
    || address.city_district
    || address.hamlet
    || address.village
    || address.town;
  const city = address.city || address.town || address.county || address.state_district;
  const state = address.state || address.region;
  const country = address.country;

  const parts = [];
  if (neighborhood) parts.push(neighborhood);
  if (city && !parts.includes(city)) parts.push(city);
  if (parts.length === 0 && state) parts.push(state);
  if (parts.length < 2 && country && !parts.includes(country)) parts.push(country);

  return parts.length > 0 ? parts.join(', ') : fallbackName;
}

/**
 * Best-effort worldwide reverse geocoding via OpenStreetMap Nominatim.
 * Always resolves (never throws) and honestly falls back to formatted
 * coordinates if Nominatim is unavailable, rate-limited, or times out.
 */
export async function reverseGeocode(lat, lng) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!isValidLatLng(numLat, numLng)) {
    throw new Error('Invalid coordinates.');
  }

  const fallbackLabel = formatCoordinates(numLat, numLng);
  const cacheKey = `${numLat.toFixed(3)},${numLng.toFixed(3)}`;
  const cached = getCached(reverseCache, cacheKey);
  if (cached) return cached;

  try {
    const url = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${encodeURIComponent(numLat)}&lon=${encodeURIComponent(numLng)}&zoom=14&addressdetails=1`;
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Nominatim reverse HTTP ${response.status}`);
    }

    const data = await response.json();
    const address = data?.address ?? null;
    const locality = buildCompactLocality(address, data?.name || fallbackLabel);
    const result = {
      locality,
      displayName: typeof data?.display_name === 'string' && data.display_name.trim()
        ? data.display_name.trim()
        : locality,
      city: address?.city || address?.town || address?.village || null,
      state: address?.state || null,
      country: address?.country || null,
      source: 'nominatim',
    };
    setCached(reverseCache, cacheKey, result);
    return result;
  } catch {
    return {
      locality: fallbackLabel,
      displayName: fallbackLabel,
      city: null,
      state: null,
      country: null,
      source: 'coordinates',
    };
  }
}

/**
 * Forward geocoding worldwide via OpenStreetMap Nominatim.
 * Returns up to `limit` matches with `{ label, locality, lat, lng }`.
 */
export async function searchPlaces(query, limit = 5) {
  const trimmed = String(query ?? '').trim();
  if (trimmed.length < 2) return [];

  const cappedLimit = Math.min(Math.max(Number(limit) || 5, 1), 10);
  const cacheKey = `${trimmed.toLowerCase()}::${cappedLimit}`;
  const cached = getCached(searchCache, cacheKey);
  if (cached) return cached;

  try {
    const url = `${NOMINATIM_BASE}/search?format=jsonv2&addressdetails=1&limit=${cappedLimit}&q=${encodeURIComponent(trimmed)}`;
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Nominatim search HTTP ${response.status}`);
    }

    const rows = await response.json();
    if (!Array.isArray(rows)) return [];

    const results = rows
      .map((row) => {
        const lat = Number(row?.lat);
        const lng = Number(row?.lon);
        if (!isValidLatLng(lat, lng)) return null;
        const label = typeof row?.display_name === 'string' && row.display_name.trim()
          ? row.display_name.trim()
          : formatCoordinates(lat, lng);
        const locality = buildCompactLocality(row?.address, row?.name || label);
        return { label, locality, lat, lng };
      })
      .filter(Boolean);

    setCached(searchCache, cacheKey, results);
    return results;
  } catch {
    return [];
  }
}
