# Performance Report

**Application:** [c-repo.com](https://c-repo.com) — Next.js 15 / Neon PostgreSQL tire shop  
**Scope:** Baseline measurement, four optimizations, load testing at 300K+ rows  
**Date:** July 2026

---

## 1. How This Started

The application worked. With a few dozen rows in each table, every page loaded in well under a second and nothing looked wrong.

The question was what would happen at scale — so the tables were seeded with realistic volume and the same pages were measured again. The admin panel stopped responding.

What follows is the investigation, the fixes, and the measurements that verify them.

---

## 2. Baseline: Measuring Before Changing Anything

### 2.1 The first measurement was wrong

The first baseline showed `/randevu` taking 5,175 ms. Repeated measurement of the same page showed ~400 ms.

The difference was Neon's serverless cold start. The database sleeps when idle; the first query after wake-up pays the wake-up cost. A measurement that mixes cold and warm runs is not a measurement of anything.

Every subsequent figure in this report is warm: each page was loaded 4–5 times, the first result discarded, the rest averaged.

### 2.2 The bottleneck was not SQL

With small tables, this query took 64 ms:

```sql
SELECT count(*) FROM appointments WHERE status = 'pending'
```

The table held two rows.

Locally, this query is sub-millisecond. The 64 ms was almost entirely network — Ankara to Frankfurt and back. Measured across queries, the fixed cost was ~65–80 ms regardless of what the query did.

This reframed the problem. The goal was not "make queries faster." At this stage the queries were already fast. The goal was **issue fewer queries, and stop issuing them one at a time.**

### 2.3 Independent queries running sequentially

The admin dashboard's four counter queries:

```
SELECT count(*) FROM appointments WHERE status = 'pending';        64 ms
SELECT count(*) FROM tire_hotel_requests WHERE status = 'pending'; 69 ms
SELECT count(*) FROM blog_posts;                                   60 ms
SELECT count(*) FROM tires WHERE is_active = true;                 66 ms
                                                          total:  259 ms
```

None of these depends on another. They could run concurrently. They did not.

### 2.4 The same query, repeatedly, in one render

Request-level tracing showed duplicates: three `COUNT` queries running twice per admin render, and `site_settings` fetched twice on `/randevu` — eight times on a cold render.

The cause is structural. Header, footer, form, and page are separate components. Each calls `getSettings()`. None knows another already did. Every duplicate is another ~70 ms round trip.

### 2.5 Building the ability to measure

An early attempt to measure `/lastikler` reported zero queries. The route was served from `unstable_cache`, so the database was never touched.

Under load testing this would have been worse than useless: k6 would hammer a cached route, the database would see nothing, and the test would report excellent numbers about nothing.

A `DISABLE_CACHE` flag was added to bypass all cache layers during measurement. Query counting was implemented with `AsyncLocalStorage` to attribute queries to individual requests.

Being unable to measure is itself a problem to solve, and solving it came before any optimization.

---

## 3. The Crash

### 3.1 One million rows, 512 MB heap

With one million appointments and the heap capped at 512 MB, a k6 ladder test at ~100 VU produced:

```
FATAL ERROR: Ineffective mark-compacts near heap limit
JavaScript heap out of memory
```

The chain:

1. `/admin/randevular` executed `SELECT * FROM appointments ORDER BY created_at DESC` with no `LIMIT`
2. Neon attempted to return the full result set and exceeded its 64 MB response limit
3. Node.js exhausted its heap while handling the response
4. The process died

At 10 VU the error rate was 48.43% with an average response time of 31.95 s. At 100 VU the server was gone.

Because Node.js runs the entire application in a single process, the crash was not confined to one route. The dashboard, the tire list, the public pages — everything on that process stopped.

> Terminal output from this event was lost to log rotation. The description above is reconstructed from notes recorded at the time.

### 3.2 Raising the heap did not fix it

The heap was raised to 2048 MB and the dataset reduced to 300K appointments. The process no longer crashed outright. It stopped responding instead:

| | |
|---|---|
| p50 | 8,990 ms |
| p95 | 60,000 ms (k6 timeout) |
| Error rate | 21.77% |
| Throughput | 0.83 req/s |

Each iteration hit three admin routes. `/admin/randevular` pulled 300K rows. `/admin/lastikler` pulled 50K. `/admin` ran seven sequential unindexed queries. Two concurrent requests were enough to make the server useless.

### 3.3 What the two failures have in common

The difference between a hard crash at 512 MB and functional death at 2048 MB is the heap size. The defect is identical: **memory consumption per request scaled with table size instead of staying constant.**

More heap buys a larger table before failure, or one more concurrent user. It does not change the shape of the problem.

A correct implementation reads a bounded number of rows per request. The table can grow without bound; the request cost does not move.

---

## 4. The Four Changes

### 4.1 Cursor-based pagination

**Files:** `code/randevular-before.tsx` → `code/randevular-after.tsx`, `code/lastikler-before.tsx` → `code/lastikler-after.tsx`

Before — the entire table, every request:

```typescript
const rows = await db
  .select()
  .from(appointments)
  .orderBy(desc(appointments.createdAt))
```

After — a fixed page, anchored on a cursor:

```typescript
const PAGE_SIZE = 20

const rows = await db
  .select()
  .from(appointments)
  .where(cursorDate ? lt(appointments.createdAt, cursorDate) : undefined)
  .orderBy(desc(appointments.createdAt))
  .limit(PAGE_SIZE + 1)
```

**Why cursor and not offset.** `LIMIT 20 OFFSET 5000` still scans and discards 5,000 rows before returning anything; the cost grows with page depth. A cursor is a `WHERE` clause the index can seek to directly, so page 250 costs what page 1 costs. Offset also drifts when rows are inserted between requests — a row seen on page 1 can reappear on page 2. A cursor anchored to a timestamp does not drift.

The trade-off is that cursors cannot jump to an arbitrary page number — navigation is next and previous only. The implementation still carries a `page` parameter, but it is a display counter for the "showing 41–60" label, not a seek key. For an admin list ordered newest-first, direct page access was not needed.

**The `PAGE_SIZE + 1` detail.** Requesting 21 rows for a 20-row page answers "is there a next page?" from the row count, with no second query.

### 4.2 Composite indexes

**Files:** `db/schema-without-index.ts` → `db/schema-with-index.ts`, toggle script in `db/_idx.js`

```sql
CREATE INDEX appointments_status_created_at_idx ON appointments (status, created_at);
CREATE INDEX appointments_created_at_idx        ON appointments (created_at);
CREATE INDEX tire_hotel_requests_status_idx     ON tire_hotel_requests (status);
```

The composite index covers the dominant admin query shape: filter on `status`, sort by `created_at`. The single-column index on `created_at` serves cursor pagination when no status filter is applied.

Measured effect, `EXPLAIN (ANALYZE, BUFFERS)`, 300K rows:

| Query | Plan without index | Plan with index | Time | Disk reads |
|---|---|---|---|---|
| `COUNT` by status | Parallel Seq Scan | Index Only Scan | 542 → 78 ms | 8,216 → 407 |
| `ORDER BY created_at LIMIT 21` | Gather Merge + Sort | Index Scan Backward | 142 → 9.4 ms | 7,936 → 24 |
| `COUNT` tire hotel by status | Seq Scan | Index Only Scan | 232 → 7.6 ms | 1,274 → 16 |

`Heap Fetches: 0` on the index-only scans means the queries never touched the table — the index alone answered them.

Disk reads matter more than wall-clock time here. Time varies with cache state and CPU; the number of pages read is a structural property of the plan. Reducing 7,936 page reads to 24 is the same improvement whether the machine is fast or slow.

Note: these are cold-buffer figures from a single run. A separate warm-buffer run produced lower absolute numbers with the same directional result.

A fourth index — `tires (created_at)` — was added to the application after this benchmark, to support cursor pagination on the tire list. It is not reflected in the plans above and its effect was not measured here.

### 4.3 Parallel dashboard queries

**Files:** `code/admin-page-before.tsx` → `code/admin-page-after.tsx`

Seven independent queries, each awaited in turn:

```typescript
const [pendingAppointments] = await db.select(...)  // ~70 ms
const [pendingHotel]        = await db.select(...)  // ~70 ms
// ...five more
```

Each `await` blocks the next line. Seven round trips to Frankfurt, in series.

```typescript
const [ /* seven results */ ] = await Promise.all([
  db.select(...),
  db.select(...),
  // ...
])
```

All seven leave at once; the request waits for the slowest.

**Why this works on a single-threaded runtime.** Node.js runs one thread, but these queries are not CPU work — the process issues them and waits. Waiting is not blocking. The event loop is free while the database works, so seven concurrent waits cost roughly what one costs.

**Estimated saving:** 7 × ~70 ms sequential versus ~70 ms parallel, or ~420 ms of network overhead per request. This is derived from measured RTT, not from an isolated A/B run — the change shipped alongside the others, and its individual contribution is not separable from the combined result in Section 5.

**Precondition:** the queries must be independent. Where one query's result feeds the next, sequencing is required and `Promise.all` does not apply.

### 4.4 Request-level deduplication

**Files:** `code/get-settings-before.ts` → `code/get-settings-after.ts`, `code/get-services-before.ts` → `code/get-services-after.ts`

```typescript
// before
export const getSiteSettings = async () => getCachedSiteSettings()

// after
export const getSiteSettings = cache(async () => getCachedSiteSettings())
```

React's `cache()` deduplicates calls within a single render pass. Components that each request the same data independently now produce one query instead of several.

The scope is deliberately narrow: one render, then discarded. It is not a TTL cache and does not serve stale data across requests.

This change was not isolated in its own benchmark either. Its effect is structural — the duplicate queries documented in Section 2.4 stop happening.

---

## 5. Measured Results

### 5.1 Unoptimized vs optimized, identical conditions

Both runs: 2 iterations/second, `constant-arrival-rate`, 300K appointments + 50K tires + 50K tire hotel requests, 2048 MB heap, production build, same machine.

| Metric | Unoptimized | Optimized | Change |
|---|---|---|---|
| p50 | 8,990 ms | 70 ms | 128× |
| p95 | 60,000 ms | 334 ms | 180× |
| p99 | 60,001 ms | 346 ms | — |
| Throughput | 0.83 req/s | 9.75 req/s | 11.7× |
| Error rate | 21.77% | 0% | — |
| Dropped iterations | 204 | 2 | — |

The unoptimized build failed at the lowest load level tested, so there is no unoptimized data above 2 iterations/second.

### 5.2 Optimized build under increasing load

| Target | Actual throughput | p50 | p95 | p99 | Errors |
|---|---|---|---|---|---|
| 2 iter/s | 9.75 req/s | 70 ms | 334 ms | 346 ms | 0% |
| 5 iter/s | 17.7 req/s | 1,434 ms | 4,643 ms | 5,761 ms | 0% |
| 10 iter/s | 17.0 req/s | 2,547 ms | 15,140 ms | 18,897 ms | 0% |
| 25 iter/s | 18.1 req/s | 6,323 ms | 44,751 ms | 52,833 ms | 2.07% |
| 50 iter/s | 26.4 req/s | — | 60,000 ms | 60,001 ms | 70.6% |

Throughput flattens at 17–18 req/s from 5 iter/s onward. Requested load above that does not produce more completed work; it produces queueing. Latency climbs while throughput does not — the signature of a saturated system.

### 5.3 Where the failures land

Check-level results locate the failure precisely:

**At 25 iterations/second:**

| Step | Passed | Failed |
|---|---|---|
| CSRF token | 554 | 0 |
| Login | 500 | 54 |
| Dashboard | 500 | 0 |
| Tire list | 500 | 0 |
| Appointment list | 500 | 0 |

Every page request that got past login succeeded. Only login failed.

**At 50 iterations/second:**

| Step | Passed | Failed |
|---|---|---|
| CSRF token | 1,006 | 2,000 |
| Login | 108 | 712 |
| Dashboard | 1 | 73 |

Requests stopped getting past the authentication step at all.

The optimizations addressed data access. The remaining ceiling is in the authentication path, which was not optimized and was not the subject of this work. The specific cause — connection pool exhaustion, bcrypt CPU cost, or something else — was not isolated.

Reporting a bottleneck this way is more useful than reporting a single throughput number. It says what to fix next.

### 5.4 Public booking flow

`booking.js`, `constant-vus`, 1–3 s think time, optimized build. Covers `/randevu` (server-rendered page) and `/api/appointments/slots`.

| VU | p95 | p99 | Throughput | Errors |
|---|---|---|---|---|
| 10 | 166 ms | 896 ms | 4.7 req/s | 0% |
| 50 | 129 ms | 718 ms | 23.5 req/s | 0% |
| 100 | 151 ms | 1,028 ms | 47.3 req/s | 0% |

Ten times the users, ten times the throughput, flat p95. This is what horizontal headroom looks like: the application is not the constraint at this load.

The contrast with the admin panel is the point. Same application, same database, different result — because this path has no authentication step and no large result sets.

### 5.5 Catalog browsing

`catalog.js`, `constant-vus`, optimized build. Covers `/`, `/lastikler`, `/lastikler/{slug}`, `/hizmetler`.

| VU | p95 | Server processing p95 | Data transferred | Errors |
|---|---|---|---|---|
| 10 | 1,805 ms | 699 ms | 632 MB | 0% |
| 50 | 17,544 ms | 5,756 ms | 1.11 GB | 0% |
| 100 | 46,055 ms | 3,855 ms | 1.19 GB | 0% |

Total p95 is high while server processing p95 stays comparatively low. The gap is `http_req_receiving` — time spent transferring response bodies, not generating them.

**A later finding explains most of this volume.** The catalog page called `getPublishedTiresSlim()` to populate its sidebar filters. That function selected three columns from every active tire with no `LIMIT` — 50,000 rows on every catalog request. The page itself renders one paginated page of results; the sidebar needs only the distinct brand, season, and width values. Fetching every row to derive a few hundred distinct values is the same unbounded-query defect found in the admin panel, in a different place.

The fix was `SELECT DISTINCT` on the three columns: 50,000 rows became 468 — a 107× reduction.

This function was unbounded during the catalog load tests above, and is the most plausible explanation for the transfer volume. It cannot be attributed retroactively without re-running the tests, which was not done.

Two further factors apply regardless: k6 and the server shared one machine and therefore one network stack, and there was no CDN in front of the application. Server-rendered pages behind edge caching would not be regenerated and re-transferred per request.

---

## 6. What This Work Surfaced

Two defects were found by tooling built for this investigation rather than by reading code.

**Unbounded catalog query.** Found by an end-to-end test running against the 300K-row dataset. With production-sized data (a few dozen tires) the page renders correctly and nothing looks wrong. With 50,000 rows the response exceeded a cache size limit and the page returned 500. The defect existed either way; only the larger dataset made it visible.

**Slug generation dropping Turkish characters.** Found while writing unit tests. `slugifyTire("Lassa", "Çelik", ...)` produced `lassa-elik` — the `Ç` was deleted rather than transliterated to `c`. The same pattern appeared in three separate places in the codebase. Every affected product had a malformed URL. Fixed by routing all slug generation through a single function with Turkish locale support.

Neither defect produced an error, a log line, or a user complaint. Both were silent.

---

## 7. Methodology

**`constant-arrival-rate` for the admin scenario.** Under `constant-vus`, each virtual user waits for a response before issuing the next request. A slower server therefore receives fewer requests — the load adapts to the degradation being measured, and the degradation partially hides itself. This is coordinated omission. Arrival-rate holds request pressure constant regardless of response time.

**`constant-vus` for public scenarios.** Real users read a page before clicking the next link. The public scenarios include 1–3 s think time to reflect that. Arrival-rate would model a traffic shape these pages do not experience.

**Production build.** All measurements use `next build && next start`. Development-mode figures reflect the development compiler, not deployed behaviour.

**Cold and warm runs separated.** Neon sleeps when idle. First-query-after-wake figures are not representative and were discarded.

**One variable at a time.** The unoptimized and optimized runs differ only in the four code and schema changes. Hardware, heap limit, dataset, scenario, and load level are identical.

---

## 8. Limitations

**Load generator on the application host.** k6 consumed CPU, memory, and network capacity that would otherwise have been available to the server. Measured capacity is a floor, not a ceiling.

**~70 ms database round trip.** Database in Frankfurt, test machine in Ankara. This inflates every query cost and disproportionately penalises the sequential-query baseline. A co-located database would compress the differences reported here.

**Single instance, no CDN.** No horizontal scaling and no edge caching. The booking flow's linear scaling suggests the application would scale out, but that was not tested.

**Synthetic data and scripted flows.** Generated rows and fixed navigation paths. Real traffic differs in distribution and cache behaviour.

**`Promise.all` and React `cache()` not isolated.** Both shipped alongside the other changes. Their individual contributions are reasoned about rather than measured.

**Earliest crash logs lost.** Terminal output from the 1M-row OOM event was rotated away. That section is reconstructed from notes taken at the time and is labelled as such.

**Authentication ceiling not diagnosed.** The failure was located precisely — the CSRF and login steps — but the mechanism was not isolated.

---

## 9. Summary

| Change | Effect |
|---|---|
| Cursor pagination | Per-request memory becomes constant instead of proportional to table size |
| Composite indexes | 6.9–30.5× query speedup, 20–330× fewer disk reads, verified by query plan |
| `Promise.all` | ~420 ms estimated network saving per dashboard load (not isolated) |
| React `cache()` | Duplicate queries per render eliminated (not isolated) |

At 2 iterations/second on identical hardware and data, these changes moved the admin panel from 21.8% errors and a 60-second p95 to zero errors and a 334 ms p95. The public booking flow serves 100 concurrent users at 151 ms p95 with no errors.

The remaining ceiling — roughly 17–18 req/s — is in the authentication path, and is the next thing to measure.
