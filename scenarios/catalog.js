/**
 * catalog.js — Katalog gezme senaryosu
 *
 * Akış: / → /lastikler → /lastikler/{slug} → /hizmetler
 * Gerçek kullanıcı davranışını simüle etmek için sayfa geçişlerinde 1-3sn bekleme.
 *
 * Kullanım:
 *   k6 run -e VUS=50 -e DURATION=3m scenarios/catalog.js
 */

import http from 'k6/http';
import { sleep, check } from 'k6';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.0.2/index.js';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const VUS = parseInt(__ENV.VUS || '10');
const DURATION = __ENV.DURATION || '1m';

// seed-small.ts'ten alınan gerçek slug'lar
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
  vus: VUS,
  duration: DURATION,
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.05'],
  },
};

function randomSlug() {
  return TIRE_SLUGS[Math.floor(Math.random() * TIRE_SLUGS.length)];
}

function thinkTime() {
  // 1-3 saniye rastgele bekleme (gerçek kullanıcı gibi)
  sleep(1 + Math.random() * 2);
}

export default function () {
  const params = { tags: { scenario: 'catalog' } };

  // 1. Ana sayfa
  const home = http.get(`${BASE_URL}/`, params);
  check(home, { 'anasayfa 200': (r) => r.status === 200 });
  thinkTime();

  // 2. Lastikler listesi
  const list = http.get(`${BASE_URL}/lastikler`, params);
  check(list, { 'lastikler 200': (r) => r.status === 200 });
  thinkTime();

  // 3. Rastgele bir lastik detayı
  const slug = randomSlug();
  const detail = http.get(`${BASE_URL}/lastikler/${slug}`, params);
  check(detail, { 'lastik detay 200': (r) => r.status === 200 });
  thinkTime();

  // 4. Hizmetler
  const services = http.get(`${BASE_URL}/hizmetler`, params);
  check(services, { 'hizmetler 200': (r) => r.status === 200 });
  thinkTime();
}

export function handleSummary(data) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `results/catalog-${VUS}vu-${ts}.json`;
  return {
    [filename]: JSON.stringify(data, null, 2),
    stdout: textSummary(data, { indent: '  ', enableColors: true }),
  };
}
