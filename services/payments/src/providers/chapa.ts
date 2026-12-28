import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Checkout, PaymentProvider, Verification } from './types.ts';

export interface ChapaConfig { secretKey: string; webhookSecret: string; baseUrl?: string; fetch?: typeof fetch }

export function chapaProvider(config: ChapaConfig): PaymentProvider {
	// A guard, not a convenience: this project must never move real money.
	if (!config.secretKey.startsWith('CHASECK_TEST')) throw new Error('Only Chapa test-mode keys are accepted');
	if (!config.webhookSecret) throw new Error('CHAPA_WEBHOOK_SECRET is required');
	const base = config.baseUrl ?? 'https://api.chapa.co/v1';
	const http = config.fetch ?? fetch;

	async function call(path: string, init: RequestInit = {}): Promise<any> {
		const response = await http(base + path, {
			...init,
			headers: { authorization: `Bearer ${config.secretKey}`, 'content-type': 'application/json' },
			signal: AbortSignal.timeout(10_000),
		});
		const body: any = await response.json().catch(() => ({}));
		if (!response.ok) throw Object.assign(new Error(`Chapa ${response.status}`), { httpStatus: response.status, body });
		return body;
	}

	return {
		name: 'chapa',
		async initialize(c: Checkout) {
			const [first_name, ...rest] = c.customer.name.split(' ');
			const body = await call('/transaction/initialize', {
				method: 'POST',
				body: JSON.stringify({
					amount: (c.amountMinor / 100).toFixed(2), currency: c.currency, tx_ref: c.txRef,
					email: c.customer.email, first_name, last_name: rest.join(' ') || first_name,
					callback_url: c.callbackUrl, return_url: c.returnUrl,
				}),
			});
			if (!body.data?.checkout_url) throw new Error('Chapa returned no checkout URL');
			return { checkoutUrl: body.data.checkout_url };
		},
		async verify(txRef): Promise<Verification> {
			let body: any;
			try {
				body = await call(`/transaction/verify/${encodeURIComponent(txRef)}`);
			} catch (error: any) {
				// Before the payer finishes, Chapa may not know the transaction yet.
				if (error.httpStatus === 404 || error.httpStatus === 400) return { status: 'pending' };
				throw error;
			}
			const data = body.data ?? {};
			const status = data.status === 'success' ? 'succeeded' : data.status === 'failed' ? 'failed' : 'pending';
			return { status, amountMinor: Math.round(Number(data.amount) * 100), currency: data.currency };
		},
		parseWebhook(rawBody, headers) {
			const given = Buffer.from(String(headers['x-chapa-signature'] ?? ''), 'hex');
			const expected = createHmac('sha256', config.webhookSecret).update(rawBody).digest();
			if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
			try {
				const body = JSON.parse(rawBody);
				return body.tx_ref ?? body.trx_ref ?? null;
			} catch { return null; }
		},
	};
}
