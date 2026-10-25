import demoStudents from "../data/demo-students.json";
import { db, studentsTable } from "@workspace/db";

export async function seedDemoStudents(): Promise<void> {
  const existing = await db
    .select({ studentId: studentsTable.studentId })
    .from(studentsTable)
    .limit(1);
  if (existing.length > 0) return;

  await db
    .insert(studentsTable)
    .values(demoStudents as (typeof studentsTable.$inferInsert)[]);
}
