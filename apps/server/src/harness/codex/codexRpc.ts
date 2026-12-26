import { realpathSync } from "node:fs";
import { type Subprocess, spawn, which } from "bun";

import { CODEX_ERRORS, CodexRejection, codexFailure } from "./codexFailure.logic.ts";

type ServerProcess = Subprocess<"pipe", "pipe", "ignore">;
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
export type Notification = { method: string; params: Record<string, unknown> };
export type ServerRequest = { id: number | string; method: string; params: Record<string, unknown> };

export class CodexRpc {
  private proc: ServerProcess | null = null;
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
    private readonly initializeMs = 15_000,
    private readonly answerMs = 120_000,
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
    if (this.ready) return this.ready;
    const ready = this.boot().catch((error) => {
      if (this.ready === ready) void this.close();
      throw error instanceof CodexRejection ? error : new Error(CODEX_ERRORS.outage);
    });
    this.ready = ready;
    return ready;
  }

  async restartIfUpgraded() {
    if (!this.proc || this.pending.size > 0 || !this.bootedBinary) return false;
    const installed = this.installedBinary();
    if (!installed || installed === this.bootedBinary) return false;
    this.log("Restarting the Codex app-server after an upgrade.");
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
    const proc = this.proc;
    this.disconnect();
    proc?.kill();
  }

  private disconnect() {
    this.ready = null;
    if (!this.proc) return;
    this.proc = null;
    for (const pending of this.pending.values()) pending.reject(new Error(CODEX_ERRORS.outage));
    this.pending.clear();
    for (const listener of this.notificationListeners) listener({ method: "chitti/exited", params: {} });
  }

  private send<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    const timeout = method === "initialize" ? this.initializeMs : this.answerMs;
    const timer = setTimeout(() => this.pending.get(id)?.reject(new Error(CODEX_ERRORS.outage)), timeout);
    return new Promise<T>((resolve, reject) => {
      if (!this.proc) throw new Error(CODEX_ERRORS.outage);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.write({ id, method, params });
    }).finally(() => {
      clearTimeout(timer);
      this.pending.delete(id);
    });
  }

  private write(message: unknown) {
    try {
      this.proc?.stdin.write(`${JSON.stringify(message)}\n`);
    } catch {
      void this.close();
    }
  }

  private async boot() {
    this.bootedBinary = this.installedBinary();
    const proc = spawn(this.command, { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: this.env });
    this.proc = proc;
    void this.pump(proc).catch(() => {
      if (this.proc === proc) void this.close();
    });
    proc.exited.then((code) => {
      if (this.proc !== proc) return;
      this.log(`codex app-server exited with ${code}`);
      this.disconnect();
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

  private async pump(proc: ServerProcess) {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of proc.stdout) {
      if (this.proc !== proc) return;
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

  private dispatch(line: string) {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line);
      if (!message || typeof message !== "object") return;
    } catch {
      this.log("Ignored invalid Codex app-server output.");
      return;
    }
    const { id, method } = message as { id?: number | string; method?: string };
    if (method && id !== undefined) {
      const request = { id, method, params: (message.params ?? {}) as Record<string, unknown> };
      const proc = this.proc;
      this.onRequest(request).then(
        (result) => {
          if (this.proc === proc) this.write({ id, result });
        },
        () => {
          if (this.proc === proc) this.write({ id, error: { code: -32000, message: "Request failed" } });
        },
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
    if (message.error) pending.reject(new CodexRejection(codexFailure(message.error)));
    else pending.resolve(message.result);
  }
}
