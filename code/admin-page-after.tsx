import Link from "next/link"
import { getDb } from "@/lib/db/client"
import { appointments, tireHotelRequests, blogPosts, tires, siteSettings } from "@/lib/db/schema"
import { eq, sql, desc } from "drizzle-orm"
import {
  Calendar,
  Warehouse,
  FileText,
  CircleDot,
  ArrowRight,
  AlertCircle,
} from "lucide-react"

async function getStats() {
  const db = getDb()
  if (!db) return null

  try {
    const [
      [pendingAppointments],
      [pendingHotel],
      [totalBlog],
      [totalTires],
      [settings],
      hotelUsedResult,
      recentAppointments,
    ] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)` })
        .from(appointments)
        .where(eq(appointments.status, "pending")),
      db
        .select({ count: sql<number>`count(*)` })
        .from(tireHotelRequests)
        .where(eq(tireHotelRequests.status, "pending")),
      db
        .select({ count: sql<number>`count(*)` })
        .from(blogPosts),
      db
        .select({ count: sql<number>`count(*)` })
        .from(tires)
        .where(eq(tires.isActive, true)),
      db.select().from(siteSettings).limit(1),
      db
        .select({ total: sql<number>`coalesce(sum(${tireHotelRequests.tireCount}), 0)` })
        .from(tireHotelRequests)
        .where(eq(tireHotelRequests.status, "approved")),
      db
        .select()
        .from(appointments)
        .orderBy(desc(appointments.createdAt))
        .limit(5),
    ])

    const hotelUsed = Number(hotelUsedResult[0]?.total) || 0
    const hotelCapacity = settings?.tireHotelTotalCapacity || 100

    return {
      pendingAppointments: Number(pendingAppointments.count),
      pendingHotel: Number(pendingHotel.count),
      totalBlog: Number(totalBlog.count),
      totalTires: Number(totalTires.count),
      hotelUsed,
      hotelCapacity,
      hotelPct: Math.round((hotelUsed / hotelCapacity) * 100),
      recentAppointments,
    }
  } catch {
    return null
  }
}

export default async function AdminDashboard() {
  const stats = await getStats()

  if (!stats) {
    return (
      <div className="p-6">
        <h1 className="mb-6 text-2xl font-bold text-gray-900">Admin Dashboard</h1>
        <div className="rounded-xl border border-yellow-200 bg-yellow-50 p-8">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 size-5 text-yellow-600" />
            <div>
              <p className="font-medium text-yellow-800">Veritabanı yapılandırılmamış</p>
              <p className="mt-1 text-sm text-yellow-600">
                Admin panelini kullanmak için aşağıdaki adımları tamamlayın:
              </p>
              <ol className="mt-3 space-y-1 text-sm text-yellow-700 list-decimal pl-4">
                <li>Neon PostgreSQL veritabanı oluşturun</li>
                <li><code className="bg-yellow-100 px-1 rounded">.env.local</code> dosyasına <code className="bg-yellow-100 px-1 rounded">DATABASE_URL</code> ekleyin</li>
                <li><code className="bg-yellow-100 px-1 rounded">AUTH_SECRET</code> ekleyin (rastgele uzun string)</li>
                <li><code className="bg-yellow-100 px-1 rounded">ADMIN_EMAILS=sizin@email.com</code> ekleyin</li>
                <li><code className="bg-yellow-100 px-1 rounded">npx drizzle-kit push</code> çalıştırın</li>
              </ol>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const cards = [
    {
      label: "Bekleyen Randevu",
      value: stats.pendingAppointments,
      icon: Calendar,
      href: "/admin/randevular",
      color: "text-orange-600 bg-orange-50",
    },
    {
      label: "Bekleyen Otel Talebi",
      value: stats.pendingHotel,
      icon: Warehouse,
      href: "/admin/lastik-oteli",
      color: "text-blue-600 bg-blue-50",
    },
    {
      label: "Blog Yazısı",
      value: stats.totalBlog,
      icon: FileText,
      href: "/admin/blog",
      color: "text-green-600 bg-green-50",
    },
    {
      label: "Aktif Lastik",
      value: stats.totalTires,
      icon: CircleDot,
      href: "/admin/lastikler",
      color: "text-purple-600 bg-purple-50",
    },
  ]

  return (
    <div className="p-6">
      <h1 className="mb-6 text-2xl font-bold text-gray-900">Dashboard</h1>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <Link
            key={card.label}
            href={card.href}
            className="group rounded-xl border bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <div className={`rounded-lg p-2 ${card.color}`}>
                <card.icon className="size-5" />
              </div>
              <ArrowRight className="size-4 text-gray-300 group-hover:text-gray-500 transition-colors" />
            </div>
            <p className="mt-3 text-2xl font-bold text-gray-900">{card.value}</p>
            <p className="text-sm text-gray-500">{card.label}</p>
          </Link>
        ))}
      </div>

      <div className="mt-6 rounded-xl border bg-white p-5">
        <div className="flex items-center justify-between mb-3">
          <span className="text-sm font-medium text-gray-700">Lastik Oteli Doluluk</span>
          <span className="text-sm text-gray-500">
            {stats.hotelUsed} / {stats.hotelCapacity} (%{stats.hotelPct})
          </span>
        </div>
        <div className="h-3 w-full rounded-full bg-gray-100">
          <div
            className="h-3 rounded-full bg-blue-600 transition-all"
            style={{ width: `${Math.min(stats.hotelPct, 100)}%` }}
          />
        </div>
      </div>

      {stats.recentAppointments.length > 0 && (
        <div className="mt-6 rounded-xl border bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b px-5 py-3">
            <h2 className="font-semibold text-gray-900">Son Randevular</h2>
            <Link href="/admin/randevular" className="text-sm text-blue-600 hover:underline">
              Tümü
            </Link>
          </div>
          <table className="w-full text-sm">
            <tbody className="divide-y">
              {stats.recentAppointments.map((apt) => (
                <tr key={apt.id} className="hover:bg-gray-50">
                  <td className="px-5 py-3 font-medium text-gray-900">{apt.customerName}</td>
                  <td className="px-5 py-3 text-gray-500">{apt.appointmentDate}</td>
                  <td className="px-5 py-3 text-gray-500">{apt.appointmentTime}</td>
                  <td className="px-5 py-3">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                        apt.status === "confirmed"
                          ? "bg-green-100 text-green-700"
                          : apt.status === "cancelled"
                            ? "bg-red-100 text-red-700"
                            : "bg-yellow-100 text-yellow-700"
                      }`}
                    >
                      {apt.status === "confirmed" ? "Onaylı" : apt.status === "cancelled" ? "İptal" : "Bekleyen"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
