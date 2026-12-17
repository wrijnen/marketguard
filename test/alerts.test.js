import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AlertStore, ALERT_TYPES } from '../server/alerts.js';

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-test-'));
  return new AlertStore(path.join(dir, 'alerts.json'));
}

test('add validates input', () => {
  const store = tmpStore();
  assert.throws(() => store.add({ symbol: '', type: 'below', value: 1 }), /symbol/);
  assert.throws(() => store.add({ symbol: 'AAPL', type: 'nope', value: 1 }), /type/);
  assert.throws(() => store.add({ symbol: 'AAPL', type: 'below', value: 'abc' }), /number/);
  const a = store.add({ symbol: 'aapl', type: 'below', value: '100.5', note: 'x' });
  assert.equal(a.symbol, 'AAPL');
  assert.equal(a.value, 100.5);
  assert.equal(a.state, 'clear');
  assert.ok(ALERT_TYPES.includes(a.type));
});

test('below alert fires once per crossing and re-arms after recovery', async () => {
  const store = tmpStore();
  const a = store.add({ symbol: 'AAPL', type: 'below', value: 100 });
  let price = 110;
  const quoteOf = async () => ({ symbol: 'AAPL', price });
  const snapOf = async () => null;

  let fired = await store.evaluate(quoteOf, snapOf);
  assert.equal(fired.length, 0);

  price = 99;
  fired = await store.evaluate(quoteOf, snapOf);
  assert.equal(fired.length, 1);
  assert.equal(fired[0].alert.state, 'triggered');
  assert.equal(store.state.log.length, 1);
  assert.match(store.state.log[0].message, /dropped below/);

  fired = await store.evaluate(quoteOf, snapOf);
  assert.equal(fired.length, 0, 'should not re-fire while still below');

  price = 105;
  fired = await store.evaluate(quoteOf, snapOf);
  assert.equal(fired.length, 0);
  assert.equal(store.state.alerts[0].state, 'clear');

  price = 98;
  fired = await store.evaluate(quoteOf, snapOf);
  assert.equal(fired.length, 1, 're-arms and fires again');
});

test('stop_breach uses the current quote and near_stop does not duplicate a breach', async () => {
  const store = tmpStore();
  store.add({ symbol: 'X', type: 'stop_breach' });
  store.add({ symbol: 'X', type: 'near_stop', value: 5 });
  const quoteOf = async () => ({ symbol: 'X', price: 90 });
  const snapOf = async () => ({ stop: 92, dist: 2.2 });

  const fired = await store.evaluate(quoteOf, snapOf);
  assert.equal(fired.length, 1);
  assert.equal(fired[0].alert.type, 'stop_breach');
  assert.match(fired[0].entry.message, /breached/i);
});

test('near_stop uses live price distance instead of stale snapshot distance', async () => {
  const store = tmpStore();
  store.add({ symbol: 'X', type: 'near_stop', value: 5 });
  const fired = await store.evaluate(
    async () => ({ symbol: 'X', price: 91 }),
    async () => ({ stop: 90, dist: 50 })
  );
  assert.equal(fired.length, 1);
  assert.match(fired[0].entry.message, /distance 1\.10%/);
});

test('near_stop does not fire when far from stop', async () => {
  const store = tmpStore();
  store.add({ symbol: 'X', type: 'near_stop', value: 5 });
  const fired = await store.evaluate(
    async () => ({ symbol: 'X', price: 200 }),
    async () => ({ stop: 100, dist: 50 })
  );
  assert.equal(fired.length, 0);
});

test('ack and remove work and persist to disk', () => {
  const store = tmpStore();
  const a = store.add({ symbol: 'MSFT', type: 'above', value: 500 });
  store.ack(a.id);
  assert.equal(store.state.alerts[0].acknowledged, true);
  const reloaded = new AlertStore(store.file);
  assert.equal(reloaded.state.alerts.length, 1);
  assert.equal(reloaded.state.alerts[0].acknowledged, true);
  reloaded.remove(a.id);
  assert.equal(reloaded.state.alerts.length, 0);
  const reloaded2 = new AlertStore(store.file);
  assert.equal(reloaded2.state.alerts.length, 0);
});

test('recovery alert fires when the snapshot shows a recent breach with price back above stop', async () => {
  const store = tmpStore();
  store.add({ symbol: 'X', type: 'recovery', schedule: 'daily' });
  const fired = await store.evaluate(
    async () => ({ symbol: 'X', price: 110 }),
    async () => ({ stop: 100, dist: 10, badges: ['recovered'] })
  );
  assert.equal(fired.length, 1);
  assert.match(fired[0].entry.message, /recovered/);
  assert.equal(store.state.alerts[0].schedule, 'daily');
});

test('recovery alert does not fire while still below stop', async () => {
  const store = tmpStore();
  store.add({ symbol: 'X', type: 'recovery' });
  const fired = await store.evaluate(
    async () => ({ symbol: 'X', price: 90 }),
    async () => ({ stop: 100, dist: -10, badges: [] })
  );
  assert.equal(fired.length, 0);
});

test('inactive alerts are skipped', async () => {
  const store = tmpStore();
  const a = store.add({ symbol: 'X', type: 'below', value: 100 });
  a.active = false;
  const fired = await store.evaluate(
    async () => ({ symbol: 'X', price: 1 }),
    async () => null
  );
  assert.equal(fired.length, 0);
});

test('editing a triggered alert resets its state before the next evaluation', async () => {
  const store = tmpStore();
  const alert = store.add({ symbol: 'AAPL', type: 'below', value: 100 });
  let price = 99;
  const quoteOf = async () => ({ price });
  await store.evaluate(quoteOf, async () => null);
  assert.equal(store.state.alerts[0].state, 'triggered');

  const edited = store.update(alert.id, { symbol: 'MSFT', type: 'above', value: 200 });
  assert.equal(edited.state, 'clear');
  assert.equal(edited.triggeredAt, null);
  assert.equal(edited.acknowledged, false);

  price = 201;
  const fired = await store.evaluate(quoteOf, async () => null);
  assert.equal(fired.length, 1);
  assert.equal(fired[0].alert.symbol, 'MSFT');
});

test('clear transitions persist across restart and allow a new crossing', async () => {
  const store = tmpStore();
  store.add({ symbol: 'AAPL', type: 'below', value: 100 });
  let price = 99;
  const quoteOf = async () => ({ price });
  await store.evaluate(quoteOf, async () => null);
  price = 105;
  await store.evaluate(quoteOf, async () => null);
  assert.equal(store.state.alerts[0].state, 'clear');

  const reloaded = new AlertStore(store.file);
  assert.equal(reloaded.state.alerts[0].state, 'clear');
  price = 98;
  const fired = await reloaded.evaluate(quoteOf, async () => null);
  assert.equal(fired.length, 1);
});

test('alert values reject invalid prices and negative near-stop thresholds', () => {
  const store = tmpStore();
  assert.throws(() => store.add({ symbol: 'X', type: 'below', value: -1 }), /positive/);
  assert.throws(() => store.add({ symbol: 'X', type: 'near_stop', value: -2 }), /non-negative/);
  assert.throws(() => store.add({ symbol: 'bad symbol', type: 'above', value: 10 }), /invalid symbol/);
});
