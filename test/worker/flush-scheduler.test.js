import test from 'node:test';
import assert from 'node:assert/strict';
import { FlushScheduler } from '../../src/worker/flush-scheduler.js';

test('flushes after 5 recorded events without waiting for the idle timer', () => {
  const flushed = [];
  const sched = new FlushScheduler((id) => flushed.push(id));
  for (let i = 0; i < 5; i++) sched.recordEvent(1);
  assert.deepStrictEqual(flushed, [1]);
});

test('flushes after the idle timeout even with fewer than 5 events', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flushed = [];
  const sched = new FlushScheduler((id) => flushed.push(id));
  sched.recordEvent(1);
  t.mock.timers.tick(20_000);
  assert.deepStrictEqual(flushed, [1]);
});

test('forceFlush flushes immediately and cancels any pending idle timer', () => {
  const flushed = [];
  const sched = new FlushScheduler((id) => flushed.push(id));
  sched.recordEvent(1);
  sched.forceFlush(1);
  assert.deepStrictEqual(flushed, [1]);
});
