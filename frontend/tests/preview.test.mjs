import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = mkdtempSync(join(tmpdir(), 'racion-preview-'));
const output = join(directory, 'preview.html');
const builder = fileURLToPath(new URL('../../scripts/build_preview.py', import.meta.url));
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
execFileSync(python, [builder, '--output', output]);
const html = readFileSync(output, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
rmSync(directory, { recursive: true });

function runPreview(blockStorage = false) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      const attrs = new Map();
      const formFields = new Map();
      elements.set(id, {
        id, value: '', hidden: false, textContent: '', innerHTML: '', disabled: false,
        dataset: {}, style: { setProperty() {} },
        classList: {
          add: name => classes.add(name), remove: name => classes.delete(name),
          toggle(name, force) { if (force ?? !classes.has(name)) classes.add(name); else classes.delete(name); },
        },
        setAttribute: (key, value) => attrs.set(key, value),
        getAttribute: key => attrs.get(key),
        addEventListener() {}, reset() {}, close() {}, showModal() {},
        elements: { namedItem(key) { if (!formFields.has(key)) formFields.set(key, { value: '' }); return formFields.get(key); } },
      });
    }
    return elements.get(id);
  }
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  for (const id of ids) element(id);
  const storage = new Map([['nutrition.demo.server', 'broken-address/?bad']]);
  const tabStorage = new Map();
  const storageApi = map => ({
    getItem(key) { if (blockStorage) throw Error('Storage disabled'); return map.get(key) ?? null; },
    setItem(key, value) { if (blockStorage) throw Error('Storage disabled'); map.set(key, value); },
    removeItem(key) { if (blockStorage) throw Error('Storage disabled'); map.delete(key); },
  });
  let requests = 0;
  const context = vm.createContext({
    console, URL, Response, AbortSignal, FormData, Intl, Date, performance,
    window: { location: { hostname: 'localhost', origin: 'http://localhost:5173', port: '5173', protocol: 'http:' },
      localStorage: storageApi(storage), sessionStorage: storageApi(tabStorage) },
    document: {
      querySelector(selector) {
        if (/^#[\w-]+$/.test(selector)) assert.ok(ids.has(selector.slice(1)), `Missing ${selector}`);
        return element(selector.replace(/^#/, ''));
      },
      querySelectorAll(selector) {
        if (selector === '.view') return ['diary', 'profile', 'statistics'].map(element);
        return [];
      },
    },
    localStorage: storageApi(storage),
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame(callback) { callback(performance.now() + 1000); return 1; },
    cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {},
    fetch() { requests++; throw Error('Standalone preview must never access the network'); },
  });
  vm.runInContext(script + '\nglobalThis.demoState = state;', context);
  return { elements, context, storage, requests: () => requests };
}

test('standalone preview starts its diary without any server or network', async () => {
  const app = runPreview();
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  assert.equal(app.requests(), 0);
  assert.equal(app.elements.get('welcome').hidden, true, app.elements.get('notice')?.textContent);
  assert.equal(app.elements.get('diary').hidden, false);
  assert.match(app.elements.get('greeting').innerHTML, /Александр/);
  assert.equal(app.elements.get('ring-value').textContent, '1\u00a0340');
  assert.equal(app.elements.get('server-label').textContent, 'Автономная демонстрация');
  assert.equal(app.elements.get('connection-button').disabled, true);
});

test('standalone preview also boots with browser storage blocked', async () => {
  const app = runPreview(true);
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  assert.equal(app.requests(), 0);
  assert.ok(app.context.demoState.day, app.elements.get('notice')?.textContent);
  assert.equal(app.elements.get('welcome').hidden, true);
  assert.match(app.elements.get('meals').innerHTML, /Овсяная каша/);
});

test('preview contains the expanded catalogue with Russian search and pagination', async () => {
  const app = runPreview();
  const result = await vm.runInContext("demoFetch('http://demo.local/api/products?q=' + encodeURIComponent('гречка')).then(r => r.json())", app.context);
  assert.ok(result.total > 1);
  assert.ok(result.items.some(p => p.source_id?.startsWith('usda-')));
  const health = await vm.runInContext("demoFetch('http://demo.local/health').then(r => r.json())", app.context);
  assert.ok(health.products >= 7793);
});

test('preview estimates walking and saves only personal data, not the embedded catalogue', async () => {
  const app = runPreview();
  const item = await vm.runInContext("demoFetch('http://demo.local/api/activities', {method:'POST', body:JSON.stringify({date:localDate(), kind:'walk', name:'Час ходьбы', calculation:'duration', minutes:60, pace:'normal'})}).then(r => r.json())", app.context);
  assert.equal(item.calories, 224);
  const saved = app.storage.get('nutrition.designPreview.v1');
  assert.ok(saved.length < 10000);
  assert.ok(!JSON.parse(saved).products.some(p => p.source_id?.startsWith('usda-')));
});

test('registration UI stores a server-specific session and clears both password fields', async () => {
  const app = runPreview();
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  vm.runInContext(`clearUserState(); state.server='http://account-server:8000';
    state.setToken = token => { globalThis.testToken = token; };
    state.api = async path => {
      if (path === '/api/auth/register') return {user:{id:2, username:'new_user'}, access_token:'t'.repeat(43), expires_at:Math.floor(Date.now()/1000)+3600};
      if (path === '/api/profile') { const error = Error('Empty profile'); error.status=409; throw error; }
    }; setAuthMode('register');`, app.context);
  app.elements.get('auth-username').value = 'new_user';
  app.elements.get('auth-password').value = 'private-password-123';
  app.elements.get('auth-confirm').value = 'private-password-123';
  app.elements.get('auth-remember').checked = true;
  await vm.runInContext('submitAuth()', app.context);
  assert.equal(app.context.demoState.user.username, 'new_user');
  assert.equal(app.elements.get('auth-password').value, '');
  assert.equal(app.elements.get('auth-confirm').value, '');
  assert.equal(app.elements.get('profile').hidden, false);
  assert.equal(vm.runInContext("storedToken('http://account-server:8000')", app.context), 't'.repeat(43));
  assert.equal(vm.runInContext("storedToken('http://another-server:8000')", app.context), null);
  assert.ok(!JSON.stringify([...app.storage.values()]).includes('private-password-123'));
});

test('profile response from an old user cannot overwrite the next account', async () => {
  const app = runPreview();
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  const pending = vm.runInContext(`state.user={id:1,username:'alice'}; state.api=()=>new Promise(resolve=>{globalThis.resolveOld=resolve}); loadPersonalProfile();`, app.context);
  vm.runInContext("state.user={id:2,username:'bob'}; state.profile=null; resolveOld({name:'Alice private profile'});", app.context);
  await pending;
  assert.equal(app.context.demoState.profile, null);
});

test('registration UI rejects mismatched passwords before sending a request', async () => {
  const app = runPreview();
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  vm.runInContext("setAuthMode('register'); state.api=()=>{throw Error('Network must not be used')};", app.context);
  app.elements.get('auth-password').value = 'first-password';
  app.elements.get('auth-confirm').value = 'second-password';
  await assert.rejects(vm.runInContext('submitAuth()', app.context), /Пароли не совпадают/);
});


test('the actual ring view subtracts workouts, keeps food and macros, and restores after deletion', async () => {
  const app = runPreview();
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  vm.runInContext(`state.day.totals = {calories: 2600, protein: 120, fat: 80, carbs: 250};
    state.day.target = 2200; state.day.adjusted_target = 2700;
    state.day.activity_calories = 500; state.ringMode = 'calories'; renderRing();`, app.context);
  assert.equal(app.elements.get('ring-value').textContent, '2\u00a0100');
  assert.equal(app.elements.get('ring-denominator').textContent, 'из 2\u00a0200 ккал');
  assert.equal(app.elements.get('consumed-detail').textContent, '2\u00a0600');
  assert.equal(app.elements.get('burned-detail').textContent, '500');
  assert.equal(app.elements.get('calorie-overflow').getAttribute('stroke-dasharray'), '0 100');
  vm.runInContext(`state.ringMode = 'nutrients'; state.nutrient = 'protein'; renderRing();`, app.context);
  assert.equal(app.elements.get('ring-value').textContent, '120');
  vm.runInContext(`state.ringMode = 'calories'; state.day.activity_calories = 0;
    state.day.adjusted_target = 2200; renderRing();`, app.context);
  assert.equal(app.elements.get('ring-value').textContent, '2\u00a0600');
  assert.ok(Number(app.elements.get('calorie-overflow').getAttribute('stroke-dasharray').split(' ')[0]) > 18);
  vm.runInContext(`state.day.activity_calories = 3000; renderRing();`, app.context);
  assert.equal(app.elements.get('ring-value').textContent, '-400');
  assert.equal(app.elements.get('calorie-progress').getAttribute('stroke-dasharray'), '0 100');
});

test('legacy demo restores targets for empty dates and preserves historical goals', async () => {
  const app = runPreview();
  for (let i=0;i<10;i++) await new Promise(setImmediate);
  vm.runInContext(`
    delete demoData.profile.target;
    demoData.days['2030-01-02']={maintenance:2400};
    demoData.days['2030-01-03']={maintenance:2400,target:1950};
    repairDemoTargets();
    state.day=demoDay('2030-01-01');renderRing();`,app.context);
  assert.match(app.elements.get('remaining-value').innerHTML,/2\s200 /);
  assert.equal(vm.runInContext("demoDay('2030-01-02').target",app.context),2200);
  assert.equal(vm.runInContext("demoDay('2030-01-03').target",app.context),1950);
});
