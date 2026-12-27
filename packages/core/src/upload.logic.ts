import { UploadResult, UploadStarted } from "./protocol";

type Ways = {
  ask: (path: string, body: object) => Promise<Response>;
  toCloud: (url: string) => Promise<boolean>;
  toMac: (path: string) => Promise<Response>;
};

export class UploadFailed extends Error {
  constructor(
    name: string,
    readonly reason?: string,
  ) {
    super(`Couldn't attach ${name}. ${reason ?? "Try again."}`);
  }
}

export async function uploadFile(botId: string, file: { name: string; size: number }, ways: Ways): Promise<string> {
  const starting = await ways.ask(`/api/bots/${botId}/uploads`, { name: file.name, size: file.size });
  if (starting.status === 409) throw new UploadFailed(file.name, ((await starting.json()) as { error: string }).error);
  if (!starting.ok) throw new UploadFailed(file.name);
  const started = UploadStarted.parse(await starting.json());
  if (!started) {
    const saved = await ways.toMac(`/api/bots/${botId}/files?name=${encodeURIComponent(file.name)}`);
    if (!saved.ok) throw new UploadFailed(file.name);
    return ((await saved.json()) as { path: string }).path;
  }
  if (!(await ways.toCloud(started.url))) throw new UploadFailed(file.name);
  for (;;) {
    const saving = await ways.ask(`/api/bots/${botId}/uploads/${started.id}`, {});
    if (!saving.ok) throw new UploadFailed(file.name);
    const result = UploadResult.parse(await saving.json());
    if ("path" in result) return result.path;
    if ("error" in result) throw new UploadFailed(file.name, result.error);
  }
}

export const RETRY_WAITS = [2000, 5000];

export async function keepTrying<T>(work: () => Promise<T>, worthIt: () => boolean, waits = RETRY_WAITS): Promise<T> {
  for (const wait of waits) {
    try {
      return await work();
    } catch (error) {
      if (!worthIt()) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (!worthIt()) throw error;
    }
  }
  return work();
}
