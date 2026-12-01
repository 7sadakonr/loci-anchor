const IDLE_MS = 5 * 60_000;
// Matches compress.js's MAX_BATCH_EVENTS, so a full flush is one model call.
const MAX_EVENTS = 20;

/**
 * Per-id flush trigger: whichever comes first of `idleMs` without a new event,
 * `maxEvents` recorded since the last flush, or an explicit forceFlush call.
 * Each model call costs tokens, so the defaults favor few large flushes.
 */
export class FlushScheduler {
  constructor(onFlush, { idleMs = IDLE_MS, maxEvents = MAX_EVENTS } = {}) {
    this.onFlush = onFlush;
    this.idleMs = idleMs;
    this.maxEvents = maxEvents;
    this.counts = new Map();
    this.timers = new Map();
  }

  recordEvent(id) {
    const count = (this.counts.get(id) || 0) + 1;
    this.counts.set(id, count);

    const existingTimer = this.timers.get(id);
    if (existingTimer) clearTimeout(existingTimer);

    if (count >= this.maxEvents) {
      this.forceFlush(id);
      return;
    }

    this.timers.set(id, setTimeout(() => this.forceFlush(id), this.idleMs));
  }

  /** Forgets what is pending for `id` without flushing it. */
  cancel(id) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.counts.delete(id);
  }

  forceFlush(id) {
    this.cancel(id);
    this.onFlush(id);
  }
}
