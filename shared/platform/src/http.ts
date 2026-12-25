import express from 'express';
import type { Express, ErrorRequestHandler } from 'express';
import { z } from 'zod';

/** An error that maps to an RFC 9457 problem response. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createApp(service: string): Express {
  const app = express();
  app.disable('x-powered-by');
  // The raw body is kept because webhook signatures are computed over exact bytes.
  app.use(express.json({ limit: '32kb', verify: (req, _res, buf) => { (req as any).rawBody = buf.toString('utf8'); } }));
  app.get('/health', (_req, res) => { res.json({ status: 'ok', service }); });
  return app;
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(400, `${issue.path.join('.') || 'body'}: ${issue.message}`);
  }
  return result.data;
}

/** Must be registered after all routes. */
export function finish(app: Express): Express {
  app.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const status: number = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).type('application/problem+json').send(JSON.stringify({
      title: status >= 500 ? 'Internal error' : err.message,
      status,
    }));
  };
  app.use(onError);
  return app;
}
