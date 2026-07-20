/**
 * booking.js — Randevu akışı (sadece okuma)
 *
 * Akış: /randevu sayfasını aç → slot API'yi çağır
 * Yazma testi yok — sadece GET operasyonları.
 *
 * Kullanım:
 *   k6 run -e VUS=20 -e DURATION=2m scenarios/booking.js
 */

import http from 'k6/http';
import { sleep, check } from 'k6';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.0.2/index.js';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const VUS = parseInt(__ENV.VUS || '10');
const DURATION = __ENV.DURATION || '1m';

export const options = {
  vus: VUS,
  duration: DURATION,
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.05'],
  },
};

/**
 * Bugünden itibaren N gün sonraki tarihi YYYY-MM-DD formatında döner.
 * Slot API'si geçmiş ve bugünkü tarihleri reddedebileceğinden
 * en az 1 gün ilerisi kullanılır.
 */
function futureDate(daysAhead) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

export default function () {
  const params = { tags: { scenario: 'booking' } };

  // 1. Randevu sayfası
  const page = http.get(`${BASE_URL}/randevu`, params);
  check(page, { 'randevu sayfası 200': (r) => r.status === 200 });
  sleep(1 + Math.random() * 2);

  // 2. Müsait slot'ları çek — gerçek tarihlerle (1-7 gün ileri)
  const daysAhead = 1 + Math.floor(Math.random() * 7);
  const date = futureDate(daysAhead);
  const slots = http.get(
    `${BASE_URL}/api/appointments/slots?date=${date}`,
    params
  );
  check(slots, {
    'slots 200': (r) => r.status === 200,
    'slots JSON': (r) => {
      try {
        const body = JSON.parse(r.body);
        return body !== null && typeof body === 'object';
      } catch {
        return false;
      }
    },
  });
  sleep(1 + Math.random() * 2);
}

export function handleSummary(data) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `results/booking-${VUS}vu-${ts}.json`;
  return {
    [filename]: JSON.stringify(data, null, 2),
    stdout: textSummary(data, { indent: '  ', enableColors: true }),
  };
}
