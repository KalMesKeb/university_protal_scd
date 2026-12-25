import { generateKeyPair } from 'jose';
import { createIdentity } from './app.ts';

// The key pair lives only in memory: restarting identity signs everyone out. See docs, "Limitations".
const keys = await generateKeyPair('EdDSA');
const { app } = createIdentity({
  dbPath: process.env.DB_PATH ?? ':memory:',
  keys,
  serviceToken: process.env.SERVICE_TOKEN ?? 'dev-service-token',
  demoPassword: process.env.DEMO_PASSWORD ?? 'demo-pass-123',
  secureCookie: process.env.SECURE_COOKIE === 'true',
});
const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`identity listening on ${port}`));
