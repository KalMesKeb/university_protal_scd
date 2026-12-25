// The real broker adapter. Uses REDIS_URL if set, otherwise starts a throwaway redis-server; skips if neither exists.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { Redis } from 'ioredis';
import { RedisBus, newEvent } from '../../shared/platform/src/index.ts';

const local = !process.env.REDIS_URL && spawnSync('redis-server', ['--version']).status === 0;
const url = process.env.REDIS_URL ?? 'redis://127.0.0.1:6390';
const skip = !process.env.REDIS_URL && !local && 'redis-server not available';
let server: ChildProcess | undefined;

before(async () => {
  if (local) { server = spawn('redis-server', ['--port', '6390', '--save', '', '--appendonly', 'no']); await new Promise((r) => setTimeout(r, 500)); }
});
after(() => server?.kill());

const until = async (done: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200; i++) { if (await done()) return; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error('timed out');
};

test('events published before a consumer starts are delivered, and failures are retried', { skip }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const bus = new RedisBus(url, { stream: `test.${process.pid}.a`, retryMs: 10 });
  const event = newEvent('test', 'x', { n: 1 });
  await bus.publish(event);
  const got: string[] = [];
  await bus.subscribe('g', async (e) => { got.push(e.id); if (got.length < 3) throw new Error('transient'); });
  await until(() => got.length === 3);
  assert.deepEqual(got, [event.id, event.id, event.id]);
  await bus.close();
});

test('a poison message goes to the dead-letter stream and does not block the next one', { skip }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const stream = `test.${process.pid}.b`;
  const bus = new RedisBus(url, { stream, maxAttempts: 2, retryMs: 10 });
  const got: string[] = [];
  await bus.subscribe('g', async (e) => { if (e.type === 'poison') throw new Error('bad'); got.push(e.type); });
  await bus.publish(newEvent('test', 'poison', {}));
  await bus.publish(newEvent('test', 'fine', {}));
  await until(() => got.length === 1);
  const redis = new Redis(url);
  assert.equal(await redis.xlen(`${stream}.dead`), 1);
  redis.disconnect();
  await bus.close();
});
