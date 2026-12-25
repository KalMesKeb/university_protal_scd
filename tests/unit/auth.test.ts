import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentity } from '../../services/identity/src/app.ts';
import { keys, serve } from '../helpers.ts';

let api: Awaited<ReturnType<typeof serve>>;
before(async () => { api = await serve(createIdentity({ dbPath: ':memory:', keys, serviceToken: 't', demoPassword: 'demo-pass-123' }).app); });
after(() => api.close());
const login = (password: string, username = 'hana', headers = {}) => api.call('/session', { method: 'POST', body: { username, password }, headers });

test('the session cookie is HttpOnly and SameSite=Strict, and no token is in the body', async () => {
  const res = await login('demo-pass-123');
  assert.match(res.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/);
  assert.equal(res.body.token, undefined);
});
test('cross-origin sign-in is refused', async () => {
  assert.equal((await login('demo-pass-123', 'hana', { origin: 'https://evil.example' })).status, 403);
});
test('repeated failures are throttled', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('wrong', 'dawit')).status, 401);
  assert.equal((await login('demo-pass-123', 'dawit')).status, 429);
});
test('contact lookup needs the service token', async () => {
  assert.equal((await api.call('/internal/users/stu-001')).status, 403);
});
