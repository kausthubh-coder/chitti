import { mcpIdOf } from "@chitti/core/mcp.logic";
import { counted, safeName } from "../tools/subject.logic.ts";
import type { ToolAddress } from "./apps.logic.ts";

type Place = ["arguments" | "result", ...string[]];
type Subject = { count: Place; of: string } | { name: Place[] };

const title: Subject = { name: [["arguments", "title"]] };
const event: Subject = {
  name: [
    ["arguments", "summary"],
    ["result", "summary"],
  ],
};
const emailsFound: Subject = { count: ["result", "messages"], of: "email" };
const emailsPicked: Subject = { count: ["arguments", "messageIds"], of: "email" };
const eventsFound: Subject = { count: ["result", "items"], of: "event" };
const filesFound: Subject = { count: ["result", "files"], of: "file" };

const SUBJECTS = new Map<string, Subject>([
  ["GMAIL_FETCH_EMAILS", emailsFound],
  ["GMAIL_LIST_MESSAGES", emailsFound],
  ["GMAIL_FETCH_MESSAGE_BY_THREAD_ID", emailsFound],
  ["GMAIL_LIST_THREADS", { count: ["result", "threads"], of: "email thread" }],
  ["GMAIL_LIST_DRAFTS", { count: ["result", "drafts"], of: "draft" }],
  ["GMAIL_BATCH_MODIFY_MESSAGES", emailsPicked],
  ["GMAIL_BATCH_DELETE_MESSAGES", emailsPicked],
  ["GOOGLEDRIVE_LIST_FILES", filesFound],
  ["GOOGLEDRIVE_FIND_FILE", filesFound],
  ["GOOGLEDRIVE_FIND_FOLDER", { count: ["result", "files"], of: "folder" }],
  ["GOOGLEDRIVE_GET_FILE_METADATA", { name: [["result", "name"]] }],
  ["GOOGLEDRIVE_DOWNLOAD_FILE", { name: [["result", "downloaded_file_content", "name"]] }],
  ["GOOGLEDRIVE_CREATE_FILE", { name: [["arguments", "name"]] }],
  ["GOOGLEDRIVE_CREATE_FOLDER", { name: [["arguments", "name"]] }],
  ["GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", { name: [["arguments", "file_name"]] }],
  ["GOOGLEDRIVE_COPY_FILE", { name: [["arguments", "new_title"]] }],
  ["GOOGLECALENDAR_EVENTS_LIST", eventsFound],
  ["GOOGLECALENDAR_LIST_EVENTS", eventsFound],
  ["GOOGLECALENDAR_FIND_EVENT", { count: ["result", "event_data", "event_data"], of: "event" }],
  ["GOOGLECALENDAR_EVENTS_GET", { name: [["result", "summary"]] }],
  ["GOOGLECALENDAR_CREATE_EVENT", event],
  ["GOOGLECALENDAR_UPDATE_EVENT", event],
  ["GOOGLECALENDAR_PATCH_EVENT", event],
  ["GOOGLEDOCS_CREATE_DOCUMENT", title],
  ["GOOGLEDOCS_CREATE_DOCUMENT_MARKDOWN", title],
  ["GOOGLEDOCS_COPY_DOCUMENT", title],
  ["GOOGLEDOCS_GET_DOCUMENT_BY_ID", { name: [["result", "title"]] }],
  ["GOOGLESHEETS_CREATE_GOOGLE_SHEET1", title],
  ["GOOGLESHEETS_GET_SPREADSHEET_INFO", { name: [["result", "properties", "title"]] }],
  ["NOTION_CREATE_NOTION_PAGE", title],
  ["NOTION_CREATE_DATABASE", title],
  ["NOTION_DUPLICATE_PAGE", title],
  ["NOTION_SEARCH_NOTION_PAGE", { count: ["result", "results"], of: "page" }],
]);

const repo: Subject = { name: [["arguments", "repo"]] };

const field = (value: unknown, key: string): unknown =>
  value && typeof value === "object" && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;

export function accountSubject(
  { app, method }: Pick<ToolAddress, "app" | "method">,
  args: Record<string, unknown>,
  result?: unknown,
): string | undefined {
  if (mcpIdOf(app)) return undefined;
  const subject = SUBJECTS.get(method) ?? (app === "github" ? repo : undefined);
  if (!subject) return undefined;
  const at = ([from, ...keys]: Place) =>
    keys.reduce(field, from === "arguments" ? args : (field(result, "response_data") ?? result));
  if ("count" in subject) return counted(at(subject.count), subject.of);
  for (const place of subject.name) {
    const value = at(place);
    if (value !== undefined) return safeName(value);
  }
  return undefined;
}
