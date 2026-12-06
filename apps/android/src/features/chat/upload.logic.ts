export function attachmentUpload(botId: string, name: string, body: Blob) {
  return {
    path: `/api/bots/${botId}/files?name=${encodeURIComponent(name)}`,
    init: { method: "POST", headers: { "x-chitti": "1" }, body } satisfies RequestInit,
  };
}
