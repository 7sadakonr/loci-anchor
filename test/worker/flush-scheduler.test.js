import test from 'node:test';
import assert from 'node:assert/strict';
import { FlushScheduler } from '../../src/worker/flush-scheduler.js';

function setup(t, options) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flushed = [];
  const sched = new FlushScheduler((id) => flushed.push(id), options);
  const record = (times = 1) => {
    for (let i = 0; i < times; i++) sched.recordEvent(1);
  };
  return { sched, flushed, record, tick: (ms) => t.mock.timers.tick(ms) };
}

test('flushes on the 20th recorded event, not before', (t) => {
  const { flushed, record } = setup(t);
  record(19);
  assert.deepStrictEqual(flushed, []);
  record();
  assert.deepStrictEqual(flushed, [1]);
});

test('flushes after 5 minutes of quiet', (t) => {
  const { flushed, record, tick } = setup(t);
  record();
  tick(299_999);
  assert.deepStrictEqual(flushed, []);
  tick(1);
  assert.deepStrictEqual(flushed, [1]);
});

test('a new event restarts the wait', (t) => {
  const { flushed, record, tick } = setup(t);
  record();
  tick(200_000);
  record();
  tick(299_999);
  assert.deepStrictEqual(flushed, []);
  tick(1);
  assert.deepStrictEqual(flushed, [1]);
});

test('both limits can be set, including no event limit at all', (t) => {
  const { flushed, record, tick } = setup(t, { idleMs: 1000, maxEvents: Infinity });
  record(100);
  assert.deepStrictEqual(flushed, []);
  tick(1000);
  assert.deepStrictEqual(flushed, [1]);
});

test('cancel drops the pending flush', (t) => {
  const { sched, flushed, record, tick } = setup(t);
  record(19);
  sched.cancel(1);
  tick(300_000);
  assert.deepStrictEqual(flushed, []);
  // The count starts over too.
  record();
  assert.deepStrictEqual(flushed, []);
});

test('forceFlush flushes immediately and cancels any pending idle timer', (t) => {
  const { sched, flushed, record, tick } = setup(t);
  record();
  sched.forceFlush(1);
  tick(300_000);
  assert.deepStrictEqual(flushed, [1]);
});
