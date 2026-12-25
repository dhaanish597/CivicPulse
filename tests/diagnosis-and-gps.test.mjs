import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// Import backend modules under test.
import {
  HYDERABAD_MAX_DISTANCE_KM,
  findLocalityByWard,
  findNearestLocality,
  formatAreaLabel,
  getLocalityByCoordinates,
  resolveWardForLocation,
} from '../server/data/localities.mjs';
import { runIngestion } from '../server/agents/ingestionAgent.mjs';
import { reverseGeocode, searchPlaces } from '../server/geocode.mjs';
import { runClassification } from '../server/agents/classificationAgent.mjs';
import { classifyImage, NVIDIA_CHAT_MODEL, NVIDIA_VISION_MODEL } from '../server/nvidia.mjs';
import { getDb } from '../server/db.mjs';

test('getLocalityByCoordinates resolves real Hyderabad coordinates accurately', () => {
  const gachibowli = getLocalityByCoordinates(17.4401, 78.3489);
  assert.ok(gachibowli);
  assert.equal(gachibowli.ward, 5);
  assert.equal(gachibowli.locality, 'Gachibowli');

  const charminar = getLocalityByCoordinates(17.3616, 78.4747);
  assert.ok(charminar);
  assert.equal(charminar.ward, 15);
  assert.equal(charminar.locality, 'Charminar');

  const shamshabad = findNearestLocality(17.2403, 78.4294);
  assert.ok(shamshabad);
  assert.equal(shamshabad.withinServiceArea, true);
  assert.ok(shamshabad.distanceKm <= HYDERABAD_MAX_DISTANCE_KM);
});

test('getLocalityByCoordinates and resolveWardForLocation reject coordinates outside Hyderabad', () => {
  const outsideCases = [
    ['Bengaluru', 12.9716, 77.5946],
    ['Chennai', 13.0827, 80.2707],
    ['Delhi', 28.6139, 77.209],
    ['Warangal', 17.9689, 79.5941],
    ['Null Island', 0, 0],
    ['San Francisco', 37.7749, -122.4194],
    ['Invalid lat', 999, 78.4],
  ];

  for (const [label, lat, lng] of outsideCases) {
    assert.equal(getLocalityByCoordinates(lat, lng), null, `${label} should not map to a locality`);
    assert.deepEqual(
      resolveWardForLocation(lat, lng),
      { circle: null, zone: null, ward_name: null },
      `${label} should not map to a GHMC ward`,
    );
  }
});

test('findLocalityByWard does not silently default unknown wards to Ameerpet', () => {
  assert.equal(findLocalityByWard(8)?.locality, 'Ameerpet');
  assert.equal(findLocalityByWard(999), null);
  assert.equal(findLocalityByWard('not-a-ward'), null);
});

test('runIngestion resolves GPS coordinates before stale locality/ward defaults', () => {
  const result = runIngestion({
    textNote: 'Large pothole near IT corridor',
    lat: 17.4401,
    lng: 78.3489,
    ward: 8,
    locality: 'Ameerpet',
  });

  assert.equal(result.ward, 5);
  assert.equal(result.locality, 'Gachibowli');
  assert.equal(result.lat, 17.4401);
  assert.equal(result.lng, 78.3489);
});

test('runIngestion supports coordinates-only submissions inside Hyderabad', () => {
  const result = runIngestion({
    textNote: 'Broken streetlight near Charminar',
    lat: 17.3616,
    lng: 78.4747,
  });

  assert.equal(result.ward, 15);
  assert.equal(result.locality, 'Charminar');
  assert.ok(result.circle);
  assert.ok(result.zone);
});

