import { getDb } from "@/lib/db/client"
import { tires } from "@/lib/db/schema"
import { desc } from "drizzle-orm"
import { TiresClient } from "./tires-client"

export const dynamic = "force-dynamic"

export default async function TiresListPage() {
  const db = getDb()
  if (!db) {
    return (
      <div className="p-6">
        <div className="rounded-xl border bg-yellow-50 p-8 text-center">
          <p className="font-medium text-yellow-800">Veritabanı yapılandırılmamış</p>
          <p className="mt-2 text-sm text-yellow-600">DATABASE_URL ayarlayın.</p>
        </div>
      </div>
    )
  }

  const rows = await db
    .select()
    .from(tires)
    .orderBy(desc(tires.createdAt))

  return (
    <TiresClient
      tires={rows.map((t) => ({
        id: t.id,
        brand: t.brand,
        model: t.model,
        width: t.width,
        aspectRatio: t.aspectRatio,
        rimDiameter: t.rimDiameter,
        season: t.season,
        vehicleType: t.vehicleType,
        isActive: t.isActive ?? true,
        isFeatured: t.isFeatured ?? false,
        imageUrl: t.imageUrl,
        createdAt: t.createdAt,
      }))}
      pagination={{
        hasNext: false,
        hasPrev: false,
        nextCursor: null,
        prevCursor: null,
        page: 1,
        from: 1,
        to: rows.length,
      }}
    />
  )
}
