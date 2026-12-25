import React, { useState, useRef, useEffect } from 'react';
import { Upload, MapPin, CheckCircle, AlertCircle, FileText, Search, Loader2 } from 'lucide-react';
import { AgentTrace, Complaint, UserLocation } from '../types';
import { hyderabadLocalities, resolveLocalityByCoordinates } from '../data/hyderabadLocalities';
import {
  createComplaint,
  formatCoordinates,
  PlaceSearchResult,
  reverseGeocode,
  searchPlaces,
} from '../services';
import { AgentActivityPanel } from './AgentActivityPanel';
import { NearMePanel } from './NearMePanel';

interface ReportIssueProps {
  onSubmit: (complaint: Complaint) => void;
  userLocation: UserLocation | null;
  onLocationChange: (location: UserLocation) => void;
}

export const ReportIssue: React.FC<ReportIssueProps> = ({ onSubmit, userLocation, onLocationChange }) => {
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [textNote, setTextNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [agentTrace, setAgentTrace] = useState<AgentTrace[]>([]);
  const [recommendation, setRecommendation] = useState('');
  const [showSuccess, setShowSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([]);
  const [isSearchingPlace, setIsSearchingPlace] = useState(false);
  const [reverseLabel, setReverseLabel] = useState<{ key: string; locality: string; displayName: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const errorTimeoutRef = useRef<number | null>(null);

  const resolvedLocation = React.useMemo(() => {
    if (!userLocation) {
      return { status: 'unset' as const };
    }

    if (userLocation.source === 'manual' && userLocation.ward !== undefined && userLocation.locality) {
      if (userLocation.ward > 0) {
        const matched = hyderabadLocalities.find((item) => item.ward === userLocation.ward);
        if (matched) {
          return { status: 'manual' as const, ward: matched.ward, locality: matched.locality, lat: matched.lat, lng: matched.lng };
        }
      } else {
        return {
          status: 'custom_area' as const,
          ward: 0,
          locality: userLocation.locality,
          lat: userLocation.lat,
          lng: userLocation.lng,
        };
      }
    }

    const gpsMatch = resolveLocalityByCoordinates(userLocation.lat, userLocation.lng);
    if (gpsMatch) {
      return {
        status: 'resolved_gps' as const,
        ward: gpsMatch.locality.ward,
        locality: gpsMatch.locality.locality,
        distanceKm: gpsMatch.distanceKm,
        lat: userLocation.lat,
        lng: userLocation.lng,
      };
    }

    const coordKey = `${userLocation.lat.toFixed(3)},${userLocation.lng.toFixed(3)}`;
    const geocoded = reverseLabel?.key === coordKey ? reverseLabel : null;
    const areaName = geocoded?.locality
      || (userLocation.locality && userLocation.locality !== 'Current browser location'
        ? userLocation.locality
        : formatCoordinates(userLocation.lat, userLocation.lng));

    return {
      status: 'global_gps' as const,
      ward: 0,
      locality: areaName,
      displayName: geocoded?.displayName ?? areaName,
      lat: userLocation.lat,
      lng: userLocation.lng,
    };
  }, [userLocation, reverseLabel]);

  useEffect(() => {
    if (!userLocation || userLocation.source !== 'geolocation') return;
    if (resolveLocalityByCoordinates(userLocation.lat, userLocation.lng)) return;

    const coordKey = `${userLocation.lat.toFixed(3)},${userLocation.lng.toFixed(3)}`;
    if (reverseLabel?.key === coordKey) return;

    let cancelled = false;
    reverseGeocode(userLocation.lat, userLocation.lng).then((geo) => {
      if (cancelled) return;
      setReverseLabel({ key: coordKey, locality: geo.locality, displayName: geo.displayName });
    });
    return () => {
      cancelled = true;
    };
  }, [userLocation, reverseLabel]);

  const canSubmitLocation = resolvedLocation.status !== 'unset';

  const handleManualLocality = (wardValue: string) => {
    const ward = Number(wardValue);
    const locality = hyderabadLocalities.find((item) => item.ward === ward);
    if (!locality) return;

    onLocationChange({
      lat: locality.lat,
      lng: locality.lng,
      ward: locality.ward,
      locality: locality.locality,
      label: `${locality.locality}, Ward ${locality.ward}`,
      source: 'manual',
    });
    setPlaceResults([]);
    setPlaceQuery('');
    setErrorMessage('');
  };

  const handlePlaceSearch = async () => {
    const trimmed = placeQuery.trim();
    if (trimmed.length < 2) return;
    setIsSearchingPlace(true);
    try {
      const hits = await searchPlaces(trimmed, 5);
      setPlaceResults(hits);
      if (hits.length === 0) {
        showErrorToast('No matching places found. Try a broader city, street, or neighborhood.');
      }
    } finally {
      setIsSearchingPlace(false);
    }
  };

  const handleSelectPlace = (place: PlaceSearchResult) => {
    const gpsMatch = resolveLocalityByCoordinates(place.lat, place.lng);
    onLocationChange({
      lat: place.lat,
      lng: place.lng,
      ward: gpsMatch ? gpsMatch.locality.ward : 0,
      locality: gpsMatch ? gpsMatch.locality.locality : place.locality,
      label: gpsMatch ? `${gpsMatch.locality.locality}, Ward ${gpsMatch.locality.ward}` : place.locality,
      source: 'manual',
    });
    setPlaceResults([]);
    setPlaceQuery('');
    setErrorMessage('');
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFile(e.dataTransfer.files[0]);
    }
  };

  const handleFile = (file: File) => {
    if (file.type.startsWith('image/')) {
      setPhotoFile(file);
      const reader = new FileReader();
      reader.onload = (e) => {
        setPhotoPreview(e.target?.result as string);
      };
      reader.readAsDataURL(file);
      setAgentTrace([]);
      setRecommendation('');
    }
  };

  const showErrorToast = (message: string) => {
    setErrorMessage(message);
    if (errorTimeoutRef.current) {
      window.clearTimeout(errorTimeoutRef.current);
    }
    errorTimeoutRef.current = window.setTimeout(() => setErrorMessage(''), 5000);
  };

  const handleSubmit = async () => {
    if (isSubmitting || (!photoFile && !textNote.trim())) return;

    if (resolvedLocation.status === 'unset') {
      showErrorToast('Please detect your location, search an area, or pick a preset before submitting.');
      return;
    }

    setIsSubmitting(true);
    setAgentTrace([]);
    setRecommendation('');
    try {
      const result = await createComplaint({
        textNote,
        photoFile,
        ward: resolvedLocation.ward,
        locality: resolvedLocation.locality,
        lat: resolvedLocation.lat,
        lng: resolvedLocation.lng,
        source: 'Citizen App',
      });

      setAgentTrace(result.trace);
      setRecommendation(result.recommendation ?? '');
      onSubmit(result.complaint);
      
      const stored = JSON.parse(localStorage.getItem('civicpulse_my_reports') || '[]');
      stored.unshift({
        id: result.complaint.id,
        locality: result.complaint.locality,
        category: result.complaint.category,
        submittedAt: new Date().toISOString()
      });
      localStorage.setItem('civicpulse_my_reports', JSON.stringify(stored));

      setShowSuccess(true);

      setTimeout(() => {
        setShowSuccess(false);
        setPhotoFile(null);
        setPhotoPreview(null);
        setTextNote('');
      }, 3000);
    } catch (error) {
      const message = error instanceof Error && error.message && error.message !== 'Failed to fetch'
        ? error.message
        : 'Unable to submit this report to the shared backend.';
      showErrorToast(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="bg-brand-teal px-6 py-4">
          <h2 className="text-xl font-semibold text-white">Report a Civic Issue</h2>
          <p className="text-sm text-green-100 mt-1">Upload a photo or describe the problem</p>
        </div>

        <div className="p-6 space-y-6">
          <div
            className={`relative border-2 border-dashed rounded-xl p-8 text-center transition-all ${
              dragActive
                ? 'border-brand-teal bg-teal-50'
                : 'border-gray-200 hover:border-gray-300'
            }`}
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => e.target.files && handleFile(e.target.files[0])}
              className="hidden"
            />

            {photoPreview ? (
              <div className="relative">
                <img
                  src={photoPreview}
                  alt="Uploaded"
                  className="max-h-48 mx-auto rounded-lg"
                />
                <button
                  onClick={() => {
                    setPhotoFile(null);
                    setPhotoPreview(null);
                    setAgentTrace([]);
                    setRecommendation('');
                  }}
                  className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 hover:bg-red-600"
                >
                  <AlertCircle size={16} />
                </button>
              </div>
            ) : (
              <div
                className="cursor-pointer"
                onClick={() => fileInputRef.current?.click()}
              >
                <div className="flex justify-center mb-4">
                  <div className="p-4 bg-gray-50 rounded-full">
                    <Upload className="text-gray-400" size={32} />
                  </div>
                </div>
                <p className="text-sm text-gray-600">
                  Drag and drop an image here, or click to browse
                </p>
                <p className="text-xs text-gray-400 mt-2">
                  PNG, JPG up to 10MB
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="text-sm font-medium text-gray-700 flex items-center gap-2 mb-2">
              <FileText size={16} />
              Additional Details (optional)
            </label>
            <textarea
              value={textNote}
              onChange={(e) => {
                setTextNote(e.target.value);
                setAgentTrace([]);
                setRecommendation('');
              }}
              placeholder="Describe the issue (e.g., 'Large pothole near the intersection causing traffic delays')"
              className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0E5C56] focus:border-transparent resize-none"
              rows={3}
            />
          </div>

          <div className="rounded-lg px-4 py-3 space-y-3 border bg-gray-50 border-gray-100">
            <div className="flex items-start gap-3">
              <MapPin size={20} className="text-brand-teal mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-700">
                  {resolvedLocation.status === 'unset' ? 'Location Required' : 'Location Selected'}
                </p>
                {resolvedLocation.status === 'unset' && (
                  <p className="text-xs text-gray-500">
                    Search any city/neighborhood below, use GPS detection, or pick a quick preset.
                  </p>
                )}
                {resolvedLocation.status === 'manual' && (
                  <p className="text-xs text-gray-500">
                    {resolvedLocation.locality}, Ward {resolvedLocation.ward} (preset locality)
                  </p>
                )}
                {resolvedLocation.status === 'custom_area' && (
                  <p className="text-xs text-gray-500">
                    {resolvedLocation.locality} ({resolvedLocation.lat.toFixed(4)}, {resolvedLocation.lng.toFixed(4)})
                  </p>
                )}
                {resolvedLocation.status === 'resolved_gps' && (
                  <p className="text-xs text-gray-500">
                    {resolvedLocation.locality}, Ward {resolvedLocation.ward} · GPS ({resolvedLocation.lat.toFixed(4)}, {resolvedLocation.lng.toFixed(4)}, {resolvedLocation.distanceKm.toFixed(1)} km from centroid)
                  </p>
                )}
                {resolvedLocation.status === 'global_gps' && (
                  <p className="text-xs text-gray-500">
                    {resolvedLocation.locality} · GPS ({resolvedLocation.lat.toFixed(4)}, {resolvedLocation.lng.toFixed(4)})
                  </p>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={placeQuery}
                onChange={(event) => setPlaceQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void handlePlaceSearch();
                  }
                }}
                placeholder="Search any area, street, or city worldwide..."
                className="flex-1 px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0E5C56]"
              />
              <button
                type="button"
                onClick={() => void handlePlaceSearch()}
                disabled={isSearchingPlace || placeQuery.trim().length < 2}
                className="px-3 py-2 rounded-lg bg-white border border-gray-200 text-gray-700 hover:bg-gray-100 disabled:opacity-50 flex items-center gap-1 text-sm"
              >
                {isSearchingPlace ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                Search
              </button>
            </div>

            {placeResults.length > 0 && (
              <ul className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-48 overflow-y-auto">
                {placeResults.map((place, idx) => (
                  <li key={`${place.lat}-${place.lng}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => handleSelectPlace(place)}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-teal-50 transition-colors"
                    >
                      <div className="font-medium text-brand-navy">{place.locality}</div>
                      <div className="text-gray-500 truncate">{place.label}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <select
              aria-label="Quick locality presets (Hyderabad)"
              value={resolvedLocation.status === 'manual' || resolvedLocation.status === 'resolved_gps' ? resolvedLocation.ward : ''}
              onChange={(event) => handleManualLocality(event.target.value)}
              className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0E5C56]"
            >
              <option value="" disabled>
                Or pick a quick preset (Hyderabad)
              </option>
              {hyderabadLocalities.map((locality) => (
                <option key={locality.ward} value={locality.ward}>
                  Ward {locality.ward} - {locality.locality}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-3">
            <button
              onClick={handleSubmit}
              disabled={isSubmitting || (!photoFile && !textNote.trim()) || !canSubmitLocation}
              className={`flex-1 py-3 px-6 rounded-lg font-medium transition-all ${
                isSubmitting || (!photoFile && !textNote.trim()) || !canSubmitLocation
                  ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                  : 'bg-brand-teal text-white hover:bg-[#0a4a45] shadow-sm'
              }`}
            >
              {isSubmitting ? (
                <span className="flex items-center justify-center gap-2">
                  <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Running agent pipeline...
                </span>
              ) : (
                'Submit Report'
              )}
            </button>
          </div>
        </div>
      </div>

      <NearMePanel onLocationChange={onLocationChange} />

      <AgentActivityPanel trace={agentTrace} isRunning={isSubmitting} recommendation={recommendation} />

      {showSuccess && (
        <div className="fixed bottom-8 right-8 bg-brand-teal text-white px-6 py-4 rounded-xl shadow-lg flex items-center gap-3 animate-slide-up">
          <CheckCircle size={24} />
          <div>
            <p className="font-medium">Report Submitted Successfully</p>
            <p className="text-sm text-green-100">Your complaint has been registered</p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="fixed bottom-8 left-8 bg-brand-terracotta text-white px-6 py-4 rounded-xl shadow-lg flex items-center gap-3 animate-slide-up max-w-md">
          <AlertCircle size={24} />
          <div>
            <p className="font-medium">Submission Error</p>
            <p className="text-sm text-red-50">{errorMessage}</p>
          </div>
        </div>
      )}
    </div>
  );
};
