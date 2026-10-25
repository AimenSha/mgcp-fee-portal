import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { asc, eq, ilike, or } from "drizzle-orm";
import { Router, type IRouter, type Request, type Response } from "express";
import { db, receiptsTable, studentsTable } from "@workspace/db";
import {
  AdminLoginBody,
  CreateAdminStudentBody,
  CreateAdminStudentResponse,
  DeleteAdminStudentParams,
  DeleteAdminStudentResponse,
  GetAdminDashboardResponse,
  GetAdminReceiptsResponse,
  GetAdminStudentParams,
  GetAdminStudentResponse,
  GetAdminStudentsQueryParams,
  GetAdminStudentsResponse,
  GetMyReceiptsResponse,
  GetMyStudentRecordResponse,
  GetSessionResponse,
  ImportAdminStudentsBody,
  ImportAdminStudentsResponse,
  LogoutResponse,
  SimulateFeePaymentBody,
  SimulateFeePaymentResponse,
  StudentLoginBody,
  StudentLoginResponse,
  UpdateAdminStudentBody,
  UpdateAdminStudentParams,
  UpdateAdminStudentResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();
const COOKIE_NAME = "mgcp_demo_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12;
const LOGIN_LIMIT = 8;
const LOGIN_WINDOW_MS = 60_000;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

type Role = "student" | "admin";
type SignedSession = {
  role: Role;
  studentId: string | null;
  displayName: string;
  exp: number;
};
type StudentResponse = typeof GetMyStudentRecordResponse._output;
type StudentWrite = typeof CreateAdminStudentBody._output;
type StudentRecord = {
  dateOfBirth: string | null;
  gender: string | null;
  address: string | null;
  email: string | null;
  fatherName: string | null;
  motherName: string | null;
  parentContact: string | null;
  phone: string | null;
  admissionYear: number;
  courseDurationYears: number;
  profilePhoto: string | null;
  subjects: string[];
  semesterFees: StudentResponse["semesterFees"];
  fees: StudentResponse["fees"];
  paymentHistory: StudentResponse["paymentHistory"];
};
type ReceiptResponse = typeof SimulateFeePaymentResponse._output;

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  return secret;
}

