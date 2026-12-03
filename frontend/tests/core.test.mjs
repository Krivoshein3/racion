import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServer, escapeHtml, localDate, entryBody, profileBody, createApi, calorieRing, nutrientSegments, walkingEstimate, serverCandidates } from '../src/core.js';

test('server addresses normalize and reject credentials, paths and unsafe schemes', () => {
  assert.equal(normalizeServer(' localhost:8000/ '), 'http://localhost:8000');
  assert.equal(normalizeServer('https://example.com/'), 'https://example.com');
  assert.equal(normalizeServer('[::1]:8000'), 'http://[::1]:8000');
  for (const value of ['', 'file:///tmp', 'http://user:pass@example.com', 'https://example.com/api', 'http://localhost:8000/?x=1']) assert.throws(() => normalizeServer(value));
});

test('user names and product titles are safe to render', () => {
  assert.equal(escapeHtml('<img src=x onerror="x"> & \'test\''), '&lt;img src=x onerror=&quot;x&quot;&gt; &amp; &#39;test&#39;');
});

test('dates use local calendar components including leap days', () => {
  assert.equal(localDate(new Date(2026, 11, 3, 0, 5)), '2026-12-03');
  assert.equal(localDate(new Date(2024, 1, 29)), '2024-02-29');
});

test('product portion sends id and grams, leaving calculations to server', () => {
  const values = new FormData();
  values.set('grams', '150.5'); values.set('calories', '9999');
  assert.deepEqual(entryBody({ day: '2026-12-03', meal: 'lunch', product: { id: 8 }, values }),
    { date: '2026-12-03', meal: 'lunch', product_id: 8, grams: 150.5 });
});

test('quick entry describes whole portion without scaling', () => {
  const values = new FormData();
  for (const [k, v] of Object.entries({ name: ' Суп ', calories: 180, protein: 6, fat: 9, carbs: 18 })) values.set(k, v);
  assert.deepEqual(entryBody({ day: '2026-12-03', meal: 'lunch', product: null, values }),
    { date: '2026-12-03', meal: 'lunch', name: 'Суп', calories: 180, protein: 6, fat: 9, carbs: 18 });
});

test('profile converts numbers and optional target override', () => {
  const values = new FormData();
  for (const [k, v] of Object.entries({ name: ' Илья ', age: 21, height: 180, weight: 80.5, sex: 'male', activity: 'light', goal: 'maintain', target_override: '' })) values.set(k, v);
  const result = profileBody(values);
  assert.equal(result.weight, 80.5); assert.equal(result.name, 'Илья'); assert.equal(result.target_override, null);
});

test('API targets selected server and serializes JSON', async () => {
  let observed;
  const api = createApi('http://localhost:8000', async (url, options) => { observed = { url, options }; return new Response('{"id":1}', { status: 201 }); });
  assert.deepEqual(await api('/api/entries', 'POST', { grams: 150 }), { id: 1 });
  assert.equal(observed.url, 'http://localhost:8000/api/entries');
  assert.equal(observed.options.body, '{"grams":150}');
});

test('API sends bearer token in Authorization and never in URL', async () => {
  let captured;
  let token = 'session-A';
  const api = createApi('http://localhost:8000', async (url, options) => {
    captured = { url, options }; return new Response('{"id":1}');
  }, () => token);
  await api('/api/profile');
  assert.equal(captured.options.headers.Authorization, 'Bearer session-A');
  assert.ok(!captured.url.includes(token));
  token = null;
  await api('/api/profile');
  assert.equal(captured.options.headers.Authorization, undefined);
});

test('API distinguishes no-content, domain errors and validation errors', async () => {
  assert.equal(await createApi('', async () => new Response(null, { status: 204 }))('/api/activities/1', 'DELETE'), null);
  await assert.rejects(createApi('', async () => new Response('{"detail":"Не найдено"}', { status: 404 }))('/'), error => error.status === 404);
  const invalid = createApi('', async () => new Response(JSON.stringify({ detail: [{ loc: ['body', 'calories'], msg: 'Must be positive' }] }), { status: 422 }));
  await assert.rejects(invalid('/'), /calories: Must be positive/);
});

test('API propagates connection failures', async () => {
  await assert.rejects(createApi('', async () => { throw TypeError('Failed to fetch'); })('/health'), TypeError);
});

test('an empty day never draws a false progress dot or red overflow', () => {
  assert.deepEqual(calorieRing(0, 2000), { net: 0, progress: 0, overflow: 0, percent: 0, remaining: 2000, excess: 0 });
});

