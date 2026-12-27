import { useCallback, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PortalContext } from '../../../contracts/ui-contract';

export const meta = { contractVersion: 1, version: '1.0.0' };

interface Course { code: string; title: string; credits: number; capacity: number; enrolled: number; mine: boolean }

function Courses({ context }: { context: PortalContext }) {
  const [data, setData] = useState<{ term: string; courses: Course[] }>();
  const [busy, setBusy] = useState('');
  const student = context.user.role === 'student';
  const refresh = useCallback(async () => {
	try { setData(await context.api('/academic/courses')); }
	catch (e) { context.announce((e as Error).message, 'error'); }
  }, [context]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function change(course: Course) {
	setBusy(course.code);
	try {
	  if (course.mine) await context.api(`/academic/enrolments/${course.code}`, { method: 'DELETE' });
	  else await context.api('/academic/enrolments', { method: 'POST', body: { courseCode: course.code } });
	  context.announce(course.mine ? `Dropped ${course.code}.` : `Enrolled in ${course.code}. The fee is now under Payments.`);
	  await refresh();
	} catch (e) { context.announce((e as Error).message, 'error'); }
	finally { setBusy(''); }
  }

  if (!data) return <p>Loading courses…</p>;
  return (
	<>
	  <h1>Courses, {data.term}</h1>
	  <div className="ds-table-wrap">
		<table className="ds-table">
		  <thead><tr><th>Code</th><th>Course</th><th>Credits</th><th>Seats taken</th>{student && <th>Enrolment</th>}</tr></thead>
		  <tbody>
			{data.courses.map((c) => (
			  <tr key={c.code}>
				<td>{c.code}</td><td>{c.title}</td><td className="ds-num">{c.credits}</td>
				<td className="ds-num">{c.enrolled} of {c.capacity}</td>
				{student && (
				  <td>
					<button className={c.mine ? 'ds-button ds-button-quiet' : 'ds-button'} data-course={c.code}
					  disabled={busy !== '' || (!c.mine && c.enrolled >= c.capacity)} onClick={() => change(c)}>
					  {c.mine ? 'Drop' : c.enrolled >= c.capacity ? 'Full' : 'Enrol'}
					</button>
				  </td>
				)}
			  </tr>
			))}
		  </tbody>
		</table>
	  </div>
	</>
  );
}

class CoursesElement extends HTMLElement {
  context?: PortalContext;
  #root?: Root;
  connectedCallback() {
	if (!this.context) return;
	this.#root = createRoot(this);
	this.#root.render(<Courses context={this.context} />);
  }
  disconnectedCallback() { this.#root?.unmount(); }
}
if (!customElements.get('portal-courses')) customElements.define('portal-courses', CoursesElement);
