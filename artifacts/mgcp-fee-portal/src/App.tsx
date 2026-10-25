import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import {
  Activity, ArrowDownToLine, BedDouble, BookOpen, ChevronRight, FileText, HeartPulse,
  GraduationCap, LayoutDashboard, LogOut, MapPin, Menu, Plus, ReceiptText, Search,
  ShieldCheck, SlidersHorizontal, Users, Wallet, X,
} from 'lucide-react';
import {
  getGetAdminDashboardQueryKey, getGetAdminReceiptsQueryKey, getGetAdminStudentQueryKey,
  getGetAdminStudentsQueryKey, getGetMyReceiptsQueryKey, getGetMyStudentRecordQueryKey,
  getGetSessionQueryKey, getHealthCheckQueryKey, useAdminLogin, useCreateAdminStudent,
  useDeleteAdminStudent, useGetAdminDashboard, useGetAdminReceipts, useGetAdminStudent,
  useGetAdminStudents, useGetMyReceipts, useGetMyStudentRecord, useGetSession,
  useHealthCheck, useImportAdminStudents, useLogout, useSimulateFeePayment,
  useStudentLogin, useUpdateAdminStudent,
} from '@workspace/api-client-react';
import type { Receipt, Student, StudentInput, StudentUpdate } from '@workspace/api-client-react';

const queryClient = new QueryClient();
const logo = '/assets/college-logo.jpeg';
const campus = '/assets/campus.jpeg';
const money = (value: number) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase() || 'MG';
const dateLabel = (date: string) => date ? new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

function normalizeImportedStudent(value: unknown): StudentInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Each imported student must be a JSON object.');
  }
  const source = value as Record<string, unknown>;
  const pick = (camel: string, snake: string) => source[camel] ?? source[snake];
  const text = (value: unknown, fallback = '') =>
    typeof value === 'string' ? value.trim() : fallback;
  const nullableText = (value: unknown) => text(value) || null;
  const number = (value: unknown, fallback = 0) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const feesSource =
    source.fees && typeof source.fees === 'object' && !Array.isArray(source.fees)
      ? (source.fees as Record<string, unknown>)
      : {};
  const fee = (camel: string, snake: string) =>
    number(feesSource[camel] ?? feesSource[snake]);
  const studentId = text(pick('studentId', 'student_id'));
  const password = text(source.password);
  const fullName = text(pick('fullName', 'full_name'));
  const course = text(source.course);
  if (!studentId || !password || !fullName || !course) {
    throw new Error('Each imported student needs a student ID, full name, course and password.');
  }
  const currentSemester = number(
    pick('currentSemester', 'current_semester') ?? feesSource.currentSemester,
    1,
  );
  const rawSemesterFees = pick('semesterFees', 'semester_fees');
  const semesterFees = Array.isArray(rawSemesterFees)
    ? rawSemesterFees.map((item) => {
        const row =
          item && typeof item === 'object' && !Array.isArray(item)
            ? (item as Record<string, unknown>)
            : {};
        return {
          semester: number(row.semester, 1),
          fee: number(row.fee),
          paid: number(row.paid),
          due: number(row.due),
        };
      })
    : [];
  const rawPaymentHistory = pick('paymentHistory', 'payment_history');
  const paymentHistory = Array.isArray(rawPaymentHistory)
    ? rawPaymentHistory.map((item) => {
        const row =
          item && typeof item === 'object' && !Array.isArray(item)
            ? (item as Record<string, unknown>)
            : {};
        return {
          amount: number(row.amount),
          date: text(row.date),
          receiptId: text(row.receiptId ?? row.receipt_id),
          semester: number(row.semester, currentSemester),
          status: text(row.status, 'DEMO PAID'),
          transactionId: text(row.transactionId ?? row.transaction_id),
        };
      })
    : [];
  return {
    studentId,
    username: text(source.username, studentId),
    password,
    fullName,
    dateOfBirth: nullableText(pick('dateOfBirth', 'date_of_birth')),
    gender: nullableText(source.gender),
    address: nullableText(source.address),
    email: nullableText(source.email),
    fatherName: nullableText(pick('fatherName', 'father_name')),
    motherName: nullableText(pick('motherName', 'mother_name')),
    parentContact: nullableText(pick('parentContact', 'parent_contact')),
    phone: nullableText(source.phone),
    course,
    admissionYear: number(pick('admissionYear', 'admission_year'), new Date().getFullYear()),
    courseDurationYears: number(pick('courseDurationYears', 'course_duration_years'), 3),
    currentSemester,
    profilePhoto: nullableText(
      source.profilePhoto ?? source.profile_photo ?? source.photo_url,
    ),
    subjects: Array.isArray(source.subjects)
      ? source.subjects.filter((subject): subject is string => typeof subject === 'string')
      : [],
    semesterFees,
    fees: {
      totalCourseFee: fee('totalCourseFee', 'total_course_fee'),
      totalPaid: fee('totalPaid', 'total_paid'),
      outstandingBalance: fee('outstandingBalance', 'outstanding_balance'),
      currentSemester,
      currentSemesterFee: fee('currentSemesterFee', 'current_semester_fee'),
      currentSemesterPaid: fee('currentSemesterPaid', 'current_semester_paid'),
      currentSemesterDue: fee('currentSemesterDue', 'current_semester_due'),
    },
    paymentHistory,
  };
}

function Brand() {
  return <div className="brand"><img src={logo} alt="Mar Gregorios College seal" /><div><div className="brand-title">MAR GREGORIOS COLLEGE<br />OF ARTS &amp; SCIENCE</div><div className="brand-sub">Punnapra · Alappuzha</div></div></div>;
}

