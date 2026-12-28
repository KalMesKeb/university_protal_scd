import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryBus, newEvent } from '../../shared/platform/src/index.ts';
import { createNotifications } from '../../services/notifications/src/app.ts';
import { portalTemplates } from '../../services/notifications/src/templates.ts';
import { verify } from '../helpers.ts';

test('redelivery retries a failed e-mail without duplicating the notification', async () => {
	const bus = new MemoryBus();
	const sent: string[] = [];
	let smtpUp = false;
	const { db } = await createNotifications({
		dbPath: ':memory:', bus, verify, templates: portalTemplates,
		contacts: async () => ({ name: 'Hana', email: 'h@example.edu' }),
		mailer: { async send(m) { if (!smtpUp) throw new Error('smtp down'); sent.push(m.subject); } },
	});
	const event = newEvent('academic', 'grade.published', { studentId: 'stu-001', courseCode: 'X1', term: 'T', letter: 'A' });
	await assert.rejects(bus.publish(event));
	smtpUp = true;
	await bus.publish(event);
	await bus.publish(event);
	assert.deepEqual(sent, ['Grade published']);
	assert.equal((db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as any).n, 1);
});

test('the grade itself is not put in the message', () => {
	assert.doesNotMatch(portalTemplates['grade.published']({ courseCode: 'X1', term: 'T', letter: 'F' }).body, /\bF\b/);
});
