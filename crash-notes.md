# OOM / Crash Notes

> Terminal output files were rotated and no longer contain the original crash logs.
> The following information is reconstructed from BASELINE.md documentation
> written at the time of the crashes.

## Crash Event 1 — 1M Records, 512MB Heap

**Date:** 2026-07-13 / 2026-07-14
**Heap limit:** 512MB (--max-old-space-size=512, via start:test script)
**Data:** 1,000,000 appointments
**Trigger:** k6 ladder test at ~100 VU

**Error message (reconstructed):**
```
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed
  - JavaScript heap out of memory
```

**Root cause:**
`/admin/randevular` endpoint executed `SELECT * FROM appointments ORDER BY created_at DESC`
with no LIMIT clause. With 1M rows:
1. Neon attempted to return the full result set
2. Neon returned "response too large" error (64MB response limit exceeded)
3. Node.js heap (512MB) was exhausted trying to parse/hold the response
4. Process crashed with OOM

**Observed behavior:**
- At 10 VU: 48.43% error rate, avg response 31.95s
- At 100 VU: System crash, all requests failed
- Other endpoints (/admin dashboard, /admin/lastikler) also became unresponsive
  because they shared the same Node.js process

## Crash Event 2 — Test A v2, 2048MB Heap, Rate=2/s

**Date:** 2026-07-17
**Heap limit:** 2048MB (--max-old-space-size=2048)
**Data:** 300,000 appointments + 50,000 tires
**Trigger:** k6 constant-arrival-rate at rate=2 iterations/second

**Observed behavior:**
The server did not literally OOM crash, but became functionally unresponsive:
- p95: 60,000ms (k6 timeout)
- p50: 8,990ms
- Error rate: 21.77%
- Throughput: 0.83 req/s (vs 9.75 req/s with optimizations)

**Root cause:**
Each iteration hits 3 admin endpoints:
1. `/admin` — 7 sequential queries without indexes (no Promise.all)
2. `/admin/lastikler` — SELECT * FROM tires (50K rows, no LIMIT)
3. `/admin/randevular` — SELECT * FROM appointments (300K rows, no LIMIT)

At rate=2/s, multiple concurrent requests each attempted to load 300K+50K rows
into memory simultaneously. While the 2048MB heap prevented a hard OOM crash,
the server spent all its time in garbage collection and serialization,
making it effectively dead.

## Key Insight

The difference between a hard OOM crash (512MB) and functional death (2048MB)
is only the heap size. The underlying architectural problem is the same:
unbounded SELECT * without pagination loads the entire table into memory
per request, making the system's memory consumption proportional to data volume
rather than constant per request.