function Loading({ label = 'Loading your records' }: { label?: string }) {
  return <div className="panel loading-card" role="status" data-testid="status-loading"><div className="skeleton" style={{ width: 180, margin: '0 auto 14px' }} /><div>{label}</div></div>;
}

function QueryError({ retry, text = 'We could not load this information.' }: { retry: () => void; text?: string }) {
  return <div className="panel error-card" role="alert"><div className="blank-mark">!</div><strong style={{ display: 'block', marginTop: 12, color: '#963c32' }}>{text}</strong><p className="subtle">Please check your connection and try again.</p><button className="secondary-btn" onClick={retry}>Try again</button></div>;
}

function Empty({ title, detail }: { title: string; detail: string }) {
  return <div className="blank-state"><div className="blank-mark"><FileText size={18} /></div><strong>{title}</strong><span>{detail}</span></div>;
}

function Login() {
  const [, navigate] = useLocation();
  const [role, setRole] = useState<'student' | 'admin'>('student');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const studentLogin = useStudentLogin();
  const adminLogin = useAdminLogin();
  const health = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey(), staleTime: 60000 } });
  const pending = studentLogin.isPending || adminLogin.isPending;
  const submit = (event: FormEvent) => {
    event.preventDefault(); setError('');
    const opts = { onSuccess: (session: { role: string }) => navigate(session.role === 'admin' ? '/admin' : '/dashboard'), onError: () => setError('Those details did not match a portal account. Please try again.') };
    if (role === 'student') studentLogin.mutate({ data: { studentId: identifier.trim(), password } }, opts);
    else adminLogin.mutate({ data: { adminId: identifier.trim(), password } }, opts);
  };
  return <div className="login-page">
    <section className="login-visual"><img className="cover" src={campus} alt="Mar Gregorios College campus" /><div className="visual-copy"><div className="eyebrow">A campus service, made simple</div><h1>Your college<br />life, in good order.</h1><p>One trusted place to follow your course fees, keep payment records, and help the college office stay in sync.</p></div></section>
    <section className="login-panel"><Brand /><div className="login-form-wrap"><div className="eyebrow">MGCP fee portal</div><h2>Welcome back.</h2><p className="subtle">Sign in to continue to your {role === 'student' ? 'student account' : 'staff workspace'}.</p>
      <div className="role-tabs" role="tablist"><button type="button" className={role === 'student' ? 'active' : ''} onClick={() => { setRole('student'); setError(''); }}>Student</button><button type="button" className={role === 'admin' ? 'active' : ''} onClick={() => { setRole('admin'); setError(''); }}>College staff</button></div>
      <form onSubmit={submit}>
        <div className="field"><label htmlFor="login-id">{role === 'student' ? 'Student ID' : 'Staff ID'}</label><input id="login-id" data-testid="input-login-id" autoComplete="username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder={role === 'student' ? 'Enter your student ID' : 'Enter your staff ID'} /></div>
        <div className="field"><label htmlFor="login-password">Password</label><input id="login-password" data-testid="input-login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" /></div>
        {error && <div className="error-msg" role="alert">{error}</div>}
        <button className="primary-btn wide" data-testid="button-sign-in" type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'} <ChevronRight size={16} /></button>
      </form>
      <div className="notice" style={{ marginTop: 18 }}><ShieldCheck size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} /> A secure college portal for students and authorised staff.</div>
      {!health.isLoading && health.isError && <p className="subtle" style={{ fontSize: 11, marginTop: 12 }}>Portal services are temporarily unavailable. Please try again shortly.</p>}
      </div><footer className="login-footer">Affiliated to the University of Kerala · Managed by the Archeparchy of Changanacherry<br />Mar Gregorios College of Arts &amp; Science, Punnapra</footer></section>
  </div>;
}

function Sidebar({ role, name, photo, open, onClose }: { role: 'student' | 'admin'; name: string; photo?: string | null; open: boolean; onClose: () => void }) {
  const [location] = useLocation();
  const logout = useLogout();
  const [, navigate] = useLocation();
  const isAdmin = role === 'admin';
  const items = isAdmin
    ? [{ href: '/admin', label: 'Overview', icon: <LayoutDashboard size={17} /> }, { href: '/admin/students', label: 'Students', icon: <Users size={17} /> }, { href: '/admin/receipts', label: 'Receipt ledger', icon: <ReceiptText size={17} /> }]
    : [{ href: '/dashboard', label: 'My overview', icon: <LayoutDashboard size={17} /> }, { href: '/receipts', label: 'My receipts', icon: <ReceiptText size={17} /> }];
  return <>
    {open && <div className="mobile-scrim" onClick={onClose} />}
    <aside className={`sidebar ${open ? 'open' : ''}`}><Brand /><div className="nav-label">{isAdmin ? 'Office workspace' : 'Student space'}</div>
      {items.map(item => <Link key={item.href} href={item.href} onClick={onClose} className={`nav-link ${location === item.href ? 'active' : ''}`} data-testid={`link-nav-${item.label.toLowerCase().replaceAll(' ', '-')}`}><span className="nav-icon">{item.icon}</span>{item.label}</Link>)}
      <div className="nav-label">College</div><div className="nav-link" style={{ cursor: 'default' }}><span className="nav-icon"><GraduationCap size={17} /></span>Kerala University</div>
      <div className="sidebar-bottom"><div className="user-mini">{photo ? <img className="avatar" src={photo} alt={`${name} profile`} /> : <div className="avatar" aria-hidden="true">{initials(name)}</div>}<div>{name}<small>{isAdmin ? 'College staff' : 'Student account'}</small></div></div><button className="logout" data-testid="button-logout" onClick={() => logout.mutate(undefined, { onSuccess: () => { queryClient.clear(); navigate('/'); } })}><LogOut size={14} style={{ verticalAlign: 'middle', marginRight: 7 }} />Sign out</button></div>
    </aside>
  </>;
}

