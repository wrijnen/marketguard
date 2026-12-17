import test from 'node:test';
import assert from 'node:assert/strict';

delete process.env.DEMO;
const { fetchHistory } = await import('../server/data.js');
const originalFetch = globalThis.fetch;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

function chartResponse({ closes, rawCloses = closes, adjusted = closes, opens, highs, lows }) {
  const now = Date.now();
  const body = {
    chart: {
      result: [{
        meta: { currency: 'USD', longName: 'Test', exchangeName: 'Test' },
        timestamp: closes.map((_, i) => Math.floor((now - (closes.length - i) * 86400000) / 1000)),
        indicators: {
          quote: [{
            close: rawCloses,
            open: opens || closes,
            high: highs || closes,
            low: lows || closes,
            volume: closes.map(() => 100),
          }],
          adjclose: [{ adjclose: adjusted }],
        },
      }],
    },
  };
  return new Response(JSON.stringify(body), { status: 200 });
}

test('history cache entries are isolated by requested range', async () => {
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname.includes('yahoo') && parsed.pathname.includes('/v8/finance/chart/')) {
      const count = parsed.searchParams.get('range') === '5d' ? 5 : 400;
      const closes = Array.from({ length: count }, (_, i) => 100 + i);
      return chartResponse({ closes });
    }
    return new Response('unavailable', { status: 500 });
  };
  const short = await fetchHistory('CACHE_RANGE_AUDIT', '5d', { category: 'stock' });
  const long = await fetchHistory('CACHE_RANGE_AUDIT', '2y', { category: 'stock' });
  assert.equal(short.rows.length, 5);
  assert.equal(long.rows.length, 400);
});

test('Yahoo OHLC values use the same adjustment basis as adjusted close', async () => {
  globalThis.fetch = async () => chartResponse({
    closes: [90],
    rawCloses: [100],
    adjusted: [90],
    opens: [110],
    highs: [120],
    lows: [80],
  });
  const history = await fetchHistory('ADJUSTED_OHLC_AUDIT', '2y', { category: 'stock' });
  assert.equal(history.rows[0].c, 90);
  assert.equal(history.rows[0].o, 99);
  assert.equal(history.rows[0].h, 108);
  assert.equal(history.rows[0].l, 72);
});

test('history errors retain every upstream failure for diagnosis', async () => {
  globalThis.fetch = async () => new Response('unavailable', { status: 500 });
  await assert.rejects(
    fetchHistory('ERROR_DIAGNOSTIC_AUDIT', '2y', { category: 'stock' }),
    (error) => error.message.includes('yahoo:') && error.message.includes('nasdaq:') && error.message.includes('stooq:')
  );
});
