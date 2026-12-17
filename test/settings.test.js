import test from 'node:test';
import assert from 'node:assert/strict';
import { applySettingsPatch, sanitizeSettings, sanitizeStops, sanitizeUniverse } from '../public/settings.js';

const defaults = { stopPct: 15, lookback: 252, atrMult: 2, threshold: 5, universe: ['AAPL'], stops: {} };

test('universe sanitization uppercases, deduplicates, and rejects invalid symbols', () => {
  assert.deepEqual(sanitizeUniverse([' aapl ', 'AAPL', 'BTC-USD', 'bad symbol', '', 'x'.repeat(33)]), ['AAPL', 'BTC-USD']);
  assert.deepEqual(sanitizeUniverse([]), []);
});

test('settings patches apply valid values and allow an empty watchlist', () => {
  const next = applySettingsPatch(defaults, { stopPct: '20', lookback: 126, universe: [] });
  assert.equal(next.stopPct, 20);
  assert.equal(next.lookback, 126);
  assert.deepEqual(next.universe, []);
});

test('settings patches reject out-of-range and non-integer values', () => {
  for (const patch of [{ stopPct: -20 }, { lookback: 0 }, { lookback: 2.5 }, { atrMult: 7 }, { threshold: 0 }]) {
    assert.throws(() => applySettingsPatch(defaults, patch), (error) => error.statusCode === 400);
  }
  assert.throws(() => applySettingsPatch(defaults, null), /object/);
});

test('persisted settings are sanitized without replacing an intentionally empty universe', () => {
  const next = sanitizeSettings({ stopPct: -1, lookback: 0, universe: [], stops: { AAPL: 25, MSFT: 99 } }, defaults);
  assert.equal(next.stopPct, 15);
  assert.equal(next.lookback, 252);
  assert.deepEqual(next.universe, []);
  assert.deepEqual(next.stops, { AAPL: 25 });
});

test('stop overrides accept only valid symbols and percentages', () => {
  assert.deepEqual(sanitizeStops({ aapl: '20', 'bad symbol': 10, MSFT: 0, NVDA: 51 }), { AAPL: 20 });
});
