import { onTestFinished, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";

const testCleanups = new AsyncLocalStorage<Array<() => void | Promise<void>>>();

export function concurrentTest(
  name: string,
  run: () => void | Promise<void>,
  timeout = 20_000,
  register = test.concurrent,
) {
  register(
    name,
    async () => {
      const cleanups: Array<() => void | Promise<void>> = [];
      try {
        await testCleanups.run(cleanups, run);
      } finally {
        for (const cleanup of cleanups.reverse()) await cleanup();
      }
    },
    timeout,
  );
}

export function serialTest(name: string, run: () => void | Promise<void>, timeout?: number) {
  concurrentTest(name, run, timeout, test.serial);
}

export function afterConcurrentTest(
  cleanup: () => void | Promise<void>,
  registerFallback?: (cleanup: () => void | Promise<void>) => void,
) {
  const cleanups = testCleanups.getStore();
  if (!cleanups && registerFallback) return registerFallback(cleanup);
  if (!cleanups) throw new Error("A concurrent test must own its fixture");
  cleanups.push(cleanup);
}

export function reserveTestPort() {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const stop = () => listener.stop();
  const cleanups = testCleanups.getStore();
  if (cleanups) cleanups.push(stop);
  else onTestFinished(stop);
  return listener;
}
