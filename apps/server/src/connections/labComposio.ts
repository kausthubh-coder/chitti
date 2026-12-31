import type { Accounts, Connection } from "./accounts.ts";
import { parseToolAddress } from "./apps.logic.ts";

const EXPIRED_AT = Date.parse("2026-12-06T00:00:00Z");
const SEED_CHECKED_AT = Date.parse("2026-12-07T00:00:00Z");
const toolsByToolkit: Record<string, Record<string, string>> = {
  gmail: {
    GMAIL_FETCH_EMAILS: "Find emails in the mailbox.",
    GMAIL_CREATE_EMAIL_DRAFT: "Create a draft email.",
    GMAIL_SEND_EMAIL: "Send an email.",
    GMAIL_DELETE_MESSAGE: "Delete a message.",
  },
  googlecalendar: {
    GOOGLECALENDAR_LIST_EVENTS: "List calendar events.",
    GOOGLECALENDAR_CREATE_EVENT: "Create an event.",
    GOOGLECALENDAR_DELETE_EVENT: "Delete an event.",
  },
  googledrive: {
    GOOGLEDRIVE_LIST_FILES: "List Drive files.",
    GOOGLEDRIVE_CREATE_FILE: "Create a file.",
    GOOGLEDRIVE_ADD_FILE_SHARING_PREFERENCE: "Share a file.",
    GOOGLEDRIVE_DELETE_FILE: "Delete a file.",
  },
  github: {
    GITHUB_LIST_REPOSITORY_ISSUES: "List repository issues.",
    GITHUB_CREATE_AN_ISSUE: "Create an issue.",
    GITHUB_CREATE_AN_ISSUE_COMMENT: "Post a comment.",
  },
  posthog: { POSTHOG_LIST_DASHBOARDS: "List dashboards." },
  convex: { CONVEX_LIST_TABLES: "List tables." },
};

const LAB_MAIL: Record<string, object[]> = {
  work: [{ sender: "billing@studio.example.com", subject: "Invoice 0142 is due Friday" }],
};

export function labComposio(now = Date.now): Accounts {
  let nextId = 0;
  const accounts = new Map<string, Connection>();
  const ready = new Map<string, number>();

  function save(integration: string, name: string, identityLabel: string, status: string, checkedAt: number) {
    const id = `${integration}_lab-${++nextId}`;
    accounts.set(id, { id, name, integration, identityLabel, lastHealth: { status, checkedAt } });
    return id;
  }

  save("gmail", "personal", "kausthubh@example.com", "active", SEED_CHECKED_AT);
  save("gmail", "work", "kausthubh@studio.example.com", "active", SEED_CHECKED_AT);
  save("gmail", "school", "k@school.example.edu", "expired", EXPIRED_AT);
  save("googlecalendar", "kausthubh", "kausthubh@example.com", "expired", EXPIRED_AT);
  save("googledrive", "kausthubh", "kausthubh@example.com", "active", SEED_CHECKED_AT);
  save("github", "main", "kausthubh", "active", SEED_CHECKED_AT);
  save("posthog", "main", "Lab account", "failed", SEED_CHECKED_AT);
  save("convex", "main", "Lab account", "active", SEED_CHECKED_AT);

  return {
    async connections(integrations) {
      for (const [id, at] of ready) {
        if (at > now()) continue;
        const account = accounts.get(id);
        if (account) account.lastHealth = { status: "active", checkedAt: now() };
        ready.delete(id);
      }
      return structuredClone([...accounts.values()].filter((account) => integrations.includes(account.integration)));
    },
    async tools(integration) {
      return Object.entries(toolsByToolkit[integration] ?? {}).map(([slug, description]) => ({
        integration,
        slug,
        description,
      }));
    },
    async schema(integration, slug) {
      const description = toolsByToolkit[integration]?.[slug];
      if (!description) return null;
      return { integration, slug, description, schema: { type: "object", properties: {} } };
    },
    async call(path, _args, signal, beforeDispatch) {
      signal?.throwIfAborted();
      const address = parseToolAddress(path);
      const account = [...accounts.values()].find(
        (entry) => entry.integration === address?.integration && entry.name === address.account,
      );
      if (!account) return { text: "No such account.", isError: true, providerError: { code: "not_connected" } };
      if (account.lastHealth.status === "expired")
        return { text: "Sign in again.", isError: true, providerError: { code: "connection_rejected" } };
      if (account.lastHealth.status !== "active")
        return { text: "Service unavailable.", isError: true, providerError: { status: 503 } };
      beforeDispatch?.(account);
      const data =
        address?.method === "GMAIL_FETCH_EMAILS" ? { messages: LAB_MAIL[account.name] ?? [] } : { lab: true };
      return { text: JSON.stringify(data), isError: false, structuredResult: data };
    },
    async addAccount(integration, name) {
      const old = [...accounts.values()].find((entry) => entry.integration === integration && entry.name === name);
      const id = save(
        integration,
        name,
        old?.identityLabel ?? (integration === "gmail" ? `${name}@example.com` : "Lab account"),
        "initiated",
        now(),
      );
      ready.set(id, now() + 1500);
      return { url: `https://connect.example.test/authorize/${id}`, id };
    },
    async renameAccount(_integration, id, name) {
      const entry = accounts.get(id);
      if (entry) entry.name = name;
    },
    async removeAccount(_integration, id) {
      ready.delete(id);
      accounts.delete(id);
    },
  };
}
