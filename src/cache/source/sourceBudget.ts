/**
 * Per-source request budget: rolling-window token limits + concurrency, with
 * foreground priority, runtime adaptation from rate-limit headers, and AIMD
 * concurrency on 429.
 *
 * Defaults come from sourceConfig.ts and are CONSERVATIVE, not provider truth;
 * confirm provider docs. Headers (`x-ratelimit-limit/remaining/reset`, `Retry-After`)
 * override them at runtime.
 *
 * A small scheduler is used instead of Bottleneck so that header-driven adaptation is
 * direct and no background intervals run (timers are only armed while work is queued).
 */

import {
  AIMD_CONFIG,
  getSourceNetConfig,
  type NetSource,
  type SourceNetConfig,
} from './sourceConfig';
import { parseRateLimitHeaders } from '../net/netErrors';

export type RequestPriority = 'foreground' | 'background';

interface QueuedTask {
  priority: RequestPriority;
  seq: number;
  run: () => void;
}

const MINUTE = 60 * 1000;
const SECOND = 1000;

class SourceLimiter {
  readonly source: NetSource;
  readonly config: SourceNetConfig;
  perMinute: number;
  concurrency: number;
  running = 0;
  private queue: QueuedTask[] = [];
  private seq = 0;
  private sent: number[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerAt = 0;
  private successStreak = 0;
  /** Last header-reported remaining (decremented locally as we send). */
  headerRemaining?: number;
  headerResetAt?: number;
  pausedUntil = 0;

  constructor(source: NetSource) {
    this.source = source;
    this.config = getSourceNetConfig(source);
    this.perMinute = this.config.perMinute;
    this.concurrency = this.config.maxConcurrent;
  }

  schedule<T>(fn: () => Promise<T>, priority: RequestPriority): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask = {
        priority,
        seq: this.seq++,
        run: () => {
          let p: Promise<T>;
          try {
            p = fn();
          } catch (e) {
            p = Promise.reject(e);
          }
          p.then(resolve, reject).finally(() => {
            this.running--;
            this.pump();
          });
        },
      };
      this.queue.push(task);
      this.pump();
    });
  }

  private prune(now: number) {
    while (this.sent.length && this.sent[0] <= now - MINUTE) this.sent.shift();
    if (this.headerResetAt && now >= this.headerResetAt) {
      this.headerRemaining = undefined;
      this.headerResetAt = undefined;
    }
  }

  /** Ms until the next request may start (0 = now). Ignores concurrency. */
  nextSlotDelay(now = Date.now()): number {
    this.prune(now);
    let wait = 0;
    if (now < this.pausedUntil) wait = Math.max(wait, this.pausedUntil - now);
    if (this.sent.length >= this.perMinute) {
      wait = Math.max(wait, this.sent[this.sent.length - this.perMinute] + MINUTE - now);
    }
    const perSecond = this.config.perSecond;
    if (perSecond && this.sent.length >= perSecond) {
      const ref = this.sent[this.sent.length - perSecond];
      if (ref > now - SECOND) wait = Math.max(wait, ref + SECOND - now);
    }
    if (this.headerRemaining != null && this.headerRemaining <= 0 && this.headerResetAt) {
      wait = Math.max(wait, this.headerResetAt - now);
    }
    return Math.max(0, wait);
  }

  private pump() {
    while (this.queue.length && this.running < this.concurrency) {
      const now = Date.now();
      const wait = this.nextSlotDelay(now);
      if (wait > 0) {
        this.arm(now + wait);
        return;
      }
      this.queue.sort((a, b) =>
        a.priority === b.priority ? a.seq - b.seq : a.priority === 'foreground' ? -1 : 1
      );
      const task = this.queue.shift()!;
      this.running++;
      this.sent.push(now);
      if (this.headerRemaining != null) this.headerRemaining = Math.max(0, this.headerRemaining - 1);
      task.run();
    }
  }

  private arm(at: number) {
    if (this.timer && this.timerAt <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
    }, Math.max(0, at - Date.now()));
  }

  applyHeaders(headers: unknown, now = Date.now()) {
    const rl = parseRateLimitHeaders(headers, now);
    // A provider-reported limit is authoritative over our conservative default.
    // Assumed per-minute window (true for AniList and AniSkip as observed).
    if (rl.limit != null && rl.limit > 0) this.perMinute = rl.limit;
    if (rl.remaining != null) {
      this.headerRemaining = rl.remaining;
      this.headerResetAt = rl.resetAt ?? now + MINUTE;
    }
    if (rl.retryAfterMs != null) this.pausedUntil = Math.max(this.pausedUntil, now + rl.retryAfterMs);
    this.pump();
  }

  onSuccess() {
    this.successStreak++;
    if (this.successStreak >= AIMD_CONFIG.successesPerIncrease && this.concurrency < this.config.maxConcurrent) {
      this.concurrency++;
      this.successStreak = 0;
      this.pump();
    }
  }

  onRateLimited(retryAfterMs?: number, now = Date.now()) {
    this.successStreak = 0;
    this.concurrency = Math.max(1, Math.floor(this.concurrency * AIMD_CONFIG.decreaseFactor));
    if (retryAfterMs != null) this.pausedUntil = Math.max(this.pausedUntil, now + retryAfterMs);
  }

  remainingPerMinute(now = Date.now()): number {
    this.prune(now);
    const local = Math.max(0, this.perMinute - this.sent.length);
    return this.headerRemaining != null ? Math.min(local, this.headerRemaining) : local;
  }

  shouldDeferBackground(now = Date.now()): boolean {
    if (now < this.pausedUntil) return true;
    return this.remainingPerMinute(now) <= this.config.lowRemainingThreshold;
  }

  queued() {
    return this.queue.length;
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

const limiters = new Map<NetSource, SourceLimiter>();

function getLimiter(source: NetSource): SourceLimiter {
  let l = limiters.get(source);
  if (!l) {
    l = new SourceLimiter(source);
    limiters.set(source, l);
  }
  return l;
}

/** Run `fn` under the source's budget. Foreground tasks jump ahead of queued background ones. */
export function scheduleSourceRequest<T>(
  source: NetSource,
  fn: () => Promise<T>,
  priority: RequestPriority = 'foreground'
): Promise<T> {
  return getLimiter(source).schedule(fn, priority);
}

/** Feed response headers (`x-ratelimit-*`, `Retry-After`) into the budget. */
export function applyRateLimitHeaders(source: NetSource, headers: unknown): void {
  if (!headers) return;
  getLimiter(source).applyHeaders(headers);
}

/** Additive increase bookkeeping. */
export function recordBudgetSuccess(source: NetSource): void {
  getLimiter(source).onSuccess();
}

/** Multiplicative decrease of concurrency on 429, plus pause for Retry-After. */
export function recordBudgetRateLimited(source: NetSource, retryAfterMs?: number): void {
  getLimiter(source).onRateLimited(retryAfterMs);
}

/** True when the header-reported (or locally counted) remaining budget is low. */
export function shouldDeferBackground(source: NetSource): boolean {
  return getLimiter(source).shouldDeferBackground();
}

export interface SourceBudgetSnapshot {
  perMinute: number;
  remaining: number;
  headerRemaining?: number;
  headerResetAt?: number;
  concurrency: number;
  maxConcurrent: number;
  running: number;
  queued: number;
  pausedUntil: number;
}

export function getBudgetSnapshot(source: NetSource): SourceBudgetSnapshot {
  const l = getLimiter(source);
  return {
    perMinute: l.perMinute,
    remaining: l.remainingPerMinute(),
    headerRemaining: l.headerRemaining,
    headerResetAt: l.headerResetAt,
    concurrency: l.concurrency,
    maxConcurrent: l.config.maxConcurrent,
    running: l.running,
    queued: l.queued(),
    pausedUntil: l.pausedUntil,
  };
}

/** Test helper: drop all limiter state and timers. */
export function resetSourceBudgets(): void {
  for (const l of limiters.values()) l.dispose();
  limiters.clear();
}
