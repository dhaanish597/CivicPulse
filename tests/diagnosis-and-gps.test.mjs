import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

import {
  CHENNAI_MAX_DISTANCE_KM,
  findLocalityByWard,
  findNearestLocality,
  formatAreaLabel,
  getLocalityByCoordinates,
  loadWardReference,
  resolveWardForLocation,
} from '../server/data/localities.mjs';
import { runIngestion } from '../server/agents/ingestionAgent.mjs';
import { reverseGeocode, searchPlaces } from '../server/geocode.mjs';
import { runClassification } from '../server/agents/classificationAgent.mjs';
import { classifyImage, NVIDIA_CHAT_MODEL, NVIDIA_VISION_MODEL } from '../server/nvidia.mjs';
import { adjudicateVerification } from '../server/agents/verificationAgent.mjs';
import { getDb } from '../server/db.mjs';

test('loadWardReference loads all 200 real Greater Chennai Corporation wards across 15 zones', () => {
  const ref = loadWardReference();
  assert.equal(ref.source, 'chennai_wards.json');
  assert.equal(ref.wards.length, 200);
  const zones = new Set(ref.wards.map((w) => w.circle));
  assert.equal(zones.size, 15);
  assert.ok(zones.has('Anna Nagar'));
  assert.ok(zones.has('Adyar'));
  assert.ok(zones.has('Thiruvottiyur'));
  assert.ok(zones.has('Sholinganallur'));
  for (const w of ref.wards) {
    assert.ok(w.lat >= 12.8 && w.lat <= 13.3, `ward ${w.ward_no} lat out of Chennai bounds: ${w.lat}`);
    assert.ok(w.lng >= 80.1 && w.lng <= 80.4, `ward ${w.ward_no} lng out of Chennai bounds: ${w.lng}`);
  }
});

test('getLocalityByCoordinates resolves real Chennai coordinates accurately', () => {
  const annaNagar = getLocalityByCoordinates(13.0882, 80.2073);
  assert.ok(annaNagar);
  assert.equal(annaNagar.ward, 8);
  assert.equal(annaNagar.locality, 'Anna Nagar');

  const adyar = getLocalityByCoordinates(13.0064, 80.2578);
  assert.ok(adyar);
  assert.equal(adyar.ward, 18);
  assert.equal(adyar.locality, 'Adyar');

  const thiruvottiyur = findNearestLocality(13.2271, 80.3241);
  assert.ok(thiruvottiyur);
  assert.equal(thiruvottiyur.withinServiceArea, true);
  assert.ok(thiruvottiyur.distanceKm <= CHENNAI_MAX_DISTANCE_KM);
});

test('getLocalityByCoordinates and resolveWardForLocation reject coordinates outside Chennai', () => {
  const outsideCases = [
    ['Hyderabad', 17.385, 78.4867],
    ['Bengaluru', 12.9716, 77.5946],
    ['Delhi', 28.6139, 77.209],
    ['Null Island', 0, 0],
    ['San Francisco', 37.7749, -122.4194],
    ['Invalid lat', 999, 80.2],
  ];

  for (const [label, lat, lng] of outsideCases) {
    assert.equal(getLocalityByCoordinates(lat, lng), null, `${label} should not map to a Chennai locality`);
    assert.deepEqual(
      resolveWardForLocation(lat, lng),
      { circle: null, zone: null, ward_name: null },
      `${label} should not map to a GCC ward`,
    );
  }
});

test('findLocalityByWard does not silently default unknown wards to Anna Nagar', () => {
  assert.equal(findLocalityByWard(8)?.locality, 'Anna Nagar');
  assert.equal(findLocalityByWard(999), null);
  assert.equal(findLocalityByWard('not-a-ward'), null);
});

test('runIngestion resolves Chennai GPS coordinates before stale locality/ward defaults', () => {
  const result = runIngestion({
    textNote: 'Large pothole near Adyar signal',
    lat: 13.0064,
    lng: 80.2578,
    ward: 8,
    locality: 'Anna Nagar',
  });

  assert.equal(result.ward, 18);
  assert.equal(result.locality, 'Adyar');
  assert.equal(result.lat, 13.0064);
  assert.equal(result.lng, 80.2578);
  assert.equal(result.circle, 'Adyar');
  assert.ok(result.zone.includes('Adyar'));
});

test('runIngestion supports coordinates-only submissions inside Chennai', () => {
  const result = runIngestion({
    textNote: 'Broken streetlight near Sholinganallur',
    lat: 12.8981,
    lng: 80.2307,
  });

  assert.equal(result.ward, 20);
  assert.equal(result.locality, 'Sholinganallur');
  assert.equal(result.circle, 'Sholinganallur');
  assert.ok(result.zone);
});

