import { MEALS, ACTIVITY_KINDS, NUTRIENTS, number, escapeHtml as esc, localDate, normalizeServer, profileBody, entryBody, createApi, calorieRing, nutrientSegments, walkingEstimate, serverCandidates } from './core.js'; import { enhance } from './plus.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = { api: null, user: null, server: null, setToken: null, profile: null, day: null, tab: 'diary', selected: null, mode: 'search', editing: null, editingActivity: null, ringMode: 'calories', nutrient: null, dayRequest: 0, searchRequest: 0, statsRequest: 0 };
let authMode = 'login';
let connectionRequest = 0;
let noticeTimer, searchTimer, searchItems = [], valueAnimation, displayedNumber = 0;
let lastServer = null;
$('#day').value = localDate();
$('#month').value = localDate().slice(0, 7);

function notify(message, error = false) {
  clearTimeout(noticeTimer);
  $('#notice').textContent = message;
  $('#notice').classList.toggle('error', error);
  $('#notice').hidden = false;
  noticeTimer = setTimeout(() => { $('#notice').hidden = true; }, error ? 9000 : 4000);
}

async function busy(button, action, errorTarget) {
  button.disabled = true;
  if (errorTarget) errorTarget.textContent = '';
  try { await action(); }
  catch (error) {
    if (error.status === 401 && state.user) {
      clearStoredAuth(state.server);
      clearUserState();
      showAuth();
    }
    const message = error instanceof TypeError || error.name === 'TimeoutError'
      ? 'Нет связи с сервером. Проверь адрес и убедись, что сервер запущен.' : error.message;
    if (errorTarget) errorTarget.textContent = message;
    else notify(message, true);
  } finally { button.disabled = false; }
}

async function showTab(tab) {
  if (!state.api) { $('#connection-dialog').showModal(); return; }
  if (!state.user) { showAuth(); return; }
  if (!state.profile) tab = 'profile';
  if (tab!=='diary') plus?.configureTap(false);
  state.tab = tab;
  $('#welcome').hidden = true;
  $('#auth').hidden = true;
  $$('.view').forEach(view => { view.hidden = view.id !== tab; });
  $$('[data-tab]').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
  $('#breadcrumb').textContent = 'Личное пространство / ' + ({ diary: 'Мой день', profile: 'Мой профиль', statistics: 'Статистика' })[tab];
  if (tab === 'diary') await loadDay();
  if (tab === 'statistics') await loadStatistics();
}

function authKey(base) { return 'nutrition.auth.' + encodeURIComponent(base); }
function storedToken(base) {
  for (const storageName of ['sessionStorage', 'localStorage']) {
    try {
      const saved = JSON.parse(window[storageName].getItem(authKey(base)));
      if (saved?.token && saved.expires > Date.now() / 1000) return saved.token;
    } catch { /* Optional storage. */ }
  }
  return null;
}
function clearStoredAuth(base) {
  if (!base) return;
  for (const storageName of ['sessionStorage', 'localStorage']) {
    try { window[storageName].removeItem(authKey(base)); } catch { /* Optional storage. */ }
  }
}
function clearUserState() {
  plus?.reset();
  state.user = null; state.profile = null; state.day = null;
  state.selected = null; state.editing = null; state.editingActivity = null;
  state.dayRequest++; state.statsRequest++; state.searchRequest++;
  searchItems = [];
  cancelAnimationFrame(valueAnimation); displayedNumber = 0;
  $('#greeting').textContent = 'Мой день';
  $('#ring-value').textContent = '0'; $('#ring-denominator').textContent = 'из — ккал';
  $('#ring-badge').textContent = '0% от цели';
  $('#consumed-detail').textContent = '0'; $('#burned-detail').textContent = '0';
  $('#remaining-value').textContent = '—';
  $('#nutrient-arcs').innerHTML = ''; $('#nutrient-legend').innerHTML = '';
  $('#selected-product').innerHTML = ''; $('#search-results').innerHTML = '';
  $('#meals').innerHTML = ''; $('#activities').innerHTML = ''; $('#statistics-content').innerHTML = '';
  $('#food-form').reset(); $('#activity-form').reset();
  $('#profile-form').reset(); $('#profile-estimate').textContent = '';
  $('#profile-shortcut').textContent = 'Я';
  $('#account-box').hidden = true;
  $('#account-username').textContent = '';
  state.setToken?.(null);
  for (const id of ['food-dialog', 'activity-dialog']) $('#' + id).close();
}
function setAuthMode(mode) {
  authMode = mode;
  const registering = mode === 'register';
  $('#auth-title').textContent = registering ? 'Создать аккаунт' : 'С возвращением';
  $('#auth-submit').textContent = registering ? 'Зарегистрироваться' : 'Войти';
  $('#auth-confirm-field').hidden = !registering;
  $('#auth-confirm').required = registering;
  $('#auth-confirm').disabled = !registering;
  $('#auth-password').minLength = registering ? 8 : 1;
  $('#auth-password').autocomplete = registering ? 'new-password' : 'current-password';
  $('#auth-error').textContent = '';
  $$('[data-auth-mode]').forEach(button => button.classList.toggle('selected', button.dataset.authMode === mode));
}
function showAuth() {
  $$('.view').forEach(view => { view.hidden = true; });
  $('#welcome').hidden = true;
  $('#auth').hidden = false;
  $('#breadcrumb').textContent = 'Личное пространство / Вход в аккаунт';
}
async function loadPersonalProfile() {
  const expectedUser = state.user.id, expectedApi = state.api;
  let profile = null;
  try { profile = await expectedApi('/api/profile'); }
  catch (error) { if (error.status !== 409) throw error; }
  if (state.user?.id !== expectedUser || state.api !== expectedApi) return;
  state.profile = profile;
  plus?.account();
  $('#account-username').textContent = state.user.username;
  $('#account-box').hidden = false;
  populateProfile();
  await showTab(state.profile ? 'diary' : 'profile');
}
async function submitAuth() {
  const password = $('#auth-password').value;
  if (authMode === 'register' && password !== $('#auth-confirm').value) throw Error('Пароли не совпадают');
  const result = await state.api('/api/auth/' + authMode, 'POST', { username: $('#auth-username').value.trim(), password });
  clearStoredAuth(state.server);
  state.setToken(result.access_token);
  state.user = result.user;
  const storageName = $('#auth-remember').checked ? 'localStorage' : 'sessionStorage';
  try { window[storageName].setItem(authKey(state.server), JSON.stringify({ token: result.access_token, expires: result.expires_at })); }
  catch { notify('Вход выполнен. Браузер запретил запоминание сессии.'); }
  $('#auth-password').value = ''; $('#auth-confirm').value = '';
  await loadPersonalProfile();
}

