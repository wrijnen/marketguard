# MarketGuard

MarketGuard is a self-hosted stop-loss risk monitor for stocks, ETFs, crypto, and indices. It tracks trailing stops, ranks positions by current distance to stop, records breach history, and evaluates configurable price alerts.

- **Repository:** https://github.com/wrijnen/marketguard
- **GitHub Pages:** https://wrijnen.github.io/marketguard/
- **Stack:** Node.js and vanilla JavaScript, with no runtime dependencies or frontend build step

MarketGuard is not affiliated with stoplossalert.nl. Market data may be delayed. The project is for educational use only and does not provide financial advice.

## Features

- **Tracked dashboard:** add any supported symbol, including symbols outside the default market universe. Custom tracked symbols appear in server scans, static exports, charts, and alerts.
- **Current-price risk:** distance, status, and price-based badges use the latest available quote rather than mixing a live price with a stale closing-price distance.
- **Trailing stops:** configurable global and per-symbol stop percentages, 3M/6M/1Y lookbacks, and an ATR-based alternative stop.
- **Market scanner:** 49 default symbols across US, EU, Asia, India, ETFs, crypto, and indices, with category, region, indicator, and status filters.
- **Consistent history:** split-adjusted closes and OHLC values are used for snapshots, sparklines, charts, and breach/recovery/reset events.
- **Honest indicators:** MA50 and MA200 are shown only when enough observations exist. Quote timestamps distinguish live, delayed, demo, and unknown freshness.
- **Breach history:** one year of breaches, recoveries, and stop resets, with unavailable symbols reported explicitly.
- **Persistent alerts:** below/above price, near-stop, stop-breach, and recovery rules with real-time, daily, or weekly delivery. Edit and clear transitions persist correctly in server and static modes.
- **Reliable static mode:** local settings survive refreshes, new export data invalidates caches, and cached histories can still produce snapshots when upstream providers fail.
- **Accessible workspace:** semantic tabs, keyboard navigation, focus-trapped dialogs, labeled controls, live regions, reduced-motion support, and responsive tables/cards.

## Quick start

Requires Node.js 18 or newer. No `npm install` is needed.

```bash
npm start          # http://127.0.0.1:3000 with real market data
npm run demo       # synthetic data, fully offline
npm test           # unit, API, export, scheduling, and static-frontend tests
```

The server binds to loopback by default.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Listen port |
| `HOST` | `127.0.0.1` | Bind address |
| `DEMO` | off | `1` enables synthetic data |
| `DATA_DIR` | `./data` | Settings, alerts, and runtime persistence |

## Stop-loss calculation

For each symbol, MarketGuard adjusts daily history and computes:

- `stop = highest adjusted close in lookback × (1 − stopPct / 100)`
- `stopATR = highest adjusted high in lookback − atrMult × ATR(14)`
- `distance% = (current quote − stop) / current quote × 100`

A negative distance means the current quote is below the stop. Status rules are:

| Condition | Status |
| --- | --- |
| `abs(distance) > 40%` | Check data |
| `distance <= 0` | Breached |
| `distance <= threshold` | Near stop |
| `distance <= 10%` | Watch |
| Otherwise | Safe |

The stop ratchets upward with new highs and steps down only when an old high leaves the lookback window. A breach does not lower the stop. Split detection uses the matched split factor, preserving ordinary market movement between sessions. Yahoo OHLC values are scaled onto the same adjustment basis as adjusted close.

MA50 requires 50 observations and MA200 requires 200. The safe-buffer badge starts strictly above 10%, with a small floating-point tolerance at the boundary.

## Settings validation

Server and static modes share the same validation rules:

| Setting | Accepted values |
| --- | --- |
| `stopPct` | 1–50 |
| `lookback` | Integer from 1–1000 sessions |
| `atrMult` | 0.5–6 |
| `threshold` | 1–30 |
| `stops` | Per-symbol values from 1–50 |
| `universe` | Up to 200 unique, valid symbols; an empty watchlist is allowed |

