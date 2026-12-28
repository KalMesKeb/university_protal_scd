import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { PaymentProvider } from './types.ts';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A stand-in gateway with its own hosted checkout page, so the whole flow runs offline. */
export function mockProvider(db: DatabaseSync, publicUrl: string): PaymentProvider {
	db.exec(`CREATE TABLE IF NOT EXISTS mock_tx (tx_ref TEXT PRIMARY KEY, amount INTEGER NOT NULL, currency TEXT NOT NULL,
    description TEXT NOT NULL, return_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending')`);
	const find = (txRef: string) => db.prepare('SELECT * FROM mock_tx WHERE tx_ref=?').get(txRef) as any;

	return {
		name: 'mock',
		async initialize(c) {
			db.prepare('INSERT INTO mock_tx (tx_ref, amount, currency, description, return_url) VALUES (?,?,?,?,?)')
				.run(c.txRef, c.amountMinor, c.currency, c.description, c.returnUrl);
			return { checkoutUrl: `${publicUrl}/api/payments/mock-checkout/${c.txRef}` };
		},
		async verify(txRef) {
			const tx = find(txRef);
			return tx ? { status: tx.status, amountMinor: tx.amount, currency: tx.currency } : { status: 'pending' };
		},
		parseWebhook: () => null, // The mock settles in-process and accepts no external webhooks.
		mount(app, settle) {
			app.get('/mock-checkout/:txRef', (req, res) => {
				const tx = find(String(req.params.txRef));
				if (!tx) return void res.status(404).send('Unknown transaction');
				res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Sandbox checkout</title>
<link rel="stylesheet" href="/ds/v1/styles.css">
<main class="ds-narrow"><h1>Sandbox checkout</h1><p>No real money moves here.</p>
<p><strong>${escape(tx.description)}</strong><br>${escape(tx.currency)} ${(tx.amount / 100).toFixed(2)}</p>
<form method="post" class="ds-row">
<button class="ds-button" name="outcome" value="succeeded">Approve payment</button>
<button class="ds-button ds-button-quiet" name="outcome" value="failed">Decline payment</button></form></main></html>`);
			});
			app.post('/mock-checkout/:txRef', express.urlencoded({ extended: false }), async (req, res) => {
				const txRef = String(req.params.txRef);
				const outcome = req.body?.outcome === 'succeeded' ? 'succeeded' : 'failed';
				db.prepare("UPDATE mock_tx SET status=? WHERE tx_ref=? AND status='pending'").run(outcome, txRef);
				const tx = find(txRef);
				if (!tx) return void res.status(404).send('Unknown transaction');
				await settle(txRef);
				res.redirect(303, tx.return_url);
			});
		},
	};
}
