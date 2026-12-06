const CHITTI_TABLE = /^\[mcp_servers\.chitti(?:\.[A-Za-z0-9_-]+)*\]\n(?:(?!\[).*\n?)*/gm;

export function withChittiMcp(before, url, token) {
  const rest = before.replace(CHITTI_TABLE, "").trimEnd();
  return `${rest}${rest ? "\n\n" : ""}[mcp_servers.chitti]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }\nenv_http_headers = { "X-T3-Thread" = "T3CODE_THREAD_ID" }\n`;
}
