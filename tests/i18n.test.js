import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let n = 0;
function stubEnv({ search = '', saved = null, navLang = 'ja-JP' } = {}) {
  const store = new Map(saved ? [['loopmaker.lang', saved]] : []);
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  globalThis.location = { search };
  Object.defineProperty(globalThis, 'navigator', { value: { language: navLang }, configurable: true });
  return store;
}
const fresh = () => import(`../public/src/i18n.js?case=${n++}`);

beforeEach(() => stubEnv());

test('L returns Japanese after setLang(ja) and English after setLang(en)', async () => {
  const { L, setLang } = await fresh();
  setLang('ja');
  assert.equal(L('あ', 'a'), 'あ');
  setLang('en');
  assert.equal(L('あ', 'a'), 'a');
});

test('getLang honours the ?lang= query string', async () => {
  stubEnv({ search: '?lang=en' });
  const { getLang } = await fresh();
  assert.equal(getLang(), 'en');
});

test('saved choice beats navigator.language', async () => {
  stubEnv({ saved: 'ja', navLang: 'en-US' });
  const { getLang } = await fresh();
  assert.equal(getLang(), 'ja');
});

test('query beats saved choice, and navigator.language is the last resort', async () => {
  stubEnv({ search: '?lang=en', saved: 'ja' });
  assert.equal((await fresh()).getLang(), 'en');
  stubEnv({ navLang: 'en-GB' });
  assert.equal((await fresh()).getLang(), 'en');
  stubEnv({ navLang: 'fr-FR' });
  assert.equal((await fresh()).getLang(), 'ja');
});

test('setLang persists the choice', async () => {
  const store = stubEnv();
  const { setLang } = await fresh();
  setLang('en');
  assert.equal(store.get('loopmaker.lang'), 'en');
});
