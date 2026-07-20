/**
 * Neon PostgreSQL büyük ölçekli veri yükleyici.
 *
 * tires: 50.000 | appointments: 5.000.000 | tire_hotel_requests: 200.000
 * services ve admins tablolarına DOKUNMAZ.
 *
 * Çalıştırma: npm run db:seed-scale
 *
 * Yöntem: unnest() ile batch INSERT — COPY backpressure yok, param limiti yok.
 * Her batch = tek SQL, 10.000 satır. Tahmini süre: 5–15 dakika.
 */

import { config } from "dotenv"
import path from "path"
import postgres from "postgres"
import { fakerTR as faker } from "@faker-js/faker"
import { randomUUID } from "crypto"
import slugify from "slugify"

config({ path: path.join(process.cwd(), ".env.local") })
config()

// ─── Hedef hacimler ───────────────────────────────────────────────────────────

const T = {
  TIRES:        50_000,
  APPOINTMENTS: 300_000,   // Neon free tier 450 MB limiti — disk ~140 MB
  HOTEL:        50_000,    // 200K → 50K — disk ~18 MB
  VIP_POOL:     500,
  VIP_RATIO:    0.40,
} as const

const BATCH = 10_000 // satır/batch

// ─── Yardımcı fonksiyonlar ────────────────────────────────────────────────────

function weightedRandom<W extends { wt: number }>(items: W[]): W {
  let r = Math.random() * items.reduce((s, i) => s + i.wt, 0)
  for (const item of items) {
    if ((r -= item.wt) <= 0) return item
  }
  return items[items.length - 1]
}

