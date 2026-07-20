import { getDb } from "@/lib/db/client"
import { appointments, services } from "@/lib/db/schema"
import { desc, eq } from "drizzle-orm"
import { AppointmentsClient } from "./appointments-client"

export default async function AppointmentsPage() {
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

  const rows = await db
    .select()
    .from(appointments)
    .leftJoin(services, eq(appointments.serviceId, services.id))
    .orderBy(desc(appointments.createdAt))

  const mapped = rows.map(r => ({
    ...r.appointments,
    serviceName: r.services?.nameTr ?? null,
  }))

  return (
    <AppointmentsClient
      appointments={mapped}
      pagination={{
        hasNext: false,
        hasPrev: false,
        nextCursor: null,
        prevCursor: null,
        page: 1,
        from: 1,
        to: mapped.length,
      }}
    />
  )
}
