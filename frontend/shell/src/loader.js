export const CONTRACT_VERSION = 1;

/** Keeps only well-formed, same-origin entries: the manifest decides what code runs. */
export function modulesFor(manifest, role) {
  return (manifest?.modules ?? []).filter((m) =>
    /^[a-z-]+$/.test(m.id ?? '') &&
    /^\/mfe\/[a-z-]+\/[\w.-]+\.js$/.test(m.entry ?? '') &&
    /^portal-[a-z-]+$/.test(m.element ?? '') &&
    typeof m.title === 'string' &&
    Array.isArray(m.roles) && m.roles.includes(role));
}

/** Loads one micro-frontend. Every failure is a rejected promise, so it stays contained to that module. */
export function createLoader({ importer, registry, timeoutMs = 8000 }) {
  const failures = new Map();
  return async function load(entry) {
    const attempt = failures.get(entry.entry) ?? 0;
    let timer;
    try {
      // Browsers cache a failed import by URL, so a retry needs a new one.
      const module = await Promise.race([
        importer(attempt ? `${entry.entry}?retry=${attempt}` : entry.entry),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), timeoutMs); }),
      ]);
      if (module.meta?.contractVersion !== CONTRACT_VERSION) throw new Error('incompatible contract version');
      if (!registry.get(entry.element)) throw new Error(`did not register <${entry.element}>`);
      return module.meta;
    } catch (error) {
      failures.set(entry.entry, attempt + 1);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}
