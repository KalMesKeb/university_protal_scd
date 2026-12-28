import { RedisBus, verifierFromJwks } from '@portal/platform';
import { createAcademic } from './app.ts';

const { app, outbox } = createAcademic({
  dbPath: process.env.DB_PATH ?? ':memory:',
  bus: new RedisBus(process.env.REDIS_URL ?? 'redis://localhost:6379'),
  verify: verifierFromJwks(`${process.env.IDENTITY_URL ?? 'http://localhost:3001'}/.well-known/jwks.json`),
  term: process.env.TERM_CODE ?? '2026/27-S1',
});
outbox.start();
const port = Number(process.env.PORT ?? 3002);
app.listen(port, () => console.log(`academic listening on ${port}`));
