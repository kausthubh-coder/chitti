import { nameOf } from "@chitti/core/bots.logic";
import { type Command, type Rule, RuleDraft } from "@chitti/core/protocol";
import {
  kindChoices,
  lastUsed,
  movedTo,
  placeChoices,
  saysChoices,
  sentenceIn,
  siteTyped,
  whereKey,
  withOfferedSays,
} from "@chitti/core/ruleEdit.logic";
import { winsOver } from "@chitti/core/rules.logic";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { useChitti, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { useSave } from "../../lib/useSave";
import { T, useFloat } from "../../ui/kit";
import { ActRow, Field, Group, PickRow, Problem, Segments, SwitchRow } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";
import { confirmWithFingerprint } from "../chat/cardParts";
import { useConnectionsView } from "../connections/connectionsApi";

const WEBSITE = "website";
const EVERY_BOT = "";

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
  const [draft, setAnyDraft] = useState(() => withOfferedSays(start));
  const setDraft = (next: RuleDraft) => setAnyDraft(withOfferedSays(next));
  const [site, setSite] = useState<string | null>(null);
  const places = placeChoices(state, useConnectionsView()?.apps ?? [], start.where);
  const parsed = RuleDraft.safeParse({ ...draft, when: draft.when?.trim() || undefined });
  const ready = parsed.success ? parsed.data : null;
  const stricter = ready && winsOver(state.rules, ready);
  const { kinds, says } = draft;
  const finish = async (change: Command, loosens: boolean, reason: string) => {
    if (loosens && !(await confirmWithFingerprint(reason))) return;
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
    <ModalSheet
      title={title}
      action={{
        label: "Save",
        ready: ready !== null && !stricter && !off,
        run: () => ready && finish(command(ready), says === "does", sentenceIn(state, ready)),
      }}
      onClose={onClose}
    >
      <View accessibilityLiveRegion="polite">
        <T style={{ paddingHorizontal: 4, fontFamily: FONTS.semibold, fontSize: 20, lineHeight: 27 }}>
          {ready ? sentenceIn(state, ready) : kinds.length ? "Which website?" : "What is it about?"}
        </T>
      </View>
      <Problem>
        {stricter
          ? `A stricter rule comes first: “${sentenceIn(state, stricter)}”. Change or remove that one to save this.`
          : problem}
      </Problem>
      <Segments
        wide
        label="What happens"
        options={saysChoices(draft)}
        picked={says}
        onPick={(next) => setDraft({ ...draft, says: next, ...(next === "does" ? {} : { inRoutines: undefined }) })}
      />
      <Group label="What">
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingVertical: 14 }}>
          {kindChoices({ ...draft, kinds: start.where === draft.where ? [...start.kinds, ...kinds] : kinds }).map(
            ({ kind, label }) => (
              <KindChip
                key={kind}
                label={label}
                on={kinds.includes(kind)}
                onChange={(on) =>
                  setDraft({ ...draft, kinds: on ? [...kinds, kind] : kinds.filter((other) => other !== kind) })
                }
              />
            ),
          )}
        </View>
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
            onChangeText={(typed) => {
              setSite(typed);
              setDraft({ ...draft, where: { type: "domain", domain: siteTyped(typed) } });
            }}
          />
        )}
      </Group>
      <Group>
        <Field
          label="Only if"
          placeholder="Always"
          autoCorrect
          maxLength={300}
          multiline
          value={draft.when ?? ""}
          onChangeText={(when) => setDraft({ ...draft, when: when || undefined })}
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
            onAct={() =>
              finish(
                { type: "rule.remove", ruleId: rule.id },
                rule.says !== "does",
                `Remove: ${sentenceIn(state, rule)}`,
              )
            }
          />
        </Group>
      ) : null}
    </ModalSheet>
  );
}

function KindChip({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  const { c } = useTheme();
  const float = useFloat();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onChange(!on);
      }}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      hitSlop={4}
      style={[
        { paddingVertical: 9, paddingHorizontal: 15, borderRadius: 20, backgroundColor: on ? c.me : c.field },
        on ? null : float,
      ]}
    >
      <T v="label" color={on ? c.onMe : c.ink2} style={{ fontSize: 15, lineHeight: 20 }}>
        {label}
      </T>
    </Pressable>
  );
}
