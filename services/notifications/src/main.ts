import nodemailer from 'nodemailer';
import { RedisBus, verifierFromJwks } from '@portal/platform';
import { createNotifications } from './app.ts';
import { portalTemplates } from './templates.ts';

const identity = process.env.IDENTITY_URL ?? 'http://localhost:3001';
const serviceToken = process.env.SERVICE_TOKEN ?? 'dev-service-token';
const smtp = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;

const { app } = await createNotifications({
	dbPath: process.env.DB_PATH ?? ':memory:',
	bus: new RedisBus(process.env.REDIS_URL ?? 'redis://localhost:6379'),
	verify: verifierFromJwks(`${identity}/.well-known/jwks.json`),
	templates: portalTemplates,
	mailer: {
		async send(mail) {
			if (smtp) await smtp.sendMail({ from: 'portal@example.edu', ...mail });
			else console.log(`[email not configured] to=${mail.to} subject=${mail.subject}`);
		},
	},
	async contacts(userId) {
		const res = await fetch(`${identity}/internal/users/${encodeURIComponent(userId)}`, {
			headers: { 'x-service-token': serviceToken }, signal: AbortSignal.timeout(5000),
		});
		if (!res.ok) throw new Error(`contact lookup failed: ${res.status}`);
		return res.json() as Promise<{ name: string; email: string }>;
	},
});
const port = Number(process.env.PORT ?? 3004);
app.listen(port, () => console.log(`notifications listening on ${port}`));
