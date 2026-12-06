import { createChitti } from "../../app.ts";
import { FakeHarness } from "../../harness/fakeHarness.ts";

const [home, kind] = process.argv.slice(2);
const text = "Use the second one.";
const crash = () => {
  process.kill(process.pid, "SIGKILL");
  return new Promise<never>(() => {});
};

class CrashesBeforeAccepting extends FakeHarness {
  override async run(...[request, emit]: Parameters<FakeHarness["run"]>) {
    if (request.text.includes("picked B: Second.")) {
      emit({ type: "session", session: "waiting-for-input" });
      return crash();
    }
    return super.run(request, emit);
  }
}

const app = createChitti({
  home: home!,
  toolsBaseUrl: "http://127.0.0.1:1",
  harnesses: { claude: new CrashesBeforeAccepting("claude"), codex: new FakeHarness("codex") },
});
app.dispatch("create", { type: "bot.create", id: "school", about: "", apps: [] });
app.log.append({
  type: "item.added",
  item: {
    kind: "card",
    id: "question",
    botId: "school",
    at: Date.now(),
    answer: null,
    card: {
      type: "question",
      prompt: "Which?",
      options: [
        { key: "A", label: "First" },
        { key: "B", label: "Second" },
      ],
    },
  },
});
if (kind === "typed") {
  app.log.subscribe((event) => {
    if (event.type === "item.added" && event.item.kind === "user") void crash();
  });
  app.dispatch("typed-answer", { type: "chat.send", botId: "school", text });
} else {
  app.dispatch("picked-answer", {
    type: "card.answer",
    botId: "school",
    itemId: "question",
    answer: { type: "option", key: "B" },
  });
}
await Bun.sleep(1000);