test('runIngestion accepts coordinates outside Hyderabad worldwide without faking a Hyderabad ward', () => {
  const bengaluru = runIngestion({
    textNote: 'Water leak test in Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
    ward: 8,
    locality: 'Ameerpet',
  });
  assert.equal(bengaluru.ward, 0);
  assert.equal(bengaluru.locality, '12.9716, 77.5946');
  assert.equal(bengaluru.zone, null);
  assert.equal(bengaluru.circle, null);
  assert.equal(bengaluru.wardName, null);

  const customName = runIngestion({
    textNote: 'Broken sidewalk in London',
    lat: 51.5074,
    lng: -0.1278,
    locality: 'Westminster, London',
  });
  assert.equal(customName.ward, 0);
  assert.equal(customName.locality, 'Westminster, London');
  assert.equal(customName.zone, null);
  assert.equal(customName.circle, null);
  assert.equal(customName.wardName, null);
});

test('formatAreaLabel never renders Ward 0 for non-GHMC areas', () => {
  assert.equal(formatAreaLabel(0, 'Indiranagar, Bengaluru'), 'Indiranagar, Bengaluru');
  assert.equal(formatAreaLabel(8, 'Ameerpet'), 'Ward 8 (Ameerpet)');
});

test('runIngestion rejects custom locality names without GPS coordinates', () => {
  assert.throws(
    () => runIngestion({
      textNote: 'Streetlight out',
      locality: 'Shibuya, Tokyo',
    }),
    (err) => err.status === 400,
  );
});

test('reverseGeocode and searchPlaces fall back cleanly on upstream failure', async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('Unavailable', { status: 503 });
  try {
    const rev = await reverseGeocode(35.6595, 139.7004);
    assert.equal(rev.source, 'coordinates');
    assert.equal(rev.locality, '35.6595, 139.7004');

    const hits = await searchPlaces('Shibuya Tokyo');
    assert.deepEqual(hits, []);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('runIngestion treats null/empty coordinates as absent and allows manual locality selection', () => {
  const manual = runIngestion({
    textNote: 'Garbage bin overflow',
    lat: null,
    lng: '',
    locality: 'Banjara Hills',
  });
  assert.equal(manual.ward, 7);
  assert.equal(manual.locality, 'Banjara Hills');
  assert.ok(Number.isFinite(manual.lat) && manual.lat > 17 && manual.lat < 18);
  assert.ok(Number.isFinite(manual.lng) && manual.lng > 78 && manual.lng < 79);
});

test('runIngestion rejects invalid coordinates and unknown wards', () => {
  assert.throws(
    () => runIngestion({ textNote: 'Test', lat: 95, lng: 78.4 }),
    (err) => err.status === 400,
  );
  assert.throws(
    () => runIngestion({ textNote: 'Test', ward: 999 }),
    (err) => err.status === 400,
  );
});

test('runClassification logs sanitized diagnostic info and keeps fallback honest on NVIDIA 410', async () => {
  // Ensure SQLite cache table is initialized before withCache() runs.
  getDb();

  const prevKey = process.env.NVIDIA_API_KEY;
  const prevFetch = globalThis.fetch;
  const prevWarn = console.warn;

  const syntheticSecret = 'nvapi-SYNTHETIC_SECRET_DO_NOT_LEAK_1234567890';
  const warnings = [];
  process.env.NVIDIA_API_KEY = syntheticSecret;
  console.warn = (...args) => warnings.push(args.join(' '));
  globalThis.fetch = async () => new Response(
    JSON.stringify({
      type: 'about:blank',
      title: 'Gone',
      status: 410,
      detail: `Model retired; echoed=${syntheticSecret}`,
    }),
    { status: 410, headers: { 'Content-Type': 'application/json' } },
  );

  try {
    const result = await runClassification(
      { textNote: `Synthetic pothole diagnostic ${Date.now()}`, image: null },
      'CMP-TEST-410',
    );

    assert.equal(result.fallback, true);
    assert.equal(result.category, 'Pothole / Road Damage');
    assert.match(result.reasoning, /NVIDIA API unavailable; local fallback matched/i);
    assert.equal(result.error.includes(syntheticSecret), false, 'error must redact API key');
    assert.match(result.error, /410/);

    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /status=410/);
    assert.match(warnings[0], /complaintId=CMP-TEST-410/);
    assert.equal(warnings[0].includes(syntheticSecret), false, 'log output must redact API key');
    assert.match(warnings[0], /\[redacted\]/);
  } finally {
    process.env.NVIDIA_API_KEY = prevKey;
    globalThis.fetch = prevFetch;
    console.warn = prevWarn;
  }
});

test('frontend and backend share the exact same fallbackLocalities.json source', () => {
  const localitiesFile = fs.readFileSync(path.join(root, 'src/data/fallbackLocalities.json'), 'utf-8');
  const parsed = JSON.parse(localitiesFile);
  assert.ok(Array.isArray(parsed) && parsed.length === 20);
});

test('NVIDIA defaults avoid retired Meta Llama 3.x models and route text-only classify to chat model', async () => {
  assert.notEqual(NVIDIA_CHAT_MODEL, 'meta/llama-3.1-70b-instruct');
  assert.notEqual(NVIDIA_VISION_MODEL, 'meta/llama-3.2-11b-vision-instruct');

  const prevKey = process.env.NVIDIA_API_KEY;
  const prevFetch = globalThis.fetch;
  const seenBodies = [];

  process.env.NVIDIA_API_KEY = 'nvapi-SYNTHETIC_ROUTING_TEST_KEY';
  globalThis.fetch = async (_url, init) => {
    seenBodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              category: 'Garbage Overflow',
              severity: 3,
              reasoning: 'Overflowing bin noted.',
            }),
          },
        }],
        usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const textResult = await classifyImage({ textNote: 'Overflowing bin', image: null });
    assert.equal(textResult.category, 'Garbage Overflow');
    assert.equal(seenBodies[0].model, NVIDIA_CHAT_MODEL);
    assert.deepEqual(seenBodies[0].chat_template_kwargs, { enable_thinking: false });

    const imgResult = await classifyImage({
      textNote: 'Overflowing bin',
      image: { data: 'AAAA', mimeType: 'image/png' },
    });
    assert.equal(imgResult.category, 'Garbage Overflow');
    assert.equal(seenBodies[1].model, NVIDIA_VISION_MODEL);
    assert.deepEqual(seenBodies[1].chat_template_kwargs, { enable_thinking: false });
  } finally {
    process.env.NVIDIA_API_KEY = prevKey;
    globalThis.fetch = prevFetch;
  }
});

