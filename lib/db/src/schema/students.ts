import { index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const studentsTable = pgTable(
  "students",
  {
    studentId: text("student_id").primaryKey(),
    username: text("username").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    fullName: text("full_name").notNull(),
    course: text("course").notNull(),
    currentSemester: integer("current_semester").notNull().default(1),
    record: jsonb("record").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("students_course_idx").on(table.course)],
);

export type StudentRow = typeof studentsTable.$inferSelect;
