import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { startPortal } from '../../tools/dev.ts';

let portal: Awaited<ReturnType<typeof startPortal>>, browser: Browser;
before(async () => { portal = await startPortal({ port: 0, quiet: true }); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await portal?.stop(); });

async function signIn(username: string): Promise<Page> {
	const page = await browser.newPage();
	await page.goto(portal.url);
	await page.fill('[name=username]', username);
	await page.fill('[name=password]', 'demo-pass-123');
	await page.click('button[type=submit]');
	await page.waitForSelector('.rail');
	return page;
}

test('enrol, pay in the sandbox, be notified and export', async () => {
	const page = await signIn('hana');
	await page.click('[data-course=SWEG5109]');
	await page.click('#nav-payments');
	await page.click('portal-payments [data-course=SWEG5109]');
	await page.click('text=Approve payment');
	await page.waitForSelector('text=Payment received for SWEG5109');
	const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Download Excel')]);
	assert.equal(download.suggestedFilename(), 'payment-report.xlsx');
	await page.click('#nav-notifications');
	await page.waitForSelector('text=Payment received');
	await page.close();
});

test('one broken micro-frontend does not take the portal down, and can be retried', async () => {
	const page = await signIn('dawit');
	await page.route('**/mfe/grades/**', (route) => route.abort());
	await page.click('#nav-grades');
	await page.waitForSelector('text=Grades could not be loaded');
	await page.click('#nav-courses');
	await page.waitForSelector('portal-courses table');
	await page.unroute('**/mfe/grades/**');
	await page.click('#nav-grades');
	await page.waitForSelector('portal-grades table');
	await page.close();
});

test('the registrar publishes a grade and sees the distribution; students have no Insights', async () => {
	const registrar = await signIn('registrar');
	await registrar.click('#nav-grades');
	await registrar.selectOption('select[aria-label="Grade for Dawit Alemu, SWEG5107"]', 'B');
	await registrar.waitForSelector('text=Published B');
	await registrar.click('#nav-insights');
	await registrar.waitForSelector('portal-insights .ds-bar');
	const student = await signIn('dawit');
	assert.equal(await student.locator('#nav-insights').count(), 0);
});
