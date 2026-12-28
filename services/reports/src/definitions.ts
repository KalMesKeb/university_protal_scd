import type { Role, User } from '@portal/platform';
import type { Report } from './render.ts';

/** Required interface: where report data comes from. The caller's token is passed on, so owners keep authority. */
export interface Sources {
  get(source: 'academic' | 'payments', path: string, token: string): Promise<any>;
}
export interface Definition {
  id: string; title: string; roles: Role[];
  filters: { name: string; label: string; type: 'text' | 'date' | 'select'; options?: string[] }[];
  build(input: { sources: Sources; token: string; user: User; query: Record<string, string> }): Promise<Report>;
}

const pick = (query: Record<string, string>, names: string[]) =>
  new URLSearchParams(Object.entries(query).filter(([k, v]) => names.includes(k) && v)).toString();
const scope = (user: User) => (user.role === 'student' ? user.name : 'All students');

export const definitions: Definition[] = [
  {
    id: 'grade-report', title: 'Grade report', roles: ['student', 'registrar'],
    filters: [{ name: 'term', label: 'Term', type: 'text' }, { name: 'courseCode', label: 'Course code', type: 'text' }],
    async build({ sources, token, user, query }) {
      const data = await sources.get('academic', `/grades?${pick(query, ['term', 'courseCode', 'studentId'])}`, token);
      return {
        title: 'Grade report', subtitle: `${scope(user)}. ${data.grades.length} course record(s).`,
        columns: [
          { key: 'studentName', label: 'Student', width: 110 }, { key: 'courseCode', label: 'Code', width: 65 },
          { key: 'courseTitle', label: 'Course', width: 175 }, { key: 'term', label: 'Term', width: 75 },
          { key: 'credits', label: 'Credits', width: 45 }, { key: 'grade', label: 'Grade', width: 45 },
        ],
        rows: data.grades.map((g: any) => ({ ...g, grade: g.letter ?? 'Pending' })),
        summary: data.gpa === null ? [] : [`GPA for the courses listed: ${data.gpa.toFixed(2)}`],
      };
    },
  },
  {
    id: 'payment-report', title: 'Payment report', roles: ['student', 'registrar'],
    filters: [
      { name: 'status', label: 'Status', type: 'select', options: ['succeeded', 'pending', 'failed'] },
      { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' },
    ],
    async build({ sources, token, user, query }) {
      const { payments } = await sources.get('payments', `/payments?${pick(query, ['status', 'from', 'to'])}`, token);
      const paid = payments.filter((p: any) => p.status === 'succeeded').reduce((s: number, p: any) => s + p.amountMinor, 0);
      return {
        title: 'Payment report', subtitle: `${scope(user)}. ${payments.length} payment(s).`,
        columns: [
          { key: 'date', label: 'Date', width: 70 }, { key: 'studentName', label: 'Student', width: 110 },
          { key: 'courseCode', label: 'Course', width: 70 }, { key: 'amount', label: 'Amount (ETB)', width: 80 },
          { key: 'status', label: 'Status', width: 65 }, { key: 'txRef', label: 'Reference', width: 120 },
        ],
        rows: payments.map((p: any) => ({ ...p, date: p.createdAt.slice(0, 10), amount: p.amountMinor / 100 })),
        summary: [`Total received: ETB ${(paid / 100).toFixed(2)}`],
      };
    },
  },
];
