import type { SecretStore } from "../logins/keychain.ts";
import { API, why } from "./elevenLabsVoice.ts";

const NEEDS = [
  ["/v1/convai/agents?page_size=1", "ElevenAgents read and write"],
  ["/v1/voices", "Voices read"],
] as const;

export type ElevenLabsKeyStore = ReturnType<typeof elevenLabsKey>;

export function elevenLabsKey(store: SecretStore, api = API) {
  return {
    async view() {
      return { saved: (await store.read()) !== null };
    },
    async save(key: string): Promise<string | null> {
      for (const [path, access] of NEEDS) {
        const res = await fetch(`${api}${path}`, { headers: { "xi-api-key": key } }).catch(() => null);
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
