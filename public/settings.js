export const SETTING_LIMITS = {
  stopPct: { min: 1, max: 50, integer: false },
  lookback: { min: 1, max: 1000, integer: true },
  atrMult: { min: 0.5, max: 6, integer: false },
  threshold: { min: 1, max: 30, integer: false },
};

export function sanitizeUniverse(value) {
  if (!Array.isArray(value)) return [];
  const cleaned = value
    .map((symbol) => String(symbol).trim().toUpperCase())
    .filter((symbol) => symbol && symbol.length <= 32 && /^[A-Z0-9.^_-]+$/.test(symbol));
  return [...new Set(cleaned)].slice(0, 200);
}

export function sanitizeStops(stops) {
  const out = {};
  if (!stops || typeof stops !== 'object' || Array.isArray(stops)) return out;
  for (const [key, value] of Object.entries(stops)) {
    const symbol = String(key).trim().toUpperCase();
    const number = Number(value);
    if (!/^[A-Z0-9.^_-]+$/.test(symbol) || symbol.length > 32) continue;
    if (!Number.isFinite(number) || number < 1 || number > 50) continue;
    out[symbol] = number;
  }
  return out;
}

export function settingError(key, value) {
  const limit = SETTING_LIMITS[key];
  if (!limit) return `unknown setting: ${key}`;
  if (value == null || value === '' || !Number.isFinite(Number(value))) return `${key} must be a number`;
  const number = Number(value);
  if (limit.integer && !Number.isInteger(number)) return `${key} must be an integer`;
  if (number < limit.min || number > limit.max) return `${key} must be between ${limit.min} and ${limit.max}`;
  return null;
}

export function applySettingsPatch(current, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    const error = new Error('settings body must be an object');
    error.statusCode = 400;
    throw error;
  }
  const next = { ...current };
  for (const key of Object.keys(SETTING_LIMITS)) {
    if (body[key] == null) continue;
    const message = settingError(key, body[key]);
    if (message) {
      const error = new Error(message);
      error.statusCode = 400;
      throw error;
    }
    next[key] = Number(body[key]);
  }
  if (Array.isArray(body.universe)) next.universe = sanitizeUniverse(body.universe);
  if (body.stops != null) next.stops = sanitizeStops(body.stops);
  return next;
}

export function sanitizeSettings(value, defaults) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const next = { ...defaults, ...source };
  for (const key of Object.keys(SETTING_LIMITS)) {
    if (settingError(key, next[key])) next[key] = defaults[key];
  }
  next.universe = Array.isArray(source.universe) ? sanitizeUniverse(source.universe) : [...defaults.universe];
  next.stops = sanitizeStops(source.stops);
  return next;
}
