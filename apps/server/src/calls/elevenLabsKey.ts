import type { SecretStore } from "../logins/keychain.ts";
import type { KeyTest, ServiceKey } from "../logins/serviceKeys.ts";
import { API, why } from "./elevenLabsVoice.ts";

const NEEDS = [
  ["/v1/convai/agents?page_size=1", "ElevenAgents read and write"],
  ["/v1/voices", "Voices read"],
] as const;

export type ElevenLabsKeyStore = ReturnType<typeof elevenLabsKey>;

const STEPS = `Work on https://elevenlabs.io in his ElevenLabs account. His request covers making the key and its limits. It covers nothing about money: never change the plan or add a card.
1. Account: see which account is signed in. If it isn't the one he named, ask him with ask_question. Sign in with sign_in. For a bot check, call need_you.
2. Key: under Developers, API Keys, make one named Chitti with restricted access: ElevenAgents read and write, Voices read, nothing else.
3. Save it: ElevenLabs shows the key once. While it shows, call save_key with only the service, then with key. Don't press Copy.
4. Tell him in one line that calls can use ElevenLabs voices now.`;

export function elevenLabsKey(store: SecretStore, api = API) {
  const ask = (path: string, key: string) =>
    fetch(`${api}${path}`, { headers: { "xi-api-key": key } }).catch(() => null);
  return {
    service: {
      id: "elevenlabs",
      name: "ElevenLabs",
      hosts: ["elevenlabs.io"],
      steps: STEPS,
      saved: () => store.read(),
      async test(key): Promise<KeyTest> {
        for (const [path] of NEEDS) {
          const res = await ask(path, key);
          if (!res?.ok) return res && [401, 403].includes(res.status) ? "refused" : "no-answer";
        }
        return "works";
      },
      keep: (key) => store.write(key),
    } satisfies ServiceKey,
    async view() {
      return { saved: (await store.read()) !== null };
    },
    async save(key: string): Promise<string | null> {
      for (const [path, access] of NEEDS) {
        const res = await ask(path, key);
        if (!res) return "Couldn't reach ElevenLabs. Try again.";
        if (!res.ok) return `ElevenLabs ${why(res.status, await res.text()).why}. The key needs ${access}.`;
      }
      return store.write(key).then(
        () => null,
        () => "The keychain didn't save it. Try again.",
      );
    },
    async forget(): Promise<string | null> {
      return store.clear().then(
        () => null,
        () => "Couldn't remove the key from the keychain. Try again.",
      );
    },
  };
}
