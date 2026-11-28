const IDLE_MS = 20_000;
const MAX_EVENTS = 5;

/**
 * Per-project flush trigger: whichever comes first of 20s idle, 5 recorded
 * events since the last flush, or an explicit forceFlush call.
 */
export class FlushScheduler {
  constructor(onFlush) {
    this.onFlush = onFlush;
    this.counts = new Map();
    this.timers = new Map();
  }

  recordEvent(projectId) {
    const count = (this.counts.get(projectId) || 0) + 1;
    this.counts.set(projectId, count);

    const existingTimer = this.timers.get(projectId);
    if (existingTimer) clearTimeout(existingTimer);

    if (count >= MAX_EVENTS) {
      this._flush(projectId);
      return;
    }

    const timer = setTimeout(() => this._flush(projectId), IDLE_MS);
    this.timers.set(projectId, timer);
  }

  forceFlush(projectId) {
    this._flush(projectId);
  }

  _flush(projectId) {
    const timer = this.timers.get(projectId);
    if (timer) clearTimeout(timer);
    this.timers.delete(projectId);
    this.counts.delete(projectId);
    this.onFlush(projectId);
  }
}
