import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DEMO = '1';
const { getSnapshot, scanUniverse } = await import('../server/data.js');

const settings = { stopPct: 15, lookback: 252, atrMult: 2, threshold: 5, stops: {} };
const rows = Array.from({ length: 300 }, (_, i) => ({ t: (i + 1) * 86400000, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
const history = { rows, meta: { name: 'Cached', currency: 'USD', source: 'yahoo', cached: true } };

test('snapshots can use supplied cached history', async () => {
  const snapshot = await getSnapshot('CACHED_CUSTOM', settings, { category: 'stock', history });
  assert.equal(snapshot.meta.cached, true);
  assert.equal(snapshot.stop, 85);
  assert.equal(snapshot.rows.length, 300);
});

test('universe scans use supplied cached histories for snapshots and health metadata', async () => {
  const histories = new Map([['CACHED_CUSTOM', history]]);
  const rows = await scanUniverse([{ symbol: 'CACHED_CUSTOM', category: 'stock', region: 'US' }], settings, { histories });
  assert.equal(rows.length, 1);
  assert.ok(rows[0].snapshot);
  assert.equal(rows[0].meta.cached, true);
  assert.equal(rows[0].snapshot.stop, 85);
  assert.equal(rows[0].snapshot.spark.length, 60);
});
