// Runs the whole portal in one process (in-memory bus and databases) for development and browser tests.
// Production-like composition is docker-compose.yml; this file mirrors deploy/gateway.conf.
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { generateKeyPair } from 'jose';
import { MemoryBus, verifierFromKey } from '../shared/platform/src/index.ts';
import { createIdentity } from '../services/identity/src/app.ts';
import { createAcademic } from '../services/academic/src/app.ts';
import { createPayments } from '../services/payments/src/app.ts';
import { mockProvider } from '../services/payments/src/providers/mock.ts';
import { createNotifications } from '../services/notifications/src/app.ts';
import { portalTemplates } from '../services/notifications/src/templates.ts';
import { createReports } from '../services/reports/src/app.ts';
import { definitions } from '../services/reports/src/definitions.ts';
import { CSP } from './csp.ts';

export async function startPortal({ port = 8080, quiet = false } = {}) {
	const root = fileURLToPath(new URL('..', import.meta.url));
	const bus = new MemoryBus();
	const keys = await generateKeyPair('EdDSA');
	const verify = verifierFromKey(keys.publicKey);
	const servers: import('node:http').Server[] = [];
	const listen = (app: express.Express, p = 0) => new Promise<string>((resolve, reject) => {
		const server = app.listen(p, (err) => err ? reject(err) : resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
		server.on('error', reject);
		servers.push(server);
	});

	const gateway = express();
	gateway.use((_req, res, next) => { res.set({ 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' }); next(); });
	const url = await listen(gateway, port);
	const publicUrl = url.replace('127.0.0.1', 'localhost');

	const identity = createIdentity({ dbPath: ':memory:', keys, serviceToken: 'dev', demoPassword: 'demo-pass-123' });
	// Subscribers register first so that the seed events reach them.
	const payments = await createPayments({ dbPath: ':memory:', bus, verify, publicUrl, provider: (db) => mockProvider(db, publicUrl) });
	const mail: { to: string; subject: string; text: string }[] = [];
	const notifications = await createNotifications({
		dbPath: ':memory:', bus, verify, templates: portalTemplates,
		mailer: { async send(m) { mail.push(m); if (!quiet) console.log(`email to ${m.to}: ${m.subject}`); } },
		contacts: async (id) => identity.db.prepare('SELECT name, email FROM users WHERE id=?').get(id) as any,
	});
	const academic = createAcademic({ dbPath: ':memory:', bus, verify, term: '2026/27-S1' });
	await academic.outbox.flush();
	const addresses = {
		identity: await listen(identity.app), academic: await listen(academic.app), payments: await listen(payments.app),
		notifications: await listen(notifications.app),
		reports: '',
	};
	const reports = createReports({
		dbPath: ':memory:', verify, definitions,
		sources: {
			async get(source, path, token) {
				const res = await fetch(addresses[source] + path, { headers: { authorization: `Bearer ${token}` } });
				if (!res.ok) throw new Error(`${source} ${res.status}`);
				return res.json();
			}
		},
	});
	addresses.reports = await listen(reports.app);

	const proxy = (target: string): express.RequestHandler => (req, res) => {
		const out = request(target + req.url, { method: req.method, headers: req.headers }, (back) => {
			res.writeHead(back.statusCode ?? 502, back.headers);
			back.pipe(res);
		});
		out.on('error', () => res.status(502).end());
		req.pipe(out);
	};
	gateway.use('/api/identity/session', (req, res, next) => { req.url = `/session${req.url === '/' ? '' : req.url}`; proxy(addresses.identity)(req, res, next); });
	for (const name of ['academic', 'payments', 'notifications', 'reports'] as const) gateway.use(`/api/${name}`, proxy(addresses[name]));
	gateway.use('/ds/v1', express.static(`${root}frontend/design-system/dist`));
	for (const name of ['courses', 'grades', 'payments']) gateway.use(`/mfe/${name}`, express.static(`${root}frontend/${name}-mfe/dist`));
	gateway.use(express.static(`${root}frontend/shell/dist`));

	return {
		url: publicUrl, mail, bus,
		async stop() { for (const s of servers) { s.closeAllConnections(); s.close(); } },
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const portal = await startPortal({ port: Number(process.env.PORT ?? 8080) });
	console.log(`Portal on ${portal.url} — users: hana, dawit, registrar (password demo-pass-123)`);
}
