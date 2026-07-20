# Next.js + PostgreSQL Performance Case Study

A performance investigation on a production Next.js 15 / Neon PostgreSQL application, from baseline measurement through optimization to load testing at 300K+ rows.

**Headline result:** the admin panel went from collapsing at 2 requests/second to serving the same load at 334 ms p95 with zero errors.

> This benchmark was conducted on [c-repo.com](https://c-repo.com), a live tire shop web application built and deployed solo as a freelance project. The application source is private; this repository contains the measurement work — load test scripts, raw results, query plans, and the before/after code changes that were measured.

---

## Results

### Admin panel — same load, same hardware, only the optimizations differ

Both runs: 300K appointments + 50K tires + 50K tire hotel requests, 2048 MB Node heap, production build, identical machine. Load: 2 iterations/second via k6 `constant-arrival-rate`.

| Metric | Unoptimized | Optimized | Change |
|---|---|---|---|
| p50 latency | 8,990 ms | 70 ms | **128× faster** |
| p95 latency | 60,000 ms (timeout) | 334 ms | **180× faster** |
| p99 latency | 60,001 ms | 346 ms | — |
| Throughput | 0.83 req/s | 9.75 req/s | **11.7× higher** |
| Error rate | 21.8% | 0% | — |
| Dropped iterations | 204 | 2 | — |

The unoptimized build was already failing at 2 iterations/second, so higher load levels could only be measured on the optimized build.

Two things to note about this table. The 60,000 ms values are k6's request timeout rather than completed responses, so 180× is a lower bound. And the unoptimized run had `unstable_cache` bypassed while the optimized run did not — a second variable alongside the four code changes. [REPORT.md](./REPORT.md) covers both in §5.1.

### Optimized build — where it saturates

| Target rate | Actual throughput | p95 | p99 | Errors |
|---|---|---|---|---|
| 2 iter/s | 9.75 req/s | 334 ms | 346 ms | 0% |
| 5 iter/s | 17.7 req/s | 4,643 ms | 5,761 ms | 0% |
| 10 iter/s | 17.0 req/s | 15,140 ms | 18,897 ms | 0% |
| 25 iter/s | 18.1 req/s | 44,751 ms | 52,833 ms | 2.1% |
| 50 iter/s | 26.4 req/s | 60,000 ms | 60,001 ms | 70.6% |

Throughput flattens at roughly 17–18 req/s. Past that point requests queue rather than complete, and latency grows while throughput does not.

**Where it breaks:** at 25 iter/s, every dashboard and list request still returned 200 — only logins failed (54 of 554). At 50 iter/s, CSRF token requests failed 2,000 times out of 3,006. The failures concentrate in the authentication step, not in the data-heavy pages. The exact cause was not isolated.

### Database queries — index vs no index

Measured with `EXPLAIN (ANALYZE, BUFFERS)` on 300K rows. Raw plans in [`db/`](./db/).

| Query | No index | With index | Speedup | Disk reads |
|---|---|---|---|---|
| `COUNT appointments WHERE status = 'pending'` | 542 ms | 78 ms | 6.9× | 8,216 → 407 |
| `SELECT appointments ORDER BY created_at LIMIT 21` | 142 ms | 9.4 ms | 15.1× | 7,936 → 24 |
| `COUNT tire_hotel_requests WHERE status = 'pending'` | 232 ms | 7.6 ms | 30.5× | 1,274 → 16 |

The planner switched from `Parallel Seq Scan` to `Index Only Scan` / `Index Scan Backward`. `Heap Fetches: 0` on the index-only scans confirms the queries were satisfied entirely from the index.

### Public booking flow

`constant-vus` executor with 1–3 s think time, optimized build.

| Concurrent users | p95 | p99 | Throughput | Errors |
|---|---|---|---|---|
| 10 | 166 ms | 896 ms | 4.7 req/s | 0% |
| 50 | 129 ms | 718 ms | 23.5 req/s | 0% |
| 100 | 151 ms | 1,028 ms | 47.3 req/s | 0% |

Throughput scales near-linearly while p95 stays flat — the clearest horizontal scaling signal in this benchmark.

---

## What Was Changed

Four changes, each visible as a before/after pair in [`code/`](./code/):

**Cursor-based pagination** — `randevular`, `lastikler`  
Admin list pages ran `SELECT *` with no `LIMIT`, loading entire tables into memory on every request. Replaced with cursor pagination (page size 20 and 50). Memory per request is now constant regardless of table size. Cursor was chosen over offset because `OFFSET n` still scans and discards `n` rows — the cost grows with page depth.

**Composite indexes** — `appointments`, `tire_hotel_requests`  
No indexes existed on the filtered or sorted columns. Added `(status, created_at)`, `(created_at)`, and `(status)`. See the table above for measured effect.

**Parallel dashboard queries** — `admin-page`  
Seven independent queries ran sequentially, each paying a ~70 ms round trip to Neon in Frankfurt. `Promise.all` runs them concurrently. Estimated saving is ~420 ms per request from network overhead alone; this was not isolated in a dedicated benchmark.

**Request-level deduplication** — `get-settings`, `get-services`  
Header, footer, and page components each called `getSiteSettings()` independently, producing duplicate queries within a single render. Wrapping with React `cache()` reduces this to one query per render pass.

---

## Test Environment

| | |
|---|---|
| CPU | Intel Core i7-13650HX |
| RAM | 15.6 GB |
| OS | Windows 11 |
| Node.js | v22.16.0 |
| Next.js | 15.5.18 |
| Build | Production (`next build && next start`) |
| Node heap | 2048 MB (`--max-old-space-size=2048`) |
| Database | Neon PostgreSQL Pro, eu-central-1 (Frankfurt) |
| Connection | Pooler URL |
| k6 | v2.1.0 |
| Client → DB RTT | ~70 ms (Ankara → Frankfurt) |

**Data volume:** 300,000 appointments · 50,000 tires · 50,000 tire hotel requests

---

## Repository Contents

```
scenarios/     k6 load-test scenarios
  admin.js       login → dashboard → tire list → appointment list (arrival-rate)
  catalog.js     home → catalog → detail → services (constant-vus)
  booking.js     appointment page + slots API (constant-vus)
  mixed.js       70% catalog / 25% booking / 5% admin

results/
  unoptimized/   raw k6 JSON — no index, no pagination, sequential queries
  optimized/     raw k6 JSON — all optimizations applied

db/
  explain-analyze-without-index.txt    raw EXPLAIN (ANALYZE, BUFFERS) output
  explain-analyze-with-index.txt
  schema-without-index.ts              Drizzle schema, baseline
  schema-with-index.ts                 Drizzle schema, with indexes
  _idx.js                              create / drop indexes
  seed-scale.ts                        generates the 300K+ dataset

code/          before/after pairs for each optimization

environment.md   hardware, software versions, data volume
crash-notes.md   OOM crash documentation
```

Every latency, throughput, and error figure in this README comes from a file in `results/`; every query timing comes from `db/`. Environment details are in `environment.md`.

> **Scope note.** These measurements were taken with three indexes in place. A fourth index — `tires (created_at)`, supporting catalog pagination — was added to the application after this benchmark and is not reflected in the query plans or load-test results here.

---

## Reproducing

Requires a PostgreSQL database and the application source (private). The scripts in `db/` import the application's Drizzle schema and are included here as reference, not as standalone tools — they run from within the application repository.

```bash
# 1. Seed the dataset (run from the application root)
npx tsx scripts/seed-scale.ts

# 2. Baseline — drop indexes
node db/_idx.js drop

# 3. Run against the unoptimized build
k6 run -e VUS=2 -e DURATION=2m \
       -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... \
       scenarios/admin.js

# 4. Apply indexes
node db/_idx.js create

# 5. Run against the optimized build
k6 run -e VUS=2 -e DURATION=2m \
       -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... \
       scenarios/admin.js
```

In `admin.js`, `VUS` sets iterations per second — the scenario uses `constant-arrival-rate`, not virtual users.

---

## Methodology Notes

**`constant-arrival-rate` for the admin scenario.** With `constant-vus`, a slower server produces fewer requests, which masks the very regression being measured — coordinated omission. Arrival-rate holds request pressure constant regardless of server response time.

**Public scenarios use `constant-vus` with think time.** Real users read a page before clicking. Arrival-rate would misrepresent that traffic shape.

**Production build, not dev.** Dev-mode numbers reflect the dev compiler, not deployed performance.

**Cold vs warm separation.** Neon is serverless and sleeps when idle; the first query after wake-up carries that cost. Early measurements that ignored this were off by an order of magnitude and were discarded.

---

## Known Limitations

- **k6 ran on the same machine as the server.** CPU and memory consumed by the load generator were unavailable to the application. Real capacity is likely higher than measured.
- **~70 ms database round trip.** The database is in Frankfurt, the test machine in Ankara. A co-located database would substantially reduce per-query cost, especially for the sequential-query baseline.
- **Single instance, no CDN.** No horizontal scaling and no edge caching. The booking flow's near-linear scaling suggests the application would scale horizontally.
- **Synthetic traffic.** Generated data and scripted flows. Real traffic patterns differ.
- **`Promise.all` was not isolated.** Its contribution is estimated from measured RTT, not separated in its own A/B run.
- **Crash logs from the earliest OOM event were lost** to terminal rotation and are reconstructed from notes taken at the time.

---

## Full Analysis

See [REPORT.md](./REPORT.md) for the OOM crash investigation, the catalog transfer-volume finding, per-optimization detail, and the bugs this work surfaced.

