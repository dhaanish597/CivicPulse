import { formatAreaLabel } from '../data/localities.mjs';

export function runRecommendation({ candidate, hotspot, forecast, urgency }) {
  const hotspotCount = hotspot.candidateHotspot?.count ?? 0;
  const expected = forecast.expected ?? 0;
  const urgencyScore = urgency.urgency ?? 0;
  const areaLabel = formatAreaLabel(candidate.ward, candidate.locality);

  if (hotspotCount >= 10 || urgencyScore >= 55) {
    return `${areaLabel} is under elevated pressure for ${candidate.category}; dispatch an extra crew and review this cluster today.`;
  }

  if (expected >= 20) {
    return `${areaLabel} is forecast to receive ${expected} complaints this week; schedule preventive maintenance capacity.`;
  }

  if (candidate.severity >= 4) {
    return `Prioritize inspection in ${areaLabel} because this ${candidate.category} report has severity ${candidate.severity}.`;
  }

  return `Queue this ${candidate.category} report for normal field operations in ${areaLabel}.`;
}
