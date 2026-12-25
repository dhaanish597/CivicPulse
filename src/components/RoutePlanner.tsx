import React, { useState } from 'react';
import { Map, MapPin, Navigation, AlertTriangle, Loader2, Search } from 'lucide-react';
import { hyderabadLocalities } from '../data/hyderabadLocalities';
import { PlaceSearchResult, searchPlaces } from '../services';
import { Complaint } from '../types';
import { MapView } from './MapView';

interface RoutePoint {
  label: string;
  lat: number;
  lng: number;
}

interface RouteResult {
  route: { points: [number, number][] };
  riskScore: 'green' | 'amber' | 'red';
  flaggedComplaints: Complaint[];
  advisory: string;
  alternativeRouteIndex?: number;
  alternativeRoutes?: { points: [number, number][] }[];
}

export const RoutePlanner: React.FC = () => {
  const [originPoint, setOriginPoint] = useState<RoutePoint | null>(null);
  const [destPoint, setDestPoint] = useState<RoutePoint | null>(null);
  const [originQuery, setOriginQuery] = useState('');
  const [destQuery, setDestQuery] = useState('');
  const [originHits, setOriginHits] = useState<PlaceSearchResult[]>([]);
  const [destHits, setDestHits] = useState<PlaceSearchResult[]>([]);
  const [searchingOrigin, setSearchingOrigin] = useState(false);
  const [searchingDest, setSearchingDest] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RouteResult | null>(null);
  const [error, setError] = useState('');

  const handleSearchPoint = async (which: 'origin' | 'dest') => {
    const query = (which === 'origin' ? originQuery : destQuery).trim();
    if (query.length < 2) return;
    if (which === 'origin') setSearchingOrigin(true);
    else setSearchingDest(true);
    setError('');
    try {
      const hits = await searchPlaces(query, 5);
      if (which === 'origin') setOriginHits(hits);
      else setDestHits(hits);
      if (hits.length === 0) setError('No matching locations found.');
    } finally {
      if (which === 'origin') setSearchingOrigin(false);
      else setSearchingDest(false);
    }
  };

  const handlePreset = (which: 'origin' | 'dest', localityName: string) => {
    const found = hyderabadLocalities.find((l) => l.locality === localityName);
    if (!found) return;
    const pt = { label: found.locality, lat: found.lat, lng: found.lng };
    if (which === 'origin') {
      setOriginPoint(pt);
      setOriginHits([]);
      setOriginQuery(found.locality);
    } else {
      setDestPoint(pt);
      setDestHits([]);
      setDestQuery(found.locality);
    }
  };

  const handleCheck = async () => {
    if (!originPoint || !destPoint) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch(`${import.meta.env.VITE_API_BASE_URL || 'http://localhost:5173'}/api/route-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originLat: originPoint.lat,
          originLng: originPoint.lng,
          destLat: destPoint.lat,
          destLng: destPoint.lng,
        })
      });
      if (!res.ok) throw new Error('Routing service unavailable. Please try again.');
      const data = await res.json();
      setResult(data);
    } catch {
      // Task 6 fix: this previously rendered `e.message` verbatim, which for
      // a plain network failure (offline, CORS, backend unreachable) is a
      // raw browser string like "Failed to fetch" — never shown to the user
      // per ROUND2.md §8 ("never render an error string where prose
      // should be"). A fixed, honest message covers both the !res.ok case
      // above and any network-level exception.
      setError('Routing service unavailable right now. Please try again in a moment.');
    } finally {
      setLoading(false);
    }
  };

  const getRiskColor = (score: string) => {
    switch (score) {
      case 'red': return '#E85D4C';
      case 'amber': return '#F2994A';
      case 'green': return '#0E5C56';
      default: return '#3388ff';
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-1 space-y-6">
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
              <Map size={24} />
            </div>
            <div>
              <h2 className="text-xl font-bold text-brand-navy">Route Advisor</h2>
              <p className="text-xs text-gray-500 mt-1">AI-guided hazard avoidance</p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 block">Origin</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={originQuery}
                  onChange={(e) => setOriginQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSearchPoint('origin');
                    }
                  }}
                  placeholder="Search any starting place..."
                  className="flex-1 p-2 border border-gray-200 rounded-lg text-sm focus:ring-[#0E5C56] focus:border-brand-teal outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSearchPoint('origin')}
                  disabled={searchingOrigin || originQuery.trim().length < 2}
                  className="px-3 py-2 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-50"
                >
                  {searchingOrigin ? <Loader2 className="animate-spin" size={16} /> : <Search size={16} />}
                </button>
              </div>
              {originHits.length > 0 && (
                <ul className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-40 overflow-y-auto">
                  {originHits.map((hit, idx) => (
                    <li key={`${hit.lat}-${hit.lng}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => {
                          setOriginPoint({ label: hit.locality, lat: hit.lat, lng: hit.lng });
                          setOriginQuery(hit.locality);
                          setOriginHits([]);
                        }}
                        className="w-full text-left px-3 py-1.5 text-xs hover:bg-teal-50"
                      >
                        <div className="font-medium text-brand-navy">{hit.locality}</div>
                        <div className="text-gray-500 truncate">{hit.label}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <select
                className="w-full p-2 border border-gray-200 rounded-lg text-xs text-gray-600 focus:ring-[#0E5C56] focus:border-brand-teal outline-none"
                value={originPoint && hyderabadLocalities.some((l) => l.locality === originPoint.label) ? originPoint.label : ''}
                onChange={(e) => handlePreset('origin', e.target.value)}
              >
                <option value="">Or quick preset (Hyderabad)...</option>
                {hyderabadLocalities.map((l) => (
                  <option key={l.ward} value={l.locality}>{l.locality}</option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 block">Destination</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={destQuery}
                  onChange={(e) => setDestQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSearchPoint('dest');
                    }
                  }}
                  placeholder="Search any destination..."
                  className="flex-1 p-2 border border-gray-200 rounded-lg text-sm focus:ring-[#0E5C56] focus:border-brand-teal outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSearchPoint('dest')}
                  disabled={searchingDest || destQuery.trim().length < 2}
                  className="px-3 py-2 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-50"
                >
                  {searchingDest ? <Loader2 className="animate-spin" size={16} /> : <Search size={16} />}
                </button>
              </div>
              {destHits.length > 0 && (
                <ul className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-40 overflow-y-auto">
                  {destHits.map((hit, idx) => (
                    <li key={`${hit.lat}-${hit.lng}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => {
                          setDestPoint({ label: hit.locality, lat: hit.lat, lng: hit.lng });
                          setDestQuery(hit.locality);
                          setDestHits([]);
                        }}
                        className="w-full text-left px-3 py-1.5 text-xs hover:bg-teal-50"
                      >
                        <div className="font-medium text-brand-navy">{hit.locality}</div>
                        <div className="text-gray-500 truncate">{hit.label}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <select
                className="w-full p-2 border border-gray-200 rounded-lg text-xs text-gray-600 focus:ring-[#0E5C56] focus:border-brand-teal outline-none"
                value={destPoint && hyderabadLocalities.some((l) => l.locality === destPoint.label) ? destPoint.label : ''}
                onChange={(e) => handlePreset('dest', e.target.value)}
              >
                <option value="">Or quick preset (Hyderabad)...</option>
                {hyderabadLocalities.map((l) => (
                  <option key={l.ward} value={l.locality}>{l.locality}</option>
                ))}
              </select>
            </div>

            <button
              onClick={handleCheck}
              disabled={loading || !originPoint || !destPoint}
              className={`w-full py-3 px-4 rounded-xl flex items-center justify-center gap-2 font-medium transition-all ${
                loading || !originPoint || !destPoint ? 'bg-gray-100 text-gray-400' : 'bg-brand-teal text-white hover:bg-[#0a4a45] shadow-sm'
              }`}
            >
              {loading ? <Loader2 className="animate-spin" size={18} /> : <Navigation size={18} />}
              Check Route
            </button>
            {error && <p className="text-sm text-red-500 mt-2">{error}</p>}
          </div>
        </div>

        {result && (
          <div className={`bg-white rounded-2xl p-6 shadow-sm border-2 ${
            result.riskScore === 'red' ? 'border-red-100 bg-red-50/30' : 
            result.riskScore === 'amber' ? 'border-amber-100 bg-amber-50/30' : 'border-green-100 bg-green-50/30'
          }`}>
            <div className="flex items-start gap-3">
              <AlertTriangle className={`mt-0.5 shrink-0 ${
                result.riskScore === 'red' ? 'text-red-500' : 
                result.riskScore === 'amber' ? 'text-amber-500' : 'text-green-500'
              }`} size={20} />
              <div>
                <h3 className="font-bold text-brand-navy">AI Advisory</h3>
                <p className="text-sm text-gray-700 mt-2 leading-relaxed">{result.advisory}</p>
                {result.flaggedComplaints.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-gray-100">
                     <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Hazards on Route</p>
                     <ul className="space-y-2">
                       {result.flaggedComplaints.slice(0, 3).map((c) => (
                         <li key={c.id} className="text-sm text-gray-700 flex items-center gap-2">
                           <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                           {c.category} ({c.locality})
                         </li>
                       ))}
                       {result.flaggedComplaints.length > 3 && (
                         <li className="text-xs text-gray-400 italic">+{result.flaggedComplaints.length - 3} more</li>
                       )}
                     </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="lg:col-span-2 bg-white p-2 rounded-2xl shadow-sm border border-gray-100 min-h-[500px]">
        {result ? (
          <MapView 
            complaints={result.flaggedComplaints} 
            route={result.route} 
            routeColor={getRiskColor(result.riskScore)}
            centerLocation={originPoint && destPoint ? {
              lat: (originPoint.lat + destPoint.lat) / 2,
              lng: (originPoint.lng + destPoint.lng) / 2,
            } : undefined}
            zoom={12}
            height="500px" 
          />
        ) : (
          <div className="w-full h-full bg-gray-50 rounded-xl flex items-center justify-center border-2 border-dashed border-gray-200" style={{ height: '500px' }}>
             <div className="text-center">
               <MapPin className="mx-auto text-gray-300 mb-3" size={48} />
               <p className="text-gray-500 font-medium">Select origin and destination to preview your route</p>
             </div>
          </div>
        )}
      </div>
    </div>
  );
};