function Shell({ session, profilePhoto, children }: { session: { role: 'student' | 'admin'; displayName: string }; profilePhoto?: string | null; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className="app-shell workspace"><Sidebar role={session.role} name={session.displayName} photo={profilePhoto} open={open} onClose={() => setOpen(false)} /><div className="main-area"><header className="topbar"><button className="mobile-menu" aria-label="Open navigation" onClick={() => setOpen(true)}><Menu size={17} /></button><div><small>{session.role === 'admin' ? 'STAFF WORKSPACE' : 'STUDENT PORTAL'}</small><strong>Mar Gregorios College of Arts &amp; Science</strong></div><div className="progress-ring"><Activity size={15} color="#5b876d" /> Portal active</div></header>{children}</div></div>;
}

function PageTitle({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{detail}</p></div>{action}</div>;
}

function StudentDashboard() {
  const query = useGetMyStudentRecord({ query: { queryKey: getGetMyStudentRecordQueryKey() } });
  const student = query.data;
  const pay = useSimulateFeePayment();
  const qc = useQueryClient();
  const [paymentPrompt, setPaymentPrompt] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [paymentError, setPaymentError] = useState('');
  if (query.isLoading) return <div className="content"><Loading label="Preparing your fee overview" /><div className="grid stats-grid" style={{ marginTop: 18 }}>{[1,2,3,4].map(n => <div className="stat-card" key={n}><div className="skeleton" /><div className="skeleton" style={{ width: '55%', marginTop: 20 }} /></div>)}</div></div>;
  if (query.isError || !student) return <div className="content"><QueryError retry={() => query.refetch()} text="Your student record is not available right now." /></div>;
  const total = student.fees.totalCourseFee || 0;
  const progress = total ? Math.min(100, (student.fees.totalPaid / total) * 100) : 0;
  const recent = [...(student.paymentHistory || [])].sort((a,b) => +new Date(b.date) - +new Date(a.date)).slice(0, 4);
  const simulate = () => {
    setPaymentError('');
    pay.mutate({ data: { amount: student.fees.currentSemesterDue } }, { onSuccess: r => { setReceipt(r); setPaymentPrompt(false); qc.invalidateQueries({ queryKey: getGetMyStudentRecordQueryKey() }); qc.invalidateQueries({ queryKey: getGetMyReceiptsQueryKey() }); }, onError: () => setPaymentError('The demo payment could not be recorded. Please try again.') });
  };
  return <main className="content"><PageTitle eyebrow="Your student account" title={`Good day, ${student.fullName.split(' ')[0]}.`} detail={`${student.course} · Admission ${student.admissionYear} · Semester ${student.currentSemester}`} action={<div className="student-heading-action">{student.profilePhoto ? <img className="avatar avatar-large" src={student.profilePhoto} alt={`${student.fullName} profile`} /> : <div className="avatar avatar-large" aria-hidden="true">{initials(student.fullName)}</div>}<Link href="/receipts" className="secondary-btn"><ReceiptText size={15} /> View receipts</Link></div>} />
    <div className="grid stats-grid">
      <Stat label="Course fee" value={money(student.fees.totalCourseFee)} detail="Across your full programme" />
      <Stat label="Paid so far" value={money(student.fees.totalPaid)} detail={`${progress.toFixed(0)}% of course fee`} />
      <Stat label="Balance remaining" value={money(student.fees.outstandingBalance)} detail="Based on your fee record" />
      <Stat label={`Semester ${student.fees.currentSemester} due`} value={money(student.fees.currentSemesterDue)} detail="Current semester fee" />
    </div>
    <div className="grid two-col">
      <section className="fee-hero"><div className="eyebrow">Semester fee overview</div><h2>Keep your progress in view.</h2><p>Your fee summary, as recorded by the college office.</p><div className="fee-amount">{money(student.fees.currentSemesterDue)}</div><p>Remaining for semester {student.fees.currentSemester}</p><div className="progress-track"><span style={{ width: `${student.fees.currentSemesterFee ? Math.min(100, student.fees.currentSemesterPaid / student.fees.currentSemesterFee * 100) : 0}%` }} /></div><div className="progress-caption"><span>Paid {money(student.fees.currentSemesterPaid)}</span><span>Fee {money(student.fees.currentSemesterFee)}</span></div><button className="primary-btn" style={{ marginTop: 22, background: '#dfbd76', color: '#23364a' }} onClick={() => setPaymentPrompt(true)} disabled={student.fees.currentSemesterDue <= 0}>Review demo payment <ChevronRight size={15} /></button></section>
      <section className="panel"><div className="panel-head"><div><h2>Course details</h2><p>Your academic record at a glance</p></div><BookOpen size={18} color="#9c7b3e" /></div><img className="course-photo" src={campus} alt="College campus" /><div className="list-row"><span>Programme</span><strong>{student.course}</strong></div><div className="list-row"><span>Current semester</span><strong>{student.currentSemester} of {student.courseDurationYears * 2}</strong></div><div className="list-row"><span>Admission year</span><strong>{student.admissionYear}</strong></div>{student.subjects?.length > 0 && <div className="list-row"><span>Subjects</span><strong style={{ textAlign:'right', maxWidth: '65%' }}>{student.subjects.join(' · ')}</strong></div>}</section>
    </div>
     <section className="panel semester-panel">
       <div className="panel-head"><div><h2>Semester-by-semester fees</h2><p>Your full course fee schedule, as recorded by the college office.</p></div><ReceiptText size={18} color="#9c7b3e" /></div>
       {student.semesterFees?.length ? <div className="table-wrap"><table className="semester-table"><thead><tr><th>Semester</th><th>Fee</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead><tbody>{[...student.semesterFees].sort((a,b) => a.semester - b.semester).map((fee) => <tr key={fee.semester}><td><strong>Semester {fee.semester}</strong>{fee.semester === student.currentSemester && <span className="subtle" style={{ marginLeft:8 }}>Current</span>}</td><td>{money(fee.fee)}</td><td>{money(fee.paid)}</td><td><strong>{money(fee.due)}</strong></td><td><span className={`pill ${fee.due > 0 ? 'amber' : ''}`}>{fee.due > 0 ? 'Due' : 'Paid'}</span></td></tr>)}</tbody></table></div> : <Empty title="No semester schedule yet" detail="The college office has not added a semester-by-semester fee breakdown." />}
     </section>
     <div className="grid two-col profile-facilities">
       <section className="panel"><div className="panel-head"><div><h2>Student profile</h2><p>Personal details linked to your account</p></div><GraduationCap size={18} color="#9c7b3e" /></div><div className="list-row"><span>Student ID</span><strong className="mono">{student.studentId}</strong></div><div className="list-row"><span>Date of birth</span><strong>{student.dateOfBirth ? dateLabel(student.dateOfBirth) : '—'}</strong></div><div className="list-row"><span>Gender</span><strong>{student.gender || '—'}</strong></div><div className="list-row"><span>Student phone</span><strong>{student.phone || '—'}</strong></div><div className="list-row"><span>Father</span><strong>{student.fatherName || '—'}</strong></div><div className="list-row"><span>Mother</span><strong>{student.motherName || '—'}</strong></div><div className="list-row"><span>Parent contact</span><strong>{student.parentContact || '—'}</strong></div><div className="list-row"><span>Email</span><strong>{student.email || '—'}</strong></div></section>
       <section className="panel"><div className="panel-head"><div><h2>Campus facilities</h2><p>Facilities listed on the college website</p></div><MapPin size={18} color="#9c7b3e" /></div><div className="facility-list"><div className="facility-item"><MapPin size={18} /><div><strong>Convenient location</strong><small>Mar Gregorios College, Punnapra, Alappuzha</small></div></div><div className="facility-item"><HeartPulse size={18} /><div><strong>Campus clinic</strong><small>Clinic facility listed by the college</small></div></div><div className="facility-item"><BedDouble size={18} /><div><strong>Hostel facility</strong><small>Available for both boys and girls</small></div></div></div><a className="facility-link" href="https://www.mgcollegepunnapra.ac.in/" target="_blank" rel="noreferrer">Visit the official college website <ChevronRight size={14} /></a></section>
     </div>
    <section className="panel" style={{ marginTop: 18 }}><div className="panel-head"><div><h2>Recent fee activity</h2><p>Payment records associated with your account</p></div><Link href="/receipts" className="secondary-btn">All receipts <ChevronRight size={14} /></Link></div>{recent.length ? recent.map((entry,i) => <div className="list-row" key={`${entry.receiptId}-${i}`}><div><strong>{entry.status || 'Payment record'}</strong><small>{dateLabel(entry.date)} · Semester {entry.semester} · {entry.receiptId}</small></div><div style={{ textAlign:'right' }}><strong>{money(entry.amount)}</strong><small className="pill amber">DEMO RECORD</small></div></div>) : <Empty title="No fee activity yet" detail="Once a payment simulation is recorded, its details will appear here." />}</section>
    {paymentPrompt && <Modal title="Review demo payment" close={() => setPaymentPrompt(false)}><div className="receipt-warning"><ShieldCheck size={15} style={{ verticalAlign:'middle', marginRight:6 }} /> DEMONSTRATION ONLY — no money will be charged. This simulation does not create an official college receipt.</div><div className="list-row"><span>Student</span><strong>{student.fullName}</strong></div><div className="list-row"><span>Semester {student.currentSemester} due</span><strong>{money(student.fees.currentSemesterDue)}</strong></div>{paymentError && <div className="error-msg">{paymentError}</div>}<div className="actions"><button className="secondary-btn" onClick={() => setPaymentPrompt(false)}>Cancel</button><button className="primary-btn" disabled={pay.isPending} onClick={simulate}>{pay.isPending ? 'Recording simulation…' : 'Confirm simulation'}</button></div></Modal>}
    {receipt && <Modal title="Demo receipt created" close={() => setReceipt(null)}><ReceiptView receipt={receipt} onClose={() => setReceipt(null)} /></Modal>}
  </main>;
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) { return <div className="stat-card"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>; }

function Modal({ title, close, children, small = false }: { title: string; close: () => void; children: ReactNode; small?: boolean }) {
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}><section className={`modal ${small ? 'small' : ''}`} role="dialog" aria-modal="true"><div className="modal-head"><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={close}><X size={17} /></button></div>{children}</section></div>;
}

function ReceiptView({ receipt, onClose }: { receipt: Receipt; onClose?: () => void }) {
  const print = () => window.print();
  return <><div className="receipt-warning"><ShieldCheck size={15} style={{ verticalAlign:'middle', marginRight:6 }} /> DEMONSTRATION RECEIPT — simulated payment only. No real funds were collected. This is not an official college receipt.</div><div className="receipt-sheet" id="receipt-print">
    <div className="receipt-masthead"><img src={logo} alt="College seal" /><h2>Mar Gregorios College of Arts &amp; Science</h2><p>Punnapra P.O., Alappuzha · Kerala</p><p>Affiliated to the University of Kerala</p></div>
    <div className="receipt-title">RECEIPT · DEMO</div>
    <div className="receipt-meta"><div><strong>Receipt no.</strong> {receipt.receiptId}<br /><strong>Received from</strong> {receipt.studentName}<br /><strong>Course</strong> {receipt.course}</div><div><strong>Date</strong> {dateLabel(receipt.date)}<br /><strong>Student ID</strong> {receipt.studentId}<br /><strong>Semester</strong> {receipt.semester}</div></div>
    <div style={{ overflowX:'auto' }}><table className="receipt-items"><thead><tr><th>Items</th><th>Rs.</th><th>Ps.</th></tr></thead><tbody>{receipt.items?.length ? receipt.items.map((item,i) => <tr key={`${item.label}-${i}`}><td>{item.label}</td><td style={{ textAlign:'right' }}>{item.rupees.toLocaleString('en-IN')}</td><td style={{ textAlign:'right' }}>{String(item.paise).padStart(2,'0')}</td></tr>) : <tr><td>Semester fee</td><td style={{ textAlign:'right' }}>{Math.floor(receipt.amount).toLocaleString('en-IN')}</td><td style={{ textAlign:'right' }}>{String(Math.round((receipt.amount % 1) * 100)).padStart(2,'0')}</td></tr>}<tr className="total-row"><td style={{ textAlign:'right' }}>TOTAL</td><td style={{ textAlign:'right' }}>{receipt.totalRupees.toLocaleString('en-IN')}</td><td style={{ textAlign:'right' }}>{String(receipt.totalPaise).padStart(2,'0')}</td></tr></tbody></table></div>
    <div className="stamp">SIMULATION ONLY<br />NOT AN OFFICIAL RECEIPT</div><p className="mono" style={{ marginTop:18 }}>Transaction reference: {receipt.transactionId}</p>
  </div><div className="actions"><button className="secondary-btn" onClick={print}><ArrowDownToLine size={15} /> Print / save</button>{onClose && <button className="primary-btn" onClick={onClose}>Done</button>}</div></>;
}

function StudentReceipts() {
  const query = useGetMyReceipts({ query: { queryKey: getGetMyReceiptsQueryKey() } });
  const [active, setActive] = useState<Receipt | null>(null);
  return <main className="content"><PageTitle eyebrow="Your account" title="Receipt history" detail="A record of fee payment simulations linked to your account." />
    <div className="receipt-warning"><ShieldCheck size={15} style={{ verticalAlign:'middle', marginRight:6 }} /> All records on this screen are DEMONSTRATION ONLY. Simulated payments are not charges and these are not official college receipts.</div>
    {query.isLoading ? <Loading label="Gathering your receipts" /> : query.isError ? <QueryError retry={() => query.refetch()} text="Receipt history could not be loaded." /> : query.data?.length ? <div className="panel"><div className="toolbar"><div><strong>{query.data.length} receipt{query.data.length === 1 ? '' : 's'}</strong><div className="subtle" style={{ fontSize:11, marginTop:4 }}>Use the receipt action to view or print a record.</div></div></div><ReceiptTable receipts={query.data} onView={setActive} /></div> : <div className="panel"><Empty title="No receipts yet" detail="Your demo payment records will appear here after a simulation." /></div>}
    {active && <Modal title="Receipt details" close={() => setActive(null)}><ReceiptView receipt={active} onClose={() => setActive(null)} /></Modal>}
  </main>;
}

function ReceiptTable({ receipts, onView }: { receipts: Receipt[]; onView: (receipt: Receipt) => void }) {
  return <div className="table-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Course / term</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>{receipts.map((r,i)=><tr key={`${r.receiptId}-${i}`}><td><strong>{r.receiptId}</strong><div className="mono">{r.studentId}</div></td><td>{dateLabel(r.date)}</td><td>{r.course}<div className="subtle" style={{fontSize:10}}>Semester {r.semester}</div></td><td><strong>{money(r.amount)}</strong></td><td><span className="pill amber">{r.status || 'DEMO PAID'}</span></td><td><button className="secondary-btn" onClick={() => onView(r)}><FileText size={14} /> View</button></td></tr>)}</tbody></table></div>;
}

function AdminOverview() {
  const query = useGetAdminDashboard({ query: { queryKey: getGetAdminDashboardQueryKey() } });
  const summary = query.data;
  if (query.isLoading) return <main className="content"><Loading label="Loading college fee summary" /></main>;
  if (query.isError || !summary) return <main className="content"><QueryError retry={() => query.refetch()} text="The college overview could not be loaded." /></main>;
  return <main className="content"><PageTitle eyebrow="College office" title="Fee overview" detail="A clear view of student records and recorded fee activity." action={<Link href="/admin/students" className="primary-btn"><Users size={15} /> Manage students</Link>} />
    <div className="grid stats-grid"><Stat label="Student records" value={summary.studentCount.toLocaleString('en-IN')} detail="Enrolled in the portal" /><Stat label="Programmes" value={summary.courseCount.toLocaleString('en-IN')} detail="Courses represented" /><Stat label="Fees recorded" value={money(summary.collectedFees)} detail={`of ${money(summary.totalCourseFees)} course fees`} /><Stat label="Outstanding balance" value={money(summary.outstandingFees)} detail="Across student records" /></div>
    <div className="grid two-col"><section className="panel"><div className="panel-head"><div><h2>Collection snapshot</h2><p>Amounts shown reflect the records currently entered</p></div><Wallet size={18} color="#9c7b3e" /></div><div className="fee-hero" style={{ background:'#263b53' }}><div className="eyebrow">Recorded fees</div><div className="fee-amount">{money(summary.collectedFees)}</div><div className="progress-track"><span style={{ width: `${summary.totalCourseFees ? Math.min(100,summary.collectedFees / summary.totalCourseFees * 100) : 0}%` }} /></div><div className="progress-caption"><span>Collected</span><span>{summary.totalCourseFees ? (summary.collectedFees / summary.totalCourseFees * 100).toFixed(1) : '0'}% recorded</span></div></div><div className="list-row"><span>Total course fees</span><strong>{money(summary.totalCourseFees)}</strong></div><div className="list-row"><span>Outstanding</span><strong>{money(summary.outstandingFees)}</strong></div></section><section className="panel"><div className="panel-head"><div><h2>Office shortcuts</h2><p>Commonly used records</p></div><SlidersHorizontal size={18} color="#9c7b3e" /></div><Link href="/admin/students" className="list-row" style={{ textDecoration:'none',color:'inherit' }}><div><strong>Student records</strong><small>Search, add, edit or import student data</small></div><ChevronRight size={16} /></Link><Link href="/admin/receipts" className="list-row" style={{ textDecoration:'none',color:'inherit' }}><div><strong>Receipt ledger</strong><small>Review payment simulation records</small></div><ChevronRight size={16} /></Link><div className="notice" style={{ marginTop:18 }}><ShieldCheck size={14} style={{verticalAlign:'middle',marginRight:5}} />{summary.demoPaymentsCount} demo payment records · simulations only</div></section></div>
  </main>;
}

function AdminStudents() {
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<'add' | Student | null>(null);
  const [importMessage, setImportMessage] = useState('');
  const [importError, setImportError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Student | null>(null);
  const params = useMemo(() => search.trim() ? { search: search.trim() } : undefined, [search]);
  const queryKey = getGetAdminStudentsQueryKey(params);
  const query = useGetAdminStudents(params, { query: { queryKey } });
  const create = useCreateAdminStudent();
  const update = useUpdateAdminStudent();
  const remove = useDeleteAdminStudent();
  const importer = useImportAdminStudents();
  const qc = useQueryClient();
  const refresh = () => { qc.invalidateQueries({ queryKey: getGetAdminStudentsQueryKey() }); qc.invalidateQueries({ queryKey: getGetAdminDashboardQueryKey() }); };
  const onImport = async (event: FormEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]; if (!file) return;
    setImportMessage(''); setImportError('');
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const students = Array.isArray(parsed) ? parsed : (parsed as { students?: unknown[] })?.students;
      if (!Array.isArray(students) || !students.length) throw new Error('Choose a JSON array of student records, or an object with a students array.');
      const normalized = students.map(normalizeImportedStudent);
      importer.mutate({ data: { students: normalized } }, { onSuccess: result => { setImportMessage(result.message); refresh(); }, onError: () => setImportError('Import was not completed. Check the JSON structure and required fields.') });
    } catch (error) { setImportError(error instanceof Error ? error.message : 'The selected file is not valid JSON.'); }
    event.currentTarget.value = '';
  };
  const save = (data: StudentInput | StudentUpdate, id?: string) => {
    if (id) update.mutate({ studentId: id, data: data as StudentUpdate }, { onSuccess: () => { setModal(null); refresh(); }, onError: () => setImportError('Student details could not be saved. Please review the record and try again.') });
    else create.mutate({ data: data as StudentInput }, { onSuccess: () => { setModal(null); refresh(); }, onError: () => setImportError('Student could not be added. Check the required fields.') });
  };
  const confirmDelete = () => { if (!deleteTarget) return; remove.mutate({ studentId: deleteTarget.studentId }, { onSuccess: () => { setDeleteTarget(null); refresh(); }, onError: () => setImportError('Student record could not be deleted.') }); };
  return <main className="content"><PageTitle eyebrow="Records management" title="Students" detail="Maintain student and fee details with care." action={<button className="primary-btn" onClick={() => { setImportError(''); setModal('add'); }}><Plus size={16} /> Add student</button>} />
    <section className="panel"><div className="toolbar"><label className="searchbox"><Search size={16} color="#75808b" /><input data-testid="input-search-students" type="search" placeholder="Search name, ID or course" value={search} onChange={e => setSearch(e.target.value)} /></label><label className={`secondary-btn ${importer.isPending ? 'disabled' : ''}`} style={{ cursor:'pointer' }}><ArrowDownToLine size={15} /> {importer.isPending ? 'Importing…' : 'Import JSON'}<input type="file" accept=".json,application/json" onChange={onImport} hidden disabled={importer.isPending} /></label></div>
      {(importMessage || importError) && <div className={importError ? 'error-msg' : 'notice'} role="status">{importError || importMessage}<button className="icon-btn" style={{ float:'right', width:24,height:24 }} aria-label="Dismiss message" onClick={() => { setImportError(''); setImportMessage(''); }}><X size={14}/></button></div>}
      {query.isLoading ? <Loading label="Loading student records" /> : query.isError ? <QueryError retry={() => query.refetch()} text="Student records could not be loaded." /> : query.data?.length ? <div className="table-wrap"><table><thead><tr><th>Student</th><th>Student ID</th><th>Programme</th><th>Semester</th><th>Outstanding</th><th>Actions</th></tr></thead><tbody>{query.data.map(student => <tr key={student.studentId} data-testid={`row-student-${student.studentId}`}><td><div style={{display:'flex',alignItems:'center',gap:9}}>{student.profilePhoto ? <img className="avatar" src={student.profilePhoto} alt="" /> : <div className="avatar">{initials(student.fullName)}</div>}<div><strong>{student.fullName}</strong><div className="subtle" style={{fontSize:10}}>{student.email || student.username}</div></div></div></td><td className="mono">{student.studentId}</td><td>{student.course}<div className="subtle" style={{fontSize:10}}>Admitted {student.admissionYear}</div></td><td>{student.currentSemester}</td><td><strong>{money(student.fees.outstandingBalance)}</strong></td><td><button className="secondary-btn" onClick={() => { setImportError(''); setModal(student); }}>Edit</button><button className="danger-btn" style={{marginLeft:6}} onClick={() => setDeleteTarget(student)}>Delete</button></td></tr>)}</tbody></table></div> : <Empty title={search ? 'No matching students' : 'No student records yet'} detail={search ? 'Try another name, student ID or course.' : 'Add a student record or import a JSON list to begin.'} />}
    </section>
    {modal && <StudentEditor student={modal === 'add' ? undefined : modal} onClose={() => setModal(null)} onSave={save} pending={create.isPending || update.isPending} error={importError} />}
    {deleteTarget && <Modal title="Delete student record" small close={() => setDeleteTarget(null)}><p className="subtle">Remove <strong>{deleteTarget.fullName}</strong> ({deleteTarget.studentId}) from student records? This action cannot be undone.</p><div className="actions"><button className="secondary-btn" onClick={() => setDeleteTarget(null)}>Keep record</button><button className="danger-btn" disabled={remove.isPending} onClick={confirmDelete}>{remove.isPending ? 'Deleting…' : 'Delete record'}</button></div></Modal>}
  </main>;
}

