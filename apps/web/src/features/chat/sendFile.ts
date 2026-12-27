import { uploadFile } from "@chitti/core/upload.logic";

type Sending = { method: string; url: string; file: File; headers?: Record<string, string> };

function sendBytes({ method, url, file, headers = {} }: Sending, onSent: (part: number) => void, signal?: AbortSignal) {
  return new Promise<Response>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (e) => onSent(e.total ? e.loaded / e.total : 1);
    request.onload = () => resolve(new Response(request.responseText, { status: request.status }));
    request.onerror = () => reject(new TypeError("The file didn't go through."));
    request.onabort = () => reject(signal?.reason);
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}

export function sendFile(
  botId: string,
  name: string,
  file: File,
  onSent: (part: number) => void,
  signal?: AbortSignal,
) {
  return uploadFile(
    botId,
    { name, size: file.size },
    {
      ask: (path, body) =>
        fetch(path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-chitti": "1" },
          body: JSON.stringify(body),
          signal: signal ?? null,
        }),
      toCloud: async (url) => (await sendBytes({ method: "PUT", url, file }, onSent, signal)).status === 200,
      toMac: (url) => sendBytes({ method: "POST", url, file, headers: { "x-chitti": "1" } }, onSent, signal),
    },
  );
}
