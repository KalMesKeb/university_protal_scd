import { RedisBus, verifierFromJwks } from '@portal/platform';
import { createPayments } from './app.ts';
import { chapaProvider } from './providers/chapa.ts';
import { mockProvider } from './providers/mock.ts';

const publicUrl = process.env.PUBLIC_URL ?? 'http://localhost:8080';
const useChapa = process.env.PAYMENT_PROVIDER === 'chapa';

const { app, outbox } = await createPayments({
	dbPath: process.env.DB_PATH ?? ':memory:',
	bus: new RedisBus(process.env.REDIS_URL ?? 'redis://localhost:6379'),
	verify: verifierFromJwks(`${process.env.IDENTITY_URL ?? 'http://localhost:3001'}/.well-known/jwks.json`),
	publicUrl,
	provider: (db) => useChapa
		? chapaProvider({ secretKey: process.env.CHAPA_SECRET_KEY ?? '', webhookSecret: process.env.CHAPA_WEBHOOK_SECRET ?? '' })
		: mockProvider(db, publicUrl),
});
outbox.start();
const port = Number(process.env.PORT ?? 3003);
app.listen(port, () => console.log(`payments listening on ${port} (${useChapa ? 'chapa test mode' : 'mock'})`));
