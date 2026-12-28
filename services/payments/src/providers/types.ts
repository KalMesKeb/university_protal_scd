import type { Express } from 'express';

export interface Checkout {
	txRef: string; amountMinor: number; currency: string; description: string;
	customer: { name: string; email: string }; returnUrl: string; callbackUrl: string;
}
export interface Verification { status: 'succeeded' | 'failed' | 'pending'; amountMinor?: number; currency?: string }

/** The adapter contract. The payment service knows nothing else about a gateway. */
export interface PaymentProvider {
	readonly name: string;
	initialize(checkout: Checkout): Promise<{ checkoutUrl: string }>;
	/** Server-to-server check; the only source of truth for settlement. */
	verify(txRef: string): Promise<Verification>;
	/** Returns the transaction reference if the webhook is authentic, otherwise null. */
	parseWebhook(rawBody: string, headers: Record<string, unknown>): string | null;
	/** Optional routes a provider needs to host (the mock checkout page). */
	mount?(app: Express, settle: (txRef: string) => Promise<void>): void;
}
