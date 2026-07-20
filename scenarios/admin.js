/**
 * admin.js — Yönetim paneli senaryosu (arrival-rate executor)
 *
 * Sabit istek hızı zorlar — sunucu ne kadar yavaşlarsa yavaşlasın,
 * aynı sayıda istek/saniye gönderilir. Bu, optimizasyon farkını
 * net gösterir (coordinated omission yok).
 *
 * Kullanım (run-ladder.ps1 ile):
 *   $env:ADMIN_EMAIL="scaletest@cakirlar.local"
 *   $env:ADMIN_PASSWORD="$ADMIN_PASSWORD"
 *   .\run-ladder.ps1 -Scenario "scenarios/admin.js"
 */

import http from 'k6/http';
import { sleep, check, fail } from 'k6';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.0.2/index.js';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const RATE = parseInt(__ENV.VUS || '10');
const DURATION = __ENV.DURATION || '3m';
const ADMIN_EMAIL = __ENV.ADMIN_EMAIL;
const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD;

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  fail(
    'ADMIN_EMAIL ve ADMIN_PASSWORD env değişkenleri zorunlu.\n' +
      'Örnek: k6 run -e ADMIN_EMAIL=scaletest@cakirlar.local -e ADMIN_PASSWORD=$ADMIN_PASSWORD scenarios/admin.js'
  );
}

export const options = {
  scenarios: {
    admin: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: RATE * 2,
      maxVUs: RATE * 10,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<3000'],
    http_req_failed: ['rate<0.05'],
  },
};

function login() {
  const csrfRes = http.get(`${BASE_URL}/api/auth/csrf`, {
    tags: { scenario: 'admin', step: 'csrf' },
  });
  check(csrfRes, { 'csrf 200': (r) => r.status === 200 });

  let csrfToken = '';
  try {
    csrfToken = JSON.parse(csrfRes.body).csrfToken;
  } catch {
    fail('CSRF token alınamadı');
  }

  const loginRes = http.post(
    `${BASE_URL}/api/auth/callback/credentials`,
    {
      csrfToken,
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      callbackUrl: `${BASE_URL}/admin`,
    },
    {
      tags: { scenario: 'admin', step: 'login' },
      redirects: 0,
    }
  );

  const location = loginRes.headers['Location'] || '';
  const loginOk = loginRes.status === 302 && !location.includes('error');
  check(loginRes, { 'login başarılı': () => loginOk });
  if (!loginOk) {
    fail(`Login başarısız — status: ${loginRes.status}, location: ${location}`);
  }
}

export default function () {
  login();
  sleep(0.5);

  const params = { tags: { scenario: 'admin' } };

  const dashboard = http.get(`${BASE_URL}/admin`, params);
  check(dashboard, { 'admin dashboard 200': (r) => r.status === 200 });
  sleep(0.5);

  const tiresList = http.get(`${BASE_URL}/admin/lastikler`, params);
  check(tiresList, { 'admin lastikler 200': (r) => r.status === 200 });
  sleep(0.5);

  const appts = http.get(`${BASE_URL}/admin/randevular`, params);
  check(appts, { 'admin randevular 200': (r) => r.status === 200 });
  sleep(0.5);
}

export function handleSummary(data) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `results/admin-${RATE}rate-${ts}.json`;
  return {
    [filename]: JSON.stringify(data, null, 2),
    stdout: textSummary(data, { indent: '  ', enableColors: true }),
  };
}
