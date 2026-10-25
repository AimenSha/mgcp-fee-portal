import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { studentsTable } from "./students";

export const receiptsTable = pgTable("demo_receipts", {
  receiptId: text("receipt_id").primaryKey(),
  transactionId: text("transaction_id").notNull().unique(),
  studentId: text("student_id")
    .notNull()
    .references(() => studentsTable.studentId, { onDelete: "cascade", onUpdate: "cascade" }),
  studentName: text("student_name").notNull(),
  course: text("course").notNull(),
  semester: integer("semester").notNull(),
  amount: integer("amount").notNull(),
  paymentMethod: text("payment_method").notNull().default("NOT RECORDED"),
  status: text("status").notNull().default("DEMO PAID"),
  demoOnly: text("demo_only").notNull().default("true"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ReceiptRow = typeof receiptsTable.$inferSelect;
