import { HttpError, verifierFromJwks } from '@portal/platform';
import { createReports } from './app.ts';
import { definitions } from './definitions.ts';

const base = {
  academic: process.env.ACADEMIC_URL ?? 'http://localhost:3002',
  payments: process.env.PAYMENTS_URL ?? 'http://localhost:3003',
};
const { app } = createReports({
  dbPath: process.env.DB_PATH ?? ':memory:',
  verify: verifierFromJwks(`${process.env.IDENTITY_URL ?? 'http://localhost:3001'}/.well-known/jwks.json`),
  definitions,
  sources: {
    async get(source, path, token) {
      const res = await fetch(base[source] + path, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })
        .catch(() => null);
      if (!res?.ok) {
        if (res && res.status < 500) throw new HttpError(res.status, `The ${source} service refused the request`);
        throw new HttpError(502, `The ${source} service is unavailable`);
      }
      return res.json();
    },
  },
});
const port = Number(process.env.PORT ?? 3005);
app.listen(port, () => console.log(`reports listening on ${port}`));
