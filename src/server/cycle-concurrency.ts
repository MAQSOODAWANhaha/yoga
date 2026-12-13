// A busy studio can overlap planning for different members without multiplying
// the four model requests a single plan already uses.
export const cycleRequestLimit = 4;

export function cyclePlanConcurrency(value: string | undefined) {
  const configured = value?.trim();
  if (!configured) return cycleRequestLimit;
  if (/^[1-4]$/.test(configured)) return Number(configured);
  console.warn("Invalid CYCLE_PLAN_CONCURRENCY. Processing one plan at a time.");
  return 1;
}

// The queue is bounded by the number of active plans and their four phases.
// On release the oldest waiter inherits the slot before a new call can take it.
export function createCycleRequestLimit() {
  let available = cycleRequestLimit;
  const waiting = new Set<() => void>();

  return async function withRequestSlot<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (available > 0) {
      available--;
    } else {
      await new Promise<void>((resolve, reject) => {
        const resume = () => {
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        const cancel = () => {
          waiting.delete(resume);
          reject(signal.reason);
        };
        waiting.add(resume);
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
    try {
      signal.throwIfAborted();
      return await run();
    } finally {
      const [next] = waiting;
      if (next) {
        waiting.delete(next);
        next();
      } else {
        available++;
      }
    }
  };
}
