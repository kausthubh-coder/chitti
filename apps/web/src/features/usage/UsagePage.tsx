import { nameOf } from "@chitti/core/bots.logic";
import { movedTo, type PlanWindow, resetLabel, windowWords } from "@chitti/core/plans.logic";
import type { SubscriptionAction, SubscriptionsView } from "@chitti/core/protocol";
import { folderName, type LoginView, loginLine, loginStatus } from "@chitti/core/subscriptions.logic";
import { GripVertical, Plus } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { Brand } from "../../ui/Brand";
import { ActRow, Alert, Field, Group, Problem, Row, Sheet } from "../../ui/kit";
import { deviceRequest } from "../devices/request";
import { Frame } from "../settings/Frame";
import "./usage.css";

type UsageView = {
  codex: {
    windows: PlanWindow[];
    share: { mine: number; friend: number; unknown: number; parts: { who: string; pct: number }[] } | null;
  };
};
type Part = { name: string; color: string; percent: number };
type Act = (action: SubscriptionAction) => Promise<boolean>;

const PROVIDER = { claude: "Claude", codex: "ChatGPT" } as const;
const PLACE = ["First", "Next"];

export const usePlans = () => useRestView<SubscriptionsView>("subscriptions", "/api/subscriptions");

export function UsagePage() {
  const { state } = useChitti();
  const now = useNow(60_000);
  const { data, failed, retry } = usePlans();
  const usage = useRestView<UsageView>("usage", "/api/usage").data;
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const plans = data?.subscriptions ?? [];
  const ids = plans.map(({ id }) => id);
  const act: Act = async (action) => {
    setBusy(true);
    setProblem(null);
    try {
      await deviceRequest("/api/subscriptions", "POST", action);
      return true;
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Couldn't reach Chitti. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const move = (id: string, to: number) => {
    const next = movedTo(ids, id, to);
    if (next.join() !== ids.join()) void act({ type: "order", ids: next });
  };
  const share = usage?.codex.share;
  const main = usage?.codex.windows[0];
  const partsOf = (plan: LoginView, window: PlanWindow): Part[] | null => {
    if (plan.id !== "codex" || window.id !== main?.id || !share) return null;
    const mine = share.parts.map(({ who, pct }) => ({
      name: nameOf(state, who),
      color: state.bots[who]?.bot.color ?? "ink2",
      percent: pct,
    }));
    const known = mine.reduce((sum, { percent }) => sum + percent, 0);
    const rest = Math.max(0, window.usedPercent - known);
    return rest >= 1 ? [...mine, { name: "Everyone else", color: "ink3", percent: rest }] : mine;
  };
  return (
    <Frame title="Usage">
      <p className="lead">
        Bots use the first plan until it runs out, then the next.{plans.length > 1 ? " Drag to change the order." : ""}
      </p>
      <div className="plans" ref={list}>
        {plans.map((plan, index) => (
          <Plan
            key={plan.id}
            plan={plan}
            place={plans.length > 1 ? (PLACE[index] ?? "Then") : null}
            now={now}
            busy={busy}
            partsOf={partsOf}
            act={act}
            alone={plans.length === 1}
            onNudge={(by) => move(plan.id, index + by)}
            onDrop={(y) => {
              const cards = [...(list.current?.children ?? [])];
              const above = cards.filter((card, at) => {
                const box = card.getBoundingClientRect();
                return at !== index && box.top + box.height / 2 < y;
              }).length;
              move(plan.id, above);
            }}
          />
        ))}
      </div>
      {failed && !data ? (
        <Group>
          <ActRow title="Couldn't load your plans. Try again" onAct={retry} />
        </Group>
      ) : null}
      <Problem>{problem}</Problem>
      <Group help={share ? "What each bot used is an estimate. Your own coding threads count too." : undefined}>
        <ActRow icon={Plus} title="Add a plan" disabled={!data} onAct={() => setAdding(true)} />
      </Group>
      {adding && data ? (
        <AddPlan
          found={data.found}
          busy={busy}
          problem={problem}
          onClose={() => setAdding(false)}
          onAdd={async (action) => {
            if (await act(action)) setAdding(false);
          }}
        />
      ) : null}
    </Frame>
  );
}

function Plan({
  plan,
  place,
  now,
  busy,
  alone,
  partsOf,
  act,
  onNudge,
  onDrop,
}: {
  plan: LoginView;
  place: string | null;
  now: number;
  busy: boolean;
  alone: boolean;
  partsOf: (plan: LoginView, window: PlanWindow) => Part[] | null;
  act: Act;
  onNudge: (by: -1 | 1) => void;
  onDrop: (y: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [drag, setDrag] = useState<{ from: number; by: number } | null>(null);
  const status = loginStatus(plan, (at) => resetLabel(at, now));
  const grip = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrag({ from: event.clientY, by: 0 });
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => drag && setDrag({ ...drag, by: event.clientY - drag.from }),
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const moved = drag && Math.abs(drag.by) > 8;
      setDrag(null);
      if (moved) onDrop(event.clientY);
    },
    onPointerCancel: () => setDrag(null),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      onNudge(event.key === "ArrowUp" ? -1 : 1);
    },
  };
  return (
    <section
      className={`gcard plan${drag ? " held" : ""}`}
      aria-label={plan.name}
      style={drag ? { transform: `translateY(${drag.by}px)` } : undefined}
    >
      <div className="gr br">
        <button type="button" className="planname" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Brand name={plan.harness} />
          <span className="rt">
            <b>{plan.name}</b>
            {status ? (
              <small className="bad">{status}</small>
            ) : (
              <small>{loginLine(plan) || (plan.name === PROVIDER[plan.harness] ? null : PROVIDER[plan.harness])}</small>
            )}
          </span>
          {place ? <span className="rv">{place}</span> : null}
        </button>
        {place ? (
          <button
            type="button"
            className="grip"
            aria-label={`Move ${plan.name}. Use the up and down arrow keys`}
            disabled={busy}
            {...grip}
          >
            <GripVertical className="i" aria-hidden />
          </button>
        ) : null}
      </div>
      {plan.signIn ? <SignInSteps plan={plan} act={act} busy={busy} /> : null}
      {plan.windows.map((window) => (
        <Meter key={window.id} window={window} parts={partsOf(plan, window)} now={now} />
      ))}
      {open || (plan.signedIn === false && !plan.signIn) ? (
        <ActRow title="Sign in again" disabled={busy} onAct={() => act({ type: "sign-in", id: plan.id })} />
      ) : null}
      {open && !alone ? <ActRow title="Remove this plan" disabled={busy} onAct={() => setRemoving(true)} /> : null}
      {removing ? (
        <Alert
          art={<Brand name={plan.harness} />}
          title={`Remove ${plan.name}?`}
          act="Remove"
          busy={busy}
          onClose={() => setRemoving(false)}
          onAct={async () => {
            if (await act({ type: "remove", id: plan.id })) setRemoving(false);
          }}
        >
          Bots stop using it. It stays signed in on the Mac, so you can add it back.
        </Alert>
      ) : null}
    </section>
  );
}

