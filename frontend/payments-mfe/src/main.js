export const meta = { contractVersion: 1, version: '1.0.0' };

const h = (tag, props = {}, ...children) => {
	const node = Object.assign(document.createElement(tag), props);
	node.append(...children.filter((c) => c != null && c !== false));
	return node;
};
const money = (minor, currency) => `${currency} ${(minor / 100).toFixed(2)}`;
const badge = { paid: 'ok', succeeded: 'ok', open: 'wait', pending: 'wait', failed: 'bad', cancelled: 'bad' };
const status = (s) => h('span', { className: `ds-badge ds-badge-${badge[s]}` }, s);
const table = (head, rows) => h('div', { className: 'ds-table-wrap' }, h('table', { className: 'ds-table' },
	h('thead', {}, h('tr', {}, ...head.map((t) => h('th', {}, t)))),
	h('tbody', {}, ...rows.map((cells) => h('tr', {}, ...cells.map((c) => h('td', {}, c)))))));

class PaymentsElement extends HTMLElement {
	#filters = { status: '', from: '', to: '' };
	#alive = false;

	connectedCallback() {
		if (!this.context) return;
		this.#alive = true;
		this.run(async () => {
			const txRef = this.context.params.get('tx');
			if (txRef) await this.confirm(txRef);
			await this.render();
		});
	}
	disconnectedCallback() { this.#alive = false; }

	run(work) { work().catch((e) => this.context.announce(e.message, 'error')); }

	/** The redirect back proves nothing; ask the payment service, which asks the provider. */
	async confirm(txRef) {
		for (let i = 0; i < 5 && this.#alive; i++) {
			const payment = await this.context.api(`/payments/payments/${encodeURIComponent(txRef)}`);
			if (payment.status !== 'pending') {
				const ok = payment.status === 'succeeded';
				this.context.announce(ok ? `Payment received for ${payment.courseCode}.` : `Payment for ${payment.courseCode} did not go through. You can try again.`, ok ? 'info' : 'error');
				return;
			}
			await new Promise((r) => setTimeout(r, 1500));
		}
		this.context.announce('The provider has not confirmed this payment yet. Reload later to check again.');
	}

	async pay(invoice, button) {
		button.disabled = true;
		try {
			const payment = await this.context.api('/payments/payments', {
				method: 'POST', body: { invoiceId: invoice.id }, headers: { 'idempotency-key': crypto.randomUUID() },
			});
			location.assign(payment.checkoutUrl);
		} catch (e) { button.disabled = false; this.context.announce(e.message, 'error'); }
	}

	async render() {
		const query = new URLSearchParams(Object.entries(this.#filters).filter(([, v]) => v)).toString();
		const [{ invoices }, { payments }] = await Promise.all([
			this.context.api('/payments/invoices'), this.context.api(`/payments/payments?${query}`),
		]);
		if (!this.#alive) return;
		const student = this.context.user.role === 'student';

		const fees = invoices.map((invoice) => {
			let action = null;
			if (student && invoice.status === 'open') {
				action = h('button', { className: 'ds-button' }, 'Pay fee');
				action.dataset.course = invoice.courseCode;
				action.onclick = () => this.pay(invoice, action);
			}
			return [invoice.courseCode, invoice.term, money(invoice.amountMinor, invoice.currency), status(invoice.status), action];
		});

		const input = (name, label, type) => {
			const control = type === 'select'
				? h('select', { className: 'ds-input', name }, ...['', 'succeeded', 'pending', 'failed'].map((v) => h('option', { value: v }, v || 'Any')))
				: h('input', { className: 'ds-input', name, type });
			control.value = this.#filters[name];
			return h('label', { className: 'ds-field' }, label, control);
		};
		const form = h('form', { className: 'ds-row' }, input('status', 'Status', 'select'), input('from', 'From', 'date'), input('to', 'To', 'date'),
			h('button', { className: 'ds-button ds-button-quiet' }, 'Apply filters'));
		form.onsubmit = (event) => {
			event.preventDefault();
			this.#filters = Object.fromEntries(new FormData(form));
			this.run(() => this.render());
		};
		const exporter = h('ds-export');
		exporter.setAttribute('query', query);
		exporter.setAttribute('report', 'payment-report');

		this.replaceChildren(
			h('h1', {}, 'Course fees'),
			fees.length ? table(['Course', 'Term', 'Amount', 'Status', ''], fees) : h('p', {}, 'No fees yet. They appear when you enrol in a course.'),
			h('h2', {}, 'Payment history'), form,
			payments.length
				? table(['Date', 'Course', 'Amount', 'Status'], payments.map((p) => [new Date(p.createdAt).toLocaleDateString(), p.courseCode, money(p.amountMinor, p.currency), status(p.status)]))
				: h('p', {}, 'No payments match.'),
			exporter);
	}
}
if (!customElements.get('portal-payments')) customElements.define('portal-payments', PaymentsElement);
