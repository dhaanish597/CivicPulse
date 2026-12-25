export interface ReverseGeocodeResult {
  locality: string;
  displayName: string;
  city: string | null;
  state: string | null;
  country: string | null;
  source: 'nominatim' | 'coordinates';
}

export interface PlaceSearchResult {
  label: string;
  locality: string;
  lat: number;
  lng: number;
}

const API_BASE = () => import.meta.env.VITE_API_BASE_URL || 'http://localhost:5173';

export function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeocodeResult> {
  const fallback = formatCoordinates(lat, lng);
  try {
    const search = new URLSearchParams({ lat: String(lat), lng: String(lng) });
    const response = await fetch(`${API_BASE()}/api/geocode/reverse?${search}`);
    if (!response.ok) throw new Error('Reverse geocode failed');
    return (await response.json()) as ReverseGeocodeResult;
  } catch {
    return {
      locality: fallback,
      displayName: fallback,
      city: null,
      state: null,
      country: null,
      source: 'coordinates',
    };
  }
}

export async function searchPlaces(query: string, limit = 5): Promise<PlaceSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  try {
    const search = new URLSearchParams({ q: trimmed, limit: String(limit) });
    const response = await fetch(`${API_BASE()}/api/geocode/search?${search}`);
    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data) ? (data as PlaceSearchResult[]) : [];
  } catch {
    return [];
  }
}
