/* Only included in the standalone design preview; the actual app uses FastAPI. */
const DEMO_KEY = 'nutrition.designPreview.v1';
const demoDate = localDate();
let demoData;
try { demoData = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch { /* Optional storage. */ }
if (!demoData) {
  demoData = {
    profile: { name: 'Александр', sex: 'male', age: 30, height: 180, weight: 80, activity: 'light', goal: 'maintain', target_override: 2200, resting: 1780, maintenance: 2448, target: 2200 },
    entries: [
      { id: 1, date: demoDate, meal: 'breakfast', product_id: null, name: 'Овсяная каша с бананом', grams: null, calories: 420, protein: 15, fat: 12, carbs: 63 },
      { id: 2, date: demoDate, meal: 'lunch', product_id: null, name: 'Куриная грудка с рисом', grams: null, calories: 610, protein: 48, fat: 14, carbs: 73 },
      { id: 3, date: demoDate, meal: 'snack', product_id: null, name: 'Йогурт с ягодами', grams: null, calories: 185, protein: 12, fat: 5, carbs: 23 },
      { id: 4, date: demoDate, meal: 'dinner', product_id: null, name: 'Салат с тунцом', grams: null, calories: 365, protein: 30, fat: 17, carbs: 23 },
    ],
    activities: [{ id: 5, date: demoDate, kind: 'walk', name: 'Вечерняя прогулка', minutes: 45, calories: 240 }],
    products: [
      { id: 1, name: 'Яблоко свежее', calories: 52, protein: .3, fat: .2, carbs: 13.8 },
      { id: 2, name: 'Банан свежий', calories: 89, protein: 1.1, fat: .3, carbs: 22.8 },
      { id: 3, name: 'Рис белый варёный', calories: 130, protein: 2.7, fat: .3, carbs: 28.2 },
      { id: 4, name: 'Куриная грудка запечённая', calories: 165, protein: 31, fat: 3.6, carbs: 0 },
      { id: 5, name: 'Творог 5%', calories: 121, protein: 17, fat: 5, carbs: 1.8 },
    ].map(p => ({ ...p, source: 'Учебный пример · просмотр дизайна', source_id: 'demo-' + p.id })),
    days: { [demoDate]: { maintenance: 2448, target: 2200, complete: false } }, nextId: 6,
  };
}

// Extend existing previews without deleting their diary or user-created products.
function demoTargets(body) {
  const resting = Math.round(10 * body.weight + 6.25 * body.height - 5 * body.age + (body.sex === 'male' ? 5 : -161));
  const maintenance = Math.round(resting * ({ sedentary: 1.2, light: 1.375, moderate: 1.55, high: 1.725 })[body.activity]);
  const target = body.target_override || Math.max(body.sex === 'male' ? 1500 : 1200, Math.round(maintenance * ({ lose: .85, maintain: 1, gain: 1.1 })[body.goal]));
  return {resting, maintenance, target};
}
function repairDemoTargets() {
  const profile = demoData.profile;
  const estimates = demoTargets(profile);
  for (const key of ['target','maintenance','resting']) {
    if (!Number.isFinite(profile[key]) || profile[key] <= 0) profile[key] = estimates[key];
  }
  for (const day of Object.values(demoData.days)) {
    if (!Number.isFinite(day.target) || day.target <= 0) day.target = profile.target;
  }
}
repairDemoTargets();
if (typeof PREVIEW_CATALOG !== 'undefined') {
  const imported = new Map(PREVIEW_CATALOG.map(p => [p.source_id, p]));
  demoData.products = demoData.products.filter(p => !imported.has(p.source_id));
  demoData.products.push(...PREVIEW_CATALOG);
}

function demoActivity(body, original = null) {
  const mode = body.calculation || 'manual';
  const value = { ...body, calculation: mode, steps: body.steps ?? null,
    pace: mode === 'manual' ? null : body.pace, weight_kg: null, height_cm: null,
    estimated_minutes: null, distance_km: null, met: null };
  if (mode !== 'manual') {
    const result = walkingEstimate({ weight: original?.weight_kg || demoData.profile.weight,
      height: original?.height_cm || demoData.profile.height, pace: body.pace,
      minutes: mode === 'duration' ? body.minutes : null, steps: mode === 'steps' ? body.steps : null });
    if (!result) throw Error('Укажи корректные минуты или шаги');
    Object.assign(value, result);
  }
  return value;
}

function saveDemo() {
  // The embedded catalogue is restored from HTML; don't exhaust browser storage with it.
  const saved = { ...demoData, products: demoData.products.filter(p => !p.source_id?.startsWith('usda-')) };
  try { localStorage.setItem(DEMO_KEY, JSON.stringify(saved)); } catch { /* Session-only mode. */ }
}
function ensureDemoDay(day) {
  if (!demoData.days[day]) demoData.days[day] = { target: demoData.profile.target, maintenance: demoData.profile.maintenance, complete: false };
}
function demoDay(date) {
  const entries = demoData.entries.filter(e => e.date === date);
  const activities = demoData.activities.filter(e => e.date === date);
  const totals = Object.fromEntries(['calories', 'protein', 'fat', 'carbs'].map(k => [k, entries.reduce((sum, e) => sum + e[k], 0)]));
  const snapshot = demoData.days[date] || { target: demoData.profile.target, maintenance: demoData.profile.maintenance, complete: false };
  const activity_calories = activities.reduce((sum, e) => sum + e.calories, 0);
  return { ...snapshot, date, entries, activities, totals, activity_calories, adjusted_target: snapshot.target + activity_calories,
    adjusted_maintenance: snapshot.maintenance + activity_calories, net_calories: totals.calories - activity_calories,
    balance: snapshot.maintenance + activity_calories - totals.calories };
}

async function demoFetch(input, options = {}) {
  const url = new URL(input), path = url.pathname, method = options.method || 'GET';
  const body = options.body ? JSON.parse(options.body) : null;
  let value, status = 200;
  try {
    if (path === '/health') value = { status: 'ok', products: demoData.products.length, version: '2.3.1' };
    else if (path === '/api/auth/me') value = { id: 1, username: 'demo' };
    else if (path === '/api/profile') {
      if (method === 'PUT') {
        const {resting, maintenance, target} = demoTargets(body);
        demoData.profile = { ...body, resting, maintenance, target };
      }
      value = demoData.profile;
    } else if (path === '/api/products') {
      if (method === 'POST') {
        value = { ...body, id: demoData.nextId++, source: 'Пользователь', source_id: null };
        demoData.products.push(value); status = 201;
      } else {
        const q = (url.searchParams.get('q') || '').toLocaleLowerCase('ru').replaceAll('ё', 'е');
        const items = demoData.products.filter(p => (p.name + ' ' + (p.aliases || '')).toLocaleLowerCase('ru').replaceAll('ё', 'е').includes(q)).sort((a, b) => {
          const rank = p => p.source === 'Пользователь' ? 0 : p.source.endsWith('русское название') ? 1 : 2;
          return rank(a) - rank(b) || a.name.length - b.name.length || a.id - b.id;
        });
        const offset = Number(url.searchParams.get('offset')) || 0;
        value = { total: items.length, items: items.slice(offset, offset + 30) };
      }
    } else if (path.startsWith('/api/days/')) {
      const day = path.split('/')[3];
      if (method === 'PUT') { ensureDemoDay(day); demoData.days[day].complete = body.complete; }
      value = demoDay(day);
    } else if (path === '/api/entries' && method === 'POST') {
      if (body.product_id) {
        const product = demoData.products.find(p => p.id === body.product_id);
        if (!product) throw Error('Продукт не найден');
        value = { ...body, id: demoData.nextId++, name: product.name, ...Object.fromEntries(['calories', 'protein', 'fat', 'carbs'].map(k => [k, product[k] * body.grams / 100])) };
      } else value = { ...body, product_id: null, grams: null, id: demoData.nextId++ };
      ensureDemoDay(body.date); demoData.days[body.date].complete = false;
      demoData.entries.push(value); status = 201;
    } else if (path === '/api/activities' && method === 'POST') {
      value = { ...demoActivity(body), id: demoData.nextId++ };
      ensureDemoDay(body.date); demoData.days[body.date].complete = false;
      demoData.activities.push(value); status = 201;
    } else if (/^\/api\/(entries|activities)\/\d+$/.test(path)) {
      const [, , collection, rawId] = path.split('/'), id = Number(rawId);
      const list = demoData[collection], item = list.find(e => e.id === id);
      if (!item) throw Error('Запись не найдена');
      if (method === 'DELETE') { demoData[collection] = list.filter(e => e.id !== id); status = 204; }
      else {
        if (collection === 'entries' && item.product_id) {
          for (const k of ['calories', 'protein', 'fat', 'carbs']) item[k] *= body.grams / item.grams;
        }
        Object.assign(item, collection === 'activities' ? demoActivity(body, item) : body); value = item;
      }
      demoData.days[item.date].complete = false;
    } else if (path === '/api/statistics') {
      const month = url.searchParams.get('month');
      const days = Object.keys(demoData.days).filter(d => d.startsWith(month)).sort().map(demoDay);
      const complete = days.filter(d => d.complete), count = complete.length;
      const balance = count ? complete.reduce((sum, d) => sum + d.balance, 0) : null;
      value = { month, calendar_days: new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(), complete_days: count, days,
        average: Object.fromEntries(['calories', 'protein', 'fat', 'carbs'].map(k => [k, count ? complete.reduce((sum, d) => sum + d.totals[k], 0) / count : null])),
        activity_calories: count ? complete.reduce((sum, d) => sum + d.activity_calories, 0) : null,
        balance, fat_equivalent_kg: count ? balance / 7700 : null };
    } else throw Error('Неизвестный запрос демонстрации');
    if (method !== 'GET') saveDemo();
    return new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  } catch (error) { return new Response(JSON.stringify({ detail: error.message }), { status: 422 }); }
}
