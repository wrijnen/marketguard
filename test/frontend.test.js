import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSnapshot, dataFileName } from '../public/indicators.js';
import { state, staticApi, staticEvaluate, staticScan } from '../public/app.js';

const originalFetch = globalThis.fetch;
const originalLocalStorage = globalThis.localStorage;
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
};

const rows = Array.from({ length: 300 }, (_, i) => ({ t: (i + 1) * 86400000, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
const baseSettings = { stopPct: 15, lookback: 252, atrMult: 2, threshold: 5, universe: ['AAPL', 'CUSTOM'], stops: {} };
let payloads;

function row(symbol, quotePrice = 100) {
  const snapshot = computeSnapshot(rows, { ...baseSettings, symbol });
  snapshot.spark = rows.slice(-60).map((item) => item.c);
  return {
    symbol,
    category: 'stock',
    region: 'US',
    quote: { symbol, price: quotePrice, prevClose: 100, changePct: quotePrice - 100, currency: 'USD', asOf: new Date(rows.at(-1).t).toISOString(), source: 'test', realTime: false },
    snapshot,
    meta: { name: symbol, currency: 'USD', source: 'test' },
  };
}

function reset() {
  store.clear();
  state.settings = null;
  state.scan = [];
  state.scanAll = [];
  state.indexCache = null;
  state.scanJsonCache = null;
  state.scanAllCache = null;
  state.baseSettingsCache = null;
  state.lastGen = null;
  state.snapSig = null;
  state.histCache = new Map();
  state.eventsCache = new Map();
  const custom = row('CUSTOM');
  payloads = {
    'data/index.json': { generatedAt: '2026-01-01T00:00:00Z', demo: true, symbols: baseSettings.universe },
    'data/settings.json': baseSettings,
    'data/scan-all.json': { settings: baseSettings, generatedAt: '2026-01-01T00:00:00Z', entries: [{ symbol: 'AAPL', category: 'stock', region: 'US' }], rows: [row('AAPL')] },
    'data/scan.json': { settings: baseSettings, generatedAt: '2026-01-01T00:00:00Z', rows: [row('AAPL'), custom] },
    [`data/history/${dataFileName('AAPL')}.json`]: { symbol: 'AAPL', meta: { currency: 'USD', source: 'test' }, rows },
    [`data/history/${dataFileName('CUSTOM')}.json`]: { symbol: 'CUSTOM', meta: { currency: 'USD', source: 'test' }, rows },
  };
  globalThis.fetch = async (url) => {
    const key = String(url);
    return key in payloads ? new Response(JSON.stringify(payloads[key]), { status: 200 }) : new Response('not found', { status: 404 });
  };
}

test.beforeEach(reset);
test.after(() => {
  globalThis.fetch = originalFetch;
  globalThis.localStorage = originalLocalStorage;
});

test('static stop overrides persist across refreshes', async () => {
  store.set('sla_settings_overrides', JSON.stringify({ stopPct: 20 }));
  state.settings = await staticApi('api/settings');
  const first = await staticScan();
  const second = await staticScan();
  assert.equal(first.rows.find((item) => item.symbol === 'AAPL').snapshot.stop, 80);
  assert.equal(second.rows.find((item) => item.symbol === 'AAPL').snapshot.stop, 80);
});

test('static settings changes apply immediately and remain applied', async () => {
  state.settings = await staticApi('api/settings');
  await staticScan();
  await staticApi('api/settings', { method: 'PUT', body: JSON.stringify({ stopPct: 20 }) });
  const changed = await staticScan();
  state.settings = changed.settings;
  const refreshed = await staticScan();
  assert.equal(changed.rows.find((item) => item.symbol === 'AAPL').snapshot.stop, 80);
  assert.equal(refreshed.rows.find((item) => item.symbol === 'AAPL').snapshot.stop, 80);
});

test('static scans merge custom tracked rows and support an empty watchlist', async () => {
  const first = await staticScan();
  assert.deepEqual(first.tracked.map((item) => item.symbol).sort(), ['AAPL', 'CUSTOM']);
  await staticApi('api/settings', { method: 'PUT', body: JSON.stringify({ universe: [] }) });
  const emptied = await staticScan('tracked');
  assert.equal(emptied.rows.length, 0);
});

test('static alert edits reset triggered state', async () => {
  store.set('sla_alerts', JSON.stringify([{ id: 'alert-1', symbol: 'AAPL', type: 'below', value: 100, schedule: 'realtime', active: true, state: 'triggered', triggeredAt: '2026-01-01T00:00:00Z', acknowledged: true }]));
  const result = await staticApi('api/alerts/alert-1', { method: 'PATCH', body: JSON.stringify({ symbol: 'MSFT', type: 'above', value: 200 }) });
  assert.equal(result.alert.state, 'clear');
  assert.equal(result.alert.triggeredAt, null);
  assert.equal(result.alert.acknowledged, false);
});

test('static near-stop alerts use the current quote', async () => {
  payloads['data/settings.json'] = { ...baseSettings, stopPct: 10 };
  payloads['data/scan-all.json'].rows = [row('AAPL', 91)];
  payloads['data/scan.json'].rows = [row('AAPL', 91)];
  store.set('sla_alerts', JSON.stringify([{ id: 'near', symbol: 'AAPL', type: 'near_stop', value: 5, schedule: 'realtime', active: true, state: 'clear', acknowledged: false }]));
  store.set('sla_alerts_log', JSON.stringify([]));
  const fired = await staticEvaluate();
  assert.equal(fired.length, 1);
  assert.match(fired[0].entry.message, /distance 1\.10%/);
});
