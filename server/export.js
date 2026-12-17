import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO, fetchHistory, fetchQuote, fetchSentiment, scanUniverse, isCrypto, isIndex } from './data.js';
import { DEFAULT_UNIVERSE, marketEntries, SCAN_UNIVERSE } from './universe.js';
import { dataFileName } from '../public/indicators.js';
import { sanitizeSettings } from '../public/settings.js';

export const DEFAULT_EXPORT_SETTINGS = { stopPct: 15, lookback: 252, atrMult: 2, threshold: 5, universe: DEFAULT_UNIVERSE, stops: {} };

function categoryOf(symbol) {
  const s = String(symbol).toUpperCase();
  return isCrypto(s) ? 'crypto' : isIndex(s) ? 'index' : SCAN_UNIVERSE.find((e) => e.symbol === s)?.category || 'stock';
}

function bump(obj, key) {
  if (!key) return;
  obj[key] = (obj[key] || 0) + 1;
}

function legacyDataFileName(symbol) {
  return String(symbol).replace(/[^A-Za-z0-9]/g, '_');
}

// Fetch history for every symbol; if a source fails but a previous export file exists,
// reuse it (marked cached) so one broken upstream does not blank the site.
async function exportHistories(out, symbols) {
  const historyBySource = {};
  const errors = [];
  const histories = new Map();
  let idx = 0;
  const concurrency = 4;
  async function worker() {
    while (idx < symbols.length) {
      const sym = symbols[idx++];
      const file = path.join(out, 'history', `${dataFileName(sym)}.json`);
      const legacyFile = path.join(out, 'history', `${legacyDataFileName(sym)}.json`);
      if (!fs.existsSync(file) && fs.existsSync(legacyFile)) fs.copyFileSync(legacyFile, file);
      const category = categoryOf(sym);
      try {
        const h = await fetchHistory(sym, '2y', { category });
        histories.set(sym, h);
        fs.writeFileSync(file, JSON.stringify({ symbol: sym, meta: h.meta, rows: h.rows }));
        bump(historyBySource, h.meta.source);
      } catch (e) {
        if (fs.existsSync(file)) {
          try {
            const prev = JSON.parse(fs.readFileSync(file, 'utf8'));
            prev.meta = { ...prev.meta, cached: true, cacheReason: e.message };
            histories.set(sym, { rows: prev.rows, meta: prev.meta });
            fs.writeFileSync(file, JSON.stringify(prev));
            bump(historyBySource, `${prev.meta.source || 'history'}(cached)`);
            errors.push({ symbol: sym, error: `history fetch failed, reused cached file: ${e.message}` });
            continue;
          } catch {
            /* fall through to error */
          }
        }
        bump(historyBySource, 'error');
        errors.push({ symbol: sym, error: e.message });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, symbols.length) }, () => worker()));
  return { historyBySource, errors, histories };
}

export async function runExport(outDir, settings = DEFAULT_EXPORT_SETTINGS) {
  settings = sanitizeSettings(settings, DEFAULT_EXPORT_SETTINGS);
  const out = path.resolve(outDir);
  fs.mkdirSync(path.join(out, 'history'), { recursive: true });
  const generatedAt = new Date().toISOString();

  const scanEntries = marketEntries(settings.universe || []);
  const allSymbols = [...new Set(scanEntries.map((e) => e.symbol))];

  const { historyBySource, errors: historyErrors, histories } = await exportHistories(out, allSymbols);
  const expectedFiles = new Set(allSymbols.map((symbol) => `${dataFileName(symbol)}.json`));
  for (const file of fs.readdirSync(path.join(out, 'history'))) {
    if (file.endsWith('.json') && !expectedFiles.has(file)) fs.rmSync(path.join(out, 'history', file));
  }

  const scanRows = await scanUniverse(scanEntries, settings, { histories });
  const quotesBySource = {};
  const scanErrors = [];
  for (const r of scanRows) {
    if (r.quote?.source) bump(quotesBySource, r.quote.source);
    else bump(quotesBySource, r.quoteError ? 'error' : 'none');
    if (r.error) scanErrors.push({ symbol: r.symbol, error: r.error });
    else if (r.quoteError) scanErrors.push({ symbol: r.symbol, error: `quote: ${r.quoteError}` });
  }

  const trackedSet = new Set(settings.universe || []);
  const trackedRows = scanRows.filter((r) => trackedSet.has(r.symbol));

  const okSymbols = scanRows.filter((r) => r.snapshot).length;
  const cachedSymbols = scanRows.filter((r) => r.snapshot && r.meta?.cached).length;
  const health = {
    generatedAt,
    demo: DEMO,
    totalSymbols: scanRows.length,
    okSymbols,
    freshSymbols: okSymbols - cachedSymbols,
    cachedSymbols,
    status: okSymbols === 0 ? 'failed' : historyErrors.length + scanErrors.length ? 'degraded' : 'ok',
    historyBySource,
    quotesBySource,
    errors: [...historyErrors, ...scanErrors],
  };
  fs.writeFileSync(path.join(out, 'health.json'), JSON.stringify(health, null, 2));

  fs.writeFileSync(
    path.join(out, 'index.json'),
    JSON.stringify(
      {
        generatedAt,
        demo: DEMO,
        symbols: settings.universe,
        scanSymbols: scanEntries.map((e) => e.symbol),
        health: health.status,
        pipeline: {
          quotes: 'CNBC -> Yahoo v7 -> Stooq -> latest session close; crypto via CoinGecko (per-row source, timestamp, and freshness)',
          history: 'Split-adjusted Yahoo OHLCV -> Nasdaq -> Stooq; crypto via CoinGecko; index proxies scaled to current index quotes; fresh and cached histories used',
          refreshedBy: 'Serialized GitHub Actions refresh: every 5 min on weekdays 13-22 UTC, every 30 min in other hours and on weekends. Exit 1 when no usable fresh or cached snapshot remains.',
        },
      },
      null,
      2
    )
  );
  fs.writeFileSync(path.join(out, 'settings.json'), JSON.stringify(settings, null, 2));
  fs.writeFileSync(path.join(out, 'scan.json'), JSON.stringify({ settings, generatedAt, scope: 'tracked', rows: trackedRows }, null, 2));
  fs.writeFileSync(
    path.join(out, 'scan-all.json'),
    JSON.stringify({ settings, generatedAt, scope: 'all', entries: scanEntries, rows: scanRows }, null, 2)
  );
  try {
    fs.writeFileSync(path.join(out, 'sentiment.json'), JSON.stringify(await fetchSentiment(), null, 2));
  } catch {
    fs.writeFileSync(path.join(out, 'sentiment.json'), JSON.stringify({ fearGreed: null, vix: null }, null, 2));
  }
  return { out, generatedAt, symbols: (settings.universe || []).length, scanned: scanRows.length, okSymbols, health };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const argVal = (name, dflt) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : dflt;
  };
  const out = argVal('out', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data'));
  runExport(out)
    .then((r) => {
      console.log(`exported ${r.symbols} tracked + ${r.scanned} scanned (${r.okSymbols} usable: ${r.health.freshSymbols} fresh, ${r.health.cachedSymbols} cached; health=${r.health.status}) to ${r.out} (${r.generatedAt})${DEMO ? ' [DEMO]' : ''}`);
      if (r.health.status === 'failed') {
        console.error('export failed: no usable fresh or cached snapshot remains');
        process.exit(1);
      }
    })
    .catch((e) => {
      console.error('export failed:', e.message);
      process.exit(1);
    });
}
