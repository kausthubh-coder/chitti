export type NamedFile = { file: File; name: string; source?: string };

const two = (n: number) => String(n).padStart(2, "0");

function screenshotName(file: File, index: number, at: Date) {
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return `screenshot-${day}-${time}${index ? `-${index + 1}` : ""}.${ext}`;
}

const UNNAMED_IMAGE = "image.png";

export function pastedFiles(files: File[], text: string, at = new Date()): NamedFile[] {
  const words = text.trim();
  const pictureOfCopiedText =
    files.length === 1 && files[0]!.name === UNNAMED_IMAGE && words !== "" && words !== UNNAMED_IMAGE;
  if (pictureOfCopiedText) return [];
  return files.map((file, i) => ({
    file,
    name: file.name && file.name !== UNNAMED_IMAGE ? file.name : screenshotName(file, i, at),
  }));
}