function StudentEditor({ student, onClose, onSave, pending, error }: { student?: Student; onClose: () => void; onSave: (data: StudentInput | StudentUpdate, id?: string) => void; pending: boolean; error: string }) {
  const existing = useGetAdminStudent(student?.studentId || '', { query: { enabled: !!student, queryKey: getGetAdminStudentQueryKey(student?.studentId || '') } });
  const record = existing.data || student;
  const [form, setForm] = useState(() => ({ studentId: student?.studentId || '', username: student?.username || '', password: '', fullName: student?.fullName || '', dateOfBirth: student?.dateOfBirth || '', gender: student?.gender || '', email: student?.email || '', phone: student?.phone || '', course: student?.course || '', admissionYear: String(student?.admissionYear || new Date().getFullYear()), courseDurationYears: String(student?.courseDurationYears || 3), currentSemester: String(student?.currentSemester || 1), fatherName: student?.fatherName || '', motherName: student?.motherName || '', parentContact: student?.parentContact || '', address: student?.address || '', profilePhoto: student?.profilePhoto || '', subjects: (student?.subjects || []).join(', '), semesterFees: JSON.stringify(student?.semesterFees || [], null, 2), fees: JSON.stringify(student?.fees || { totalCourseFee: 0, totalPaid: 0, outstandingBalance: 0, currentSemester: 1, currentSemesterFee: 0, currentSemesterPaid: 0, currentSemesterDue: 0 }, null, 2), paymentHistory: JSON.stringify(student?.paymentHistory || [], null, 2) }));
  const [formError, setFormError] = useState('');
  const set = (key: string, value: string) => setForm(prev => ({ ...prev, [key]: value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    let semesterFees: Student['semesterFees'] | undefined;
    let fees: Student['fees'] | undefined;
    let paymentHistory: Student['paymentHistory'] | undefined;
    try {
      semesterFees = JSON.parse(form.semesterFees);
      fees = JSON.parse(form.fees);
      paymentHistory = JSON.parse(form.paymentHistory);
      if (!Array.isArray(semesterFees) || !fees || typeof fees !== 'object' || !Array.isArray(paymentHistory)) throw new Error('Fee schedule, fee summary and payment history must use their expected JSON structures.');
    } catch (parseError) { setFormError(parseError instanceof Error ? parseError.message : 'Check the JSON fields and try again.'); return; }
    const base = { username: form.username, fullName: form.fullName, dateOfBirth: form.dateOfBirth || null, gender: form.gender || null, email: form.email || null, phone: form.phone || null, course: form.course, admissionYear: Number(form.admissionYear), courseDurationYears: Number(form.courseDurationYears), currentSemester: Number(form.currentSemester), fatherName: form.fatherName || null, motherName: form.motherName || null, parentContact: form.parentContact || null, address: form.address || null, profilePhoto: form.profilePhoto || null };
    const details = { ...base, subjects: form.subjects.split(',').map(subject => subject.trim()).filter(Boolean), semesterFees, fees, paymentHistory };
    if (student) onSave({ ...details, ...(form.password ? { password: form.password } : {}) }, student.studentId);
    else onSave({ ...details, studentId: form.studentId, password: form.password }, undefined);
  };
  const textField = (key: keyof typeof form, label: string, required = false, type = 'text', full = false) => <div className={`field ${full ? 'full' : ''}`}><label htmlFor={`student-${key}`}>{label}</label><input id={`student-${key}`} required={required} type={type} value={form[key]} onChange={e => set(key, e.target.value)} /></div>;
  return <Modal title={student ? 'Edit student' : 'Add student'} close={onClose}><form onSubmit={submit}><div className="form-grid">
    {textField('studentId','Student ID',!student)}{textField('username','Username',true)}{textField('password',student ? 'New password (optional)' : 'Initial password',!student,'password')}{textField('fullName','Full name',true)}
    {textField('dateOfBirth','Date of birth',false,'date')}{textField('gender','Gender')}{textField('email','Email',false,'email')}{textField('phone','Student phone')}{textField('course','Course',true)}{textField('admissionYear','Admission year',true,'number')}{textField('courseDurationYears','Course duration (years)',true,'number')}{textField('currentSemester','Current semester',true,'number')}{textField('fatherName','Father name')}{textField('motherName','Mother name')}{textField('parentContact','Parent contact')}{textField('profilePhoto','Profile photo URL')}{textField('address','Address',false,'text',true)}
    <div className="field full"><label htmlFor="student-subjects">Subjects <span className="subtle">(comma separated)</span></label><input id="student-subjects" value={form.subjects} onChange={e => set('subjects', e.target.value)} /></div>
    <div className="field full"><label htmlFor="student-fees">Fee summary JSON</label><textarea id="student-fees" rows={5} value={form.fees} onChange={e => set('fees', e.target.value)} /></div>
    <div className="field full"><label htmlFor="student-semester-fees">Semester fee schedule JSON</label><textarea id="student-semester-fees" rows={5} value={form.semesterFees} onChange={e => set('semesterFees', e.target.value)} /></div>
    <div className="field full"><label htmlFor="student-payment-history">Payment history JSON</label><textarea id="student-payment-history" rows={5} value={form.paymentHistory} onChange={e => set('paymentHistory', e.target.value)} /></div>
  </div>{record && student && <div className="notice" style={{ marginTop:8 }}>Current fee balance: {money(record.fees.outstandingBalance)} · You can maintain the fee summary and semester schedule in the fields above.</div>}
  {existing.isLoading && student && <p className="subtle">Loading latest student details…</p>}{existing.isError && student && <div className="error-msg">Could not refresh this student record. The displayed values may be outdated.</div>}
  {(error || formError) && <div className="error-msg">{formError || error}</div>}<div className="actions"><button type="button" className="secondary-btn" onClick={onClose}>Cancel</button><button type="submit" className="primary-btn" disabled={pending || (student && existing.isLoading)}>{pending ? 'Saving…' : student ? 'Save changes' : 'Add student'}</button></div></form></Modal>;
}

function AdminReceipts() {
  const query = useGetAdminReceipts({ query: { queryKey: getGetAdminReceiptsQueryKey() } });
  const [selected, setSelected] = useState<Receipt | null>(null);
  const [search, setSearch] = useState('');
  const items = (query.data || []).filter(r => `${r.receiptId} ${r.transactionId} ${r.studentName} ${r.studentId} ${r.course}`.toLowerCase().includes(search.toLowerCase()));
  return <main className="content"><PageTitle eyebrow="Office records" title="Receipt ledger" detail="Complete ledger of simulated payment receipts across student accounts." />
    <div className="receipt-warning"><ShieldCheck size={15} style={{verticalAlign:'middle',marginRight:6}} /> DEMO RECORDS ONLY — every listed payment was simulated. These are not real charges or official college receipts.</div>
    {query.isLoading ? <Loading label="Loading receipt ledger" /> : query.isError ? <QueryError retry={() => query.refetch()} text="The receipt ledger could not be loaded." /> : <section className="panel"><div className="toolbar"><label className="searchbox"><Search size={16} color="#75808b" /><input type="search" placeholder="Search student, ID or receipt" value={search} onChange={e => setSearch(e.target.value)} /></label><span className="pill amber">{items.length} demo records</span></div>{items.length ? <ReceiptTable receipts={items} onView={setSelected} /> : <Empty title={search ? 'No matching receipts' : 'No receipt records'} detail={search ? 'Try a different student name, ID or receipt number.' : 'Simulated payments will appear here once recorded.'} />}</section>}
    {selected && <Modal title="Receipt details" close={() => setSelected(null)}><ReceiptView receipt={selected} onClose={() => setSelected(null)} /></Modal>}
  </main>;
}

function ProtectedApp() {
  const sessionQuery = useGetSession({ query: { queryKey: getGetSessionQueryKey(), retry: false } });
  const [, navigate] = useLocation();
  const path = window.location.pathname;
  const session = sessionQuery.data;
  const studentProfile = useGetMyStudentRecord({ query: { enabled: session?.role === 'student', queryKey: getGetMyStudentRecordQueryKey(), retry: false } });
  const wantAdmin = path.startsWith('/admin');
  if (sessionQuery.isLoading) return <div className="content"><Loading label="Checking your portal session" /></div>;
  if (sessionQuery.isError || !session) return <LoginRedirect navigate={navigate} />;
  if ((wantAdmin && session.role !== 'admin') || (!wantAdmin && session.role !== 'student')) return <LoginRedirect navigate={navigate} target={session.role === 'admin' ? '/admin' : '/dashboard'} />;
  return <Shell session={session} profilePhoto={studentProfile.data?.profilePhoto}>{path === '/dashboard' ? <StudentDashboard /> : path === '/receipts' ? <StudentReceipts /> : path === '/admin' ? <AdminOverview /> : path === '/admin/students' ? <AdminStudents /> : <AdminReceipts />}</Shell>;
}

function LoginRedirect({ navigate, target = '/' }: { navigate: (path: string) => void; target?: string }) {
  useEffect(() => { navigate(target); }, [navigate, target]);
  return <div className="content"><Loading label="Taking you to the right portal" /></div>;
}

function NotFound() { return <div className="login-panel" style={{ minHeight:'100dvh' }}><Brand /><div className="login-form-wrap"><div className="eyebrow">Page not found</div><h2>This page is not here.</h2><p className="subtle">The address may have changed. Return to the portal sign-in to continue.</p><Link className="primary-btn" href="/">Back to sign in</Link></div></div>; }

function Router() {
  return <Switch><Route path="/" component={Login} /><Route path="/dashboard" component={ProtectedApp} /><Route path="/receipts" component={ProtectedApp} /><Route path="/admin" component={ProtectedApp} /><Route path="/admin/students" component={ProtectedApp} /><Route path="/admin/receipts" component={ProtectedApp} /><Route component={NotFound} /></Switch>;
}

function App() {
  return <QueryClientProvider client={queryClient}><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><Router /></WouterRouter></QueryClientProvider>;
}

export default App;
