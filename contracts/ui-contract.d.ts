/**
 * The run-time contract between the shell and a micro-frontend, version 1.
 *
 * A micro-frontend is an ES module that (1) registers one or more custom elements when imported,
 * and (2) exports `meta`. The shell sets `element.context` BEFORE attaching the element,
 * and the element releases everything it holds in `disconnectedCallback`.
 * A breaking change to this file means a new contractVersion.
 */
export interface ModuleMeta { contractVersion: 1; version: string }

export interface PortalContext {
  contractVersion: 1;
  user: { id: string; name: string; email: string; role: 'student' | 'registrar' };
  /** Parameters after `?` in the route, for example the reference on a payment return. */
  params: URLSearchParams;
  /** Calls the gateway under /api. The session cookie travels automatically; no token is exposed. */
  api<T = unknown>(path: `/${string}`, options?: { method?: string; body?: unknown; headers?: Record<string, string> }): Promise<T>;
  /** Shows a short status message in the shell. */
  announce(message: string, tone?: 'info' | 'error'): void;
}

/** One entry of the shell's manifest.json. */
export interface ManifestEntry {
  id: string; title: string; team: string;
  /** Same-origin path under /mfe/ */
  entry: `/mfe/${string}`;
  element: `portal-${string}`;
  roles: ('student' | 'registrar')[];
}
