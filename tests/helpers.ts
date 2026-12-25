import type { AddressInfo } from 'node:net';
import { SignJWT, generateKeyPair } from 'jose';
import type { Express } from 'express';
import { AUDIENCE, ISSUER, verifierFromKey } from '../shared/platform/src/index.ts';

export const keys = await generateKeyPair('EdDSA');
export const verify = verifierFromKey(keys.publicKey);
export const users = {
  hana: { id: 'stu-001', name: 'Hana Tesfaye', email: 'hana@student.example.edu', role: 'student' },
  dawit: { id: 'stu-002', name: 'Dawit Alemu', email: 'dawit@student.example.edu', role: 'student' },
  registrar: { id: 'reg-001', name: 'Selam Bekele', email: 'registrar@example.edu', role: 'registrar' },
} as const;

export const tokenFor = ({ id, ...claims }: { id: string; name: string; email: string; role: string }) =>
  new SignJWT(claims).setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(ISSUER).setAudience(AUDIENCE)
    .setExpirationTime('5m').sign(keys.privateKey);

export async function serve(app: Express) {
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    close: () => { server.closeAllConnections(); server.close(); },
    async call(path: string, { as, method = 'GET', body, headers = {} }: { as?: keyof typeof users; method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
      const res = await fetch(base + path, {
        method, redirect: 'manual',
        headers: {
          ...(as ? { authorization: `Bearer ${await tokenFor(users[as])}` } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, body: json, text, headers: res.headers };
    },
  };
}
