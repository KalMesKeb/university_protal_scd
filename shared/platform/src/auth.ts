import type { Request, RequestHandler } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { JWTVerifyGetKey, CryptoKey } from 'jose';
import { HttpError } from './http.ts';

export type Role = 'student' | 'registrar';
export interface User { id: string; name: string; email: string; role: Role }
export type TokenVerifier = (token: string) => Promise<User>;

export const SESSION_COOKIE = 'portal_session';
export const ISSUER = 'portal-identity';
export const AUDIENCE = 'portal';

export function verifierFromKey(key: CryptoKey | JWTVerifyGetKey): TokenVerifier {
  return async (token) => {
    const { payload } = await jwtVerify(token, key as CryptoKey, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['EdDSA'] });
    return { id: payload.sub!, name: String(payload.name), email: String(payload.email), role: payload.role as Role };
  };
}

export const verifierFromJwks = (url: string): TokenVerifier => verifierFromKey(createRemoteJWKSet(new URL(url)));

export function tokenOf(req: Request): { token: string; viaCookie: boolean } | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return { token: header.slice(7), viaCookie: false };
  const match = (req.headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return match ? { token: match[1], viaCookie: true } : null;
}

/** Rejects cross-site writes. SameSite=Strict is the first defence; this is the second. */
export const sameOrigin: RequestHandler = (req, _res, next) => {
  const origin = req.headers.origin;
  if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* "null" or malformed origin */ }
    if (host !== req.headers.host) return next(new HttpError(403, 'Cross-origin request refused'));
  }
  next();
};

export function requireUser(verify: TokenVerifier, ...roles: Role[]): RequestHandler {
  return async (req, res, next) => {
    const found = tokenOf(req);
    if (!found) return next(new HttpError(401, 'Sign in required'));
    let user: User;
    try { user = await verify(found.token); } catch { return next(new HttpError(401, 'Session expired or invalid')); }
    if (roles.length && !roles.includes(user.role)) return next(new HttpError(403, 'Your role cannot do this'));
    res.locals.user = user;
    res.locals.token = found.token;
    if (found.viaCookie) return sameOrigin(req, res, next);
    next();
  };
}
