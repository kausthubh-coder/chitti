import { useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { TYPE, useTheme } from "../lib/theme";
import { T } from "./kit";
import { Help, TextButton } from "./rows";

const NEAR = 500;

export function WriteCard({
  label,
  text,
  onSave,
  max,
  empty = "Tap to write",
  help,
  oneLine = false,
  required = false,
}: {
  label: string;
  text: string;
  onSave: (text: string) => Promise<boolean>;
  max?: number;
  empty?: string;
  help?: string;
  oneLine?: boolean;
  required?: boolean;
}) {
  const { c } = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const saving = useRef(false);
  const over = draft !== null && max !== undefined ? draft.trim().length - max : 0;
  const finish = async () => {
    if (draft === null || saving.current || over > 0) return;
    const next = draft.trim();
    if (next === text || (required && !next)) return setDraft(null);
    saving.current = true;
    const saved = await onSave(next);
    saving.current = false;
    if (saved) setDraft(null);
  };
  const card = {
    borderRadius: 20,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.line,
    paddingHorizontal: 16,
    paddingTop: 11,
    paddingBottom: 12,
  } as const;
  return (
    <View>
      {draft === null ? (
        <Pressable
          onPress={() => setDraft(text)}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${text || empty}`}
          accessibilityHint="Edits it"
          style={({ pressed }) => [card, { gap: 3, opacity: pressed ? 0.7 : 1 }]}
        >
          <T v="cap" color={c.ink3}>
            {label}
          </T>
          <T lines={8} color={text ? c.ink : c.ink3} style={{ lineHeight: 22 }}>
            {text || empty}
          </T>
        </Pressable>
      ) : (
        <View style={[card, { boxShadow: `inset 0 0 0 2px ${c.ink}` }]}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 3 }}>
            <T v="cap" color={c.ink3}>
              {label}
            </T>
            <TextButton title="Done" onPress={finish} off={over > 0} />
          </View>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onBlur={finish}
            onSubmitEditing={oneLine ? finish : undefined}
            autoFocus
            multiline={!oneLine}
            scrollEnabled={!oneLine}
            returnKeyType={oneLine ? "done" : undefined}
            placeholder={empty}
            placeholderTextColor={c.ink3}
            cursorColor={c.ink}
            selectionHandleColor={c.ink}
            accessibilityLabel={label}
            style={[
              TYPE.body,
              { color: c.ink, lineHeight: 22, padding: 0, maxHeight: 340, minHeight: oneLine ? 24 : 66 },
              oneLine ? null : { textAlignVertical: "top" },
            ]}
          />
        </View>
      )}
      {over > 0 ? (
        <Help bad>{`${over.toLocaleString("en-US")} over. Shorten it to save.`}</Help>
      ) : draft !== null && max !== undefined && -over < NEAR ? (
        <Help>{`${-over} left`}</Help>
      ) : draft !== null && help ? (
        <Help>{help}</Help>
      ) : null}
    </View>
  );
}
