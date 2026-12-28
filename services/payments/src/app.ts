import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { HttpError, createApp, createOutbox, finish, newEvent, openDb, parse, requireUser, transaction } from '@portal/platform';
import type { DomainEvent, EventBus, TokenVerifier, User } from '@portal/platform';
import type { PaymentProvider } from './providers/types.ts';

export interface PaymentDeps {
	dbPath: string; bus: EventBus; verify: TokenVerifier; publicUrl: string;
	provider: (db: DatabaseSync) => PaymentProvider;
	feePerCreditMinor?: number;
}

const PAYMENT_COLUMNS = `p.tx_ref AS txRef, p.invoice_id AS invoiceId, p.student_id AS studentId, p.student_name AS studentName,
  i.course AS courseCode, i.amount AS amountMinor, i.currency, p.status, p.checkout_url AS checkoutUrl, p.created_at AS createdAt`;

export async function createPayments(deps: PaymentDeps) {
	const fee = deps.feePerCreditMinor ?? 35_000; // ETB 350.00 per credit hour (illustrative).
	const db = openDb(deps.dbPath, `
    CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY, student_id TEXT NOT NULL, course TEXT NOT NULL, title TEXT NOT NULL,
      term TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'ETB',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')), UNIQUE (student_id, course, term));
    CREATE TABLE IF NOT EXISTS payments (tx_ref TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES invoices(id),
      student_id TEXT NOT NULL, student_name TEXT NOT NULL, idem_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
      checkout_url TEXT, created_at TEXT NOT NULL, UNIQUE (student_id, idem_key));
    CREATE UNIQUE INDEX IF NOT EXISTS one_pending_per_invoice ON payments(invoice_id) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS processed (event_id TEXT PRIMARY KEY);`);
	const outbox = createOutbox(db, deps.bus);
	const provider = deps.provider(db);
	const byRef = (txRef: string) => db.prepare(`SELECT ${PAYMENT_COLUMNS} FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.tx_ref=?`).get(txRef) as any;

	// Composition by events: enrolment creates a fee without academic knowing payments exists.
	async function onEvent(event: DomainEvent) {
		if (event.type !== 'course.enrolled' && event.type !== 'course.dropped') return;
		const d = event.data;
		transaction(db, () => {
			if (!db.prepare('INSERT OR IGNORE INTO processed VALUES (?)').run(event.id).changes) return;
			if (event.type === 'course.enrolled') {
				db.prepare(`INSERT INTO invoices (id, student_id, course, title, term, amount) VALUES (?,?,?,?,?,?)
          ON CONFLICT (student_id, course, term) DO UPDATE SET status='open' WHERE status='cancelled'`)
					.run(randomUUID(), d.studentId, d.courseCode, d.courseTitle, d.term, d.credits * fee);
			} else {
				db.prepare("UPDATE invoices SET status='cancelled' WHERE student_id=? AND course=? AND term=? AND status='open'")
					.run(d.studentId, d.courseCode, d.term);
			}
		});
	}
	await deps.bus.subscribe('payments', onEvent);

	/** Idempotent: safe to call from the webhook, the return page and reconciliation, in any order. */
	async function settle(txRef: string) {
		const payment = byRef(txRef);
		if (!payment || payment.status !== 'pending') return;
		const result = await provider.verify(txRef);
		if (result.status === 'pending') return;
		if (result.status === 'succeeded' && (result.amountMinor !== payment.amountMinor || result.currency !== payment.currency)) {
			console.error(`ALERT amount mismatch for ${txRef}; left pending for manual review`);
			return;
		}
		transaction(db, () => {
			if (!db.prepare("UPDATE payments SET status=? WHERE tx_ref=? AND status='pending'").run(result.status, txRef).changes) return;
			if (result.status === 'succeeded') db.prepare("UPDATE invoices SET status='paid' WHERE id=?").run(payment.invoiceId);
			outbox.add(newEvent('payments', `payment.${result.status}`, {
				txRef, studentId: payment.studentId, invoiceId: payment.invoiceId, courseCode: payment.courseCode,
				amountMinor: payment.amountMinor, currency: payment.currency,
			}));
		});
		await outbox.flush().catch(() => { });
	}

	const app = createApp('payments');
	const anyUser = requireUser(deps.verify);
	const student = requireUser(deps.verify, 'student');

	app.get('/invoices', anyUser, (_req, res) => {
		const user: User = res.locals.user;
		const own = user.role === 'student' ? user.id : null;
		res.json({
			invoices: db.prepare(`SELECT id, student_id AS studentId, course AS courseCode, title, term, amount AS amountMinor, currency, status
      FROM invoices WHERE (? IS NULL OR student_id=?) ORDER BY term, course`).all(own, own)
		});
	});

	app.post('/payments', student, async (req, res) => {
		const user: User = res.locals.user;
		const { invoiceId } = parse(z.object({ invoiceId: z.string().max(64) }), req.body);
		const key = String(req.headers['idempotency-key'] ?? '');
		if (!/^[\w-]{8,64}$/.test(key)) throw new HttpError(400, 'Idempotency-Key header is required (8–64 characters)');

		// Check and reserve in one synchronous transaction, before any await, so two requests cannot both charge.
		const reservation = transaction(db, () => {
			const repeat = db.prepare('SELECT tx_ref, invoice_id FROM payments WHERE student_id=? AND idem_key=?').get(user.id, key) as any;
			if (repeat) {
				if (repeat.invoice_id !== invoiceId) throw new HttpError(422, 'Idempotency-Key was already used for another invoice');
				return { txRef: repeat.tx_ref as string, fresh: false };
			}
			const invoice = db.prepare('SELECT * FROM invoices WHERE id=? AND student_id=?').get(invoiceId, user.id) as any;
			if (!invoice) throw new HttpError(404, 'Unknown invoice');
			if (invoice.status !== 'open') throw new HttpError(409, `This invoice is ${invoice.status}`);
			const pending = db.prepare("SELECT tx_ref FROM payments WHERE invoice_id=? AND status='pending'").get(invoiceId) as any;
			if (pending) return { txRef: pending.tx_ref as string, fresh: false };
			const txRef = `fee-${randomUUID()}`;
			db.prepare('INSERT INTO payments (tx_ref, invoice_id, student_id, student_name, idem_key, created_at) VALUES (?,?,?,?,?,?)')
				.run(txRef, invoiceId, user.id, user.name, key, new Date().toISOString());
			return { txRef, fresh: true };
		});

		if (reservation.fresh) {
			const payment = byRef(reservation.txRef);
			try {
				const { checkoutUrl } = await provider.initialize({
					txRef: payment.txRef, amountMinor: payment.amountMinor, currency: payment.currency,
					description: `Course fee ${payment.courseCode}`, customer: { name: user.name, email: user.email },
					returnUrl: `${deps.publicUrl}/#/payments?tx=${payment.txRef}`,
					callbackUrl: `${deps.publicUrl}/api/payments/webhooks/provider`,
				});
				db.prepare('UPDATE payments SET checkout_url=? WHERE tx_ref=?').run(checkoutUrl, payment.txRef);
			} catch (error) {
				console.error('provider initialize failed:', (error as Error).message);
				db.prepare("UPDATE payments SET status='failed' WHERE tx_ref=?").run(payment.txRef);
				throw new HttpError(502, 'The payment provider is unavailable. Try again shortly.');
			}
		}
		const payment = byRef(reservation.txRef);
		if (payment.status === 'pending' && !payment.checkoutUrl) throw new HttpError(409, 'This payment is still being started');
		res.status(reservation.fresh ? 201 : 200).json(payment);
	});

	app.get('/payments', anyUser, (req, res) => {
		const user: User = res.locals.user;
		const q = parse(z.object({ status: z.enum(['pending', 'succeeded', 'failed']).optional(), from: z.iso.date().optional(), to: z.iso.date().optional() }), req.query);
		const own = user.role === 'student' ? user.id : null;
		res.json({
			payments: db.prepare(`SELECT ${PAYMENT_COLUMNS} FROM payments p JOIN invoices i ON i.id=p.invoice_id
      WHERE (? IS NULL OR p.student_id=?) AND (? IS NULL OR p.status=?)
        AND (? IS NULL OR substr(p.created_at,1,10) >= ?) AND (? IS NULL OR substr(p.created_at,1,10) <= ?)
      ORDER BY p.created_at DESC`).all(own, own, q.status ?? null, q.status ?? null, q.from ?? null, q.from ?? null, q.to ?? null, q.to ?? null)
		});
	});

	// Reconciliation on read covers lost webhooks (and localhost, which a real gateway cannot call).
	app.get('/payments/:txRef', anyUser, async (req, res) => {
		const user: User = res.locals.user;
		const txRef = String(req.params.txRef);
		const visible = () => {
			const p = byRef(txRef);
			if (!p || (user.role === 'student' && p.studentId !== user.id)) throw new HttpError(404, 'Unknown payment');
			return p;
		};
		visible();
		await settle(txRef).catch((e) => console.error('reconcile failed:', e.message));
		res.json(visible());
	});

	app.post('/webhooks/provider', async (req, res) => {
		const txRef = provider.parseWebhook((req as any).rawBody ?? '', req.headers);
		if (!txRef) throw new HttpError(401, 'Invalid webhook signature');
		await settle(txRef);
		res.json({ received: true });
	});

	provider.mount?.(app, settle);
	return { app: finish(app), db, outbox, settle };
}
