import React, { useState, useEffect } from 'react';
import { LocateFixed, Loader2, Search } from 'lucide-react';
import { Complaint, UserLocation } from '../types';
import { hyderabadLocalities, resolveLocalityByCoordinates } from '../data/hyderabadLocalities';
import { fetchNearbyIssues, PlaceSearchResult, reverseGeocode, searchPlaces } from '../services';
import { MapView } from './MapView';

interface LocalIssuesMapProps {
  userLocation: UserLocation | null;
  onLocationChange: (location: UserLocation) => void;
}

export const LocalIssuesMap: React.FC<LocalIssuesMapProps> = ({ userLocation, onLocationChange }) => {
  const [nearbyIssues, setNearbyIssues] = useState<Complaint[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const loadNearby = async (lat: number, lng: number) => {
    setIsLoading(true);
    try {
      const issues = await fetchNearbyIssues(lat, lng, 2);
      setNearbyIssues(issues);
    } catch {
      setError('Unable to load nearby issues.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (userLocation) {
      loadNearby(userLocation.lat, userLocation.lng);
    } else {
      showIssuesNearMe();
    }
  }, [userLocation]);

  const showIssuesNearMe = () => {
    setError('');
    if (!navigator.geolocation) {
      setError('Browser geolocation is not available.');
      return;
    }
    setIsLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const match = resolveLocalityByCoordinates(lat, lng);
        if (match) {
          onLocationChange({
            lat,
            lng,
            ward: match.locality.ward,
            locality: match.locality.locality,
            label: `${match.locality.locality}, Ward ${match.locality.ward}`,
            source: 'geolocation',
          });
          return;
        }
        const geo = await reverseGeocode(lat, lng);
        onLocationChange({
          lat,
          lng,
          ward: 0,
          locality: geo.locality,
          label: geo.locality,
          source: 'geolocation',
        });
      },
      () => {
        setIsLoading(false);
        setError('Location access was denied. Search any area or pick a preset.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSearch = async () => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return;
    setIsSearching(true);
    setError('');
    try {
      const hits = await searchPlaces(trimmed, 5);
      setSearchResults(hits);
      if (hits.length === 0) setError('No matching locations found.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectPlace = (place: PlaceSearchResult) => {
    const match = resolveLocalityByCoordinates(place.lat, place.lng);
    onLocationChange({
      lat: place.lat,
      lng: place.lng,
      ward: match ? match.locality.ward : 0,
      locality: match ? match.locality.locality : place.locality,
      label: match ? `${match.locality.locality}, Ward ${match.locality.ward}` : place.locality,
      source: 'manual',
    });
    setSearchResults([]);
    setSearchQuery('');
    setError('');
  };

  const handleManualLocality = (wardValue: string) => {
    const ward = Number(wardValue);
    const locality = hyderabadLocalities.find((item) => item.ward === ward);
    if (!locality) return;

    const location: UserLocation = {
      lat: locality.lat,
      lng: locality.lng,
      ward: locality.ward,
      locality: locality.locality,
      label: `${locality.locality}, Ward ${locality.ward}`,
      source: 'manual',
    };
    onLocationChange(location);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
        <div className="flex flex-col md:flex-row gap-4 justify-between items-start md:items-center mb-6">
          <div>
            <h2 className="text-2xl font-bold text-brand-navy">Issues Near Me</h2>
            <p className="text-gray-500 mt-1">Showing open issues within a 2km radius</p>
          </div>
          
          <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
            <button
              type="button"
              onClick={showIssuesNearMe}
              disabled={isLoading}
              className={`px-4 py-2 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${
                isLoading ? 'bg-gray-100 text-gray-400' : 'bg-brand-teal text-white hover:bg-[#0a4a45]'
              }`}
            >
              {isLoading ? <Loader2 size={18} className="animate-spin" /> : <LocateFixed size={18} />}
              Use my location
            </button>
            <select
              onChange={(event) => handleManualLocality(event.target.value)}
              value={userLocation?.source === 'manual' && userLocation.ward ? userLocation.ward : ''}
              className="px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-teal"
            >
              <option value="" disabled>Quick presets (Hyderabad)</option>
              {hyderabadLocalities.map((locality) => (
                <option key={locality.ward} value={locality.ward}>
                  {locality.locality}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mb-4 space-y-2">
          <div className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void handleSearch();
                }
              }}
              placeholder="Search any city, neighborhood, or address worldwide..."
              className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-teal"
            />
            <button
              type="button"
              onClick={() => void handleSearch()}
              disabled={isSearching || searchQuery.trim().length < 2}
              className="px-3 py-2 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1 text-sm"
            >
              {isSearching ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
              Search
            </button>
          </div>
          {searchResults.length > 0 && (
            <ul className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-48 overflow-y-auto">
              {searchResults.map((place, idx) => (
                <li key={`${place.lat}-${place.lng}-${idx}`}>
                  <button
                    type="button"
                    onClick={() => handleSelectPlace(place)}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-teal-50"
                  >
                    <div className="font-medium text-brand-navy">{place.locality}</div>
                    <div className="text-gray-500 truncate">{place.label}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {error && (
          <div className="bg-red-50 text-red-700 p-3 rounded-lg mb-6">
            {error}
          </div>
        )}

        <div className="bg-gray-50 rounded-xl overflow-hidden border border-gray-100">
          <MapView 
            complaints={nearbyIssues} 
            height="500px" 
            centerLocation={userLocation ? { lat: userLocation.lat, lng: userLocation.lng } : undefined}
            radiusKm={2}
          />
        </div>
      </div>
    </div>
  );
};