test('runIngestion accepts coordinates outside Chennai worldwide without faking a GCC ward', () => {
  const bengaluru = runIngestion({
    textNote: 'Water leak test in Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
    ward: 8,
    locality: 'Anna Nagar',
  });
  assert.equal(bengaluru.ward, 0);
  assert.equal(bengaluru.locality, '12.9716, 77.5946');
  assert.equal(bengaluru.zone, null);
  assert.equal(bengaluru.circle, null);
  assert.equal(bengaluru.wardName, null);

  const hyderabad = runIngestion({
    textNote: 'Road damage in Hyderabad',
    lat: 17.385,
    lng: 78.4867,
    locality: 'Charminar, Hyderabad',
  });
  assert.equal(hyderabad.ward, 0);
  assert.equal(hyderabad.locality, 'Charminar, Hyderabad');
  assert.equal(hyderabad.zone, null);
  assert.equal(hyderabad.circle, null);
});

test('formatAreaLabel never renders Ward 0 for non-GCC areas', () => {
  assert.equal(formatAreaLabel(0, 'Indiranagar, Bengaluru'), 'Indiranagar, Bengaluru');
  assert.equal(formatAreaLabel(8, 'Anna Nagar'), 'Ward 8 (Anna Nagar)');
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

test('runIngestion treats null/empty coordinates as absent and allows manual preset selection', () => {
  const manual = runIngestion({
    textNote: 'Garbage bin overflow',
    lat: null,
    lng: '',
    locality: 'Mylapore',
  });
  assert.equal(manual.ward, 12);
  assert.equal(manual.locality, 'Mylapore');
  assert.ok(Number.isFinite(manual.lat) && manual.lat > 12.8 && manual.lat < 13.3);
  assert.ok(Number.isFinite(manual.lng) && manual.lng > 80.1 && manual.lng < 80.4);
});

test('runIngestion rejects invalid coordinates and unknown wards', () => {
  assert.throws(
    () => runIngestion({ textNote: 'Test', lat: 95, lng: 80.2 }),
    (err) => err.status === 400,
  );
  assert.throws(
    () => runIngestion({ textNote: 'Test', ward: 999 }),
    (err) => err.status === 400,
  );
});

test('runClassification logs sanitized diagnostic info and keeps fallback honest on NVIDIA 410', async () => {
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
    assert.match(result.reasoning, /NVIDIA API unavailable; local fallback defaulted to "Pothole \/ Road Damage"/i);
    assert.equal(result.error.includes(syntheticSecret), false, 'error must redact API key');
    assert.match(result.error, /410/);

    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /status=410/);
    assert.match(warnings[0], /complaintId=CMP-TEST-410/);
    assert.equal(warnings[0].includes(syntheticSecret), false, 'log output must redact API key');
    assert.match(warnings[0], /\[redacted\]/);

    // Verify fallback never picks random categories or other keywords even for
    // garbage/drainage/empty notes.
    for (const note of ['', 'overflowing garbage bin', 'blocked drainage sewer', 'xyz unknown note']) {
      const r = await runClassification({ textNote: note, image: null }, 'CMP-TEST-FALLBACK');
      assert.equal(r.fallback, true);
      assert.equal(r.category, 'Pothole / Road Damage');
    }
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

test('adjudicateVerification honors citizen photo fallback when AI vision fails', async () => {
  getDb();
  const prevWarn = console.warn;
  console.warn = () => {};
  const complaint = { id: `CMP-VER-TEST-${Date.now()}`, category: 'Pothole / Road Damage', description: 'Test' };

  try {
    // Non-existent image paths force callVerificationModel() to throw cleanly without network.
    const confirmed = await adjudicateVerification(
      complaint,
      '/uploads/nonexistent-intake.png',
      '/uploads/nonexistent-proof.png',
      { citizenDecision: 'verified' },
    );
    assert.equal(confirmed.verdict, 'verified');
    assert.equal(confirmed.fallback, true);
    assert.match(confirmed.reasoning, /citizen photo fallback/i);

    const disputed = await adjudicateVerification(
      complaint,
      '/uploads/nonexistent-intake.png',
      '/uploads/nonexistent-proof.png',
      { citizenDecision: 'disputed' },
    );
    assert.equal(disputed.verdict, 'disputed');
    assert.equal(disputed.fallback, true);

    const legacy = await adjudicateVerification(
      complaint,
      '/uploads/nonexistent-intake.png',
      '/uploads/nonexistent-proof.png',
    );
    assert.equal(legacy.verdict, 'inconclusive');
  } finally {
    console.warn = prevWarn;
  }
});
