import type { IMcpQueue } from "../types";

// One heavy call at a time (check, agent, test: browsers, a model, the project's tests). A second
// call waits for the one before it; after `waitMs` it gives up and says busy. A call cancelled
// while it waits leaves the queue at once.

/** How long a heavy call waits unless the server says otherwise. */
export const DEFAULT_QUEUE_WAIT_MS = 10 * 60_000;

type IWaitEnd = "ready" | "busy" | "aborted";

/** The queue: run(call, signal) starts `call` when the calls before it are done. */
export function createQueue(waitMs: number): IMcpQueue {
  let tail: Promise<void> = Promise.resolve();
  return {
    run: async (call, signal, busy) => {
      const before = tail;
      let release: () => void = () => undefined;
      const mine = new Promise<void>((resolve) => {
        release = resolve;
      });
      tail = before.then(() => mine);

      let timer: NodeJS.Timeout | undefined;
      let onAbort: (() => void) | undefined;
      const end = await Promise.race<IWaitEnd>([
        before.then(() => "ready" as const),
        new Promise<IWaitEnd>((resolve) => {
          timer = setTimeout(() => resolve("busy"), waitMs);
        }),
        new Promise<IWaitEnd>((resolve) => {
          onAbort = () => resolve("aborted");
          if (signal.aborted) {
            resolve("aborted");
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
      clearTimeout(timer);
      if (onAbort !== undefined) {
        signal.removeEventListener("abort", onAbort);
      }
      if (end !== "ready") {
        release();
        signal.throwIfAborted();
        return busy();
      }
      try {
        return await call();
      } finally {
        release();
      }
    },
  };
}