function populateProfile() {
  const form = $('#profile-form');
  form.reset();
  if (state.profile) {
    for (const [key, value] of Object.entries(state.profile)) {
      if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value ?? '';
    }
    $('#profile-estimate').textContent = `Поддержание: ${number(state.profile.maintenance)} · цель: ${number(state.profile.target)} ккал`;
    $('#profile-shortcut').textContent = state.profile.name?.charAt(0).toUpperCase() || 'Я';
  } else {
    $('#profile-estimate').textContent = '';
    $('#profile-shortcut').textContent = 'Я';
  }
  plus?.showPhoto(state.profile);
}

async function connectServer(value) {
  const base = normalizeServer(value);
  const request = ++connectionRequest;
  let token = storedToken(base);
  const api = createApi(base, undefined, () => token);
  let health;
  try { health = await api('/health'); }
  catch (error) { if (request !== connectionRequest) return; throw error; }
  if (request !== connectionRequest) return;
  if (health.status !== 'ok' || typeof health.products !== 'number') throw Error('По этому адресу нет сервера дневника питания');
  if (!/^2\.\d+\.\d+$/.test(health.version)) throw Error('Обнови и перезапусти сервер: для аккаунтов нужен API версии 2.x');
  clearUserState();
  state.api = api;
  state.server = base;
  state.setToken = value => { token = value; };
  lastServer = base;
  state.profile = null;
  state.day = null;
  state.dayRequest++;
  state.statsRequest++;
  try { localStorage.setItem('nutrition.server', base); }
  catch { notify('Браузер запретил сохранение адреса. Подключение действует до перезагрузки.'); }
  $('#server-input').value = base;
  $('#server-label').textContent = new URL(base).host;
  $('#status-dot').classList.add('connected');
  $('#connection-button').title = `Сервер: ${base}. В справочнике: ${health.products}`;
  $('#connection-dialog').close();
  let user = null;
  try { user = await api('/api/auth/me'); }
  catch (error) {
    if (request !== connectionRequest) return;
    if (error.status !== 401) throw error;
    clearStoredAuth(base); token = null;
  }
  if (request !== connectionRequest) return;
  state.user = user;
  if (state.user) await loadPersonalProfile();
  else { $('#auth-form').reset(); setAuthMode('login'); showAuth(); }
}

function animateValue(value, decimals = 0) {
  cancelAnimationFrame(valueAnimation);
  const start = displayedNumber;
  const beginning = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function frame(now) {
    const progress = reduced ? 1 : Math.min(1, (now - beginning) / 650);
    displayedNumber = start + (value - start) * (1 - (1 - progress) ** 3);
    $('#ring-value').textContent = number(decimals ? Math.round(displayedNumber * 10) / 10 : Math.round(displayedNumber));
    if (progress < 1) valueAnimation = requestAnimationFrame(frame);
  }
  valueAnimation = requestAnimationFrame(frame);
}

function renderNutrientArcs() {
  const segments = nutrientSegments(state.day.totals);
  $('#nutrient-arcs').innerHTML = segments.map(item => item.path ? `<g class="nutrient-segment" role="button" tabindex="0" data-nutrient="${item.key}" aria-label="${item.name}: ${number(item.grams)} г, ${number(item.percent)}% энергии БЖУ" aria-pressed="false" style="--segment-color:${item.color};--segment-glow:${item.color}55;--dx:${item.dx}px;--dy:${item.dy}px"><path d="${item.path}" fill="${item.color}"/>${item.percent > 8 ? `<text x="${item.x}" y="${item.y}">${item.letter}</text>` : ''}</g>` : '').join('');
  $('#nutrient-legend').innerHTML = segments.map(item => `<button data-nutrient="${item.key}" aria-pressed="false" style="--segment-color:${item.color}"><i></i><span>${item.name}</span><strong>${number(item.grams)} г</strong><small>${number(item.percent)}%</small></button>`).join('');
}

