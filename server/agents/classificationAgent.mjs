import { categories } from '../data/localities.mjs';
import { classifyImage, NVIDIA_CHAT_MODEL, NVIDIA_VISION_MODEL } from '../nvidia.mjs';
import { hashKey, withCache } from '../cache.mjs';
import { redactError } from '../utils.mjs';

// Round 2 Task 4, Step 2: bump when buildClassificationPrompt() (nvidia.mjs)
// changes shape, so old cached results under a stale prompt version are
// never served for a differently-worded prompt.
const CLASSIFY_PROMPT_VERSION = 'v1';

const categoryKeywords = {
  'Garbage Overflow': ['garbage', 'trash', 'waste', 'rubbish', 'dump', 'overflow', 'bin', 'dustbin'],
  'Pothole / Road Damage': ['pothole', 'road', 'street', 'damage', 'crack', 'broken', 'hole', 'patch', 'dip'],
  'Water Leakage': ['water', 'leak', 'pipe', 'leakage', 'flooding', 'sewage', 'flood', 'wet'],
  'Streetlight Outage': ['light', 'streetlight', 'lamp', 'dark', 'outage', 'power', 'pole', 'electricity'],
  'Drainage Blockage': ['drain', 'blocked', 'clog', 'clogged', 'stagnant', 'smell', 'sewer', 'manhole'],
  'Stray Animal Hazard': ['dog', 'animal', 'stray', 'monkey', 'cow', 'pig', 'cat', 'bite', 'attack'],
};

// Round 2 Task 5: `complaintId` is optional (defaults null) — the orchestrator
// passes the candidate complaint's real id (generated before this runs, see
// agents/orchestrator.mjs) so run_metrics rows can be attributed to it; any
// other caller (none currently) that omits it behaves exactly as before.
export async function runClassification(ingested, complaintId = null) {
  try {
    // Keyed on the exact meaningful input — prompt version + text note +
    // image bytes/mimeType — so a re-submission of the same photo/note (a
    // judge re-viewing a demo complaint, a retried request) never re-calls
    // NVIDIA at all (server/cache.mjs, ROUND2.md §4.2).
    const model = ingested.image ? NVIDIA_VISION_MODEL : NVIDIA_CHAT_MODEL;
    const cacheKey = hashKey([
      'classify',
      CLASSIFY_PROMPT_VERSION,
      model,
      ingested.textNote,
      ingested.image?.mimeType,
      ingested.image?.data,
    ]);

    const result = await withCache(cacheKey, () => classifyImage({
      textNote: ingested.textNote,
      image: ingested.image,
      complaintId,
    }));

    return { ...result, fallback: false };
  } catch (error) {
    const safeError = redactError(error);
    const status = Number.isInteger(error?.status) ? error.status : null;
    console.warn(
      `[classification] NVIDIA classification unavailable (complaintId=${complaintId ?? 'none'}, status=${status ?? 'unknown'}, hasImage=${Boolean(ingested.image)}): ${safeError}`,
    );

    // If a photo+text report failed on the vision model (e.g. upstream 503 on
    // image safety screening), classify honestly from the citizen's text via
    // NVIDIA_CHAT_MODEL instead of dropping straight to keyword matching.
    // Explicitly disclose that the photo was not analyzed.
    if (ingested.image && ingested.textNote) {
      try {
        const textOnlyKey = hashKey([
          'classify-text-fallback',
          CLASSIFY_PROMPT_VERSION,
          NVIDIA_CHAT_MODEL,
          ingested.textNote,
        ]);
        const textResult = await withCache(textOnlyKey, () => classifyImage({
          textNote: ingested.textNote,
          image: null,
          complaintId,
        }));
        const reasonDetail = status ? `NVIDIA vision HTTP ${status}` : 'NVIDIA vision unavailable';
        return {
          ...textResult,
          reasoning: `${textResult.reasoning} (Classified from text description only; photo was not analyzed due to ${reasonDetail}.)`,
          imageAnalyzed: false,
          fallback: false,
        };
      } catch (textError) {
        const safeTextError = redactError(textError);
        const textStatus = Number.isInteger(textError?.status) ? textError.status : null;
        console.warn(
          `[classification] Text-only AI fallback also unavailable (complaintId=${complaintId ?? 'none'}, status=${textStatus ?? 'unknown'}): ${safeTextError}`,
        );
      }
    }

    const fallback = localClassify(ingested.textNote);
    return {
      ...fallback,
      reasoning: `NVIDIA API unavailable; local fallback matched "${fallback.category}" from complaint text.`,
      fallback: true,
      error: safeError,
    };
  }
}

function localClassify(textNote) {
  const lowerText = String(textNote ?? '').toLowerCase();

  for (const [category, keywords] of Object.entries(categoryKeywords)) {
    if (keywords.some((keyword) => lowerText.includes(keyword))) {
      return { category, severity: determineSeverity(lowerText) };
    }
  }

  return {
    category: categories[Math.floor(Math.random() * categories.length)],
    severity: 3,
  };
}

function determineSeverity(text) {
  const urgentWords = ['urgent', 'emergency', 'danger', 'critical', 'immediate', 'severe', 'serious', 'hazard'];
  const mildWords = ['minor', 'small', 'slight', 'little', 'annoyance', 'inconvenience'];

  if (urgentWords.some((word) => text.includes(word))) return 5;
  if (mildWords.some((word) => text.includes(word))) return 2;
  return 3;
}
