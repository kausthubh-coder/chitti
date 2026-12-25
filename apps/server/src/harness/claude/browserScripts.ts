const KEPT_MS = 55 * 60_000;
const KEPT_IDLE = 3;

type Id = string | number;
type Message = { id?: Id; method?: string; params?: Record<string, unknown> };
type Turn = { onmessage?: (message: Message) => void; start(): Promise<void>; send(message: object): Promise<void> };
type Launch = { command: string; args: string[]; cwd: string; env: Record<string, string | undefined> };

export class BrowserScript {
  private process: Bun.Subprocess<"pipe", "pipe", "inherit"> | null = null;
  private connected: Turn | null = null;
  private turn: Turn | null = null;
  private greeting: Message[] = [];
  private asked = 0;
  private readonly waiting = new Map<Id, Id>();

  constructor(private readonly launch: Launch) {}

  async connect(turn: Turn) {
    this.connected = turn;
    this.turn = turn;
    this.greeting = [];
    turn.onmessage = (message) => this.hear(message);
    await turn.start();
  }

  runs(launch: Launch) {
    return Bun.deepEquals(this.launch, launch);
  }

  beginTurn() {
    this.turn = this.connected;
  }

  endTurn() {
    this.turn = null;
    for (const requestId of this.waiting.keys())
      this.write({ method: "notifications/cancelled", params: { requestId } });
    this.waiting.clear();
  }

  stop() {
    this.turn = null;
    this.process?.kill();
  }

  private hear(message: Message) {
    this.process ??= this.start();
    if (message.method === "initialize" || message.method === "notifications/initialized") this.greeting.push(message);
    if (message.method === "notifications/cancelled") {
      const running = [...this.waiting].find(([, id]) => id === message.params?.requestId);
      if (running) this.write({ ...message, params: { ...message.params, requestId: running[0] } });
    } else if (message.id !== undefined && message.method) this.waiting.set(this.ask(message), message.id);
    else this.write(message);
  }

  private ask(message: Message) {
    this.asked += 1;
    this.write({ ...message, id: this.asked });
    return this.asked;
  }

  private write(message: Message) {
    this.process?.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    this.process?.stdin.flush();
  }

  private start() {
    const { command, args, cwd, env } = this.launch;
    const started = Bun.spawn([command, ...args], { cwd, env, stdin: "pipe", stdout: "pipe", stderr: "inherit" });
    this.process = started;
    for (const message of this.greeting) message.id === undefined ? this.write(message) : this.ask(message);
    void this.listen(started);
    return started;
  }

  private async listen(started: Bun.Subprocess<"pipe", "pipe", "inherit">) {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of started.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) if (line.trim()) this.tell(JSON.parse(line));
    }
    this.process = null;
    for (const id of this.waiting.values())
      void this.turn?.send({ jsonrpc: "2.0", id, error: { code: -32000, message: "The browser script stopped." } });
    this.waiting.clear();
  }

  private tell(message: Message) {
    if (message.method) return void this.turn?.send(message);
    const id = this.waiting.get(message.id!);
    if (id === undefined) return;
    this.waiting.delete(message.id!);
    void this.turn?.send({ ...message, id });
  }
}

export class BrowserScripts {
  private readonly idle = new Map<string, { script: BrowserScript; timer: Timer }>();

  take(session: string | null, launch: Launch | null) {
    const kept = session ? this.idle.get(session) : undefined;
    if (kept && launch && kept.script.runs(launch)) {
      clearTimeout(kept.timer);
      this.idle.delete(session!);
      return kept.script;
    }
    if (kept) this.drop(session!);
    return launch && new BrowserScript(launch);
  }

  keep(session: string, script: BrowserScript) {
    script.endTurn();
    if (!session) return script.stop();
    this.drop(session);
    this.idle.set(session, { script, timer: setTimeout(() => this.drop(session), KEPT_MS) });
    if (this.idle.size > KEPT_IDLE) this.drop(this.idle.keys().next().value!);
  }

  close() {
    for (const session of [...this.idle.keys()]) this.drop(session);
  }

  private drop(session: string) {
    const kept = this.idle.get(session);
    if (!kept) return;
    clearTimeout(kept.timer);
    kept.script.stop();
    this.idle.delete(session);
  }
}