function secureTextEqual(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(password, salt, 64).toString("base64url");
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [algorithm, salt, expectedHash] = storedHash.split("$");
  if (algorithm !== "scrypt" || !salt || !expectedHash) return false;
  const expected = Buffer.from(expectedHash, "base64url");
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

function signSession(
  res: Response,
  req: Request,
  details: Omit<SignedSession, "exp">,
): void {
  const payload: SignedSession = {
    ...details,
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", sessionSecret())
    .update(encoded)
    .digest("base64url");
  const secure = req.secure || req.get("x-forwarded-proto") === "https";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encoded}.${signature}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`,
  );
}

function clearSession(res: Response, req: Request): void {
  const secure = req.secure || req.get("x-forwarded-proto") === "https";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
  );
}

function readSession(req: Request): SignedSession | null {
  const token = (req.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  if (!token) return null;

  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  try {
    const expected = createHmac("sha256", sessionSecret())
      .update(encoded)
      .digest("base64url");
    if (!secureTextEqual(signature, expected)) return null;
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as SignedSession;
    if (
      (parsed.role !== "admin" && parsed.role !== "student") ||
      typeof parsed.displayName !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Date.now() ||
      (parsed.role === "student" && typeof parsed.studentId !== "string")
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function requireRole(
  req: Request,
  res: Response,
  role: Role,
): SignedSession | null {
  const session = readSession(req);
  if (!session || session.role !== role) {
    res.status(401).json({ error: "Sign in to continue." });
    return null;
  }
  return session;
}

function isRateLimited(req: Request): boolean {
  const key = req.ip || "unknown";
  const now = Date.now();
  const existing = loginAttempts.get(key);
  if (!existing || existing.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return false;
  }
  existing.count += 1;
  return existing.count > LOGIN_LIMIT;
}

function feesOrDefault(
  fees: StudentResponse["fees"] | undefined,
  currentSemester: number,
): StudentResponse["fees"] {
  return {
    totalCourseFee: fees?.totalCourseFee ?? 0,
    totalPaid: fees?.totalPaid ?? 0,
    outstandingBalance: fees?.outstandingBalance ?? 0,
    currentSemester,
    currentSemesterFee: fees?.currentSemesterFee ?? 0,
    currentSemesterPaid: fees?.currentSemesterPaid ?? 0,
    currentSemesterDue: fees?.currentSemesterDue ?? 0,
  };
}

function normalizePhoto(value: string | null | undefined): string | null {
  const photo = value?.trim();
  if (!photo) return null;
  if (photo.startsWith("/") && !photo.startsWith("//")) return photo;
  try {
    const parsed = new URL(photo);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Invalid URLs are rejected below.
  }
  throw new Error("Profile photos must use an http(s) URL or a local app path.");
}

function recordFromInput(
  input: Partial<StudentResponse>,
  currentSemester: number,
): StudentRecord {
  return {
    dateOfBirth: input.dateOfBirth ?? null,
    gender: input.gender ?? null,
    address: input.address ?? null,
    email: input.email ?? null,
    fatherName: input.fatherName ?? null,
    motherName: input.motherName ?? null,
    parentContact: input.parentContact ?? null,
    phone: input.phone ?? null,
    admissionYear: input.admissionYear ?? new Date().getFullYear(),
    courseDurationYears: input.courseDurationYears ?? 3,
    profilePhoto: normalizePhoto(input.profilePhoto),
    subjects: input.subjects ?? [],
    semesterFees: input.semesterFees ?? [],
    fees: feesOrDefault(input.fees, currentSemester),
    paymentHistory: input.paymentHistory ?? [],
  };
}

function studentFromRow(
  row: typeof studentsTable.$inferSelect,
): StudentResponse {
  const record = row.record as Partial<StudentRecord>;
  const semester = row.currentSemester || 1;
  return {
    studentId: row.studentId,
    username: row.username,
    fullName: row.fullName,
    dateOfBirth: record.dateOfBirth ?? null,
    gender: record.gender ?? null,
    address: record.address ?? null,
    email: record.email ?? null,
    fatherName: record.fatherName ?? null,
    motherName: record.motherName ?? null,
    parentContact: record.parentContact ?? null,
    phone: record.phone ?? null,
    course: row.course,
    admissionYear: record.admissionYear ?? new Date().getFullYear(),
    courseDurationYears: record.courseDurationYears ?? 3,
    currentSemester: semester,
    profilePhoto: record.profilePhoto ?? null,
    subjects: record.subjects ?? [],
    semesterFees: record.semesterFees ?? [],
    fees: feesOrDefault(record.fees, semester),
    paymentHistory: record.paymentHistory ?? [],
  };
}

function receiptFromRow(
  row: typeof receiptsTable.$inferSelect,
): ReceiptResponse {
  return {
    receiptId: row.receiptId,
    transactionId: row.transactionId,
    studentId: row.studentId,
    studentName: row.studentName,
    course: row.course,
    semester: row.semester,
    amount: row.amount,
    date: row.createdAt.toISOString(),
    status: "DEMO PAID",
    paymentMethod: normalizePaymentMethod(row.paymentMethod),
    demoOnly: true,
    items: [{ label: `Semester Fee — Semester ${row.semester}`, rupees: row.amount, paise: 0 }],
    totalRupees: row.amount,
    totalPaise: 0,
  };
}

function receiptFromHistory(
  student: StudentResponse,
  payment: StudentResponse["paymentHistory"][number],
): ReceiptResponse {
  const amount = Number(payment.amount);
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  return {
    receiptId: payment.receiptId,
    transactionId: payment.transactionId,
    studentId: student.studentId,
    studentName: student.fullName,
    course: student.course,
    semester: payment.semester,
    amount,
    date: payment.date,
    status: "DEMO PAID",
    paymentMethod: normalizePaymentMethod(payment.paymentMethod),
    demoOnly: true,
    items: [{ label: `Semester Fee — Semester ${payment.semester}`, rupees, paise }],
    totalRupees: rupees,
    totalPaise: paise,
  };
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected server error";
}

function normalizePaymentMethod(
  value: string | undefined,
): ReceiptResponse["paymentMethod"] {
  return value === "UPI" || value === "CARD" ? value : "NOT RECORDED";
}

function studentInputRow(
  input: StudentWrite,
): Omit<typeof studentsTable.$inferInsert, "createdAt" | "updatedAt"> {
  const currentSemester =
    input.currentSemester ?? input.fees?.currentSemester ?? 1;
  return {
    studentId: input.studentId.trim(),
    username: input.username.trim(),
    passwordHash: hashPassword(input.password),
    fullName: input.fullName.trim(),
    course: input.course.trim(),
    currentSemester,
    record: recordFromInput(input, currentSemester),
  };
}

router.post("/auth/student", async (req, res): Promise<void> => {
  if (isRateLimited(req)) {
    res.status(429).json({ error: "Too many sign-in attempts. Try again shortly." });
    return;
  }
  const parsed = StudentLoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter your student ID and password." });
    return;
  }
  const [student] = await db
    .select()
    .from(studentsTable)
    .where(eq(studentsTable.studentId, parsed.data.studentId.trim()))
    .limit(1);
  if (!student || !verifyPassword(parsed.data.password, student.passwordHash)) {
    res.status(401).json({ error: "Student ID or password is incorrect." });
    return;
  }
  signSession(res, req, {
    role: "student",
    studentId: student.studentId,
    displayName: student.fullName,
  });
  res.json(
    StudentLoginResponse.parse({
      role: "student",
      studentId: student.studentId,
      displayName: student.fullName,
    }),
  );
});

router.post("/auth/admin", async (req, res): Promise<void> => {
  if (isRateLimited(req)) {
    res.status(429).json({ error: "Too many sign-in attempts. Try again shortly." });
    return;
  }
  const parsed = AdminLoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter the administrator ID and password." });
    return;
  }
  const expectedId = process.env.MGCP_DEMO_ADMIN_ID;
  const expectedPassword = process.env.MGCP_DEMO_ADMIN_PASSWORD;
  if (!expectedId || !expectedPassword) {
    res.status(503).json({ error: "Administrator access is not configured." });
    return;
  }
  if (
    !secureTextEqual(parsed.data.adminId, expectedId) ||
    !secureTextEqual(parsed.data.password, expectedPassword)
  ) {
    res.status(401).json({ error: "Administrator ID or password is incorrect." });
    return;
  }
  signSession(res, req, {
    role: "admin",
    studentId: null,
    displayName: "College Administrator",
  });
  res.json(
    StudentLoginResponse.parse({
      role: "admin",
      studentId: null,
      displayName: "College Administrator",
    }),
  );
});

router.get("/auth/me", (req, res): void => {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ error: "Sign in to continue." });
    return;
  }
  res.json(
    GetSessionResponse.parse({
      role: session.role,
      studentId: session.studentId,
      displayName: session.displayName,
    }),
  );
});

router.post("/auth/logout", (req, res): void => {
  clearSession(res, req);
  res.json(LogoutResponse.parse({ message: "Signed out." }));
});

router.get("/student/me", async (req, res): Promise<void> => {
  const session = requireRole(req, res, "student");
  if (!session?.studentId) return;
  const [student] = await db
    .select()
    .from(studentsTable)
    .where(eq(studentsTable.studentId, session.studentId))
    .limit(1);
  if (!student) {
    clearSession(res, req);
    res.status(401).json({ error: "Student record is no longer available." });
    return;
  }
  res.json(GetMyStudentRecordResponse.parse(studentFromRow(student)));
});

router.get("/admin/dashboard", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const students = await db.select().from(studentsTable);
  const courses = new Set(students.map((student) => student.course));
  const totals = students.reduce(
    (sum, row) => {
      const fees = (row.record as Partial<StudentRecord>).fees;
      sum.totalCourseFees += Number(fees?.totalCourseFee ?? 0);
      sum.collectedFees += Number(fees?.totalPaid ?? 0);
      sum.outstandingFees += Number(fees?.outstandingBalance ?? 0);
      sum.demoPaymentsCount +=
        (row.record as Partial<StudentRecord>).paymentHistory?.length ?? 0;
      return sum;
    },
    { totalCourseFees: 0, collectedFees: 0, outstandingFees: 0, demoPaymentsCount: 0 },
  );
  res.json(
    GetAdminDashboardResponse.parse({
      studentCount: students.length,
      courseCount: courses.size,
      ...totals,
    }),
  );
});

router.get("/admin/students", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const params = GetAdminStudentsQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: "Invalid student search." });
    return;
  }
  const search = params.data.search?.trim();
  const rows = await db
    .select()
    .from(studentsTable)
    .where(
      search
        ? or(
            ilike(studentsTable.studentId, `%${search}%`),
            ilike(studentsTable.fullName, `%${search}%`),
            ilike(studentsTable.course, `%${search}%`),
          )
        : undefined,
    )
    .orderBy(asc(studentsTable.fullName));
  res.json(GetAdminStudentsResponse.parse(rows.map(studentFromRow)));
});

router.post("/admin/students", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const parsed = CreateAdminStudentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (parsed.data.password.length < 6) {
    res.status(400).json({ error: "Student passwords must be at least 6 characters." });
    return;
  }
  try {
    const [created] = await db
      .insert(studentsTable)
      .values(studentInputRow(parsed.data))
      .returning();
    res.status(201).json(CreateAdminStudentResponse.parse(studentFromRow(created)));
  } catch (error) {
    req.log.warn({ error: getErrorMessage(error) }, "Unable to create student record");
    res.status(409).json({ error: "That student ID or username already exists." });
  }
});

router.post("/admin/students/import", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const parsed = ImportAdminStudentsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (parsed.data.students.length > 250) {
    res.status(413).json({ error: "A single import can contain up to 250 students." });
    return;
  }
  let imported = 0;
  let updated = 0;
  try {
    await db.transaction(async (tx) => {
      for (const input of parsed.data.students) {
        if (input.password.length < 6) {
          throw new Error("Every imported student password must have at least 6 characters.");
        }
        const row = studentInputRow(input);
        const [existing] = await tx
          .select({ studentId: studentsTable.studentId })
          .from(studentsTable)
          .where(eq(studentsTable.studentId, row.studentId))
          .limit(1);
        if (existing) {
          await tx
            .update(studentsTable)
            .set(row)
            .where(eq(studentsTable.studentId, existing.studentId));
          updated += 1;
        } else {
          await tx.insert(studentsTable).values(row);
          imported += 1;
        }
      }
    });
  } catch (error) {
    res.status(400).json({ error: getErrorMessage(error) });
    return;
  }
  res.json(
    ImportAdminStudentsResponse.parse({
      imported,
      updated,
      skipped: 0,
      message: `Imported ${imported} and updated ${updated} student records.`,
    }),
  );
});

router.get("/admin/students/:studentId", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const params = GetAdminStudentParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid student ID." });
    return;
  }
  const [student] = await db
    .select()
    .from(studentsTable)
    .where(eq(studentsTable.studentId, params.data.studentId))
    .limit(1);
  if (!student) {
    res.status(404).json({ error: "Student not found." });
    return;
  }
  res.json(GetAdminStudentResponse.parse(studentFromRow(student)));
});

router.patch("/admin/students/:studentId", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const params = UpdateAdminStudentParams.safeParse(req.params);
  const parsed = UpdateAdminStudentBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Invalid student update." });
    return;
  }
  const [existing] = await db
    .select()
    .from(studentsTable)
    .where(eq(studentsTable.studentId, params.data.studentId))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Student not found." });
    return;
  }
  const current = studentFromRow(existing);
  const changes = parsed.data;
  if (changes.password && changes.password.length < 6) {
    res.status(400).json({ error: "Student passwords must be at least 6 characters." });
    return;
  }
  const merged = { ...current, ...changes };
  const currentSemester = merged.currentSemester || current.currentSemester;
  try {
    const record = recordFromInput(merged, currentSemester);
    const values: Partial<typeof studentsTable.$inferInsert> = {
      studentId: merged.studentId.trim(),
      username: merged.username.trim(),
      fullName: merged.fullName.trim(),
      course: merged.course.trim(),
      currentSemester,
      record,
    };
    if (changes.password) values.passwordHash = hashPassword(changes.password);
    const [updated] = await db
      .update(studentsTable)
      .set(values)
      .where(eq(studentsTable.studentId, current.studentId))
      .returning();
    res.json(UpdateAdminStudentResponse.parse(studentFromRow(updated)));
  } catch (error) {
    req.log.warn({ error: getErrorMessage(error) }, "Unable to update student record");
    res.status(409).json({ error: getErrorMessage(error) });
  }
});

router.delete("/admin/students/:studentId", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const params = DeleteAdminStudentParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid student ID." });
    return;
  }
  const [deleted] = await db
    .delete(studentsTable)
    .where(eq(studentsTable.studentId, params.data.studentId))
    .returning({ studentId: studentsTable.studentId });
  if (!deleted) {
    res.status(404).json({ error: "Student not found." });
    return;
  }
  res.json(DeleteAdminStudentResponse.parse({ message: "Student removed." }));
});

router.post("/student/payments/simulate", async (req, res): Promise<void> => {
  const session = requireRole(req, res, "student");
  if (!session?.studentId) return;
  const parsed = SimulateFeePaymentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid payment amount." });
    return;
  }
  const amount = Math.trunc(parsed.data.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    res.status(400).json({ error: "Enter a whole-rupee amount greater than zero." });
    return;
  }
  let receipt: ReceiptResponse;
  try {
    receipt = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(studentsTable)
        .where(eq(studentsTable.studentId, session.studentId!))
        .limit(1);
      if (!row) throw new Error("Student record not found.");
      const student = studentFromRow(row);
      if (amount > student.fees.currentSemesterDue) {
        throw new Error("Payment amount cannot exceed the current semester balance.");
      }
      const now = new Date();
      const receiptId = `MGCP-DEMO-${now.getTime().toString(36).toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;
      const transactionId = `DEMO-${randomBytes(5).toString("hex").toUpperCase()}`;
      const semesterFees = student.semesterFees.map((fee) =>
        fee.semester === student.currentSemester
          ? { ...fee, paid: fee.paid + amount, due: Math.max(0, fee.due - amount) }
          : fee,
      );
      if (!semesterFees.some((fee) => fee.semester === student.currentSemester)) {
        semesterFees.push({
          semester: student.currentSemester,
          fee: student.fees.currentSemesterFee,
          paid: student.fees.currentSemesterPaid + amount,
          due: Math.max(0, student.fees.currentSemesterDue - amount),
        });
      }
      const nextStudent: StudentResponse = {
        ...student,
        semesterFees,
        fees: {
          ...student.fees,
          totalPaid: student.fees.totalPaid + amount,
          outstandingBalance: Math.max(0, student.fees.outstandingBalance - amount),
          currentSemesterPaid: student.fees.currentSemesterPaid + amount,
          currentSemesterDue: Math.max(0, student.fees.currentSemesterDue - amount),
        },
        paymentHistory: [
          ...student.paymentHistory,
          {
            amount,
            date: now.toISOString(),
            receiptId,
            semester: student.currentSemester,
            status: "DEMO PAID",
            transactionId,
            paymentMethod: parsed.data.paymentMethod,
          },
        ],
      };
      await tx
        .update(studentsTable)
        .set({ record: recordFromInput(nextStudent, student.currentSemester) })
        .where(eq(studentsTable.studentId, student.studentId));
      const [savedReceipt] = await tx
        .insert(receiptsTable)
        .values({
          receiptId,
          transactionId,
          studentId: student.studentId,
          studentName: student.fullName,
          course: student.course,
          semester: student.currentSemester,
          amount,
          paymentMethod: parsed.data.paymentMethod,
          status: "DEMO PAID",
          demoOnly: "true",
          createdAt: now,
        })
        .returning();
      return receiptFromRow(savedReceipt);
    });
  } catch (error) {
    res.status(400).json({ error: getErrorMessage(error) });
    return;
  }
  res.status(201).json(SimulateFeePaymentResponse.parse(receipt));
});

