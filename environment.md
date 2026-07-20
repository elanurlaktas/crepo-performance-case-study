# Test Environment

## Hardware

| Parameter | Value |
|---|---|
| CPU | 13th Gen Intel(R) Core(TM) i7-13650HX |
| RAM | 15.6 GB |
| OS | Microsoft Windows 11 Home Single Language 10.0.26200 |

## Software

| Parameter | Value |
|---|---|
| Node.js | v22.16.0 |
| k6 | v2.1.0 (commit/83a87a41e2, go1.26.4, windows/amd64) |
| Next.js | 15.5.18 |
| drizzle-orm | ^0.45.2 |
| @neondatabase/serverless | ^1.1.0 |

## Database

| Parameter | Value |
|---|---|
| Provider | Neon PostgreSQL |
| Plan | Pro (5GB storage, 300 GiB transfer) |
| Region | eu-central-1 (Frankfurt) |
| Connection | Pooler URL (-pooler suffix) |
| SSL | sslmode=require, channel_binding=require |

## Data Volume

| Table | Row Count |
|---|---|
| appointments | 300,000 |
| tires | 50,000 |
| tire_hotel_requests | 50,000 |
| services | 8 |
| site_settings | 1 |
| admins | 1 |

## Runtime Configuration

| Parameter | Value |
|---|---|
| Node.js heap limit | 2048MB (--max-old-space-size=2048) |
| Build mode | Production (next build + next start) |
| Cache (Test A) | DISABLE_CACHE=true (unstable_cache bypassed) |
| Cache (Test C) | DISABLE_CACHE not set (unstable_cache active) |
| Port | 3000 (localhost) |

## Network

| Parameter | Value |
|---|---|
| Client location | Ankara, Turkey |
| Server location | localhost:3000 |
| Database location | Frankfurt, Germany (eu-central-1) |
| Estimated RTT (client-DB) | ~70ms |
| k6 runs on | Same machine as Next.js server |

## k6 Configuration

| Parameter | Value |
|---|---|
| Executor | constant-arrival-rate (admin); constant-vus (catalog, booking) |
| Rate levels | 2, 5, 10, 25, 50 iterations/second (admin.js) |
| VU levels | 10, 50, 100 virtual users (catalog.js, booking.js) |
| Duration per level (admin) | ~2–2.5 minutes |
| Duration per level (catalog, booking) | ~3 minutes |
| Scenario | admin.js (login → dashboard → lastikler → randevular); catalog.js and booking.js run separately with constant-vus |
| Error threshold | 5% (breakpoint) |
| Summary stats | avg, min, med, max, p(90), p(95), p(99) |

## Test Date

2026-07-17
