import { z } from 'zod';
import { HttpError, createApp, finish, openDb, parse, requireUser } from '@portal/platform';
import type { TokenVerifier, User } from '@portal/platform';
import { toPdf, toXlsx } from './render.ts';
import type { Definition, Sources } from './definitions.ts';

export interface ReportDeps { dbPath: string; verify: TokenVerifier; sources: Sources; definitions: Definition[] }

export function createReports(deps: ReportDeps) {
  const db = openDb(deps.dbPath, `CREATE TABLE IF NOT EXISTS usage (module TEXT NOT NULL, outcome TEXT NOT NULL,
    duration_ms INTEGER NOT NULL, at TEXT NOT NULL)`);
  const app = createApp('reports');
  const anyUser = requireUser(deps.verify);
  const registrar = requireUser(deps.verify, 'registrar');

  app.get('/reports', anyUser, (_req, res) => {
    const user: User = res.locals.user;
    res.json({ reports: deps.definitions.filter((d) => d.roles.includes(user.role)).map(({ id, title, filters }) => ({ id, title, filters })) });
  });

  app.get('/reports/:id', anyUser, async (req, res) => {
    const user: User = res.locals.user;
    const definition = deps.definitions.find((d) => d.id === req.params.id && d.roles.includes(user.role));
    if (!definition) throw new HttpError(404, 'Unknown report');
    const query = parse(z.record(z.string(), z.string().max(64)), req.query) as Record<string, string>;
    const format = parse(z.enum(['json', 'pdf', 'xlsx']), query.format ?? 'json');
    const report = await definition.build({ sources: deps.sources, token: res.locals.token, user, query });
    res.set('cache-control', 'no-store');
    if (format === 'json') return void res.json(report);
    res.attachment(`${definition.id}.${format}`);
    res.send(format === 'pdf' ? await toPdf(report) : await toXlsx(report));
  });

  // Portal usage: no user identifier is stored.
  app.post('/usage', anyUser, (req, res) => {
    const body = parse(z.object({ module: z.string().regex(/^[a-z-]{1,32}$/), outcome: z.enum(['loaded', 'failed']), durationMs: z.number().int().min(0).max(600_000) }), req.body);
    db.prepare('INSERT INTO usage VALUES (?,?,?,?)').run(body.module, body.outcome, body.durationMs, new Date().toISOString());
    res.status(204).end();
  });
  app.get('/usage/summary', registrar, (_req, res) => {
    res.json({ modules: db.prepare(`SELECT module, SUM(outcome='loaded') AS loads, SUM(outcome='failed') AS failures,
      CAST(ROUND(AVG(duration_ms)) AS INTEGER) AS averageMs FROM usage GROUP BY module ORDER BY module`).all() });
  });

  return { app: finish(app), db };
}