function Meter({ window, parts, now }: { window: PlanWindow; parts: Part[] | null; now: number }) {
  const used = Math.round(window.usedPercent);
  const reset = resetLabel(window.resetsAt, now);
  return (
    <div className="meter">
      <div>
        <b>
          {used}% {windowWords(window.label)}
        </b>
        {reset ? <span>Resets {reset}</span> : null}
      </div>
      <div className="bar" aria-hidden="true">
        {(parts ?? [{ name: "used", color: "ink2", percent: Math.min(100, used) }]).map(({ name, color, percent }) => (
          <i key={name} style={{ width: `${percent}%`, background: `var(--${color})` }} />
        ))}
      </div>
      {parts ? (
        <p>
          {parts.map(({ name, color, percent }) => (
            <span key={name}>
              <i style={{ background: `var(--${color})` }} />
              {name} {Math.round(percent)}%
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

function SignInSteps({ plan, act, busy }: { plan: LoginView; act: Act; busy: boolean }) {
  const { url, code } = plan.signIn!;
  const provider = PROVIDER[plan.harness];
  const finish = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const pasted = String(new FormData(form).get("code") ?? "");
    form.reset();
    void act({ type: "code", id: plan.id, code: pasted });
  };
  return (
    <form className="plansign" onSubmit={finish}>
      <p>
        {code
          ? `Open ${provider}'s page and enter this code. This finishes by itself.`
          : `Open ${provider}'s page and sign in. It gives you a code to paste here.`}
      </p>
      {code ? <code>{code}</code> : null}
      <a className="kbig quiet" href={url} target="_blank" rel="noreferrer">
        Open {provider}'s page
      </a>
      {code ? null : (
        <>
          <Field label={`Code from ${provider}`} name="code" type="password" required maxLength={4096} />
          <button type="submit" className="kbig" disabled={busy}>
            {busy ? "Checking…" : "Finish"}
          </button>
        </>
      )}
    </form>
  );
}

function AddPlan({
  found,
  busy,
  problem,
  onAdd,
  onClose,
}: {
  found: SubscriptionsView["found"];
  busy: boolean;
  problem: string | null;
  onAdd: (action: SubscriptionAction) => void;
  onClose: () => void;
}) {
  const row = (harness: LoginView["harness"], title: string, sub: string, label: string, folder?: string) => (
    <Row
      key={folder ?? harness}
      brand={harness}
      title={title}
      sub={sub}
      end={
        <button
          type="button"
          className="ksmall"
          disabled={busy}
          aria-label={`${label}: ${title}`}
          onClick={() => onAdd({ type: "add", harness, ...(folder ? { folder } : {}) })}
        >
          {label}
        </button>
      }
    />
  );
  return (
    <Sheet title="Add a plan" onClose={onClose}>
      <Group help="Each sign-in stays in its own folder on the Mac. Chitti never shows its token.">
        {found.map(({ harness, folder }) =>
          row(harness, folderName(folder), "Already signed in on this Mac", "Use it", folder),
        )}
        {row("claude", "Claude", "Pro, Max or Team", "Sign in")}
        {row("codex", "ChatGPT", "Plus or Pro", "Sign in")}
      </Group>
      <Problem>{problem}</Problem>
    </Sheet>
  );
}
