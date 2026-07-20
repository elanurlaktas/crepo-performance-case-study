import { cache } from "react"
import { asc, and, eq, ne } from "drizzle-orm"
import { maybeCache } from "@/lib/obs/cache"
import { getDb } from "@/lib/db/client"
import { services as servicesTable } from "@/lib/db/schema"
import { services as staticServices, type ServiceItem } from "./services"

export const SERVICES_CACHE_TAG = "services"

function mapRow(row: typeof servicesTable.$inferSelect): ServiceItem {
  return {
    id: row.id,
    slug: row.slug,
    nameTr: row.nameTr,
    nameEn: row.nameEn,
    icon: row.icon || "wrench",
    durationMinutes: row.durationMinutes ?? 30,
    descriptionTr: row.descriptionTr ?? undefined,
  }
}

async function fetchPublishedServicesFromDb(): Promise<ServiceItem[]> {
  const db = getDb()
  if (!db) return staticServices

  const rows = await db
    .select()
    .from(servicesTable)
    .where(eq(servicesTable.isActive, true))
    .orderBy(asc(servicesTable.displayOrder), asc(servicesTable.nameTr))
    .limit(100)

  if (rows.length === 0) return staticServices
  return rows.map(mapRow)
}

const getCachedPublishedServices = maybeCache(
  fetchPublishedServicesFromDb,
  ["published-services"],
  { tags: [SERVICES_CACHE_TAG] }
)

export const getPublishedServices = cache(
  async (): Promise<ServiceItem[]> => getCachedPublishedServices()
)

export async function assertDisplayOrderAvailable(
  displayOrder: number,
  excludeId?: string
) {
  const db = getDb()
  if (!db) return

  const conditions = [eq(servicesTable.displayOrder, displayOrder)]
  if (excludeId) conditions.push(ne(servicesTable.id, excludeId))

  const [existing] = await db
    .select({ id: servicesTable.id })
    .from(servicesTable)
    .where(and(...conditions))
    .limit(1)

  if (existing) {
    throw new Error(`Sıra ${displayOrder} zaten kullanılıyor. Başka bir sıra seçin.`)
  }
}
