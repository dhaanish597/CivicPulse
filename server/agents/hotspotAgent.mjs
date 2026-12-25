import { detectHotspots } from '../analytics.mjs';
import { formatAreaLabel } from '../data/localities.mjs';

export function runHotspotAnalysis(complaints, candidate) {
  const hotspots = detectHotspots(complaints, 30);
  const candidateHotspot = hotspots.find(
    (hotspot) => hotspot.ward === candidate.ward
      && hotspot.category === candidate.category
      && (Number(candidate.ward) > 0 || hotspot.locality === candidate.locality),
  );
  const areaLabel = formatAreaLabel(candidate.ward, candidate.locality);

  return {
    hotspots,
    candidateHotspot,
    detail: candidateHotspot
      ? `${formatAreaLabel(candidateHotspot.ward, candidateHotspot.locality)} has ${candidateHotspot.count} recent ${candidateHotspot.category} complaints.`
      : `No current 30-day hotspot found for ${candidate.category} in ${areaLabel}.`,
  };
}
