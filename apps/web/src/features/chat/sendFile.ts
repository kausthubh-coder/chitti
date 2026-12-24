import { uploadFile } from "@chitti/core/upload.logic";

function putFile(url: string, file: File, onSent: (part: number) => void) {
  return new Promise<boolean>((resolve) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.upload.onprogress = (e) => onSent(e.loaded / file.size);
    request.onload = () => resolve(request.status === 200);
    request.onerror = () => resolve(false);
    request.send(file);
  });
}

export function sendFile(botId: string, name: string, file: File, onSent: (part: number) => void) {
  return uploadFile(
    botId,
    { name, size: file.size },
    {
      ask: (path, body) =>
        fetch(path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-chitti": "1" },
          body: JSON.stringify(body),
        }),
      toCloud: (url) => putFile(url, file, onSent),
      toMac: (path) => fetch(path, { method: "POST", headers: { "x-chitti": "1" }, body: file }),
    },
  );
}
