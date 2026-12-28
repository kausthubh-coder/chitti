export function clip(text: string, limit: number, end = "…") {
  return text.length <= limit ? text : text.slice(0, limit - end.length) + end;
}
