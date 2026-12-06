const CODE_LETTERS = /[^0-9A-HJKMNP-TV-Z]/g;

export function formatEnrollmentCode(typed: string) {
  const letters = typed.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(CODE_LETTERS, "").slice(0, 16);
  return letters.match(/.{1,4}/g)?.join("-") ?? "";
}

export const ENROLLMENT_CODE_LENGTH = 19;

export function countdownLabel(expiresAt: number, now: number) {
  const seconds = Math.max(0, Math.floor((expiresAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
