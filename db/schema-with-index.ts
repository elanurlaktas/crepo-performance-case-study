import {
  integer,
  pgTable,
  text,
  boolean,
  timestamp,
  index,
} from "drizzle-orm/pg-core";

export const admins = pgTable("admins", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").$defaultFn(() => new Date()),
  lastLoginAt: timestamp("last_login_at"),
});

export const services = pgTable("services", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  slug: text("slug").notNull().unique(),
  nameTr: text("name_tr").notNull(),
  nameEn: text("name_en").notNull(),
  descriptionTr: text("description_tr"),
  descriptionEn: text("description_en"),
  icon: text("icon"),
  durationMinutes: integer("duration_minutes").default(30),
  displayOrder: integer("display_order").default(0),
  isActive: boolean("is_active").default(true),
});

export const tires = pgTable("tires", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  slug: text("slug").notNull().unique(),
  brand: text("brand").notNull(),
  model: text("model").notNull(),
  width: integer("width").notNull(),
  aspectRatio: integer("aspect_ratio").notNull(),
  rimDiameter: integer("rim_diameter").notNull(),
  season: text("season").notNull(),
  vehicleType: text("vehicle_type").notNull(),
  speedIndex: text("speed_index"),
  loadIndex: integer("load_index"),
  description: text("description"),
  imageUrl: text("image_url"),
  isFeatured: boolean("is_featured").default(false),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at").$defaultFn(() => new Date()),
});

export const appointments = pgTable("appointments", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  customerName: text("customer_name").notNull(),
  customerPhone: text("customer_phone").notNull(),
  customerEmail: text("customer_email").notNull(),
  serviceId: text("service_id").references(() => services.id).notNull(),
  appointmentDate: text("appointment_date").notNull(),
  appointmentTime: text("appointment_time").notNull(),
  status: text("status").default("pending").notNull(),
  notes: text("notes"),
  adminNotes: text("admin_notes"),
  kvkkAccepted: boolean("kvkk_accepted").notNull(),
  createdAt: timestamp("created_at").$defaultFn(() => new Date()),
  confirmedAt: timestamp("confirmed_at"),
  approvalToken: text("approval_token"),
}, (t) => [
  index("appointments_status_created_at_idx").on(t.status, t.createdAt),
  index("appointments_created_at_idx").on(t.createdAt),
]);

export const tireHotelRequests = pgTable("tire_hotel_requests", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  customerName: text("customer_name").notNull(),
  customerPhone: text("customer_phone").notNull(),
  customerEmail: text("customer_email").notNull(),
  periodType: text("period_type").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  tireCount: integer("tire_count").notNull(),
  tireDescription: text("tire_description"),
  status: text("status").default("pending").notNull(),
  rejectionReason: text("rejection_reason"),
  adminNotes: text("admin_notes"),
  kvkkAccepted: boolean("kvkk_accepted").notNull(),
  createdAt: timestamp("created_at").$defaultFn(() => new Date()),
  approvedAt: timestamp("approved_at"),
  approvalToken: text("approval_token"),
}, (t) => [
  index("tire_hotel_requests_status_idx").on(t.status),
]);

export const blogPosts = pgTable("blog_posts", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  slug: text("slug").notNull().unique(),
  titleTr: text("title_tr").notNull(),
  titleEn: text("title_en"),
  contentTr: text("content_tr").notNull(),
  contentEn: text("content_en"),
  excerptTr: text("excerpt_tr"),
  excerptEn: text("excerpt_en"),
  category: text("category"),
  readingTime: integer("reading_time"),
  coverImageUrl: text("cover_image_url"),
  isPublished: boolean("is_published").default(false),
  publishedAt: timestamp("published_at"),
  viewCount: integer("view_count").default(0),
  createdAt: timestamp("created_at").$defaultFn(() => new Date()),
});

export const siteSettings = pgTable("site_settings", {
  id: integer("id").primaryKey().default(1),
  phone: text("phone").notNull(),
  whatsappNumber: text("whatsapp_number").notNull(),
  email: text("email").notNull(),
  address: text("address").notNull(),
  mapLink: text("map_link"),
  phoneRaw: text("phone_raw"),
  city: text("city"),
  region: text("region"),
  mapEmbedUrl: text("map_embed_url"),
  appointmentSlotMinutes: integer("appointment_slot_minutes").default(30),
  appointmentAutoApprove: boolean("appointment_auto_approve").default(false),
  appointmentMinNoticeHours: integer("appointment_min_notice_hours").default(2),
  appointmentMaxAdvanceDays: integer("appointment_max_advance_days").default(30),
  tireHotelTotalCapacity: integer("tire_hotel_total_capacity").default(100),
  tireHotelAutoApprove: boolean("tire_hotel_auto_approve").default(false),
  tireHotelUsed: integer("tire_hotel_used").default(0),
  summerSeasonStart: text("summer_season_start"),
  summerSeasonEnd: text("summer_season_end"),
  winterSeasonStart: text("winter_season_start"),
  winterSeasonEnd: text("winter_season_end"),
  siteTitle: text("site_title"),
  siteDescription: text("site_description"),
  logoUrl: text("logo_url"),
  kvkkText: text("kvkk_text"),
  cookiePolicyText: text("cookie_policy_text"),
  smtpAppPassword: text("smtp_app_password"),
});

export const businessHours = pgTable("business_hours", {
  dayOfWeek: integer("day_of_week").primaryKey(),
  isOpen: boolean("is_open").notNull(),
  openTime: text("open_time"),
  closeTime: text("close_time"),
  lastAppointmentTime: text("last_appointment_time"),
});

export const pageContents = pgTable("page_contents", {
  id: text("id").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").$defaultFn(() => new Date()),
});
