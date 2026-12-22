import { nameOf } from "@chitti/core/bots.logic";
import { accountRows } from "@chitti/core/connections.logic";
import { PHONE_PLUGINS, phoneApp } from "@chitti/core/phone.logic";
import { PLUGINS, pluginApp, pluginOn } from "@chitti/core/plugins.logic";
import { type Command, type Rule, RuleDraft, type RuleWhere } from "@chitti/core/protocol";
import {
  kindChoices,
  lastUsed,
  movedTo,
  sentenceIn,
  siteTyped,
  whereChoices,
  whereKey,
} from "@chitti/core/ruleEdit.logic";
import { SAYS_CHOICES, whereText, winsOver } from "@chitti/core/rules.logic";
import { useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { ActRow, Field, Group, PickRow, Problem, Segments, Sheet, SwitchRow } from "../../ui/kit";
import { useConnections } from "../connections/useConnections";
import "./rules.css";

const WEBSITE = "website";
const EVERY_BOT = "";

const choice = (where: RuleWhere) => {
  const words = whereText(where);
  return { value: whereKey(where), label: words[0]!.toUpperCase() + words.slice(1), where };
};

function usePlaces(first: RuleWhere) {
  const { state } = useChitti();
  const accounts = accountRows(useConnections()?.apps ?? []);
  const several = (app: string) => accounts.filter((row) => row.app.key === app).length > 1;
  const apps: RuleWhere[] = [
    ...accounts.flatMap(({ app, account }): RuleWhere[] => [
      { type: "app", app: app.key },
      ...(several(app.key) ? [{ type: "app" as const, app: app.key, account: account.name }] : []),
    ]),
    ...PLUGINS.filter(({ id }) => pluginOn(state, id)).map(({ id }) => ({ type: "app" as const, app: pluginApp(id) })),
    ...PHONE_PLUGINS.map(({ id }) => ({ type: "app" as const, app: phoneApp(id) })),
  ];
  const all = [...whereChoices(first), ...apps.map(choice)];
  return all.filter(({ value }, at) => all.findIndex((other) => other.value === value) === at);
}

export function RuleSheet({
  title = "Rule",
  start,
  rule,
  command = (draft) => ({ type: "rule.save", draft, ...(rule ? { id: rule.id } : {}) }),
  onClose,
  onSaved,
}: {
  title?: string;
  start: RuleDraft;
  rule?: Rule;
  command?: (draft: RuleDraft) => Command;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { state } = useChitti();
  const now = useNow(60_000);
  const { off, problem, save } = useSave();
  const [draft, setDraft] = useState(start);
  const [site, setSite] = useState<string | null>(null);
  const places = usePlaces(start.where);
  const parsed = RuleDraft.safeParse({ ...draft, when: draft.when?.trim() || undefined });
  const ready = parsed.success ? parsed.data : null;
  const stricter = ready && winsOver(state.rules, ready);
  const { kinds, says } = draft;
  const finish = async (change: Command) => {
    if (!(await save(change))) return;
    onSaved?.();
    onClose();
  };
  const moveTo = (value: string) => {
    if (value === WEBSITE) {
      setSite("");
      return setDraft(movedTo(draft, { type: "domain", domain: "" }));
    }
    const place = places.find((each) => each.value === value);
    if (!place) return;
    setSite(null);
    setDraft(movedTo(draft, place.where));
  };
  return (
    <Sheet
      title={title}
      action={{ label: "Save", ready: ready !== null && !stricter && !off }}
      onClose={onClose}
      onSubmit={() => ready && finish(command(ready))}
    >
      <p className="rulesays" aria-live="polite">
        {ready ? sentenceIn(state, ready) : kinds.length ? "Which website?" : "What is it about?"}
      </p>
      <Problem>
        {stricter
          ? `A stricter rule comes first: “${sentenceIn(state, stricter)}”. Change or remove that one to save this.`
          : problem}
      </Problem>
      <Segments
        label="What happens"
        options={SAYS_CHOICES}
        picked={says}
        onPick={(next) => setDraft({ ...draft, says: next, ...(next === "does" ? {} : { inRoutines: undefined }) })}
      />
      <Group label="What">
        <fieldset className="kindchips">
          <legend className="sr">What</legend>
          {kindChoices({ ...draft, kinds: start.where === draft.where ? [...start.kinds, ...kinds] : kinds }).map(
            ({ kind, label }) => (
              <label key={kind}>
                <input
                  type="checkbox"
                  checked={kinds.includes(kind)}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      kinds: event.target.checked ? [...kinds, kind] : kinds.filter((other) => other !== kind),
                    })
                  }
                />
                <span>{label}</span>
              </label>
            ),
          )}
        </fieldset>
      </Group>
      <Group>
        <PickRow
          title="Who"
          name="Who"
          options={[
            { value: EVERY_BOT, label: "Every bot" },
            ...Object.keys(state.bots).map((id) => ({ value: id, label: nameOf(state, id) })),
          ]}
          picked={draft.botId ?? EVERY_BOT}
          onPick={(id) => setDraft({ ...draft, botId: id || null })}
        />
        <PickRow
          title="Where"
          name="Where"
          options={[...places, { value: WEBSITE, label: "On a website…" }]}
          picked={site === null ? whereKey(draft.where) : WEBSITE}
          onPick={moveTo}
        />
        {site === null ? null : (
          <Field
            label="Website"
            inputMode="url"
            placeholder="linkedin.com"
            value={site}
            onChange={(event) => {
              setSite(event.target.value);
              setDraft({ ...draft, where: { type: "domain", domain: siteTyped(event.target.value) } });
            }}
          />
        )}
      </Group>
      <Group>
        <Field
          label="Only if"
          placeholder="Always"
          autoCapitalize="sentences"
          maxLength={300}
          value={draft.when ?? ""}
          onChange={(event) => setDraft({ ...draft, when: event.target.value || undefined })}
        />
      </Group>
      {says === "does" ? (
        <Group help="Off means it still asks when a routine started the work.">
          <SwitchRow
            title="Also in its routines"
            on={draft.inRoutines === true}
            onChange={(on) => setDraft({ ...draft, inRoutines: on ? true : undefined })}
          />
        </Group>
      ) : null}
      {rule ? (
        <Group help={`${lastUsed(rule, now)}.`}>
          <ActRow
            danger
            title="Remove this rule"
            disabled={off}
            onAct={() => finish({ type: "rule.remove", ruleId: rule.id })}
          />
        </Group>
      ) : null}
    </Sheet>
  );
}
