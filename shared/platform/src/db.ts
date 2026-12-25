import { DatabaseSync } from 'node:sqlite';
import type { DomainEvent, EventBus } from './bus.ts';

export function openDb(path: string, schema: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(schema);
  return db;
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Transactional outbox: the event is stored in the same transaction as the state change,
 * then relayed. A crash can duplicate an event but never lose one.
 */
export function createOutbox(db: DatabaseSync, bus: EventBus) {
  db.exec('CREATE TABLE IF NOT EXISTS outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0)');
  let running: Promise<void> | null = null;
  let timer: NodeJS.Timeout | undefined;

  async function drain() {
    const rows = db.prepare('SELECT seq, body FROM outbox WHERE sent = 0 ORDER BY seq').all() as { seq: number; body: string }[];
    for (const row of rows) {
      await bus.publish(JSON.parse(row.body));
      db.prepare('UPDATE outbox SET sent = 1 WHERE seq = ?').run(row.seq);
    }
  }
  const flush = async (): Promise<void> => {
    while (running) await running;
    running = drain().finally(() => { running = null; });
    return running;
  };
  return {
    add: (event: DomainEvent) => { db.prepare('INSERT INTO outbox (body) VALUES (?)').run(JSON.stringify(event)); },
    flush,
    start: (everyMs = 300) => { timer = setInterval(() => { flush().catch((e) => console.error('outbox:', e.message)); }, everyMs); },
    stop: () => clearInterval(timer),
  };
}