router.get("/student/receipts", async (req, res): Promise<void> => {
  const session = requireRole(req, res, "student");
  if (!session?.studentId) return;
  const [studentRow] = await db
    .select()
    .from(studentsTable)
    .where(eq(studentsTable.studentId, session.studentId))
    .limit(1);
  if (!studentRow) {
    res.status(401).json({ error: "Student record is no longer available." });
    return;
  }
  const student = studentFromRow(studentRow);
  const rows = await db
    .select()
    .from(receiptsTable)
    .where(eq(receiptsTable.studentId, session.studentId))
    .orderBy(asc(receiptsTable.createdAt));
  const saved = rows.map(receiptFromRow);
  const savedIds = new Set(saved.map((item) => item.receiptId));
  const history = student.paymentHistory
    .filter((payment) => payment.receiptId && !savedIds.has(payment.receiptId))
    .map((payment) => receiptFromHistory(student, payment));
  const allReceipts = [...saved, ...history].sort(
    (left, right) => Date.parse(right.date) - Date.parse(left.date),
  );
  res.json(GetMyReceiptsResponse.parse(allReceipts));
});

router.get("/admin/receipts", async (req, res): Promise<void> => {
  if (!requireRole(req, res, "admin")) return;
  const [receiptRows, studentRows] = await Promise.all([
    db.select().from(receiptsTable).orderBy(asc(receiptsTable.createdAt)),
    db.select().from(studentsTable),
  ]);
  const saved = receiptRows.map(receiptFromRow);
  const savedIds = new Set(saved.map((item) => item.receiptId));
  const history = studentRows.flatMap((row) => {
    const student = studentFromRow(row);
    return student.paymentHistory
      .filter((payment) => payment.receiptId && !savedIds.has(payment.receiptId))
      .map((payment) => receiptFromHistory(student, payment));
  });
  const allReceipts = [...saved, ...history].sort(
    (left, right) => Date.parse(right.date) - Date.parse(left.date),
  );
  res.json(GetAdminReceiptsResponse.parse(allReceipts));
});

export default router;
