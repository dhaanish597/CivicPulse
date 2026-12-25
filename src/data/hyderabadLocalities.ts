import fallbackLocalitiesData from './fallbackLocalities.json';

export interface HyderabadLocality {
  ward: number;
  locality: string;
  lat: number;
  lng: number;
}

// Approximate Hyderabad locality centroids for demo mapping, not surveyed boundaries.
// This 20-entry demo list is defined once, in src/data/fallbackLocalities.json, and
// shared with the backend fallback loader at server/data/localities.mjs so the two
// runtimes never hand-maintain separate copies of the same data (see Orientation
// Finding #6 in the Round 2 task brief). It powers the simplified citizen-facing
// locality pickers (Near Me, Local Map, Route Advisor) — it is intentionally
// separate from the real GHMC zone/circle/ward hierarchy loaded from
// server/data/ghmc_wards.json, which powers Ward Officer / City Admin scoping.
export const hyderabadLocalities: HyderabadLocality[] = fallbackLocalitiesData;

// Keep in sync with HYDERABAD_MAX_DISTANCE_KM in server/data/localities.mjs.
export const HYDERABAD_MAX_DISTANCE_KM = 25;

export function getLocalityByWard(ward: number): HyderabadLocality {
  return hyderabadLocalities.find((item) => item.ward === ward) ?? hyderabadLocalities[7];
}

export interface ResolvedLocalityMatch {
  locality: HyderabadLocality;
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
  maxDistanceKm: number = HYDERABAD_MAX_DISTANCE_KM,
): ResolvedLocalityMatch | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }

  let nearest: HyderabadLocality | null = null;
  let nearestDistanceKm = Infinity;

  for (const item of hyderabadLocalities) {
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
