import { cache } from "react"
import { asc } from "drizzle-orm"
import { maybeCache } from "@/lib/obs/cache"
import { getDb } from "@/lib/db/client"
import {
  siteSettings as siteSettingsTable,
  businessHours as businessHoursTable,
} from "@/lib/db/schema"
import {
  siteSettings as staticSettings,
  businessHours as staticHours,
} from "./settings"
import {
  resolveMapUrls,
  isDirectionsUrl,
  isTextQueryEmbed,
} from "@/lib/maps-url"

export const SITE_SETTINGS_CACHE_TAG = "site-settings"
export const BUSINESS_HOURS_CACHE_TAG = "business-hours"
export const APPOINTMENT_APPROVAL_CACHE_TAG = "appointment-approval"

export type SiteSettingsData = typeof staticSettings

/**
 * Eski kayıtlarda kalan "Lassa Yetkili Bayi" ifadesini metinlerden temizler.
 * DB'de seed'den gelen eski değerler hâlâ bu ifadeyi içerebildiği için okuma anında uygulanır.
 */
function stripDealerPhrase(value: string): string {
  return value
    .replace(/\s*[—–-]\s*Lassa\s+Yetkili\s+Bayi/gi, "")
    .replace(/Lassa\s+yetkili\s+bayi\.?\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
}

export type BusinessHour = {
  dayOfWeek: number
  isOpen: boolean
  openTime?: string
  closeTime?: string
  lastAppointmentTime?: string
}

async function fetchSiteSettingsFromDb(): Promise<SiteSettingsData> {
  const db = getDb()
  if (!db) return staticSettings

  const [row] = await db.select().from(siteSettingsTable).limit(1)
  if (!row) return staticSettings

  const address = row.address || staticSettings.address
  let maps = resolveMapUrls(
    row.mapEmbedUrl || staticSettings.mapEmbedUrl,
    row.mapLink || staticSettings.mapLink,
    address
  )

  // Tek kırmızı işaret güvencesi: çözümlenen embed yol tarifi linkiyse, metin
  // adresli (?q=adres&output=embed) ise ya da eski seed'in hatalı koordinatını
  // içeriyorsa Google'da başlangıç konumlu yol tarifi paneli açılır. Bu durumda
  // bilinen koordinatlı statik embed'e döneriz. Koordinat sorgulu embed'ler ve
  // admin'in "Haritayı yerleştir" ile verdiği /maps/embed?pb= linkleri korunur.
  if (
    isDirectionsUrl(maps.mapEmbedUrl) ||
    isTextQueryEmbed(maps.mapEmbedUrl) ||
    /2d40\.938\b/.test(maps.mapEmbedUrl) ||
    maps.mapEmbedUrl.includes("40.9385")
  ) {
    maps = {
      mapEmbedUrl: staticSettings.mapEmbedUrl,
      mapLink:
        maps.mapLink && !isDirectionsUrl(maps.mapLink)
          ? maps.mapLink
          : staticSettings.mapLink,
    }
  }

  return {
    phone: row.phone || staticSettings.phone,
    phoneRaw: row.phoneRaw || staticSettings.phoneRaw,
    whatsappNumber: row.whatsappNumber || staticSettings.whatsappNumber,
    email: row.email || staticSettings.email,
    address,
    mapEmbedUrl: maps.mapEmbedUrl,
    mapLink: maps.mapLink,
    appointmentSlotMinutes:
      row.appointmentSlotMinutes ?? staticSettings.appointmentSlotMinutes,
    appointmentMinNoticeHours:
      row.appointmentMinNoticeHours ?? staticSettings.appointmentMinNoticeHours,
    appointmentMaxAdvanceDays:
      row.appointmentMaxAdvanceDays ?? staticSettings.appointmentMaxAdvanceDays,
    tireHotelTotalCapacity:
      row.tireHotelTotalCapacity ?? staticSettings.tireHotelTotalCapacity,
    tireHotelUsed: row.tireHotelUsed ?? staticSettings.tireHotelUsed,
    summerSeasonStart: row.summerSeasonStart || staticSettings.summerSeasonStart,
    summerSeasonEnd: row.summerSeasonEnd || staticSettings.summerSeasonEnd,
    winterSeasonStart: row.winterSeasonStart || staticSettings.winterSeasonStart,
    winterSeasonEnd: row.winterSeasonEnd || staticSettings.winterSeasonEnd,
    siteTitle: stripDealerPhrase(row.siteTitle || staticSettings.siteTitle),
    siteDescription: stripDealerPhrase(row.siteDescription || staticSettings.siteDescription),
    logoUrl: row.logoUrl || staticSettings.logoUrl,
    city: row.city || staticSettings.city,
    region: row.region || staticSettings.region,
  }
}

const getCachedSiteSettings = maybeCache(
  fetchSiteSettingsFromDb,
  ["site-settings-v3-map-coords"],
  { tags: [SITE_SETTINGS_CACHE_TAG] }
)

export const getSiteSettings = cache(
  async (): Promise<SiteSettingsData> => getCachedSiteSettings()
)

async function fetchAppointmentAutoApproveFromDb(): Promise<boolean> {
  const db = getDb()
  if (!db) return false
  const [row] = await db
    .select({ appointmentAutoApprove: siteSettingsTable.appointmentAutoApprove })
    .from(siteSettingsTable)
    .limit(1)
  return row?.appointmentAutoApprove ?? false
}

const getCachedAppointmentAutoApprove = maybeCache(
  fetchAppointmentAutoApproveFromDb,
  ["appointment-auto-approve"],
  { tags: [APPOINTMENT_APPROVAL_CACHE_TAG] }
)

export const getAppointmentAutoApprove = cache(
  async (): Promise<boolean> => getCachedAppointmentAutoApprove()
)

async function fetchBusinessHoursFromDb(): Promise<BusinessHour[]> {
  const db = getDb()
  if (!db) return staticHours

  const rows = await db
    .select()
    .from(businessHoursTable)
    .orderBy(asc(businessHoursTable.dayOfWeek))
    .limit(7)

  if (rows.length === 0) return staticHours

  const map = new Map(rows.map((r) => [r.dayOfWeek, r]))
  return Array.from({ length: 7 }, (_, day) => {
    const row = map.get(day)
    const fallback = staticHours.find((h) => h.dayOfWeek === day)
    return {
      dayOfWeek: day,
      isOpen: row?.isOpen ?? fallback?.isOpen ?? false,
      openTime: row?.openTime ?? fallback?.openTime,
      closeTime: row?.closeTime ?? fallback?.closeTime,
      lastAppointmentTime: row?.lastAppointmentTime ?? fallback?.lastAppointmentTime,
    }
  })
}

const getCachedBusinessHours = maybeCache(fetchBusinessHoursFromDb, ["business-hours"], {
  tags: [BUSINESS_HOURS_CACHE_TAG],
})

export const getBusinessHoursList = cache(
  async (): Promise<BusinessHour[]> => getCachedBusinessHours()
)

const DAY_ABBR = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"]

/** Footer gibi alanlar için çalışma saatlerini kısa metne çevirir (ör. "Pzt–Cmt • 09:00–17:30"). */
export function formatBusinessHoursSummary(hours: BusinessHour[]): string {
  const open = hours
    .filter((h) => h.isOpen && h.openTime && h.closeTime)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
  if (open.length === 0) return "Kapalı"

  const days = open.map((h) => h.dayOfWeek)
  const contiguous = days.every((d, i) => i === 0 || d === days[i - 1] + 1)
  const dayLabel =
    contiguous && open.length > 1
      ? `${DAY_ABBR[days[0]]}–${DAY_ABBR[days[days.length - 1]]}`
      : days.map((d) => DAY_ABBR[d]).join(", ")

  const sameTimes = open.every(
    (h) => h.openTime === open[0].openTime && h.closeTime === open[0].closeTime
  )
  return sameTimes
    ? `${dayLabel} • ${open[0].openTime}–${open[0].closeTime}`
    : dayLabel
}
