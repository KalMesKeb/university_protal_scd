// Consumer-side check of contracts/ui-contract.d.ts against the built bundles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const root = fileURLToPath(new URL('../..', import.meta.url));
execFileSync('node', ['tools/build.mjs'], { cwd: root });
const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'customElements', 'Node', 'Element', 'SVGElement', 'MathMLElement', 'MutationObserver', 'FormData', 'Event'])
	Object.defineProperty(globalThis, name, { value: name === 'window' ? dom.window : (dom.window as any)[name], configurable: true, writable: true });

const responses: Record<string, unknown> = {
	'/academic/courses': { term: 'T', courses: [{ code: 'X1', title: 'Testing', credits: 3, capacity: 5, enrolled: 1, mine: false }] },
	'/academic/grades?': { gpa: 4, grades: [{ studentId: 's', studentName: 'n', courseCode: 'X1', courseTitle: 'Testing', term: 'T', letter: 'A' }] },
	'/payments/invoices': { invoices: [{ id: '1', courseCode: 'X1', term: 'T', amountMinor: 100, currency: 'ETB', status: 'open' }] },
	'/payments/payments?': { payments: [] },
};
const cases = [['courses', 'portal-courses', 'Testing'], ['grades', 'portal-grades', 'GPA: 4.00'], ['payments', 'portal-payments', 'ETB 1.00']];

for (const [name, tag, expected] of cases) {
	test(`${name} micro-frontend honours the host contract`, async () => {
		const module = await import(pathToFileURL(`${root}frontend/${name}-mfe/dist/main.js`).href);
		assert.equal(module.meta.contractVersion, 1);
		assert.ok(customElements.get(tag), `registers <${tag}>`);
		const calls: string[] = [];
		const element = document.createElement(tag) as any;
		element.context = {
			contractVersion: 1, user: { id: 's', name: 'n', email: 'e', role: 'student' }, params: new URLSearchParams(),
			api: async (path: string) => { calls.push(path); return responses[path]; }, announce: () => { },
		};
		document.body.append(element);
		for (let i = 0; i < 100 && !element.textContent.includes(expected); i++) await new Promise((r) => setTimeout(r, 10));
		assert.match(element.textContent, new RegExp(expected));
		assert.ok(calls.length > 0, 'gets data only through context.api');
		element.remove();
	});
}
