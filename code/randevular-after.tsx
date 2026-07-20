import { getDb } from "@/lib/db/client"
import { appointments, services } from "@/lib/db/schema"
import { desc, asc, eq, lt, gt, and } from "drizzle-orm"
import { AppointmentsClient } from "./appointments-client"

const PAGE_SIZE = 20

function encodeDate(date: Date | null | undefined): string | null {
  if (!date) return null
  return Buffer.from(date.toISOString()).toString("base64url")
}

function decodeDate(encoded: string): Date | null {
  try {
    const iso = Buffer.from(encoded, "base64url").toString("utf-8")
    const d = new Date(iso)
    return isNaN(d.getTime()) ? null : d
  } catch {
    return null
  }
}

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; dir?: string; page?: string; status?: string }>
}) {
  const db = getDb()
  if (!db) {
    return (
      <div className="p-6">
        <div className="rounded-xl border bg-yellow-50 p-8 text-center">
          <p className="font-medium text-yellow-800">Veritabanı yapılandırılmamış</p>
        </div>
      </div>
    )
  }

  const params = await searchParams
  const cursorParam = params.cursor ?? null
  const dir = params.dir === "prev" ? "prev" : "next"
  const pageNum = Math.max(1, parseInt(params.page ?? "1", 10))
  const statusFilter = params.status ?? ""

  const cursorDate = cursorParam ? decodeDate(cursorParam) : null

  const conditions = []
  if (cursorDate) {
    conditions.push(
      dir === "prev"
        ? gt(appointments.createdAt, cursorDate)
        : lt(appointments.createdAt, cursorDate)
    )
  }
  if (statusFilter) {
    conditions.push(eq(appointments.status, statusFilter))
  }

  const rows = await db
    .select({
      id: appointments.id,
      customerName: appointments.customerName,
      customerPhone: appointments.customerPhone,
      customerEmail: appointments.customerEmail,
      appointmentDate: appointments.appointmentDate,
      appointmentTime: appointments.appointmentTime,
      status: appointments.status,
      notes: appointments.notes,
      adminNotes: appointments.adminNotes,
      createdAt: appointments.createdAt,
      serviceName: services.nameTr,
    })
    .from(appointments)
    .leftJoin(services, eq(appointments.serviceId, services.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(dir === "prev" ? asc(appointments.createdAt) : desc(appointments.createdAt))
    .limit(PAGE_SIZE + 1)

  const hasMore = rows.length > PAGE_SIZE
  let pageRows = hasMore ? rows.slice(0, PAGE_SIZE) : rows

  if (dir === "prev") pageRows = [...pageRows].reverse()

  const hasPrev = dir === "prev" ? hasMore : cursorDate !== null
  const hasNext = dir === "prev" ? cursorDate !== null : hasMore

  const firstItem = pageRows[0]
  const lastItem = pageRows[pageRows.length - 1]

  const prevCursor = encodeDate(firstItem?.createdAt)
  const nextCursor = encodeDate(lastItem?.createdAt)

  const from = pageRows.length > 0 ? (pageNum - 1) * PAGE_SIZE + 1 : 0
  const to = (pageNum - 1) * PAGE_SIZE + pageRows.length

  return (
    <AppointmentsClient
      appointments={pageRows}
      pagination={{
        hasNext,
        hasPrev,
        nextCursor,
        prevCursor,
        page: pageNum,
        from,
        to,
      }}
    />
  )
}
