import test from 'node:test';
import assert from 'node:assert/strict';
import { dueDigestEntries, nextDailyDigest, nextWeeklyDigest } from '../public/schedule.js';

test('daily digest uses the next 17:45 after each trigger', () => {
  const before = new Date(2026, 0, 5, 16, 0);
  assert.equal(nextDailyDigest(before).getTime(), new Date(2026, 0, 5, 17, 45).getTime());
  const at = new Date(2026, 0, 5, 17, 45);
  assert.equal(nextDailyDigest(at).getTime(), new Date(2026, 0, 6, 17, 45).getTime());
  const after = new Date(2026, 0, 5, 18, 0);
  assert.equal(nextDailyDigest(after).getTime(), new Date(2026, 0, 6, 17, 45).getTime());
});

test('weekly digest uses the next Friday 16:30 after each trigger', () => {
  const thursday = new Date(2026, 0, 1, 12, 0);
  assert.equal(nextWeeklyDigest(thursday).getTime(), new Date(2026, 0, 2, 16, 30).getTime());
  const fridayBefore = new Date(2026, 0, 2, 15, 0);
  assert.equal(nextWeeklyDigest(fridayBefore).getTime(), new Date(2026, 0, 2, 16, 30).getTime());
  const fridayAfter = new Date(2026, 0, 2, 17, 0);
  assert.equal(nextWeeklyDigest(fridayAfter).getTime(), new Date(2026, 0, 9, 16, 30).getTime());
});

test('digest flushing separates due entries from entries queued for a later window', () => {
  const now = new Date(2026, 0, 6, 12, 0).getTime();
  const entries = [
    { id: 'due', ts: new Date(2026, 0, 5, 16, 0).toISOString() },
    { id: 'pending', ts: new Date(2026, 0, 5, 18, 0).toISOString() },
    { id: 'invalid', ts: 'not-a-date' },
  ];
  const result = dueDigestEntries(entries, nextDailyDigest, now);
  assert.deepEqual(result.due.map((entry) => entry.id), ['due']);
  assert.deepEqual(result.pending.map((entry) => entry.id), ['pending', 'invalid']);
});
