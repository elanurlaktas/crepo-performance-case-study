import { getDb } from "@/lib/db/client"
import { tires } from "@/lib/db/schema"
import { desc, asc, lt, gt } from "drizzle-orm"
import { TiresClient } from "./tires-client"

const PAGE_SIZE = 50

function encodeCursor(date: Date | null | undefined): string | null {
  if (!date) return null
  return Buffer.from(date.toISOString()).toString("base64url")
}

function decodeCursor(encoded: string): Date | null {
  try {
    const iso = Buffer.from(encoded, "base64url").toString("utf-8")
    const d = new Date(iso)
    return isNaN(d.getTime()) ? null : d
  } catch {
    return null
  }
}

export const dynamic = "force-dynamic"

export default async function TiresListPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; dir?: string; page?: string }>
}) {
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

  const params = await searchParams
  const dir = params.dir === "prev" ? "prev" : "next"
  const pageNum = Math.max(1, parseInt(params.page ?? "1", 10))
  const cursorDate = params.cursor ? decodeCursor(params.cursor) : null

  const rows = await db
    .select()
    .from(tires)
    .where(
      cursorDate
        ? dir === "prev"
          ? gt(tires.createdAt, cursorDate)
          : lt(tires.createdAt, cursorDate)
        : undefined
    )
    .orderBy(
      dir === "prev" ? asc(tires.createdAt) : desc(tires.createdAt)
    )
    .limit(PAGE_SIZE + 1)

  const hasMore = rows.length > PAGE_SIZE
  let pageRows = hasMore ? rows.slice(0, PAGE_SIZE) : rows
  if (dir === "prev") pageRows = [...pageRows].reverse()

  const hasPrev = dir === "prev" ? hasMore : cursorDate !== null
  const hasNext = dir === "prev" ? cursorDate !== null : hasMore

  const firstItem = pageRows[0]
  const lastItem = pageRows[pageRows.length - 1]

  const from = pageRows.length > 0 ? (pageNum - 1) * PAGE_SIZE + 1 : 0
  const to = (pageNum - 1) * PAGE_SIZE + pageRows.length

  return (
    <TiresClient
      tires={pageRows.map((t) => ({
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
        hasNext,
        hasPrev,
        nextCursor: encodeCursor(lastItem?.createdAt),
        prevCursor: encodeCursor(firstItem?.createdAt),
        page: pageNum,
        from,
        to,
      }}
    />
  )
}
