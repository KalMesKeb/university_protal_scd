// Provider-side contract tests: real responses and real events are validated against the published documents.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { MemoryBus } from '../../shared/platform/src/index.ts';
import { createIdentity } from '../../services/identity/src/app.ts';
import { createAcademic } from '../../services/academic/src/app.ts';
import { createPayments } from '../../services/payments/src/app.ts';
import { mockProvider } from '../../services/payments/src/providers/mock.ts';
import { createNotifications } from '../../services/notifications/src/app.ts';
import { portalTemplates } from '../../services/notifications/src/templates.ts';
import { createReports } from '../../services/reports/src/app.ts';
import { definitions } from '../../services/reports/src/definitions.ts';
import { keys, serve, users, verify } from '../helpers.ts';

const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => void;
const load = (path: string) => parse(readFileSync(new URL(`../../contracts/${path}`, import.meta.url), 'utf8'));
const names = ['identity', 'academic', 'payments', 'notifications', 'reports'] as const;
const specs = Object.fromEntries(names.map((n) => [n, load(`openapi/${n}.yaml`)]));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
for (const name of names) ajv.addSchema(specs[name], name);

const apps: Record<string, any> = {};
const api: Record<string, Awaited<ReturnType<typeof serve>>> = {};
const bus = new MemoryBus();

before(async () => {
	apps.identity = createIdentity({ dbPath: ':memory:', keys, serviceToken: 't', demoPassword: 'demo-pass-123' });
	apps.payments = await createPayments({ dbPath: ':memory:', bus, verify, publicUrl: 'http://x', provider: (db) => mockProvider(db, 'http://x') });
	apps.notifications = await createNotifications({ dbPath: ':memory:', bus, verify, templates: portalTemplates, contacts: async () => users.hana, mailer: { async send() { } } });
	apps.academic = createAcademic({ dbPath: ':memory:', bus, verify, term: '2026/27-S1' });
	await apps.academic.outbox.flush();
	apps.reports = createReports({ dbPath: ':memory:', verify, definitions, sources: { get: async (s, path) => (await api[s].call(path, { as: 'hana' })).body } });
	for (const name of names) api[name] = await serve(apps[name].app);
});
after(() => Object.values(api).forEach((s) => s.close()));

async function check(service: typeof names[number], template: string, method: string, status: number, options: Parameters<(typeof api)[string]['call']>[1] = {}, path = template) {
	const res = await api[service].call(path, { ...options, method: method.toUpperCase() });
	assert.equal(res.status, status, `${method} ${path}: ${res.text}`);
	const response = specs[service].paths[template]?.[method]?.responses[status];
	assert.ok(response, `${service}: ${method} ${template} ${status} is documented`);
	const type = status >= 400 ? 'application/problem+json' : 'application/json';
	if (response.content?.[type]) {
		const pointer = ['paths', template, method, 'responses', String(status), 'content', type, 'schema']
			.map((p) => p.replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
		const validate = ajv.getSchema(`${service}#/${encodeURI(pointer)}`)!;
		assert.ok(validate(res.body), `${method} ${path}: ${ajv.errorsText(validate.errors)}`);
	}
	return res;
}

test('every route that is served is documented', () => {
	for (const name of names) {
		const served = apps[name].app.router.stack.filter((l: any) => l.route && l.route.path !== '/health')
			.flatMap((l: any) => Object.keys(l.route.methods).map((m) => `${m} ${l.route.path.replace(/:(\w+)/g, '{$1}')}`));
		const documented = Object.entries(specs[name].paths).flatMap(([p, ops]: [string, any]) => Object.keys(ops).map((m) => `${m} ${p}`));
		assert.deepEqual(served.sort(), documented.sort(), name);
	}
});

test('identity', async () => {
	await check('identity', '/session', 'post', 201, { body: { username: 'hana', password: 'demo-pass-123' } });
	await check('identity', '/session', 'get', 200, { as: 'hana' });
	await check('identity', '/session', 'get', 401);
});

test('the enrol, pay, notify and report chain matches its contracts', async () => {
	await check('academic', '/courses', 'get', 200, { as: 'hana' });
	await check('academic', '/enrolments', 'post', 201, { as: 'hana', body: { courseCode: 'SWEG5109' } });
	await check('academic', '/enrolments', 'post', 409, { as: 'hana', body: { courseCode: 'SWEG5109' } });
	await check('academic', '/enrolments', 'post', 403, { as: 'registrar', body: { courseCode: 'SWEG5109' } });
	await check('academic', '/enrolments/{code}', 'delete', 204, { as: 'hana' }, '/enrolments/SWEG5107');
	await check('academic', '/grades', 'get', 200, { as: 'hana' });
	await check('academic', '/grades', 'put', 200, { as: 'registrar', body: { studentId: 'stu-001', courseCode: 'SWEG5109', letter: 'A' } });
	await check('academic', '/grades/distribution', 'get', 200, { as: 'registrar' });

	const invoices = await check('payments', '/invoices', 'get', 200, { as: 'hana' });
	const open = invoices.body.invoices.find((i: any) => i.status === 'open');
	const headers = { 'idempotency-key': 'contract-key-1' };
	const started = await check('payments', '/payments', 'post', 201, { as: 'hana', body: { invoiceId: open.id }, headers });
	await check('payments', '/payments', 'post', 200, { as: 'hana', body: { invoiceId: open.id }, headers });
	const { txRef } = started.body;
	const done = await api.payments.call(`/mock-checkout/${txRef}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
	assert.equal(done.status, 303);
	await check('payments', '/payments/{txRef}', 'get', 200, { as: 'hana' }, `/payments/${txRef}`);
	await check('payments', '/payments', 'get', 200, { as: 'hana' });

	const inbox = await check('notifications', '/notifications', 'get', 200, { as: 'hana' });
	await check('notifications', '/notifications/{id}/read', 'post', 204, { as: 'hana' }, `/notifications/${inbox.body.notifications[0].id}/read`);

	await check('reports', '/reports', 'get', 200, { as: 'hana' });
	await check('reports', '/reports/{id}', 'get', 200, { as: 'hana' }, '/reports/grade-report');
	await check('reports', '/reports/{id}', 'get', 200, { as: 'hana' }, '/reports/payment-report');
	await check('reports', '/usage', 'post', 204, { as: 'hana', body: { module: 'courses', outcome: 'loaded', durationMs: 12 } });
	await check('reports', '/usage/summary', 'get', 200, { as: 'registrar' });
});

test('every published event matches asyncapi.yaml', () => {
	const messages = Object.values<any>(load('asyncapi.yaml').components.messages);
	const seen = new Set<string>();
	for (const event of bus.published) {
		const message = messages.find((m) => m.name === event.type);
		assert.ok(message, `${event.type} is documented`);
		assert.ok(ajv.validate(message.payload, JSON.parse(JSON.stringify(event))), `${event.type}: ${ajv.errorsText()}`);
		seen.add(event.type);
	}
	assert.deepEqual([...seen].sort(), ['course.dropped', 'course.enrolled', 'grade.published', 'payment.failed', 'payment.succeeded'].filter((t) => seen.has(t)));
	assert.ok(seen.size >= 4);
});
