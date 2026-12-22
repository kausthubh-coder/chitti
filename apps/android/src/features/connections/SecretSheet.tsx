import { useEffect, useState } from "react";
import { AppState, Linking, View } from "react-native";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { Big, Field, Group, Problem } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";

export function useClearOnLeave(clear: () => void) {
  useEffect(() => {
    const leaving = AppState.addEventListener("change", (state) => state !== "active" && clear());
    return () => leaving.remove();
  });
}

export function SecretSheet({
  title,
  setup,
  open,
  field,
  placeholder,
  max,
  save,
  onClose,
}: {
  title: string;
  setup: { url: string; steps: string[] };
  open: string;
  field: string;
  placeholder?: string;
  max: number;
  save: (secret: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const { c } = useTheme();
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useClearOnLeave(() => setSecret(""));
  const submit = async () => {
    const typed = secret;
    setSecret("");
    setBusy(true);
    setProblem(null);
    const failed = await save(typed);
    setBusy(false);
    if (failed) setProblem(failed);
    else onClose();
  };
  return (
    <ModalSheet
      title={title}
      action={{ label: "Connect", ready: !busy && secret.trim().length > 0, run: submit }}
      onClose={onClose}
    >
      <View style={{ gap: 8, paddingHorizontal: 4 }}>
        {setup.steps.map((step, index) => (
          <View key={step} style={{ flexDirection: "row", gap: 10 }}>
            <T color={c.ink3} style={{ width: 16 }}>
              {`${index + 1}.`}
            </T>
            <T color={c.ink2} style={{ flex: 1 }}>
              {step}
            </T>
          </View>
        ))}
      </View>
      <Big look="quiet" title={open} onPress={() => Linking.openURL(setup.url)} />
      <Group help={busy ? "Checking it…" : "Kept in the Mac's keychain. You do this once."}>
        <Field
          label={field}
          value={secret}
          onChangeText={setSecret}
          secureTextEntry
          placeholder={placeholder}
          maxLength={max}
        />
      </Group>
      <Problem>{problem}</Problem>
    </ModalSheet>
  );
}
