import { realpathSync } from "node:fs";
import { type Subprocess, spawn, which } from "bun";

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
export type Notification = { method: string; params: Record<string, unknown> };
export type ServerRequest = { id: number | string; method: string; params: Record<string, unknown> };

export class CodexRpc {
  private proc: Subprocess<"pipe", "pipe", "pipe"> | null = null;
  private ready: Promise<void> | null = null;
  private bootedBinary: string | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private notificationListeners = new Set<(n: Notification) => void>();

  constructor(
    private readonly command: string[],
    private readonly onRequest: (request: ServerRequest) => Promise<unknown>,
    private readonly log: (line: string) => void = () => {},
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  onNotification(listener: (n: Notification) => void) {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }

  async request<T = Record<string, unknown>>(method: string, params: unknown): Promise<T> {
    await this.start();
    return this.send<T>(method, params);
  }

  start() {
    this.ready ??= this.boot().catch((error) => {
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  async restartIfUpgraded() {
    if (!this.proc || this.pending.size > 0 || !this.bootedBinary) return false;
    const installed = this.installedBinary();
    if (!installed || installed === this.bootedBinary) return false;
    this.log(`codex changed from ${this.bootedBinary} to ${installed}; restarting its app-server`);
    await this.close();
    return true;
  }

  private installedBinary() {
    const found = which(this.command[0] ?? "", { PATH: this.env.PATH ?? "" });
    try {
      return found ? realpathSync(found) : null;
    } catch {
      return null;
    }
  }

  async close() {
    this.proc?.kill();
    this.proc = null;
    this.ready = null;
  }

  private send<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.write({ id, method, params });
    });
  }

  private write(message: unknown) {
    this.proc?.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private async boot() {
    this.bootedBinary = this.installedBinary();
    const proc = spawn(this.command, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: this.env });
    this.proc = proc;
    this.pump(proc);
    this.drainStderr(proc);
    proc.exited.then((code) => {
      if (this.proc !== proc) return;
      this.log(`codex app-server exited with ${code}`);
      this.proc = null;
      this.ready = null;
      for (const p of this.pending.values()) p.reject(new Error(`codex app-server exited with ${code}`));
      this.pending.clear();
      for (const listener of this.notificationListeners) listener({ method: "chitti/exited", params: { code } });
    });
    await this.send("initialize", {
      clientInfo: { name: "chitti", title: "Chitti", version: "0.1.0" },
      capabilities: {
        experimentalApi: true,
        optOutNotificationMethods: [
          "turn/diff/updated",
          "item/commandExecution/outputDelta",
          "thread/realtime/outputAudio/delta",
        ],
      },
    });
    this.write({ method: "initialized" });
  }

  private async pump(proc: Subprocess<"pipe", "pipe", "pipe">) {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of proc.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) this.dispatch(line);
        newline = buffer.indexOf("\n");
      }
    }
  }

  private async drainStderr(proc: Subprocess<"pipe", "pipe", "pipe">) {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) this.log(decoder.decode(chunk).trim());
  }

  private dispatch(line: string) {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line);
    } catch {
      this.log(`unparsable line from codex: ${line.slice(0, 200)}`);
      return;
    }
    const { id, method } = message as { id?: number | string; method?: string };
    if (method && id !== undefined) {
      const request = { id, method, params: (message.params ?? {}) as Record<string, unknown> };
      this.onRequest(request).then(
        (result) => this.write({ id, result }),
        (error: Error) => this.write({ id, error: { code: -32000, message: error.message } }),
      );
      return;
    }
    if (method) {
      for (const listener of this.notificationListeners)
        listener({ method, params: (message.params ?? {}) as Record<string, unknown> });
      return;
    }
    const pending = typeof id === "number" ? this.pending.get(id) : undefined;
    if (!pending) return;
    this.pending.delete(id as number);
    if (message.error) pending.reject(new Error((message.error as { message?: string }).message ?? "codex error"));
    else pending.resolve(message.result);
  }
}
