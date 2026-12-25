import fallbackLocalitiesData from './fallbackLocalities.json';

export interface ChennaiLocality {
  ward: number;
  locality: string;
  lat: number;
  lng: number;
}

// Verified Greater Chennai locality centroids (sourced from OpenStreetMap
// Nominatim). Shared with the backend at server/data/localities.mjs so both
// runtimes stay in sync. Powers the quick-select presets and map overlay;
// authoritative 200-ward / 15-zone GCC boundaries live in
// server/data/chennai_wards.json (DataMeet Municipal Spatial Data).
export const chennaiLocalities: ChennaiLocality[] = fallbackLocalitiesData;

// Keep in sync with CHENNAI_MAX_DISTANCE_KM in server/data/localities.mjs.
export const CHENNAI_MAX_DISTANCE_KM = 25;

export function getLocalityByWard(ward: number): ChennaiLocality {
  return chennaiLocalities.find((item) => item.ward === ward) ?? chennaiLocalities[7];
}

export interface ResolvedLocalityMatch {
  locality: ChennaiLocality;
  distanceKm: number;
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const radiusKm = 6371;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const value = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return radiusKm * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function resolveLocalityByCoordinates(
  lat: number,
  lng: number,
  maxDistanceKm: number = CHENNAI_MAX_DISTANCE_KM,
): ResolvedLocalityMatch | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }

  let nearest: ChennaiLocality | null = null;
  let nearestDistanceKm = Infinity;

  for (const item of chennaiLocalities) {
    const distanceKm = haversineKm({ lat, lng }, { lat: item.lat, lng: item.lng });
    if (distanceKm < nearestDistanceKm) {
      nearestDistanceKm = distanceKm;
      nearest = item;
    }
  }

  if (!nearest || nearestDistanceKm > maxDistanceKm) {
    return null;
  }

  return { locality: nearest, distanceKm: nearestDistanceKm };
}
