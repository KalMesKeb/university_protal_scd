import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { SignJWT, exportJWK } from 'jose';
import type { CryptoKey } from 'jose';
import {
  AUDIENCE, HttpError, ISSUER, SESSION_COOKIE, createApp, finish, openDb, parse, requireUser, sameOrigin, verifierFromKey,
} from '@portal/platform';
import type { Role } from '@portal/platform';

export interface IdentityConfig {
  dbPath: string;
  keys: { privateKey: CryptoKey; publicKey: CryptoKey };
  serviceToken: string;
  demoPassword: string;
  secureCookie?: boolean;
}

const SESSION_SECONDS = 60 * 60;
const hash = (password: string, salt: string) => scryptSync(password, salt, 32).toString('hex');

export function createIdentity(config: IdentityConfig) {
  const db = openDb(config.dbPath, `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student','registrar')), salt TEXT NOT NULL, hash TEXT NOT NULL)`);

  const seed: [string, string, string, string, Role][] = [
    ['stu-001', 'hana', 'Hana Tesfaye', 'hana@student.example.edu', 'student'],
    ['stu-002', 'dawit', 'Dawit Alemu', 'dawit@student.example.edu', 'student'],
    ['reg-001', 'registrar', 'Selam Bekele', 'registrar@example.edu', 'registrar'],
  ];
  for (const [id, username, name, email, role] of seed) {
    const salt = randomBytes(16).toString('hex');
    db.prepare('INSERT OR IGNORE INTO users VALUES (?,?,?,?,?,?,?)')
      .run(id, username, name, email, role, salt, hash(config.demoPassword, salt));
  }

  const app = createApp('identity');
  const verify = verifierFromKey(config.keys.publicKey);
  const failures = new Map<string, { count: number; until: number }>();

  app.get('/.well-known/jwks.json', async (_req, res) => {
    res.json({ keys: [{ ...(await exportJWK(config.keys.publicKey)), alg: 'EdDSA', use: 'sig' }] });
  });

  app.post('/session', sameOrigin, async (req, res) => {
    const { username, password } = parse(z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) }), req.body);
    const record = failures.get(username);
    if (record && record.count >= 5 && record.until > Date.now()) throw new HttpError(429, 'Too many attempts. Try again in a minute.');
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as any;
    // Hash even for unknown users so that response time does not reveal which names exist.
    const candidate = Buffer.from(hash(password, user?.salt ?? 'absent'), 'hex');
    const ok = user && timingSafeEqual(candidate, Buffer.from(user.hash, 'hex'));
    if (!ok) {
      const count = record && record.until > Date.now() ? record.count + 1 : 1;
      failures.set(username, { count, until: Date.now() + 60_000 });
      throw new HttpError(401, 'Wrong username or password');
    }
    failures.delete(username);
    const token = await new SignJWT({ name: user.name, email: user.email, role: user.role })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(user.id).setIssuer(ISSUER).setAudience(AUDIENCE)
      .setIssuedAt().setExpirationTime(`${SESSION_SECONDS}s`).sign(config.keys.privateKey);
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: !!config.secureCookie, maxAge: SESSION_SECONDS * 1000, path: '/' });
    res.status(201).json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  });

  app.get('/session', requireUser(verify), (_req, res) => { res.json({ user: res.locals.user }); });
  app.delete('/session', sameOrigin, (_req, res) => { res.clearCookie(SESSION_COOKIE, { path: '/' }); res.status(204).end(); });

  // Service-to-service only; the gateway never routes /internal.
  app.get('/internal/users/:id', (req, res) => {
    if (req.headers['x-service-token'] !== config.serviceToken) throw new HttpError(403, 'Service token required');
    const user = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(req.params.id);
    if (!user) throw new HttpError(404, 'Unknown user');
    res.json(user);
  });

  return { app: finish(app), db };
}
