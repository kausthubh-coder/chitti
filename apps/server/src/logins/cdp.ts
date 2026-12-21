type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export class Cdp {
  private ws: WebSocket;
  private next = 1;
  private pending = new Map<number, Pending>();
  private handlers = new Map<string, Set<(params: Record<string, unknown>, sessionId?: string) => void>>();
  readonly ready: Promise<void>;

  constructor(
    url: string,
    signal?: AbortSignal,
    private check?: () => void,
  ) {
    signal?.throwIfAborted();
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      const finish = (error?: unknown) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (error === undefined) resolve();
        else reject(error);
      };
      const abort = () => {
        finish(signal?.reason);
        this.ws.close();
      };
      const timer = setTimeout(() => {
        finish(new Error("Chrome connection timed out"));
        this.ws.close();
      }, 5000);
      signal?.addEventListener("abort", abort, { once: true });
      this.ws.onopen = () => finish();
      this.ws.onerror = () => {
        finish(new Error("Couldn't reach Chrome's debugging port"));
      };
    });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
        sessionId?: string;
        result?: unknown;
        error?: { message: string };
      };
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p?.reject(new Error(m.error.message));
        else p?.resolve(m.result);
      } else if (m.method) for (const h of this.handlers.get(m.method) ?? []) h(m.params ?? {}, m.sessionId);
    };
    this.ws.onclose = () => {
      for (const p of this.pending.values()) p.reject(new Error("Chrome closed the connection"));
      this.pending.clear();
    };
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    signal?: AbortSignal,
  ): Promise<T> {
    await this.ready;
    signal?.throwIfAborted();
    this.check?.();
    if (this.ws.readyState !== WebSocket.OPEN) throw new Error("Chrome closed the connection");
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const fail = (error: unknown) => {
        this.pending.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        reject(error);
      };
      const abort = () => fail(signal?.reason);
      const timer = setTimeout(() => fail(new Error(`Chrome timed out: ${method}`)), 10_000);
      signal?.addEventListener("abort", abort, { once: true });
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          resolve(value as T);
        },
        reject: fail,
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(method: string, handler: (params: Record<string, unknown>, sessionId?: string) => void) {
    const set = this.handlers.get(method) ?? new Set();
    set.add(handler);
    this.handlers.set(method, set);
    return () => set.delete(handler);
  }

  get connected() {
    return this.ws.readyState === WebSocket.OPEN;
  }

  close() {
    this.ws.close();
  }
}
