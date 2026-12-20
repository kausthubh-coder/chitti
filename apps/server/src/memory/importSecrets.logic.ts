const secretLabel =
  /\b(?:passwords?|passwd|pwd|passphrases?|passcodes?|credentials?|pins?|otp|totp|(?:verification|security|recovery|backup|access|login|one[- ]time|auth(?:enticator|entication)?|door|gate|alarm)\s+codes?|(?:api|access|secret|private|signing)\s+keys?|(?:access|refresh|auth(?:entication)?|session|bearer)\s+tokens?|card\s+(?:numbers?|cv[cv])|cv[cv]|client\s+secret)\b/i;
const credentialValue =
  /(?:\b\d{13,19}\b|\b(?:\d{4}[-\s]){3}\d{1,7}\b|\b\d{4}[-\s]\d{6}[-\s]\d{5}\b|\botpauth:\/\/|\b[a-z][a-z\d+.-]*:\/\/[^\s/@:]+:[^\s/@]+@|\bBearer\s+[\w./+=-]{8,}|-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|xox[baprs]-[\w-]{12,}|AKIA[A-Z0-9]{16})\b)/i;

function canonical(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\\u([\da-f]{4})|&#x([\da-f]{1,6});|&#(\d{1,7});/gi, (all, hex, entity, decimal) => {
      const point = decimal ? Number(decimal) : Number.parseInt(hex ?? entity, 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : all;
    })
    .replace(/\p{Cf}/gu, "");
}

const words = (text: string) => text.replace(/(?<=[a-z])(?=[A-Z])/g, " ").replace(/[_-]/g, " ");

const sensitiveValue = (text: string) => /\b\d{6}\b|\b\d{13,19}\b|password|passcode/i.test(text);

export function holdsImportSecret(text: string): boolean {
  const decoded = canonical(text);
  const plain = words(decoded);
  return (
    sensitiveValue(plain) ||
    credentialValue.test(decoded) ||
    secretLabel.test(plain) ||
    /\b(?:code|token|secret)\s*[:=]/i.test(plain) ||
    /^\s*(?:(?:[-*+]|>)\s*)?['"]?\d{4,8}['"]?[,\s]*$/.test(plain)
  );
}

function redactJson(text: string) {
  if (!/^\s*(?:\{|\[)/.test(text)) return;
  try {
    const parsed: unknown = JSON.parse(text);
    let omitted = 0;
    const cleaned = JSON.stringify(parsed, (key, value: unknown) => {
      const sensitiveKey = holdsImportSecret(key) || /^(?:code|token|secret|pass)$/i.test(key);
      const hidden =
        (typeof value === "string" && holdsImportSecret(value)) ||
        (typeof value === "number" && sensitiveValue(String(value)));
      if (!sensitiveKey && !hidden) return value;
      omitted++;
      return undefined;
    });
    return { text: cleaned, omitted };
  } catch {
    return undefined;
  }
}

export function redactImportSource(text: string) {
  const json = redactJson(text);
  if (json) return json;
  const lines: string[] = [];
  let omitted = 0;
  let privateKey = false;
  let awaitingValue = false;
  let table = false;
  let blockIndent: number | undefined;
  for (const raw of text.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const line = raw.trim();
    const decoded = canonical(line);
    const plain = words(decoded);
    if (table && line.includes("|")) continue;
    table = false;
    if (!line) {
      lines.push("");
      continue;
    }
    if (privateKey || /-----BEGIN [\w ]*PRIVATE KEY-----/i.test(decoded)) {
      if (!privateKey) omitted++;
      privateKey = !/-----END [\w ]*PRIVATE KEY-----/i.test(decoded);
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    if (blockIndent !== undefined && indent > blockIndent) continue;
    blockIndent = undefined;
    if (awaitingValue) {
      awaitingValue = false;
      if (!/^[}\]]/.test(line)) continue;
    }
    if (holdsImportSecret(line)) {
      omitted++;
      const label = secretLabel.exec(plain) ?? /\b(?:code|token|secret)\s*(?=[:=])/i.exec(plain);
      if (label) {
        if (line.startsWith("|")) table = true;
        else if (/[:=]\s*[|>][-+]?$/.test(line)) blockIndent = indent;
        else {
          const tail = plain.slice(label.index + label[0].length).replace(/[*'"\s]/g, "");
          if (/^(?:is|below)?[:=]?$/i.test(tail)) awaitingValue = true;
        }
      }
      const sentences = line.split(/(?<=[.!?])\s+(?=\p{Lu})/u);
      const firstSecret = sentences.findIndex(holdsImportSecret);
      if (firstSecret > 0) lines.push(sentences.slice(0, firstSecret).join(" "));
      continue;
    }
    lines.push(raw);
  }
  return { text: lines.join("\n").trim(), omitted };
}
