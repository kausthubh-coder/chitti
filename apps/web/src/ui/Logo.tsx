export function Logo() {
  return (
    <span className="plogo" title="Chitti">
      <img src="/icons/chitti-icon.svg" alt="Chitti" width={36} height={36} />
    </span>
  );
}

export function ChittiMark({ size }: { size: number }) {
  return (
    <svg className="mark" viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <rect width="100" height="100" rx="22" style={{ fill: "var(--ink)" }} />
      <path
        d="M25 50a11 16 0 1 0 22 0a11 16 0 1 0 -22 0ZM31.49 46.96a6.49 6.49 0 1 0 12.98 0a6.49 6.49 0 1 0 -12.98 0ZM53 50a11 16 0 1 0 22 0a11 16 0 1 0 -22 0ZM59.49 46.96a6.49 6.49 0 1 0 12.98 0a6.49 6.49 0 1 0 -12.98 0Z"
        style={{ fill: "var(--bg)" }}
        fillRule="evenodd"
      />
    </svg>
  );
}
