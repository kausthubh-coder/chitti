import { type Routine, RoutineRuns, WebhookDetails, WebhookProvider } from "@chitti/core/protocol";
import { type FormEvent, useState } from "react";
import { useChitti } from "../../lib/store";

function RoutineDetails({ routine }: { routine: Routine }) {
  const [provider, setProvider] = useState<WebhookProvider>(routine.webhook?.provider ?? "github");
  const [webhook, setWebhook] = useState<WebhookDetails | null>(null);
  const [creating, setCreating] = useState(false);
  const [webhookError, setWebhookError] = useState("");
  const [history, setHistory] = useState<RoutineRuns | null>(null);
  const [loading, setLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const path = `/api/routines/${encodeURIComponent(routine.id)}`;

  async function createWebhook(event: FormEvent) {
    event.preventDefault();
    setCreating(true);
    setWebhook(null);
    setWebhookError("");
    try {
      const response = await fetch(`${path}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-chitti": "1" },
        body: JSON.stringify({ provider }),
      });
      if (!response.ok) throw new Error();
      setWebhook(WebhookDetails.parse(await response.json()));
    } catch {
      setWebhookError("Couldn't create the webhook.");
    } finally {
      setCreating(false);
    }
  }

  async function loadHistory(before: string | null = null) {
    setLoading(true);
    setHistoryError("");
    try {
      const response = await fetch(`${path}/runs${before ? `?before=${encodeURIComponent(before)}` : ""}`);
      if (!response.ok) throw new Error();
      const page = RoutineRuns.parse(await response.json());
      setHistory((previous) => (before ? { ...page, runs: [...(previous?.runs ?? []), ...page.runs] } : page));
    } catch {
      setHistoryError("Couldn't load run history.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {routine.webhook?.github || routine.webhook?.provisioning ? (
        <p>
          {routine.webhook.github
            ? `GitHub webhook for ${routine.webhook.github.repo}`
            : "Setting up the GitHub webhook…"}
        </p>
      ) : (
        <form onSubmit={createWebhook}>
          <label>
            Webhook provider{" "}
            <select value={provider} onChange={(event) => setProvider(WebhookProvider.parse(event.target.value))}>
              <option value="github">GitHub</option>
              <option value="generic">Generic webhook</option>
            </select>
          </label>{" "}
          <button type="submit" disabled={creating}>
            {routine.webhook ? "Replace webhook" : "Add webhook"}
          </button>
          {routine.webhook ? <p>Replacing the webhook disables its previous URL and secret.</p> : null}
          {webhookError ? <p role="alert">{webhookError}</p> : null}
        </form>
      )}
      {webhook ? (
        <div>
          <p>Copy the secret before closing this routine. It is shown once.</p>
          <p>
            URL <code>{webhook.url}</code>
          </p>
          <p>
            Secret <code>{webhook.secret}</code>
          </p>
          <button type="button" onClick={() => setWebhook(null)}>
            Hide secret
          </button>
        </div>
      ) : null}
      <h4>Run history</h4>
      <button type="button" onClick={() => loadHistory()} disabled={loading}>
        {history ? "Refresh runs" : "Load runs"}
      </button>
      {historyError ? <p role="alert">{historyError}</p> : null}
      {history && !history.runs.length ? <p>No runs yet.</p> : null}
      <ol>
        {history?.runs.map((run) => (
          <li key={run.id}>
            <p>
              {new Date(run.startedAt).toLocaleString()} · {run.outcome?.status ?? "running"}
            </p>
            <ul>
              {run.causes.map(({ type, sourceId }) => (
                <li key={sourceId}>
                  {type} · {sourceId}
                </li>
              ))}
              {run.steps.map(({ summary, at }, i) => (
                <li key={`${at}:${i}`}>{summary}</li>
              ))}
            </ul>
            {run.outcome ? <p>{run.outcome.reason}</p> : null}
          </li>
        ))}
      </ol>
      {history?.before ? (
        <button type="button" onClick={() => loadHistory(history.before)} disabled={loading}>
          Older runs
        </button>
      ) : null}
    </>
  );
}

export function RoutinesPage({ phone }: { phone: boolean }) {
  const { state } = useChitti();
  const [routineId, selectRoutine] = useState("");
  const routines = Object.values(state.routines);
  const selected = state.routines[routineId];
  return (
    <div className="page">
      <h2 hidden={phone}>Routines</h2>
      {routines.length ? (
        <label>
          Routine{" "}
          <select value={selected?.id ?? ""} onChange={(event) => selectRoutine(event.target.value)}>
            <option value="">Choose a routine</option>
            {routines.map((routine) => (
              <option key={routine.id} value={routine.id}>
                {routine.title} · {routine.botId}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>No routines yet.</p>
      )}
      {selected ? <RoutineDetails key={selected.id} routine={selected} /> : null}
    </div>
  );
}