Invalid server updates return HTTP 400 without changing stored settings. Settings writes use a temporary file and atomic rename.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/health` | Status and demo flag |
| GET/PUT | `/api/settings` | Read or validate/update settings |
| GET | `/api/scan?scope=all\|tracked` | Market plus custom tracked rows, or tracked rows only |
| GET | `/api/quote?symbols=A,B` | Latest quotes with source, timestamp, currency, and freshness |
| GET | `/api/history/:symbol?range=1y` | Split-adjusted daily OHLCV |
| GET | `/api/sentiment` | CNN Fear & Greed and VIX |
| GET/POST | `/api/alerts` | List or create alerts |
| PATCH | `/api/alerts/:id` | Edit and reset changed alert state |
| DELETE | `/api/alerts/:id` | Delete an alert |
| POST | `/api/alerts/:id/ack` | Acknowledge a triggered alert |
| POST | `/api/evaluate` | Evaluate rules and return newly fired alerts |

Alert body:

```json
{
  "symbol": "AAPL",
  "type": "below|above|near_stop|stop_breach|recovery",
  "value": 150,
  "note": "Optional note",
  "schedule": "realtime|daily|weekly"
}
```

`value` is omitted for `stop_breach` and `recovery`. Price-alert values must be positive; near-stop values must be non-negative. Stop-based rules use the current quote and current stop distance. Near-stop rules do not duplicate an already breached condition.

Daily digests use the first 17:45 after each trigger. Weekly digests use the first Friday 16:30 after each trigger, in the browser's local timezone. Browser notifications and digest delivery require an open page. Server rules are evaluated every 60 seconds; static rules are evaluated every 30 seconds while the page is open.

## GitHub Pages and data refresh

The static site uses generated JSON rather than direct browser calls to market-data providers.

```bash
node server/export.js --out public/data
DEMO=1 node server/export.js --out public/data
```

`.github/workflows/update-data.yml` refreshes the `gh-pages` branch:

- Every 5 minutes on weekdays from 13:00–22:59 UTC
- Every 30 minutes during other weekday hours and on weekends
- On pushes to the default branch and on manual dispatch

The schedules do not overlap. A workflow concurrency group serializes data commits, and empty commits are skipped.

Each export writes:

- `data/scan.json` and `data/scan-all.json`
- `data/history/*.json`
- `data/settings.json`, `data/index.json`, and `data/sentiment.json`
- `data/health.json` with fresh, cached, and failed symbol counts

Fresh and cached histories are both used for snapshots. The export exits nonzero only when no usable fresh or cached snapshot remains. History filenames include a deterministic encoding of the full symbol to prevent punctuation collisions. Existing legacy files are migrated before stale generated files are removed.

The page checks `data/index.json` every 60 seconds. New exports invalidate settings, history, and scan caches. The header's data age uses the oldest available quote timestamp, and the source label uses the most common quote source.

To publish, set **Settings → Pages → Build and deployment → Source** to **Deploy from a branch**, then select `gh-pages` and `/ (root)`. The workflow needs **Read and write permissions** under **Settings → Actions → General → Workflow permissions**.

## Project layout

```text
server/
  index.js       HTTP server, validated settings, API routes, static files
  data.js        Range-aware caches, quotes, adjusted history, snapshots, scans
  alerts.js      Persistent alert store and current-price evaluation
  export.js      Static export with cached-history fallback and health metadata
  demo.js        Seeded offline data
  universe.js    Default watchlist, market universe, custom-symbol merging
  indicators.js  Re-export of the shared calculation module
public/
  app.js         Server/static frontend, rendering, alerts, charts, dialogs
  indicators.js  Shared stop, split, event, indicator, and filename math
  settings.js    Shared settings validation and sanitization
  schedule.js    Daily/weekly digest scheduling
  index.html     Semantic application shell
  styles.css     Responsive professional design system
test/            Unit, API, export, schedule, and static-browser regressions
```

## Design

The interface uses a light, neutral financial-workspace design by default, with an optional neutral dark theme. It uses system fonts, solid surfaces, compact tables, visible labels, restrained status colors, and a single blue accent. It does not use gradients, glassmorphism, neon colors, or decorative generated imagery.

Navigation supports arrow keys, Home, and End. Dialogs trap focus and restore it on close. Status is always written as text, forms have labels, charts have accessible names, and mobile layouts preserve access to scanner actions.

## Data sources

- Quotes: CNBC → Yahoo Finance → Stooq → latest history close; crypto via CoinGecko
- History: Yahoo adjusted chart data → Nasdaq → Stooq; crypto via CoinGecko
- Index history: direct index data when available, otherwise a clearly marked proxy ETF scaled to the current index quote
- Sentiment: CNN Fear & Greed public endpoint and VIX

These are unofficial, free endpoints and can fail or rate-limit. Every quote carries its available timestamp, source, currency, and freshness so stale or delayed data is visible.