function renderRing() {
  if (!state.day) return;
  const day = state.day;
  const ring = calorieRing(day.totals.calories, day.target, day.activity_calories);
  plus?.configureTap(ring.progress===0 && state.ringMode==='calories');
  const nutrientMode = state.ringMode === 'nutrients';
  const stage = $('#ring-stage');
  stage.dataset.mode = state.ringMode;
  stage.classList.toggle('over', !nutrientMode && ring.excess > 0);
  $('#calorie-progress').setAttribute('stroke-dasharray', `${ring.progress} ${100 - ring.progress}`);
  $('#calorie-progress').classList.toggle('empty', ring.progress === 0);
  $('#calorie-overflow').setAttribute('stroke-dasharray', `${ring.overflow} ${100 - ring.overflow}`);
  $('#calorie-arcs').setAttribute('aria-hidden', String(nutrientMode));
  $('#nutrient-arcs').setAttribute('aria-hidden', String(!nutrientMode));
  $('#nutrient-arcs').classList.toggle('has-selection', nutrientMode && Boolean(state.nutrient));
  $$('[data-ring-mode]').forEach(button => {
    const active = button.dataset.ringMode === state.ringMode;
    button.classList.toggle('selected', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $$('#nutrient-arcs [data-nutrient]').forEach(segment => segment.setAttribute('tabindex', nutrientMode ? '0' : '-1'));
  $$('[data-nutrient]').forEach(element => {
    const selected = element.dataset.nutrient === state.nutrient;
    element.classList.toggle('selected', selected);
    element.setAttribute('aria-pressed', String(selected));
  });
  $('#energy-details').hidden = nutrientMode;
  $('#nutrient-details').hidden = !nutrientMode;
  $('#balance-title').textContent = nutrientMode ? 'Баланс нутриентов' : 'Твой баланс';
  $('#ring-caption').classList.toggle('over', !nutrientMode && ring.excess > 0);
  if (!nutrientMode) {
    $('#ring-eyebrow').textContent = 'Баланс калорий';
    animateValue(ring.net);
    $('#ring-denominator').textContent = `из ${number(day.target)} ккал`;
    $('#ring-badge').textContent = `${ring.percent}% от цели`;
    $('#ring-caption span').textContent = ring.excess ? `Превышение на ${number(ring.excess)} ккал · красная дуга` : 'Съедено минус потрачено на активность';
    $('#nutrition-ring').setAttribute('aria-label', `Баланс калорий: ${number(ring.net)} из ${number(day.target)}; съедено ${number(day.totals.calories)}, потрачено ${number(day.activity_calories)}; ${ring.percent}%${ring.excess ? ', превышение ' + number(ring.excess) + ' ккал' : ''}`);
  } else {
    const segments = nutrientSegments(day.totals);
    const selected = segments.find(item => item.key === state.nutrient);
    const energy = segments.reduce((sum, item) => sum + item.energy, 0);
    $('#ring-eyebrow').textContent = selected ? selected.name : 'Энергия из БЖУ';
    animateValue(selected ? selected.grams : energy, selected ? 1 : 0);
    $('#ring-denominator').textContent = selected ? 'граммов за день' : 'ккал · белки, жиры, углеводы';
    $('#ring-badge').textContent = selected ? `${number(selected.percent)}% энергии БЖУ` : 'Б · Ж · У';
    $('#ring-caption span').textContent = energy ? 'Нажми на сегмент — узнай больше' : 'Добавь еду, чтобы увидеть распределение БЖУ';
    $('#nutrient-info').innerHTML = selected ? `<span>${selected.name.toUpperCase()} ЗА ДЕНЬ</span><p>${number(selected.grams)} г × ${selected.factor} ккал/г = ${number(selected.energy)} ккал.<br>${number(selected.percent)}% от энергии всех БЖУ.</p>` : '<span>ДОЛИ ПО ЭНЕРГИИ</span><p>Белки и углеводы: 4 ккал/г.<br>Жиры: 9 ккал/г. Доли считаются по энергии БЖУ.</p>';
    $('#nutrition-ring').setAttribute('aria-label', 'Нутриенты: доли по энергии, сегменты доступны для выбора');
  }
  $('.balance-remaining').classList.toggle('is-over', ring.excess > 0);
  $('#remaining-label').textContent = ring.excess ? 'Выше дневной цели' : 'Осталось до цели';
  $('#remaining-value').innerHTML = `${number(ring.excess || ring.remaining)} <small>ккал</small>`;
  $('#target-description').textContent = `${number(day.totals.calories)} − ${number(day.activity_calories)} = ${number(ring.net)} ккал · цель ${number(day.target)}`;
  $('#consumed-detail').textContent = number(day.totals.calories);
  $('#burned-detail').textContent = number(day.activity_calories);
  $('#maintenance-note').textContent = `Норма поддержания ${number(day.maintenance)}${day.activity_calories ? ` + активность ${number(day.activity_calories)}` : ''} ккал`;
}

function setRingMode(mode) {
  state.ringMode = mode;
  state.nutrient = null;
  try { localStorage.setItem('nutrition.ringMode', mode); } catch { /* Optional display preference. */ }
  $('#ring-stage').classList.remove('mode-enter');
  renderRing();
  requestAnimationFrame(() => { if (mode === 'nutrients') $('#ring-stage').classList.add('mode-enter'); });
}

function renderActivities(day) {
  $('#activity-summary').textContent = day.activities.length ? `${number(day.activity_calories)} ккал дополнительно потрачено за день` : 'Добавь прогулку или тренировку';
  $('#activities').innerHTML = day.activities.map(activity => `<div class="activity-chip"><span class="activity-chip-icon">${activity.kind === 'walk' ? '↗' : '↯'}</span><div><div class="activity-chip-name">${esc(activity.name)}</div><div class="activity-chip-meta">${ACTIVITY_KINDS[activity.kind]}${activity.steps ? ' · ' + number(activity.steps) + ' шагов' : ''}${activity.estimated_minutes || activity.minutes ? ' · ' + number(activity.estimated_minutes || activity.minutes) + ' мин' : ''}${activity.calculation && activity.calculation !== 'manual' ? ' · оценка' : ''}</div></div><strong>−${number(activity.calories)} <small>ккал</small></strong><button data-edit-activity="${activity.id}" aria-label="Изменить активность ${esc(activity.name)}">✎</button><button data-delete-activity="${activity.id}" aria-label="Удалить активность ${esc(activity.name)}">×</button></div>`).join('');
}

function renderDay(day) {
  $('#greeting').innerHTML = `${esc(state.profile.name ? `${state.profile.name}, твой день` : 'Мой день')}<span class="heading-dot">.</span>`;
  $('#entry-count').textContent = day.entries.length;
  const icons = { breakfast: '☼', lunch: '◒', dinner: '☾', snack: '❋' };
  $('#meals').innerHTML = Object.entries(MEALS).map(([key, label]) => {
    const entries = day.entries.filter(entry => entry.meal === key);
    return `<article class="meal-card"><div class="meal-heading"><div class="meal-title"><span class="meal-icon">${icons[key]}</span><div><h3>${label}</h3><small>${entries.length ? 'Записей: ' + entries.length : 'Пока без записей'}</small></div></div><div class="meal-kcal">${number(entries.reduce((sum, e) => sum + e.calories, 0))} <small>ккал</small></div></div>
      ${entries.length ? entries.map(entry => `<div class="entry"><div><div class="entry-name">${esc(entry.name)}</div><div class="entry-meta">${entry.grams ? number(entry.grams) + ' г · ' : ''}Б ${number(entry.protein)} · Ж ${number(entry.fat)} · У ${number(entry.carbs)}</div></div><div class="entry-actions"><strong>${number(entry.calories)}</strong><button data-edit="${entry.id}" aria-label="Изменить ${esc(entry.name)}">✎</button><button data-delete="${entry.id}" aria-label="Удалить ${esc(entry.name)}">×</button></div></div>`).join('') : '<p class="meal-empty">Здесь появится твой приём пищи</p>'}
      <button class="add-meal" data-meal="${key}" aria-label="Добавить еду: ${label}">＋ Добавить еду</button></article>`;
  }).join('');
  $('#day-status').textContent = day.complete ? 'День заполнен и учтён в статистике' : 'Дневник ещё заполняется';
  $('#day-status-hint').textContent = day.complete ? 'Изменение еды или активности снова откроет день.' : 'Подтверди, когда запишешь все приёмы пищи и активность.';
  $('#complete-day').textContent = day.complete ? 'Продолжить заполнение' : 'День заполнен ✓';
  renderNutrientArcs();
  renderRing();
  renderActivities(day);
}

async function loadDay() {
  const request = ++state.dayRequest;
  plus?.configureTap(false);
  plus?.clearNote();
  state.day = null;
  $('#meals').innerHTML = '<p class="muted">Загружаем дневник…</p>';
  for (const id of ['add-entry', 'add-activity', 'complete-day']) $('#' + id).disabled = true;
  try {
    const day = await state.api(`/api/days/${$('#day').value}`);
    if (request !== state.dayRequest) return;
    state.day = day;
    renderDay(day);
    plus?.week(day);
  } catch (error) {
    if (request === state.dayRequest) $('#meals').innerHTML = '<p class="error-text">Не удалось загрузить день. Проверь подключение.</p>';
    throw error;
  } finally {
    if (request === state.dayRequest) for (const id of ['add-entry', 'add-activity', 'complete-day']) $('#' + id).disabled = !state.day;
  }
}

function setFoodMode(mode) {
  plus?.portion(null);
  state.mode = mode;
  state.selected = null;
  state.searchRequest++;
  searchItems = [];
  clearTimeout(searchTimer);
  $('#search-results').innerHTML = '';
  $('#product-search').value = '';
  $('#selected-product').hidden = true;
  $('#portion-preview').textContent = '';
  $('#search-fields').hidden = mode !== 'search';
  $('#manual-fields').hidden = mode === 'search';
  $$('#manual-fields input').forEach(input => { input.required = mode !== 'search'; input.disabled = mode === 'search'; });
  $('#portion-grams').required = mode === 'search';
  $('#portion-grams').disabled = mode !== 'search';
  $('#manual-hint').textContent = mode === 'custom' ? 'Укажи КБЖУ на 100 г. Продукт сохранится в справочнике; затем выбери массу порции.' : 'Укажи КБЖУ всей съеденной порции.';
  for (const key of ['protein', 'fat', 'carbs']) $('#food-form').elements.namedItem(key).max = mode === 'custom' ? 100 : 2000;
  $('#food-form').elements.namedItem('calories').max = mode === 'custom' ? 1000 : 20000;
  $$('[data-mode]').forEach(button => button.classList.toggle('selected', button.dataset.mode === mode));
  $('#food-submit').textContent = mode === 'custom' ? 'Сохранить продукт' : 'Добавить в дневник';
  if (mode === 'search' && !state.editing) searchProducts().catch(error => { $('#food-error').textContent = error.message; });
}

function openFood(meal = 'breakfast', entry = null) {
  if (!state.day) return;
  $('#food-form').reset();
  $('#food-error').textContent = '';
  state.editing = entry;
  plus?.food(entry);
  $('#food-modes').hidden = Boolean(entry);
  $('#food-date').textContent = new Date(state.day.date + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }).toUpperCase();
  $('#food-title').textContent = entry ? 'Изменить запись' : 'Добавить еду';
  $('#food-meal').value = entry?.meal || meal;
  setFoodMode(entry && !entry.product_id ? 'quick' : 'search');
  $('#product-search').disabled = Boolean(entry);
  if (entry?.product_id) {
    state.selected = { id: entry.product_id, name: entry.name, source: 'Сохранённые значения', ...Object.fromEntries(['calories', 'protein', 'fat', 'carbs'].map(k => [k, entry[k] * 100 / entry.grams])) };
    $('#portion-grams').value = entry.grams;
    renderSelected();
  } else if (entry) {
    for (const key of ['name', 'calories', 'protein', 'fat', 'carbs']) $('#food-form').elements.namedItem(key).value = entry[key];
  }
  if (entry) $('#food-submit').textContent = 'Сохранить изменения';
  $('#food-dialog').showModal();
}

function renderSelected() {
  const product = state.selected;
  $('#selected-product').hidden = !product;
  plus?.selected(product);
  if (!product) return;
  $('#selected-product').innerHTML = `${esc(product.name)}<small>${number(product.calories)} ккал · Б ${number(product.protein)} · Ж ${number(product.fat)} · У ${number(product.carbs)} на 100 г</small><small>${esc(product.source)}</small>`;
  const grams = Number($('#portion-grams').value) || 0;
  $('#portion-preview').textContent = `В порции: ${number(product.calories * grams / 100)} ккал · Б ${number(product.protein * grams / 100)} · Ж ${number(product.fat * grams / 100)} · У ${number(product.carbs * grams / 100)}`;
}

async function searchProducts(append = false) {
  const request = ++state.searchRequest;
  const offset = append ? searchItems.length : 0;
  if (!append) $('#search-results').innerHTML = '<p class="form-note">Ищем продукты…</p>';
  const result = await state.api(`/api/products?q=${encodeURIComponent($('#product-search').value)}&meal=${$('#food-meal').value}&shelf=${plus?.shelf() || 'all'}&limit=30&offset=${offset}`);
  if (request !== state.searchRequest || state.mode !== 'search') return;
  searchItems = append ? [...searchItems, ...result.items] : result.items;
  $('#search-results').innerHTML = searchItems.length ? searchItems.map(p => `<button type="button" class="search-result" data-product="${p.id}"><span>${esc(p.name)}<small>${esc(p.source)}</small></span><strong>${number(p.calories)} ккал</strong></button>`).join('') + (result.total > searchItems.length ? `<button type="button" class="secondary full" id="more-products">Показать ещё · ${searchItems.length} из ${result.total}</button>` : '') : '<p class="form-note">Ничего не найдено. Создай свой продукт или добавь быструю запись.</p>';
}

async function saveFood() {
  const values = new FormData($('#food-form'));
  if(state.mode==='search' && state.selected && !(+values.get('grams')>=.1 && +values.get('grams')<=10000)) throw Error('Масса должна быть от 0,1 до 10 000 г');
  if (state.mode === 'custom') {
    const body = { name: values.get('name')?.trim(), ...Object.fromEntries(['calories', 'protein', 'fat', 'carbs'].map(k => [k, Number(values.get(k))])) };
    const product = await state.api('/api/products', 'POST', body);
    setFoodMode('search');
    state.searchRequest++;
    $('#search-results').innerHTML = '';
    state.selected = product;
    renderSelected();
    notify('Продукт сохранён. Укажи массу порции.');
    return;
  }
  if (state.mode === 'search' && !state.selected) throw Error('Выбери продукт из результатов поиска');
  const body = entryBody({ day: state.day.date, meal: values.get('meal'), product: state.mode === 'search' ? state.selected : null, values });
  if (state.editing) {
    delete body.date;
    delete body.product_id;
    await state.api(`/api/entries/${state.editing.id}`, 'PATCH', body);
  } else await state.api('/api/entries', 'POST', body);
  $('#food-dialog').close();
  await loadDay();
  notify('Запись сохранена');
}

function openActivity(activity = null) {
  if (!state.day) return;
  state.editingActivity = activity;
  $('#activity-form').reset();
  plus?.sportEdit(activity);
  $('#activity-error').textContent = '';
  $('#activity-title').textContent = activity ? 'Изменить активность' : 'Добавить активность';
  if (activity) for (const key of ['kind', 'name', 'minutes', 'calories', 'steps', 'pace', 'calculation']) $('#activity-form').elements.namedItem(key).value = activity[key] ?? (key === 'pace' ? 'normal' : key === 'calculation' ? 'manual' : '');
  updateActivityForm();
  $('#activity-dialog').showModal();
}

function updateActivityForm() {
  const form = $('#activity-form');
  const walking = form.elements.namedItem('kind').value === 'walk';
  const mode = walking ? form.elements.namedItem('calculation').value : 'manual';
  $('#walking-mode-field').hidden = !walking;
  $('#walking-pace-field').hidden = mode === 'manual';
  $('#walking-steps-field').hidden = mode !== 'steps';
  $('#activity-minutes-field').hidden = mode === 'steps';
  $('#activity-calories-field').hidden = mode !== 'manual';
  $('#walk-estimate').hidden = mode === 'manual';
  $('#activity-calories').disabled = mode !== 'manual';
  $('#activity-calories').required = mode === 'manual';
  $('#activity-minutes').disabled = mode === 'steps';
  $('#activity-minutes').required = mode === 'duration';
  $('#walking-steps').disabled = mode !== 'steps';
  $('#walking-steps').required = mode === 'steps';
  if (plus?.sportForm() || mode === 'manual') return;
  const weight = state.editingActivity?.weight_kg || state.profile.weight;
  const height = state.editingActivity?.height_cm || state.profile.height;
  const estimate = walkingEstimate({ weight, height, pace: $('#walking-pace').value,
    minutes: mode === 'duration' ? Number($('#activity-minutes').value) : null,
    steps: mode === 'steps' ? Number($('#walking-steps').value) : null });
  $('#walk-estimate').innerHTML = estimate ? `<strong>≈ ${number(estimate.calories)} ккал</strong><span>Активный расход · ${number(estimate.estimated_minutes)} мин · ${number(estimate.distance_km)} км</span><small>Вес для оценки: ${number(weight)} кг. ${mode === 'steps' ? 'Длина шага оценена по росту; темп предполагается постоянным.' : 'Ходьба по ровной поверхности.'} Расход в покое вычтен.</small>` : '<span>Введи длительность или количество шагов, чтобы увидеть оценку расхода.</span>';
}

async function saveActivity() {
  const values = new FormData($('#activity-form'));
  const calculation = values.get('kind') === 'walk' ? values.get('calculation') : 'manual';
  const body = { kind: values.get('kind'), name: values.get('name')?.trim() || ACTIVITY_KINDS[values.get('kind')], calculation,
    minutes: calculation === 'steps' ? null : values.get('minutes') ? Number(values.get('minutes')) : null };
  if (calculation === 'manual') body.calories = Number(values.get('calories'));
  else body.pace = values.get('pace');
  if (calculation === 'steps') body.steps = Number(values.get('steps'));
  plus?.sportSave(body);
  if (state.editingActivity) await state.api(`/api/activities/${state.editingActivity.id}`, 'PATCH', body);
  else await state.api('/api/activities', 'POST', { ...body, date: state.day.date });
  $('#activity-dialog').close();
  await loadDay();
  notify('Активность сохранена. Баланс обновлён.');
}

async function loadStatistics() {
  const request = ++state.statsRequest;
  $('#statistics-content').innerHTML = '<p class="muted">Собираем статистику…</p>';
  const data = await state.api(`/api/statistics?month=${$('#month').value}`);
  if (request !== state.statsRequest) return;
  plus?.month(data.month);
  const days = new Map(data.days.map(day => [Number(day.date.slice(-2)), day]));
  const max = Math.ceil(Math.max(1000, ...data.days.flatMap(day => [day.adjusted_target, day.totals.calories])) / 400) * 400;
  const scale = [0,1,2,3,4].map(i=>`<span style="top:${i*25}%">${number(max*(4-i)/4)}</span>`).join('');
  const cards = `<div class="stats-grid"><article class="stat-card"><small>Заполнено дней</small><strong>${data.complete_days} <small>/ ${data.calendar_days}</small></strong><p>Баланс только по полным дням</p></article><article class="stat-card"><small>Средняя калорийность</small><strong>${data.average.calories === null ? '—' : number(data.average.calories)}</strong><p>ккал за заполненный день</p></article><article class="stat-card"><small>${data.balance === null || data.balance >= 0 ? 'Расчётный дефицит' : 'Расчётный избыток'}</small><strong>${data.balance === null ? '—' : number(Math.abs(data.balance))}</strong><p>ккал · учтена доп. активность</p></article><article class="stat-card"><small>Активность</small><strong>${data.activity_calories === null ? '—' : number(data.activity_calories)}</strong><p>ккал за заполненные дни</p></article></div>`;
  const columns = Array.from({ length: data.calendar_days }, (_, index) => {
    const day = days.get(index + 1);
    const value = day?.totals.calories ?? 0;
    const title = `${index + 1}: ${day ? `${number(value)} ккал, цель с активностью ${number(day.adjusted_target)}, ${day.complete ? 'заполнен' : 'не завершён'}` : 'нет данных'}`;
    return `<div data-day="${data.month}-${String(index+1).padStart(2,'0')}" class="chart-column ${day ? (day.complete ? '' : 'incomplete') : 'no-data'}" data-info="${esc(title)}" aria-label="${esc(title)}"><div class="chart-bar" style="height:${Math.max(1, value / max * 100)}%"></div>${day ? `<div class="chart-target" style="bottom:${day.adjusted_target / max * 100}%"></div>` : ''}<span class="chart-label">${index + 1}</span></div>`;
  }).join('');
  $('#statistics-content').innerHTML = cards + `<article class="panel"><div class="chart-header"><h2>Калории по дням</h2><div class="legend"><span><i></i>День заполнен</span><span><i class="partial"></i>Не завершён</span><span><i class="target"></i>Цель с активностью</span></div></div><div class="bar-plot"><div class="bar-axis">${scale}</div><div class="chart-scroll"><div class="chart" role="img" aria-label="Калории за месяц. Точные значения в истории ниже.">${columns}</div></div></div><p class="chart-values">${data.complete_days ? `Средние БЖУ: Б ${number(data.average.protein)} г · Ж ${number(data.average.fat)} г · У ${number(data.average.carbs)} г` : 'Подтверди заполнение хотя бы одного дня, чтобы увидеть средние значения.'}</p></article>
    <article class="panel month-list"><h2>Энергетический эквивалент</h2><p class="muted">${data.fat_equivalent_kg === null ? 'Пока нет полностью заполненных дней.' : `${data.balance >= 0 ? 'Дефицит' : 'Избыток'} по ${data.complete_days} заполненным дням соответствует примерно ${number(Math.abs(data.fat_equivalent_kg))} кг жировой ткани по условной модели 7700 ккал/кг.`}</p><p class="form-note">Это энергетический эквивалент, а не измеренная потеря или прибавка жира. Расход энергии приблизителен. Незавершённые дни исключены.</p></article>
    <article class="panel month-list"><h2>История дней</h2>${data.days.length ? data.days.map(day => `<button class="day-row" data-day="${day.date}"><span>${esc(day.date)} <small>· ${day.complete ? 'заполнен' : 'заполняется'}</small></span><span>${number(day.totals.calories)} / ${number(day.adjusted_target)} ккал <small>· активность ${number(day.activity_calories)}</small> ↗</span></button>`).join('') : '<p class="stats-empty">В этом месяце ещё нет записей.</p>'}</article>`;
}

$$('[data-tab]').forEach(button => button.addEventListener('click', () => busy(button, () => showTab(button.dataset.tab))));
$('#profile-shortcut').addEventListener('click', () => busy($('#profile-shortcut'), () => showTab('profile')));
$$('[data-auth-mode]').forEach(button => button.addEventListener('click', () => setAuthMode(button.dataset.authMode)));
$('#auth-form').addEventListener('submit', event => { event.preventDefault(); busy(event.submitter, submitAuth, $('#auth-error')); });
$('#logout-button').addEventListener('click', event => busy(event.currentTarget, async () => {
  try { await state.api('/api/auth/logout', 'POST'); }
  catch (error) { if (error.status !== 401) notify('Выход в этом браузере выполнен. Сервер сейчас недоступен.', true); }
  clearStoredAuth(state.server); clearUserState();
  $('#auth-form').reset(); setAuthMode('login'); showAuth();
}));
$('#connection-button').addEventListener('click', () => { $('#connection-error').textContent = ''; $('#connection-dialog').showModal(); });
$('#welcome-connect').addEventListener('click', event => {
  if (lastServer) busy(event.currentTarget, () => connectServer(lastServer));
  else { $('#connection-error').textContent = ''; $('#connection-dialog').showModal(); }
});
$$('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
$('#connection-form').addEventListener('submit', event => { event.preventDefault(); busy(event.submitter, () => connectServer($('#server-input').value), $('#connection-error')); });
$('#profile-form').addEventListener('submit', event => {
  event.preventDefault();
  const values = new FormData(event.currentTarget);
  const expectedUser = state.user?.id, expectedApi = state.api;
  busy(event.submitter, async () => {
    const profile = await expectedApi('/api/profile', 'PUT', {...profileBody(values), avatar:plus?.photo()||''});
    if (state.user?.id !== expectedUser || state.api !== expectedApi) return;
    state.profile = profile;
    populateProfile();
    await showTab('diary');
    notify('Профиль сохранён');
  });
});
$('#day').addEventListener('change', () => { if ($('#day').value) busy($('#day'), loadDay); });
for (const [id, delta] of [['previous-day', -1], ['next-day', 1]]) $('#' + id).addEventListener('click', () => busy($('#' + id), async () => {
  const date = new Date($('#day').value + 'T12:00:00');
  date.setDate(date.getDate() + delta);
  $('#day').value = localDate(date);
  await loadDay();
}));
$('#add-entry').addEventListener('click', () => openFood());
$('#meals').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || !state.day) return;
  if (button.dataset.meal) openFood(button.dataset.meal);
  if (button.dataset.edit) openFood(null, state.day.entries.find(entry => entry.id === Number(button.dataset.edit)));
  if (button.dataset.delete) busy(button, async () => {
    if(plus) await plus.removeEntry(button.dataset.delete);
    else { await state.api(`/api/entries/${button.dataset.delete}`, 'DELETE'); await loadDay(); }
  });
});
$('#complete-day').addEventListener('click', event => busy(event.currentTarget, async () => {
  if (!state.day) return;
  await state.api(`/api/days/${state.day.date}/status`, 'PUT', { complete: !state.day.complete });
  await loadDay();
}));
$$('[data-mode]').forEach(button => button.addEventListener('click', () => { $('#food-error').textContent = ''; setFoodMode(button.dataset.mode); }));
$('#product-search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  state.searchRequest++;
  state.selected = null;
  $('#selected-product').hidden = true;
  $('#portion-preview').textContent = '';
  searchItems = [];
  $('#search-results').innerHTML = '<p class="form-note">Ищем продукты…</p>';
  searchTimer = setTimeout(() => searchProducts().catch(error => { $('#food-error').textContent = error.message; }), 250);
});
$('#search-results').addEventListener('click', event => {
  if (event.target.closest('#more-products')) { busy(event.target.closest('button'), () => searchProducts(true), $('#food-error')); return; }
  const button = event.target.closest('[data-product]');
  if (!button) return;
  state.selected = searchItems.find(product => product.id === Number(button.dataset.product));
  state.searchRequest++;
  $('#search-results').innerHTML = '';
  renderSelected();
});
$('#portion-grams').addEventListener('input', renderSelected);
$('#food-form').addEventListener('submit', event => { event.preventDefault(); busy(event.submitter, saveFood, $('#food-error')); });
$$('[data-ring-mode]').forEach(button => button.addEventListener('click', () => setRingMode(button.dataset.ringMode)));
function selectNutrient(event) {
  const item = event.target.closest('[data-nutrient]');
  if (!item || state.ringMode !== 'nutrients') return;
  if (event.type === 'keydown') {
    if (!['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
  }
  state.nutrient = state.nutrient === item.dataset.nutrient ? null : item.dataset.nutrient;
  renderRing();
}
$('#nutrient-arcs').addEventListener('click', selectNutrient);
$('#nutrient-arcs').addEventListener('keydown', selectNutrient);
$('#nutrient-legend').addEventListener('click', selectNutrient);
$('#add-activity').addEventListener('click', () => openActivity());
$('#activities').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || !state.day) return;
  if (button.dataset.editActivity) openActivity(state.day.activities.find(item => item.id === Number(button.dataset.editActivity)));
  if (button.dataset.deleteActivity && confirm('Удалить эту активность?')) busy(button, async () => { await state.api(`/api/activities/${button.dataset.deleteActivity}`, 'DELETE'); await loadDay(); });
});
$('#activity-form').addEventListener('submit', event => { event.preventDefault(); busy(event.submitter, saveActivity, $('#activity-error')); });
$('#activity-form').addEventListener('input', updateActivityForm);
$('#activity-form').addEventListener('change', updateActivityForm);
$('#month').addEventListener('change', event => { if (event.currentTarget.value) busy(event.currentTarget, loadStatistics); });
$('#statistics-content').addEventListener('click', event => {
  const button = event.target.closest('[data-day]');
  if (button) busy(button, async () => { $('#day').value = button.dataset.day; await showTab('diary'); });
});

$('#welcome').hidden = false;
let savedServer;
try {
  savedServer = localStorage.getItem('nutrition.server');
  state.ringMode = localStorage.getItem('nutrition.ringMode') === 'nutrients' ? 'nutrients' : 'calories';
} catch { /* Works without localStorage; preferences won't persist. */ }
async function autoConnect() {
  const candidates = serverCandidates(savedServer, window.location);
  if (!candidates.length) return;
  lastServer = candidates[0];
  $('#welcome-connect').textContent = 'Повторить подключение';
  let failure;
  for (const candidate of candidates) {
    try { await connectServer(candidate); return; }
    catch (error) { failure = error; }
  }
  $('#server-input').value = lastServer;
  $('#server-label').textContent = 'Сервер недоступен';
  notify('Сервер пока недоступен. Запусти его и нажми «Повторить подключение». Адрес сохранён.', true);
  console.info('Connection unavailable:', failure?.message);
}
let plus;
if (typeof enhance === 'function') plus = enhance({ state, $, esc, number, localDate, busy, notify, showTab, searchProducts, renderSelected, loadDay, updateActivityForm });
autoConnect();