test('below and exactly at target have no red sector', () => {
  assert.equal(calorieRing(1500, 2000).progress, 75);
  assert.equal(calorieRing(2000, 2000).progress, 100);
  assert.equal(calorieRing(2000, 2000).overflow, 0);
});

test('only excess calories form the red arc', () => {
  const result = calorieRing(2500, 2000);
  assert.equal(result.progress, 100);
  assert.equal(result.overflow, 25);
  assert.equal(result.excess, 500);
  assert.equal(result.percent, 125);
});

test('activity is subtracted from food once and the ring keeps the base target', () => {
  const ring = calorieRing(2500, 2000, 600);
  assert.equal(ring.net, 1900);
  assert.equal(ring.progress, 95);
  assert.equal(ring.percent, 95);
  assert.equal(ring.remaining, 100);
  assert.equal(ring.overflow, 0);
  assert.equal(calorieRing(2500, 2000, 500).remaining, 0);
});

test('changing or deleting activity updates net calories and overflow', () => {
  assert.equal(calorieRing(2600, 2200, 500).net, 2100);
  assert.equal(calorieRing(2600, 2200, 300).excess, 100);
  assert.equal(calorieRing(2600, 2200, 0).excess, 400);
  assert.ok(Math.abs(calorieRing(2600, 2200, 300).overflow - 100 / 22) < 1e-10);
});

test('activity above intake preserves negative balance without a negative SVG arc', () => {
  const ring = calorieRing(200, 2000, 500);
  assert.equal(ring.net, -300);
  assert.equal(ring.progress, 0);
  assert.equal(ring.percent, 0);
  assert.equal(ring.overflow, 0);
  assert.equal(ring.remaining, 2300);
});

test('more than two daily targets saturates red but preserves true excess', () => {
  const ring = calorieRing(6000, 2000);
  assert.equal(ring.overflow, 100);
  assert.equal(ring.percent, 300);
  assert.equal(ring.excess, 4000);
  assert.equal(calorieRing(10, 0).progress, 0);
});

test('macro sectors show energy share, not misleading gram share', () => {
  const items = nutrientSegments({ protein: 25, fat: 10, carbs: 25 });
  assert.ok(Math.abs(items[0].share - 100 / 290) < 1e-10);
  assert.ok(Math.abs(items[1].share - 90 / 290) < 1e-10);
  assert.ok(Math.abs(items.reduce((sum, item) => sum + item.share, 0) - 1) < 1e-10);
  assert.equal(items[1].grams, 10);
});

test('zero nutrients and single-nutrient entries yield valid SVG sectors', () => {
  const empty = nutrientSegments({ protein: 0, fat: 0, carbs: 0 });
  assert.ok(empty.every(item => !item.path && item.share === 0));
  const single = nutrientSegments({ protein: 0, fat: 0, carbs: 100 });
  assert.equal(single[2].percent, 100);
  assert.ok(single[2].path.includes('A 154 154'));
  assert.ok(!single[2].path.includes('NaN'));
});

test('walking by duration estimates active calories above rest', () => {
  const result = walkingEstimate({ weight: 80, height: 180, pace: 'normal', minutes: 60 });
  assert.equal(result.calories, 224);
  assert.equal(result.distance_km, 5);
  assert.equal(result.estimated_minutes, 60);
});

test('step estimate uses height and selected pace, without double counting time', () => {
  const result = walkingEstimate({ weight: 80, height: 180, pace: 'normal', steps: 6000 });
  assert.equal(result.distance_km, 4.482);
  assert.equal(result.estimated_minutes, 53.78);
  assert.equal(result.calories, 200.79);
  assert.equal(walkingEstimate({ weight: 80, height: 180, minutes: 0 }), null);
});

test('automatic connection prefers saved address and supports one-process local launch', () => {
  const loc = { hostname: 'localhost', protocol: 'http:', origin: 'http://localhost:8000', port: '8000' };
  assert.deepEqual(serverCandidates(null, loc), ['http://localhost:8000']);
  assert.deepEqual(serverCandidates('http://127.0.0.1:9000', loc), ['http://127.0.0.1:9000']);
  assert.deepEqual(serverCandidates(null, { ...loc, origin: 'http://localhost:5173', port: '5173' }), ['http://localhost:8000']);
  assert.deepEqual(serverCandidates(null, { hostname: 'example.github.io' }), []);
});
