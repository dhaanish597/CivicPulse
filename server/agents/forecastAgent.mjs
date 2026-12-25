import { computeDailyCounts, forecastNext7Days } from '../analytics.mjs';
import { formatAreaLabel } from '../data/localities.mjs';

export function runForecastAnalysis(complaints, ward, locality = '') {
  const wardComplaints = Number(ward) > 0
    ? complaints.filter((complaint) => complaint.ward === ward)
    : complaints.filter((complaint) => complaint.ward === 0 && complaint.locality === locality);
  const dailyCounts = computeDailyCounts(wardComplaints.map((complaint) => complaint.reportedAt));
  const forecast = forecastNext7Days(dailyCounts.map((day) => day.count));
  const expected = forecast.reduce((sum, value) => sum + value, 0);

  return {
    dailyCounts,
    forecast,
    expected,
    detail: `${formatAreaLabel(ward, locality || `Ward ${ward}`)} forecast expects ${expected} complaints over the next 7 days.`,
  };
}
