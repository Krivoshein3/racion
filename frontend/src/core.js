export const MEALS = { breakfast: 'Завтрак', lunch: 'Обед', dinner: 'Ужин', snack: 'Перекусы' };
export const ACTIVITY_KINDS = { walk: 'Ходьба', workout: 'Тренировка', other: 'Другая активность' };
export const NUTRIENTS = [
  { key: 'protein', name: 'Белки', letter: 'Б', factor: 4, color: '#73decf' },
  { key: 'fat', name: 'Жиры', letter: 'Ж', factor: 9, color: '#f0a3ce' },
  { key: 'carbs', name: 'Углеводы', letter: 'У', factor: 4, color: '#b59aff' },
];
export const number = value => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value ?? 0);
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export const WALK_PACES = {
  slow: { met: 2.8, speed: 3.5, label: 'Спокойный · около 3,5 км/ч' },
  normal: { met: 3.8, speed: 5, label: 'Обычный · около 5 км/ч' },
  brisk: { met: 4.8, speed: 6, label: 'Быстрый · около 6 км/ч' },
};

export function walkingEstimate({ weight, height, pace = 'normal', minutes, steps }) {
  const config = WALK_PACES[pace];
  const distance = steps != null ? steps * height * .415 / 100000 : config.speed * minutes / 60;
  const duration = steps != null ? distance / config.speed * 60 : minutes;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 1440) return null;
  return { calories: Math.round((config.met - 1) * weight * duration / 60 * 100) / 100,
    estimated_minutes: Math.round(duration * 100) / 100, distance_km: Math.round(distance * 1000) / 1000,
    met: config.met, weight_kg: weight, height_cm: height };
}

export function serverCandidates(saved, location) {
  if (saved) return [saved];
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return [];
  const local = `${location.protocol}//${location.hostname}:8000`;
  return [...new Set(location.port === '5173' ? [local] : [location.origin, local])];
}

export function localDate(value = new Date()) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

export function normalizeServer(value) {
  let input = value.trim();
  if (!input) throw Error('Введите адрес сервера');
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(input)) input = 'http://' + input;
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('Укажите HTTP/HTTPS-адрес без пароля и параметров');
  if (url.pathname !== '/') throw Error('Укажите адрес без пути, например localhost:8000');
  return url.origin;
}

export function calorieRing(consumed, target, burned = 0) {
  const net = Math.round((consumed - burned) * 100) / 100;
  const ratio = target > 0 ? Math.max(0, net) / target : 0;
  return {
    net,
    progress: Math.min(1, ratio) * 100,
    overflow: Math.min(1, Math.max(0, ratio - 1)) * 100,
    percent: Math.round(ratio * 100),
    remaining: Math.max(0, target - net),
    excess: Math.max(0, net - target),
  };
}

function point(angle, radius) {
  const rad = (angle - 90) * Math.PI / 180;
  return [180 + radius * Math.cos(rad), 180 + radius * Math.sin(rad)];
}

export function donutPath(start, end, outer = 154, inner = 130) {
  if (end <= start) return '';
  const safeEnd = Math.min(end, start + 359.9999);
  const a = point(start, outer), b = point(safeEnd, outer);
  const c = point(safeEnd, inner), d = point(start, inner);
  const large = safeEnd - start > 180 ? 1 : 0;
  return `M ${a} A ${outer} ${outer} 0 ${large} 1 ${b} L ${c} A ${inner} ${inner} 0 ${large} 0 ${d} Z`;
}

export function nutrientSegments(totals) {
  const energy = NUTRIENTS.reduce((sum, item) => sum + Math.max(0, totals[item.key] || 0) * item.factor, 0);
  let cursor = 0;
  return NUTRIENTS.map(item => {
    const grams = Math.max(0, totals[item.key] || 0);
    const share = energy ? grams * item.factor / energy : 0;
    const start = cursor, end = cursor + share * 360;
    cursor = end;
    const gap = Math.min(2, (end - start) / 5);
    const angle = (start + end) / 2;
    const [x, y] = point(angle, 142);
    const [dx, dy] = point(angle, 9);
    return { ...item, grams, energy: grams * item.factor, share, percent: share * 100,
      path: share ? donutPath(start + gap, end - gap) : '', x, y, dx: dx - 180, dy: dy - 180 };
  });
}

export function profileBody(form) {
  return {
    name: form.get('name').trim(), sex: form.get('sex'), age: Number(form.get('age')),
    height: Number(form.get('height')), weight: Number(form.get('weight')),
    activity: form.get('activity'), goal: form.get('goal'),
    target_override: form.get('target_override') ? Number(form.get('target_override')) : null,
  };
}

export function entryBody({ day, meal, product, values }) {
  if (product) return { date: day, meal, product_id: product.id, grams: Number(values.get('grams')) };
  return { date: day, meal, name: values.get('name').trim(), ...Object.fromEntries(
    ['calories', 'protein', 'fat', 'carbs'].map(key => [key, Number(values.get(key))])) };
}

export function createApi(base, fetcher = globalThis.fetch, getToken = () => null) {
  return async (path, method = 'GET', body) => {
    const response = await fetcher(base + path, {
      method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const detail = payload.detail;
      const message = Array.isArray(detail) ? detail.map(item => `${item.loc.slice(1).join('.')}: ${item.msg}`).join('; ') : detail;
      const error = Error(message || `Ошибка сервера (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  };
}
