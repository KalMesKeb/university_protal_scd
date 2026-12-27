import { z } from 'zod';
import { HttpError, createApp, createOutbox, finish, newEvent, openDb, parse, requireUser, transaction } from '@portal/platform';
import type { EventBus, TokenVerifier, User } from '@portal/platform';
import { LETTERS, gpa } from './grading.ts';
import type { Letter } from './grading.ts';

export interface AcademicDeps { dbPath: string; bus: EventBus; verify: TokenVerifier; term: string; seed?: boolean }

export function createAcademic({ dbPath, bus, verify, term, seed = true }: AcademicDeps) {
  const db = openDb(dbPath, `
    CREATE TABLE IF NOT EXISTS courses (code TEXT PRIMARY KEY, title TEXT NOT NULL, credits INTEGER NOT NULL, capacity INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS enrolments (
      student_id TEXT NOT NULL, student_name TEXT NOT NULL, course TEXT NOT NULL REFERENCES courses(code), term TEXT NOT NULL,
      grade TEXT, PRIMARY KEY (student_id, course, term));`);
  const outbox = createOutbox(db, bus);

  function enrol(student: { id: string; name: string }, code: string) {
    transaction(db, () => {
      const course = db.prepare('SELECT * FROM courses WHERE code = ?').get(code) as any;
      if (!course) throw new HttpError(404, 'Unknown course');
      if (db.prepare('SELECT 1 FROM enrolments WHERE student_id=? AND course=? AND term=?').get(student.id, code, term))
        throw new HttpError(409, 'You are already enrolled in this course');
      const { n } = db.prepare('SELECT COUNT(*) AS n FROM enrolments WHERE course=? AND term=?').get(code, term) as { n: number };
      if (n >= course.capacity) throw new HttpError(409, 'This course is full');
      db.prepare('INSERT INTO enrolments (student_id, student_name, course, term) VALUES (?,?,?,?)').run(student.id, student.name, code, term);
      outbox.add(newEvent('academic', 'course.enrolled', {
        studentId: student.id, courseCode: code, courseTitle: course.title, credits: course.credits, term,
      }));
    });
  }

  if (seed && !(db.prepare('SELECT COUNT(*) AS n FROM courses').get() as any).n) {
    const add = db.prepare('INSERT INTO courses VALUES (?,?,?,?)');
    add.run('SWEG5107', 'Software Component Design', 3, 40);
    add.run('SWEG5101', 'Distributed Systems', 4, 35);
    add.run('SWEG5103', 'Software Quality Assurance', 3, 40);
    add.run('SWEG5105', 'Human–Computer Interaction', 3, 30);
    add.run('SWEG5109', 'Research Methods', 2, 60);
    enrol({ id: 'stu-001', name: 'Hana Tesfaye' }, 'SWEG5107');
    enrol({ id: 'stu-001', name: 'Hana Tesfaye' }, 'SWEG5101');
    enrol({ id: 'stu-002', name: 'Dawit Alemu' }, 'SWEG5107');
    enrol({ id: 'stu-002', name: 'Dawit Alemu' }, 'SWEG5103');
    db.prepare("UPDATE enrolments SET grade='A' WHERE student_id='stu-001' AND course='SWEG5101'").run();
    db.prepare("UPDATE enrolments SET grade='B+' WHERE student_id='stu-002' AND course='SWEG5103'").run();
  }

  const app = createApp('academic');
  const anyUser = requireUser(verify);
  const student = requireUser(verify, 'student');
  const registrar = requireUser(verify, 'registrar');

  app.get('/courses', anyUser, (_req, res) => {
    const user: User = res.locals.user;
    const rows = db.prepare(`SELECT c.code, c.title, c.credits, c.capacity,
        (SELECT COUNT(*) FROM enrolments e WHERE e.course=c.code AND e.term=?) AS enrolled,
        EXISTS(SELECT 1 FROM enrolments e WHERE e.course=c.code AND e.term=? AND e.student_id=?) AS mine
      FROM courses c ORDER BY c.code`).all(term, term, user.id) as any[];
    res.json({ term, courses: rows.map((r) => ({ ...r, mine: !!r.mine })) });
  });

  app.post('/enrolments', student, async (req, res) => {
    const { courseCode } = parse(z.object({ courseCode: z.string().max(16) }), req.body);
    enrol(res.locals.user, courseCode);
    await outbox.flush().catch(() => {}); // Best effort; the relay retries.
    res.status(201).json({ courseCode, term });
  });

  app.delete('/enrolments/:code', student, async (req, res) => {
    const user: User = res.locals.user;
    const code = String(req.params.code);
    transaction(db, () => {
      const row = db.prepare('SELECT grade FROM enrolments WHERE student_id=? AND course=? AND term=?').get(user.id, code, term) as any;
      if (!row) throw new HttpError(404, 'You are not enrolled in this course');
      if (row.grade) throw new HttpError(409, 'A graded course cannot be dropped');
      db.prepare('DELETE FROM enrolments WHERE student_id=? AND course=? AND term=?').run(user.id, code, term);
      outbox.add(newEvent('academic', 'course.dropped', { studentId: user.id, courseCode: code, term }));
    });
    await outbox.flush().catch(() => {});
    res.status(204).end();
  });

  app.get('/grades', anyUser, (req, res) => {
    const user: User = res.locals.user;
    const query = parse(z.object({ term: z.string().max(16).optional(), studentId: z.string().max(32).optional(), courseCode: z.string().max(16).optional() }), req.query);
    // A student can only ever see their own rows, whatever they ask for.
    const studentId = user.role === 'student' ? user.id : query.studentId;
    const rows = db.prepare(`SELECT e.student_id AS studentId, e.student_name AS studentName, e.course AS courseCode,
        c.title AS courseTitle, c.credits, e.term, e.grade AS letter
      FROM enrolments e JOIN courses c ON c.code = e.course
      WHERE (? IS NULL OR e.student_id = ?) AND (? IS NULL OR e.term = ?) AND (? IS NULL OR e.course = ?)
      ORDER BY e.term, e.student_name, e.course`)
      .all(studentId ?? null, studentId ?? null, query.term ?? null, query.term ?? null, query.courseCode ?? null, query.courseCode ?? null) as any[];
    const graded = rows.filter((r) => r.letter) as { letter: Letter; credits: number }[];
    res.json({ grades: rows, gpa: studentId ? gpa(graded) : null });
  });

  app.put('/grades', registrar, async (req, res) => {
    const body = parse(z.object({ studentId: z.string().max(32), courseCode: z.string().max(16), letter: z.enum(LETTERS as [Letter, ...Letter[]]) }), req.body);
    transaction(db, () => {
      const row = db.prepare('SELECT grade FROM enrolments WHERE student_id=? AND course=? AND term=?').get(body.studentId, body.courseCode, term) as any;
      if (!row) throw new HttpError(404, 'That student is not enrolled in that course this term');
      if (row.grade === body.letter) return; // Publishing the same grade twice notifies once.
      db.prepare('UPDATE enrolments SET grade=? WHERE student_id=? AND course=? AND term=?').run(body.letter, body.studentId, body.courseCode, term);
      outbox.add(newEvent('academic', 'grade.published', { ...body, term }));
    });
    await outbox.flush().catch(() => {});
    res.json({ ...body, term });
  });

  app.get('/grades/distribution', registrar, (_req, res) => {
    const rows = db.prepare('SELECT grade AS letter, COUNT(*) AS count FROM enrolments WHERE grade IS NOT NULL GROUP BY grade').all() as any[];
    res.json({ distribution: LETTERS.map((letter) => ({ letter, count: rows.find((r) => r.letter === letter)?.count ?? 0 })) });
  });

  return { app: finish(app), db, outbox };
}
