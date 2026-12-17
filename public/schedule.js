export function nextDailyDigest(after = new Date()) {
  const date = new Date(after);
  date.setHours(17, 45, 0, 0);
  if (date.getTime() <= after.getTime()) date.setDate(date.getDate() + 1);
  return date;
}

export function nextWeeklyDigest(after = new Date()) {
  const date = new Date(after);
  date.setHours(16, 30, 0, 0);
  let days = (5 - date.getDay() + 7) % 7;
  if (days === 0 && date.getTime() <= after.getTime()) days = 7;
  date.setDate(date.getDate() + days);
  return date;
}

export function dueDigestEntries(entries, nextDigest, now = Date.now()) {
  const due = [];
  const pending = [];
  for (const entry of entries) {
    const timestamp = new Date(entry.ts).getTime();
    const queuedAt = Number.isFinite(timestamp) ? new Date(timestamp) : new Date(now);
    if (nextDigest(queuedAt).getTime() <= now) due.push(entry);
    else pending.push(entry);
  }
  return { due, pending };
}
