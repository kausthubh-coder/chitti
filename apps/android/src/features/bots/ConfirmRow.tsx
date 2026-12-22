import type { Command } from "@chitti/core/protocol";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, SettingRow, T } from "../../ui/kit";

export function ConfirmRow({
  label,
  title,
  line,
  act,
  danger = false,
  command,
  onDone,
}: {
  label: string;
  title: string;
  line: string;
  act: string;
  danger?: boolean;
  command: Command;
  onDone: () => void;
}) {
  const { c } = useTheme();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming)
    return (
      <Pressable
        onPress={() => setConfirming(true)}
        accessibilityRole="button"
        android_ripple={{ color: c.line2 }}
        style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16 }}
      >
        <T v="label" color={danger ? c.bad : c.ink}>
          {label}
        </T>
      </Pressable>
    );
  return (
    <SettingRow title={title} line={error ?? line} stack>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <Button
          small
          quiet
          title="Cancel"
          onPress={() => {
            setConfirming(false);
            setError(null);
          }}
        />
        <Button
          small
          primary
          title={act}
          accessibilityLabel={title}
          onPress={async () => {
            feel.warn();
            const receipt = await getClient().send(command);
            if (!receipt.ok) return setError(receipt.error);
            setConfirming(false);
            onDone();
          }}
        />
      </View>
    </SettingRow>
  );
}
