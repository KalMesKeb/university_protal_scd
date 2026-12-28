import { createApp, finish, openDb, requireUser, HttpError } from '@portal/platform';
import type { DomainEvent, EventBus, TokenVerifier } from '@portal/platform';
import type { Templates } from './templates.ts';

export interface Contact { name: string; email: string }
export interface NotificationDeps {
	dbPath: string; bus: EventBus; verify: TokenVerifier; templates: Templates;
	mailer: { send(mail: { to: string; subject: string; text: string }): Promise<void> };
	contacts: (userId: string) => Promise<Contact>;
}

export async function createNotifications(deps: NotificationDeps) {
	const db = openDb(deps.dbPath, `CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT UNIQUE NOT NULL, user_id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    created_at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, emailed INTEGER NOT NULL DEFAULT 0)`);

	async function onEvent(event: DomainEvent) {
		const render = deps.templates[event.type];
		if (!render) return;
		const { title, body } = render(event.data);
		// The unique event_id makes redelivery harmless.
		db.prepare('INSERT OR IGNORE INTO notifications (event_id, user_id, type, title, body, created_at) VALUES (?,?,?,?,?,?)')
			.run(event.id, event.data.studentId, event.type, title, body, event.occurredAt);
		const row = db.prepare('SELECT emailed FROM notifications WHERE event_id=?').get(event.id) as { emailed: number };
		if (row.emailed) return;
		const contact = await deps.contacts(event.data.studentId);
		await deps.mailer.send({ to: contact.email, subject: title, text: `Dear ${contact.name},\n\n${body}\n` });
		db.prepare('UPDATE notifications SET emailed=1 WHERE event_id=?').run(event.id);
	}
	await deps.bus.subscribe('notifications', onEvent);

	const app = createApp('notifications');
	const auth = requireUser(deps.verify);

	app.get('/notifications', auth, (_req, res) => {
		const rows = db.prepare('SELECT id, type, title, body, created_at AS createdAt, read FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50')
			.all(res.locals.user.id) as any[];
		res.json({ notifications: rows.map((r) => ({ ...r, read: !!r.read })) });
	});
	app.post('/notifications/:id/read', auth, (req, res) => {
		const changed = db.prepare('UPDATE notifications SET read=1 WHERE id=? AND user_id=?').run(Number(req.params.id) || 0, res.locals.user.id).changes;
		if (!changed) throw new HttpError(404, 'Unknown notification');
		res.status(204).end();
	});

	return { app: finish(app), db };
}
