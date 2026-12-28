// The composed system through the gateway, with cookie authentication exactly as a browser uses it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startPortal } from '../../tools/dev.ts';

let portal: Awaited<ReturnType<typeof startPortal>>;
before(async () => { portal = await startPortal({ port: 0, quiet: true }); });
after(() => portal.stop());

async function session(username: string) {
	const res = await fetch(`${portal.url}/api/identity/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: 'demo-pass-123' }) });
	const cookie = res.headers.get('set-cookie')!.split(';')[0];
	return (path: string, init: RequestInit = {}) => fetch(`${portal.url}/api${path}`, { ...init, headers: { cookie, 'content-type': 'application/json', ...init.headers } });
}

test('a published grade reaches the student as a notification, an e-mail and a PDF report', async () => {
	const registrar = await session('registrar');
	const hana = await session('hana');
	const res = await registrar('/academic/grades', { method: 'PUT', body: JSON.stringify({ studentId: 'stu-001', courseCode: 'SWEG5107', letter: 'A' }) });
	assert.equal(res.status, 200);
	const { notifications } = await (await hana('/notifications/notifications')).json() as any;
	assert.equal(notifications[0].title, 'Grade published');
	assert.ok(portal.mail.some((m) => m.to === 'hana@student.example.edu' && m.subject === 'Grade published'));
	const pdf = await hana('/reports/reports/grade-report?format=pdf');
	assert.equal(pdf.headers.get('content-type'), 'application/pdf');
});

test('the gateway does not expose internal routes', async () => {
	for (const path of ['/api/identity/internal/users/stu-001', '/api/identity/.well-known/jwks.json'])
		assert.equal((await fetch(portal.url + path)).status, 404);
});

test('a cross-site write with a valid cookie is refused', async () => {
	const hana = await session('hana');
	const res = await hana('/academic/enrolments', { method: 'POST', headers: { origin: 'https://evil.example' }, body: JSON.stringify({ courseCode: 'SWEG5105' }) });
	assert.equal(res.status, 403);
});