test('runClassification transparently falls back to text-only AI when vision returns 503 on photo+text report', async () => {
  getDb();

  const prevKey = process.env.NVIDIA_API_KEY;
  const prevFetch = globalThis.fetch;
  const prevWarn = console.warn;
  const warnings = [];
  const calledModels = [];

  process.env.NVIDIA_API_KEY = 'nvapi-SYNTHETIC_VISION_503_TEST_KEY';
  console.warn = (...args) => warnings.push(args.join(' '));
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calledModels.push(body.model);
    if (body.model === NVIDIA_VISION_MODEL) {
      return new Response(
        JSON.stringify({ error: { message: 'content safety screening is temporarily unavailable' } }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              category: 'Drainage Blockage',
              severity: 4,
              reasoning: 'Blocked storm drain causing stagnant water.',
            }),
          },
        }],
        usage: { prompt_tokens: 60, completion_tokens: 25, total_tokens: 85 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const result = await runClassification(
      {
        textNote: `Drainage blocked near park ${Date.now()}`,
        image: { data: 'AAAA', mimeType: 'image/png' },
      },
      'CMP-TEST-VIS503',
    );

    assert.equal(result.fallback, false);
    assert.equal(result.imageAnalyzed, false);
    assert.equal(result.category, 'Drainage Blockage');
    assert.equal(result.severity, 4);
    assert.match(result.reasoning, /photo was not analyzed/i);
    assert.match(result.reasoning, /503/);
    assert.ok(calledModels.includes(NVIDIA_VISION_MODEL));
    assert.ok(calledModels.includes(NVIDIA_CHAT_MODEL));
    assert.ok(warnings.some((line) => line.includes('status=503')));
  } finally {
    process.env.NVIDIA_API_KEY = prevKey;
    globalThis.fetch = prevFetch;
    console.warn = prevWarn;
  }
});
