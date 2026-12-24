export type Connection = {
  id: string;
  name: string;
  integration: string;
  identityLabel: string | null;
  lastHealth: HealthVerdict;
};

export type HealthVerdict = { status: string; checkedAt?: number; httpStatus?: number; reason?: string };

export type AccountTool = {
  slug: string;
  integration: string;
  description: string;
  schema?: Record<string, unknown>;
};

export type CallResult = {
  text: string;
  isError: boolean;
  providerError?: { code?: string; status?: number; conflict?: boolean };
  structuredResult?: unknown;
};

export class AliasAlreadyUsed extends Error {}

export class ResultUnconfirmed extends Error {
  constructor(reason: string) {
    super(`Composio didn't confirm the result (${reason}). Check what happened before trying again.`);
  }
}

export function callerMistake(status: number | undefined): boolean {
  return status === 400 || status === 404 || status === 422;
}

export interface Accounts {
  connections(integrations: readonly string[], signal?: AbortSignal): Promise<Connection[]>;
  tools(integration: string, what?: string): Promise<AccountTool[]>;
  schema(integration: string, slug: string): Promise<AccountTool | null>;
  call(
    path: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    beforeDispatch?: (account: Connection) => void,
  ): Promise<CallResult>;
  addAccount(integration: string, name: string): Promise<{ url: string; id?: string }>;
  renameAccount(integration: string, id: string, name: string): Promise<void>;
  removeAccount(integration: string, id: string): Promise<void>;
}
