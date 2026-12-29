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

test('renders payment and enrolment templates accurately', () => {
	const paid = portalTemplates['payment.succeeded']({
		currency: 'ETB',
		amountMinor: 150000,
		courseCode: 'SWEG5107',
		txRef: 'TX-9001',
	});
	assert.equal(paid.title, 'Payment received');
	assert.match(paid.body, /ETB 1500\.00/);
	assert.match(paid.body, /TX-9001/);

	const failed = portalTemplates['payment.failed']({
		currency: 'ETB',
		amountMinor: 150000,
		courseCode: 'SWEG5107',
	});
	assert.equal(failed.title, 'Payment not completed');

	const enrolled = portalTemplates['course.enrolled']({
		courseCode: 'SWEG5107',
		courseTitle: 'Software Component Design',
	});
	assert.equal(enrolled.title, 'Enrolment confirmed');
	assert.match(enrolled.body, /SWEG5107/);
});

test('ignores events without a registered template', async () => {
	const bus = new MemoryBus();
	const sent: string[] = [];
	const { db } = await createNotifications({
		dbPath: ':memory:', bus, verify, templates: portalTemplates,
		contacts: async () => ({ name: 'Kidus', email: 'k@example.edu' }),
		mailer: { async send(m) { sent.push(m.subject); } },
	});
	const event = newEvent('academic', 'unknown.event', { studentId: 'stu-005' });
	await bus.publish(event);
	assert.equal(sent.length, 0);
	assert.equal((db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as any).n, 0);
});