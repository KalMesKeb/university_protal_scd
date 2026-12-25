import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';

export interface DomainEvent<T = any> {
  id: string; type: string; version: 1; occurredAt: string; source: string; data: T;
}
export type Handler = (event: DomainEvent) => Promise<void>;

/** The required interface every producer and consumer depends on. */
export interface EventBus {
  publish(event: DomainEvent): Promise<void>;
  subscribe(group: string, handler: Handler): Promise<void>;
  close(): Promise<void>;
}

export const newEvent = <T>(source: string, type: string, data: T): DomainEvent<T> =>
  ({ id: randomUUID(), type, version: 1, occurredAt: new Date().toISOString(), source, data });

/** For tests and single-process runs. Delivery is synchronous and in publish order. */
export class MemoryBus implements EventBus {
  published: DomainEvent[] = [];
  #handlers: Handler[] = [];
  async publish(event: DomainEvent) {
    this.published.push(event);
    for (const handle of this.#handlers) await handle(structuredClone(event));
  }
  async subscribe(_group: string, handler: Handler) { this.#handlers.push(handler); }
  async close() { this.#handlers = []; }
}

/** Redis Streams with one consumer group per service: at-least-once, ordered, with a dead-letter stream. */
export class RedisBus implements EventBus {
  #url: string;
  #stream: string;
  #pub: Redis;
  #consumers: Redis[] = [];
  #closed = false;
  #maxAttempts: number;
  #retryMs: number;

  constructor(url: string, { stream = 'portal.events', maxAttempts = 5, retryMs = 500 } = {}) {
    this.#url = url;
    this.#stream = stream;
    this.#maxAttempts = maxAttempts;
    this.#retryMs = retryMs;
    this.#pub = new Redis(url);
  }

  async publish(event: DomainEvent) {
    await this.#pub.xadd(this.#stream, 'MAXLEN', '~', 10_000, '*', 'event', JSON.stringify(event));
  }

  async subscribe(group: string, handler: Handler) {
    const redis = new Redis(this.#url);
    this.#consumers.push(redis);
    try {
      await redis.xgroup('CREATE', this.#stream, group, '0', 'MKSTREAM');
    } catch (error: any) {
      if (!String(error.message).includes('BUSYGROUP')) throw error;
    }
    void this.#consume(redis, group, handler);
  }

  async #consume(redis: Redis, group: string, handler: Handler) {
    const attempts = new Map<string, number>();
    const read = async (from: string, block: boolean) => {
      const args: any[] = ['GROUP', group, 'main', 'COUNT', 1];
      if (block) args.push('BLOCK', 500);
      const reply: any = await (redis.xreadgroup as any)(...args, 'STREAMS', this.#stream, from);
      return reply?.[0]?.[1]?.[0] as [string, string[]] | undefined;
    };
    while (!this.#closed) {
      try {
        // Unacknowledged entries (failed, or left over from a crash) come first.
        const entry = (await read('0', false)) ?? (await read('>', true));
        if (!entry) continue;
        const [id, fields] = entry;
        try {
          await handler(JSON.parse(fields[1]));
          await redis.xack(this.#stream, group, id);
          attempts.delete(id);
        } catch (error) {
          const n = (attempts.get(id) ?? 0) + 1;
          attempts.set(id, n);
          console.error(`[${group}] attempt ${n} failed for ${id}:`, (error as Error).message);
          if (n >= this.#maxAttempts) {
            await redis.xadd(`${this.#stream}.dead`, '*', 'group', group, 'event', fields[1]);
            await redis.xack(this.#stream, group, id);
            attempts.delete(id);
          } else {
            await new Promise((r) => setTimeout(r, this.#retryMs * n));
          }
        }
      } catch (error) {
        if (this.#closed) return;
        console.error(`[${group}] bus error:`, (error as Error).message);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  async close() {
    this.#closed = true;
    for (const redis of [...this.#consumers, this.#pub]) redis.disconnect();
  }
}