function pad(n: number, len = 2): string {
  return String(n).padStart(len, "0")
}
function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function fmtTs(d: Date): string {
  return `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// ─── Sezonluk ağırlık (Nisan–Mayıs, Ekim–Kasım 3-4x yoğun) ──────────────────

const MONTH_W = [
  0.50, 0.50, 0.75,
  3.50, 3.50,
  0.75, 0.75, 0.50, 0.75,
  3.50, 3.50,
  0.75,
]
const MONTH_CUM = (() => {
  const tot = MONTH_W.reduce((a, b) => a + b, 0)
  let c = 0
  return MONTH_W.map((w) => { c += w / tot; return c })
})()

function seasonalDate(yearsBack = 3): Date {
  const now = new Date()
  const month = MONTH_CUM.findIndex((c) => Math.random() <= c)
  const year  = now.getFullYear() - Math.floor(Math.random() * yearsBack)
  const days  = new Date(year, month + 1, 0).getDate()
  const d     = new Date(year, month, 1 + Math.floor(Math.random() * days))
  if (d > now) d.setFullYear(d.getFullYear() - 1)
  return d
}

function apptTime(): string {
  let h = Math.floor(9 + Math.random() * 5 + Math.random() * 4)
  if (h > 17) h = 17
  return `${pad(h)}:${Math.random() < 0.5 ? "00" : "30"}`
}

// ─── Statik veriler ───────────────────────────────────────────────────────────

const TIRE_SIZES = [
  { w: 205, r: 55, d: 16, wt: 30 }, { w: 195, r: 65, d: 15, wt: 25 },
  { w: 215, r: 60, d: 16, wt: 20 }, { w: 175, r: 70, d: 14, wt: 18 },
  { w: 185, r: 65, d: 15, wt: 16 }, { w: 225, r: 45, d: 17, wt: 14 },
  { w: 235, r: 55, d: 17, wt: 12 }, { w: 245, r: 45, d: 18, wt: 10 },
  { w: 255, r: 40, d: 18, wt:  8 }, { w: 265, r: 35, d: 19, wt:  5 },
  { w: 275, r: 30, d: 20, wt:  3 }, { w: 315, r: 35, d: 21, wt:  2 },
  { w: 255, r: 25, d: 22, wt:  1 }, { w: 335, r: 25, d: 22, wt:  1 },
]

const BRANDS = [
  { name: "Michelin",    wt: 20, models: ["Primacy 4", "Pilot Sport 4", "Energy Saver+", "CrossClimate 2", "Agilis"] },
  { name: "Bridgestone", wt: 18, models: ["Turanza T005", "Potenza S001", "Ecopia EP150", "Dueler H/T"] },
  { name: "Continental", wt: 16, models: ["ContiPremiumContact 6", "SportContact 7", "EcoContact 6", "VanContact"] },
  { name: "Pirelli",     wt: 15, models: ["Cinturato P7", "P Zero", "Scorpion Verde", "Carrier"] },
  { name: "Goodyear",    wt: 14, models: ["EfficientGrip", "Eagle F1", "Ultra Grip 9+", "Wrangler"] },
  { name: "Dunlop",      wt: 10, models: ["Sport Maxx RT2", "BluResponse", "SP Winter Sport 5"] },
  { name: "Lassa",       wt:  9, models: ["Impetus Sport", "Driveways Sport", "Snoways 4"] },
  { name: "Petlas",      wt:  8, models: ["Velox Sport PT741", "Multi Action PT565", "Snowmaster W651"] },
  { name: "Yokohama",    wt:  7, models: ["BluEarth-A AE50", "ADVAN Sport V107", "Geolandar"] },
  { name: "Hankook",     wt:  6, models: ["Ventus Prime 4", "Kinergy GT H436", "Winter i*cept"] },
  { name: "Nokian",      wt:  4, models: ["Wetproof", "Powerproof", "Seasonproof"] },
  { name: "Falken",      wt:  3, models: ["ZIEX ZE310R", "Azenis FK520", "EuroWinter HS01"] },
]

const SEASONS      = [{ s: "summer", wt: 40 }, { s: "winter", wt: 38 }, { s: "all-season", wt: 22 }]
const VEHICLE_TYPES = [{ v: "passenger", wt: 60 }, { v: "suv", wt: 25 }, { v: "van", wt: 10 }, { v: "truck", wt: 5 }]
const SPEED_INDICES = ["H", "V", "W", "Y", "T", "S"]
const LOAD_INDICES  = [88, 91, 94, 95, 98, 100, 102, 104]

const APPT_STATUSES = [
  { s: "pending", wt: 35 }, { s: "confirmed", wt: 40 },
  { s: "completed", wt: 20 }, { s: "cancelled", wt: 5 },
]
const APPT_NOTES = [
  "Lütfen önceden haber verin.", "Sabah erken saate alır mısınız?",
  "Dört lastik değişimi yapılacak.", "Balans da yapılsın lütfen.",
  "Yalnızca ön lastikler değişecek.", "TPMS sensörü de kontrol edilsin.",
  "Randevuyu yarım saat erken alabilir miyiz?", "Araç serviste bekleyecek.",
]
const HOTEL_STATUSES = [
  { s: "pending", wt: 30 }, { s: "approved", wt: 50 },
  { s: "rejected", wt: 10 }, { s: "completed", wt: 10 },
]
const PERIOD_TYPES = [{ p: "kış-yazlık", wt: 50 }, { p: "yaz-kışlık", wt: 50 }]
const TIRE_DESCS   = [
  "Kış lastikleri, iyi durumda", "Yazlık lastikler, 2 sezon kullanıldı",
  "Markalı lastikler, hasarsız", "Continental kış, 1 sezon",
  "Michelin yaz, tek sezon", "Bridgestone 4'lü set",
]

// ─── Progress ────────────────────────────────────────────────────────────────

function progress(label: string, done: number, total: number): void {
  const pct = Math.round((done / total) * 100)
  const bar = "█".repeat(Math.floor(pct / 5)).padEnd(20, "░")
  process.stdout.write(
    `\r  [${label.padEnd(21)}] ${bar} ${String(done.toLocaleString("tr")).padStart(11)} / ${total.toLocaleString("tr")}  `
  )
}

// ─── Batch flush helpers (unnest — parametre limiti yok) ──────────────────────

type Sql = ReturnType<typeof postgres>

async function flushTires(sql: Sql, b: {
  id: string[], slug: string[], brand: string[], model: string[],
  width: number[], aspect_ratio: number[], rim_diameter: number[],
  season: string[], vehicle_type: string[],
  speed_index: string[], load_index: number[],
  is_featured: boolean[], is_active: boolean[],
  created_at: string[], updated_at: string[],
}) {
  await sql`
    INSERT INTO tires
      (id, slug, brand, model, width, aspect_ratio, rim_diameter,
       season, vehicle_type, speed_index, load_index,
       is_featured, is_active, created_at, updated_at)
    SELECT * FROM unnest(
      ${sql.array(b.id)}::text[],
      ${sql.array(b.slug)}::text[],
      ${sql.array(b.brand)}::text[],
      ${sql.array(b.model)}::text[],
      ${sql.array(b.width)}::int4[],
      ${sql.array(b.aspect_ratio)}::int4[],
      ${sql.array(b.rim_diameter)}::int4[],
      ${sql.array(b.season)}::text[],
      ${sql.array(b.vehicle_type)}::text[],
      ${sql.array(b.speed_index)}::text[],
      ${sql.array(b.load_index)}::int4[],
      ${sql.array(b.is_featured)}::bool[],
      ${sql.array(b.is_active)}::bool[],
      ${sql.array(b.created_at)}::timestamp[],
      ${sql.array(b.updated_at)}::timestamp[]
    )
  `
}

async function flushAppts(sql: Sql, b: {
  id: string[], customer_name: string[], customer_phone: string[], customer_email: string[],
  service_id: string[], appointment_date: string[], appointment_time: string[],
  status: string[], notes: (string | null)[], kvkk_accepted: boolean[], created_at: string[],
}) {
  await sql`
    INSERT INTO appointments
      (id, customer_name, customer_phone, customer_email,
       service_id, appointment_date, appointment_time,
       status, notes, kvkk_accepted, created_at)
    SELECT * FROM unnest(
      ${sql.array(b.id)}::text[],
      ${sql.array(b.customer_name)}::text[],
      ${sql.array(b.customer_phone)}::text[],
      ${sql.array(b.customer_email)}::text[],
      ${sql.array(b.service_id)}::text[],
      ${sql.array(b.appointment_date)}::text[],
      ${sql.array(b.appointment_time)}::text[],
      ${sql.array(b.status)}::text[],
      ${sql.array(b.notes)}::text[],
      ${sql.array(b.kvkk_accepted)}::bool[],
      ${sql.array(b.created_at)}::timestamp[]
    )
  `
}

async function flushHotel(sql: Sql, b: {
  id: string[], customer_name: string[], customer_phone: string[], customer_email: string[],
  period_type: string[], start_date: string[], end_date: string[],
  tire_count: number[], tire_description: (string | null)[],
  status: string[], kvkk_accepted: boolean[], created_at: string[],
}) {
  await sql`
    INSERT INTO tire_hotel_requests
      (id, customer_name, customer_phone, customer_email,
       period_type, start_date, end_date,
       tire_count, tire_description,
       status, kvkk_accepted, created_at)
    SELECT * FROM unnest(
      ${sql.array(b.id)}::text[],
      ${sql.array(b.customer_name)}::text[],
      ${sql.array(b.customer_phone)}::text[],
      ${sql.array(b.customer_email)}::text[],
      ${sql.array(b.period_type)}::text[],
      ${sql.array(b.start_date)}::text[],
      ${sql.array(b.end_date)}::text[],
      ${sql.array(b.tire_count)}::int4[],
      ${sql.array(b.tire_description)}::text[],
      ${sql.array(b.status)}::text[],
      ${sql.array(b.kvkk_accepted)}::bool[],
      ${sql.array(b.created_at)}::timestamp[]
    )
  `
}

function emptyBatch<T extends Record<string, unknown[]>>(template: T): T {
  return Object.fromEntries(Object.keys(template).map((k) => [k, []])) as unknown as T
}

// ─── Ana program ──────────────────────────────────────────────────────────────

async function main() {
  const url = process.env.DATABASE_URL
  if (!url?.startsWith("postgresql")) {
    console.error("HATA: DATABASE_URL tanımlı değil veya geçersiz.")
    process.exit(1)
  }

  const totalStart = Date.now()

  console.log()
  console.log("╔══════════════════════════════════════════════════════╗")
  console.log("║         cakirlar-lastik  ölçek seed                 ║")
  console.log("╠══════════════════════════════════════════════════════╣")
  console.log(`║  tires               :${String(T.TIRES.toLocaleString("tr")).padStart(12)} kayıt           ║`)
  console.log(`║  appointments        :${String(T.APPOINTMENTS.toLocaleString("tr")).padStart(12)} kayıt           ║`)
  console.log(`║  tire_hotel_requests :${String(T.HOTEL.toLocaleString("tr")).padStart(12)} kayıt           ║`)
  console.log("╠══════════════════════════════════════════════════════╣")
  console.log(`║  Batch büyüklüğü : ${String(BATCH.toLocaleString("tr")).padEnd(34)}║`)
  console.log("║  Tahmini süre    : 5–15 dakika                      ║")
  console.log("╚══════════════════════════════════════════════════════╝")
  console.log()

  const sql = postgres(url, { max: 1, idle_timeout: 600, connect_timeout: 30 })

  // ── Service ID'leri ─────────────────────────────────────────────────────────
  const services = await sql<{ id: string }[]>`SELECT id FROM services WHERE is_active = true`
  if (services.length === 0) {
    console.error("HATA: Aktif servis yok. Önce npm run db:seed-small çalıştırın.")
    await sql.end()
    process.exit(1)
  }
  const serviceIds = services.map((s) => s.id)
  console.log(`Aktif hizmet: ${serviceIds.length} adet`)

  // ── Temizle (services ve admins'e dokunma) ───────────────────────────────────
  console.log("Tablolar temizleniyor...")
  await sql`TRUNCATE TABLE tire_hotel_requests`
  await sql`TRUNCATE TABLE appointments`
  await sql`TRUNCATE TABLE tires`
  console.log("Temizlendi.\n")

  // ── Müşteri havuzu (Zipf) ────────────────────────────────────────────────────
  console.log("Müşteri havuzu oluşturuluyor...")
  faker.seed(2026)
  interface Cust { name: string; phone: string; email: string }
  const mkCust = (): Cust => ({
    name: faker.person.fullName(),
    phone: `05${faker.string.numeric(9)}`,
    email: faker.internet.email().toLowerCase(),
  })
  const vipPool     = Array.from({ length: T.VIP_POOL }, mkCust)
  const regularPool = Array.from({ length: 20_000     }, mkCust)
  const pickCust = (): Cust =>
    Math.random() < T.VIP_RATIO
      ? vipPool    [Math.floor(Math.random() * vipPool.length)]
      : regularPool[Math.floor(Math.random() * regularPool.length)]
  console.log(`  VIP: ${T.VIP_POOL} | sıradan: 20.000\n`)

  // ─────────────────────────────────────────────────────────────────────────────
  // 1) TIRES
  // ─────────────────────────────────────────────────────────────────────────────
  {
    const t0 = Date.now()
    console.log("▶ tires yükleniyor...")

    const slugSet = new Set<string>()
    let done = 0
    let b = {
      id: [] as string[], slug: [] as string[], brand: [] as string[], model: [] as string[],
      width: [] as number[], aspect_ratio: [] as number[], rim_diameter: [] as number[],
      season: [] as string[], vehicle_type: [] as string[],
      speed_index: [] as string[], load_index: [] as number[],
      is_featured: [] as boolean[], is_active: [] as boolean[],
      created_at: [] as string[], updated_at: [] as string[],
    }

    for (let i = 0; i < T.TIRES; i++) {
      const brand  = weightedRandom(BRANDS)
      const size   = weightedRandom(TIRE_SIZES)
      const season = weightedRandom(SEASONS).s
      const vtype  = weightedRandom(VEHICLE_TYPES).v
      const model  = brand.models[Math.floor(Math.random() * brand.models.length)]

      let slug = slugify(`${brand.name}-${model}-${size.w}-${size.r}-r${size.d}-${season}`, {
        lower: true,
        strict: true,
        locale: "tr",
      })
      if (slugSet.has(slug)) slug = `${slug}-${randomUUID().slice(0, 8)}`
      slugSet.add(slug)

      const createdAt = fmtTs(seasonalDate(5))
      b.id.push(randomUUID())
      b.slug.push(slug)
      b.brand.push(brand.name)
      b.model.push(model)
      b.width.push(size.w)
      b.aspect_ratio.push(size.r)
      b.rim_diameter.push(size.d)
      b.season.push(season)
      b.vehicle_type.push(vtype)
      b.speed_index.push(SPEED_INDICES[Math.floor(Math.random() * SPEED_INDICES.length)])
      b.load_index.push(LOAD_INDICES[Math.floor(Math.random() * LOAD_INDICES.length)])
      b.is_featured.push(Math.random() < 0.05)
      b.is_active.push(true)
      b.created_at.push(createdAt)
      b.updated_at.push(createdAt)

      if (b.id.length >= BATCH) {
        await flushTires(sql, b)
        done += b.id.length
        b = emptyBatch(b) as typeof b
        progress("tires", done, T.TIRES)
      }
    }
    if (b.id.length > 0) {
      await flushTires(sql, b)
      done += b.id.length
    }
    progress("tires", T.TIRES, T.TIRES)
    console.log(`\n  Bitti: ${((Date.now() - t0) / 1000).toFixed(1)}s\n`)

    // k6 test senaryolarının kullandığı slug'ları garanti et
    console.log("  k6 test slug'ları ekleniyor...")
    const k6Slugs = [
      { slug: "lassa-revola-185-55-r15", brand: "Lassa", model: "Revola", w: 185, ar: 55, rd: 15, season: "summer" },
      { slug: "lassa-revola-185-60-r15", brand: "Lassa", model: "Revola", w: 185, ar: 60, rd: 15, season: "summer" },
      { slug: "lassa-revola-195-50-r15", brand: "Lassa", model: "Revola", w: 195, ar: 50, rd: 15, season: "summer" },
      { slug: "lassa-revola-195-55-r16", brand: "Lassa", model: "Revola", w: 195, ar: 55, rd: 16, season: "summer" },
      { slug: "lassa-revola-195-65-r15", brand: "Lassa", model: "Revola", w: 195, ar: 65, rd: 15, season: "summer" },
      { slug: "lassa-revola-205-55-r16", brand: "Lassa", model: "Revola", w: 205, ar: 55, rd: 16, season: "summer" },
      { slug: "michelin-primacy-4-plus-205-55-r16", brand: "Michelin", model: "Primacy 4+", w: 205, ar: 55, rd: 16, season: "summer" },
      { slug: "bridgestone-turanza-t005-205-55-r16", brand: "Bridgestone", model: "Turanza T005", w: 205, ar: 55, rd: 16, season: "summer" },
      { slug: "bridgestone-blizzak-lm005-205-55-r16", brand: "Bridgestone", model: "Blizzak LM005", w: 205, ar: 55, rd: 16, season: "winter" },
    ]
    for (const t of k6Slugs) {
      await sql`
        INSERT INTO tires (id, slug, brand, model, width, aspect_ratio, rim_diameter,
          season, vehicle_type, speed_index, load_index, is_featured, is_active, created_at, updated_at)
        VALUES (${randomUUID()}, ${t.slug}, ${t.brand}, ${t.model}, ${t.w}, ${t.ar}, ${t.rd},
          ${t.season}, 'passenger', 'V', 91, true, true, now(), now())
        ON CONFLICT (slug) DO NOTHING
      `
    }
    console.log("  k6 slug'ları eklendi.\n")
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 2) APPOINTMENTS
  // ─────────────────────────────────────────────────────────────────────────────
  {
    const t0 = Date.now()
    console.log("▶ appointments yükleniyor...")

    let done = 0
    let b = {
      id: [] as string[], customer_name: [] as string[], customer_phone: [] as string[],
      customer_email: [] as string[], service_id: [] as string[],
      appointment_date: [] as string[], appointment_time: [] as string[],
      status: [] as string[], notes: [] as (string | null)[],
      kvkk_accepted: [] as boolean[], created_at: [] as string[],
    }

    for (let i = 0; i < T.APPOINTMENTS; i++) {
      const cust   = pickCust()
      const date   = seasonalDate(3)
      const status = weightedRandom(APPT_STATUSES).s
      const notes  = Math.random() < 0.40
        ? null
        : APPT_NOTES[Math.floor(Math.random() * APPT_NOTES.length)]
      const createdAt = new Date(date.getTime() - Math.floor(Math.random() * 7 * 86_400_000))

      b.id.push(randomUUID())
      b.customer_name.push(cust.name)
      b.customer_phone.push(cust.phone)
      b.customer_email.push(cust.email)
      b.service_id.push(serviceIds[Math.floor(Math.random() * serviceIds.length)])
      b.appointment_date.push(fmtDate(date))
      b.appointment_time.push(apptTime())
      b.status.push(status)
      b.notes.push(notes)
      b.kvkk_accepted.push(true)
      b.created_at.push(fmtTs(createdAt))

      if (b.id.length >= BATCH) {
        await flushAppts(sql, b)
        done += b.id.length
        b = emptyBatch(b) as typeof b
        if (done % 100_000 === 0) progress("appointments", done, T.APPOINTMENTS)
      }
    }
    if (b.id.length > 0) {
      await flushAppts(sql, b)
      done += b.id.length
    }
    progress("appointments", T.APPOINTMENTS, T.APPOINTMENTS)
    console.log(`\n  Bitti: ${((Date.now() - t0) / 1000).toFixed(1)}s\n`)
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 3) TIRE_HOTEL_REQUESTS
  // ─────────────────────────────────────────────────────────────────────────────
  {
    const t0 = Date.now()
    console.log("▶ tire_hotel_requests yükleniyor...")

    let done = 0
    let b = {
      id: [] as string[], customer_name: [] as string[], customer_phone: [] as string[],
      customer_email: [] as string[], period_type: [] as string[],
      start_date: [] as string[], end_date: [] as string[],
      tire_count: [] as number[], tire_description: [] as (string | null)[],
      status: [] as string[], kvkk_accepted: [] as boolean[], created_at: [] as string[],
    }

    for (let i = 0; i < T.HOTEL; i++) {
      const cust      = pickCust()
      const startDate = seasonalDate(3)
      const endDate   = new Date(startDate.getTime() + (60 + Math.floor(Math.random() * 120)) * 86_400_000)
      const createdAt = new Date(startDate.getTime() - Math.floor(Math.random() * 14 * 86_400_000))

      b.id.push(randomUUID())
      b.customer_name.push(cust.name)
      b.customer_phone.push(cust.phone)
      b.customer_email.push(cust.email)
      b.period_type.push(weightedRandom(PERIOD_TYPES).p)
      b.start_date.push(fmtDate(startDate))
      b.end_date.push(fmtDate(endDate))
      b.tire_count.push(Math.random() < 0.8 ? 4 : 2)
      b.tire_description.push(Math.random() < 0.6
        ? TIRE_DESCS[Math.floor(Math.random() * TIRE_DESCS.length)]
        : null)
      b.status.push(weightedRandom(HOTEL_STATUSES).s)
      b.kvkk_accepted.push(true)
      b.created_at.push(fmtTs(createdAt))

      if (b.id.length >= BATCH) {
        await flushHotel(sql, b)
        done += b.id.length
        b = emptyBatch(b) as typeof b
        if (done % 20_000 === 0) progress("tire_hotel_requests", done, T.HOTEL)
      }
    }
    if (b.id.length > 0) {
      await flushHotel(sql, b)
      done += b.id.length
    }
    progress("tire_hotel_requests", T.HOTEL, T.HOTEL)
    console.log(`\n  Bitti: ${((Date.now() - t0) / 1000).toFixed(1)}s\n`)
  }

  // ── ANALYZE ───────────────────────────────────────────────────────────────────
  console.log("ANALYZE çalıştırılıyor...")
  await sql`ANALYZE tires`
  await sql`ANALYZE appointments`
  await sql`ANALYZE tire_hotel_requests`
  console.log("Tamamlandı.\n")

  await sql.end()

  const totalSec = ((Date.now() - totalStart) / 1000).toFixed(0)
  console.log("╔══════════════════════════════════════════════════════╗")
  console.log(`║  Seed tamamlandı!  Toplam süre: ${String(totalSec + "s").padEnd(22)}║`)
  console.log("╚══════════════════════════════════════════════════════╝")
}

main().catch((err) => {
  console.error("\nHATA:", err instanceof Error ? err.message : String(err))
  if (err instanceof Error && err.stack) {
    console.error(err.stack.split("\n").slice(1, 3).join("\n"))
  }
  process.exit(1)
})
