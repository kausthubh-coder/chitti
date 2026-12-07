import { ApprovalHistory } from "./protocol.ts";

export const APPROVAL_PAGE_SIZE = 50;

export async function readApprovalHistory(request: (path: string) => Promise<Response>, limit: number) {
  const records: ApprovalHistory["records"] = [];
  let weekly: ApprovalHistory["weekly"];
  let next: number | null = null;
  do {
    const size = Math.min(100, limit - records.length);
    const response = await request(`/api/approvals?limit=${size}${next === null ? "" : `&before=${next}`}`);
    if (!response.ok) throw new Error(`Chitti answered ${response.status}`);
    const page = ApprovalHistory.parse(await response.json());
    records.push(...page.records);
    if (next === null) weekly = page.weekly;
    next = page.next;
  } while (next !== null && records.length < limit);
  return { records, weekly, next };
}
