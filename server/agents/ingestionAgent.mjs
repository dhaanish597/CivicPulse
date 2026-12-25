import {
  findLocalityByWard,
  getLocalityByCoordinates,
  getLocalityByName,
  resolveWardForLocation,
  sources,
} from '../data/localities.mjs';
import { normalizeImageInput } from '../utils.mjs';

export function runIngestion(input) {
  const textNote = typeof input.textNote === 'string'
    ? input.textNote.trim()
    : typeof input.description === 'string'
      ? input.description.trim()
      : '';
  const image = normalizeImageInput(input.image ?? input);

  if (!textNote && !image) {
    const error = new Error('A complaint requires a photo or text description.');
    error.status = 400;
    throw error;
  }

  const providedCoords = parseCoordinates(input);
  const locality = resolveLocality(input, providedCoords);
  const coords = resolveCoordinates(providedCoords, locality);
  const source = sources.includes(input.source) ? input.source : 'Citizen App';
  // Real GHMC circle/zone assignment is a separate, geographic lookup from the legacy
  // ward/locality resolution above — see resolveWardForLocation() for why this can't be
  // joined by ward number. Every new complaint gets a real, geographically-grounded
  // zone/circle/ward_name here (or nulls when only the fallback demo table is loaded),
  // so circle-scoped views (?circle=) see complaints reported through this pipeline,
  // not just seeded historical rows.
  const ghmcWard = resolveWardForLocation(coords.lat, coords.lng);

  return {
    textNote,
    image,
    ward: locality.ward,
    locality: locality.locality,
    lat: coords.lat,
    lng: coords.lng,
    zone: ghmcWard.zone,
    circle: ghmcWard.circle,
    wardName: ghmcWard.ward_name,
    source,
    description: textNote,
  };
}

function parseCoordinates(input) {
  const rawLat = input.lat;
  const rawLng = input.lng;

  if (
    rawLat === undefined || rawLat === null || rawLat === ''
    || rawLng === undefined || rawLng === null || rawLng === ''
  ) {
    return null;
  }

  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    const error = new Error('Provided GPS coordinates are invalid.');
    error.status = 400;
    throw error;
  }

  return { lat, lng };
}

function resolveLocality(input, providedCoords) {
  // Always resolve real GPS coordinates before falling back to caller-supplied
  // locality/ward fields so a stale default (e.g. Ward 8 / Ameerpet) can never
  // override the citizen's actual coordinates.
  if (providedCoords) {
    const byCoords = getLocalityByCoordinates(providedCoords.lat, providedCoords.lng);
    if (byCoords) return byCoords;

    // Outside Hyderabad / GHMC: accept any valid coordinates worldwide instead
    // of rejecting them or pretending they belong to a Hyderabad ward.
    // Ward 0 denotes a general/non-GHMC area; stale Hyderabad preset names are
    // ignored in favor of the caller's real custom area name or coordinates.
    const rawLocality = typeof input.locality === 'string' ? input.locality.trim() : '';
    const isStalePreset = rawLocality ? Boolean(getLocalityByName(rawLocality)) : false;
    const localityName = rawLocality && !isStalePreset
      ? rawLocality
      : `${providedCoords.lat.toFixed(4)}, ${providedCoords.lng.toFixed(4)}`;

    return {
      ward: 0,
      locality: localityName,
      lat: providedCoords.lat,
      lng: providedCoords.lng,
    };
  }

  if (input.locality) {
    const byName = getLocalityByName(input.locality);
    if (byName) return byName;

    const error = new Error(
      `Location "${String(input.locality).trim()}" needs GPS coordinates (select a search result or enable location).`,
    );
    error.status = 400;
    throw error;
  }

  if (input.ward !== undefined && input.ward !== null && input.ward !== '') {
    const byWard = findLocalityByWard(input.ward);
    if (byWard) return byWard;

    const error = new Error(`Unknown ward: ${input.ward}.`);
    error.status = 400;
    throw error;
  }

  const error = new Error('A complaint requires coordinates, locality, or ward.');
  error.status = 400;
  throw error;
}

function resolveCoordinates(providedCoords, locality) {
  if (providedCoords) {
    return providedCoords;
  }

  return {
    lat: Number((locality.lat + (Math.random() - 0.5) * 0.01).toFixed(6)),
    lng: Number((locality.lng + (Math.random() - 0.5) * 0.01).toFixed(6)),
  };
}
