/**
 * mixed.js — Gerçekçi karışık trafik
 *
 * Dağılım: %70 catalog | %25 booking | %5 admin
 *
 * k6 "scenarios" API kullanılarak her grup ayrı bir executor üzerinde çalışır.
 * Toplam VU sayısı env'den alınır ve oransal dağıtılır.
 *
 * Kullanım:
 *   k6 run -e VUS=100 -e DURATION=5m -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... scenarios/mixed.js
 */

import http from 'k6/http';
import { sleep, check, fail } from 'k6';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.0.2/index.js';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const TOTAL_VUS = parseInt(__ENV.VUS || '20');
const DURATION = __ENV.DURATION || '2m';
const ADMIN_EMAIL = __ENV.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD || '';

// Oransal VU dağılımı — toplam en az 2 VU olsun
const VU_CATALOG = Math.max(1, Math.round(TOTAL_VUS * 0.70));
const VU_BOOKING = Math.max(1, Math.round(TOTAL_VUS * 0.25));
const VU_ADMIN   = Math.max(1, Math.round(TOTAL_VUS * 0.05));

// seed-small.ts'ten alınan slug'lar
const TIRE_SLUGS = [
  'lassa-revola-185-55-r15',
  'lassa-revola-185-60-r15',
  'lassa-revola-195-50-r15',
  'lassa-revola-195-55-r16',
  'lassa-revola-195-65-r15',
  'lassa-revola-205-55-r16',
  'michelin-primacy-4-plus-205-55-r16',
  'bridgestone-turanza-t005-205-55-r16',
  'bridgestone-blizzak-lm005-205-55-r16',
];

export const options = {
  scenarios: {
    catalog: {
      executor: 'constant-vus',
      vus: VU_CATALOG,
      duration: DURATION,
      exec: 'catalogScenario',
      tags: { scenario: 'catalog' },
    },
    booking: {
      executor: 'constant-vus',
      vus: VU_BOOKING,
      duration: DURATION,
      exec: 'bookingScenario',
      tags: { scenario: 'booking' },
    },
    admin: {
      executor: 'constant-vus',
      vus: VU_ADMIN,
      duration: DURATION,
      exec: 'adminScenario',
      tags: { scenario: 'admin' },
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<2500'],
    http_req_failed: ['rate<0.05'],
    'http_req_duration{scenario:catalog}': ['p(95)<2000'],
    'http_req_duration{scenario:booking}': ['p(95)<2000'],
    'http_req_duration{scenario:admin}': ['p(95)<3000'],
  },
};

// ── Yardımcı fonksiyonlar ──────────────────────────────────────────────────

function thinkTime() {
  sleep(1 + Math.random() * 2);
}

function futureDate(daysAhead) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

function randomSlug() {
  return TIRE_SLUGS[Math.floor(Math.random() * TIRE_SLUGS.length)];
}

// ── Catalog (%70) ──────────────────────────────────────────────────────────

export function catalogScenario() {
  const p = { tags: { scenario: 'catalog' } };

  check(http.get(`${BASE_URL}/`, p),                              { '/  200': (r) => r.status === 200 });
  thinkTime();
  check(http.get(`${BASE_URL}/lastikler`, p),                     { '/lastikler 200': (r) => r.status === 200 });
  thinkTime();
  check(http.get(`${BASE_URL}/lastikler/${randomSlug()}`, p),     { '/lastikler/{slug} 200': (r) => r.status === 200 });
  thinkTime();
  check(http.get(`${BASE_URL}/hizmetler`, p),                     { '/hizmetler 200': (r) => r.status === 200 });
  thinkTime();
}

// ── Booking (%25) ──────────────────────────────────────────────────────────

export function bookingScenario() {
  const p = { tags: { scenario: 'booking' } };

  check(http.get(`${BASE_URL}/randevu`, p), { '/randevu 200': (r) => r.status === 200 });
  thinkTime();

  const date = futureDate(1 + Math.floor(Math.random() * 7));
  const slots = http.get(`${BASE_URL}/api/appointments/slots?date=${date}`, p);
  check(slots, {
    'slots 200': (r) => r.status === 200,
    'slots JSON': (r) => { try { return JSON.parse(r.body) !== null; } catch { return false; } },
  });
  thinkTime();
}

// ── Admin (%5) ─────────────────────────────────────────────────────────────

export function adminScenario() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    fail('Admin senaryosu için ADMIN_EMAIL ve ADMIN_PASSWORD env değişkenleri gerekli.');
  }

  // CSRF token al
  const csrfRes = http.get(`${BASE_URL}/api/auth/csrf`, {
    tags: { scenario: 'admin', step: 'csrf' },
  });
  check(csrfRes, { 'csrf 200': (r) => r.status === 200 });

  let csrfToken = '';
  try { csrfToken = JSON.parse(csrfRes.body).csrfToken; }
  catch { fail('CSRF token alınamadı'); }

  // Login — NextAuth v5 always responds with 302; redirects: 0 keeps the raw
  // redirect so k6 stores the Set-Cookie session token in the VU cookie jar.
  const loginRes = http.post(
    `${BASE_URL}/api/auth/callback/credentials`,
    { csrfToken, email: ADMIN_EMAIL, password: ADMIN_PASSWORD, callbackUrl: `${BASE_URL}/admin` },
    { tags: { scenario: 'admin', step: 'login' }, redirects: 0 }
  );
  check(loginRes, { 'login 200/302': (r) => r.status === 302 });
  sleep(1);

  const p = { tags: { scenario: 'admin' } };
  check(http.get(`${BASE_URL}/admin`, p),            { '/admin 200': (r) => r.status === 200 });
  thinkTime();
  check(http.get(`${BASE_URL}/admin/lastikler`, p),  { '/admin/lastikler 200': (r) => r.status === 200 });
  thinkTime();
  check(http.get(`${BASE_URL}/admin/randevular`, p), { '/admin/randevular 200': (r) => r.status === 200 });
  thinkTime();
}

// ── Özet ──────────────────────────────────────────────────────────────────

export function handleSummary(data) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `results/mixed-${TOTAL_VUS}vu-${ts}.json`;
  return {
    [filename]: JSON.stringify(data, null, 2),
    stdout: textSummary(data, { indent: '  ', enableColors: true }),
  };
}
