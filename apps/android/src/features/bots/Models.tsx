import { modelOptions } from "@chitti/core/modelSettings.logic";
import type { Bot, ModelSettings } from "@chitti/core/protocol";
import { SlidersHorizontal } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, NavRow, T } from "../../ui/kit";

export function Models({ bot }: { bot: Bot }) {
  const { state, status } = useChitti();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { choices, custom, projectNote } = modelOptions(state, bot);
  const disabled = busy || status !== "online";
  const save = async (models: ModelSettings) => {
    if (disabled) return;
    setBusy(true);
    const receipt = await getClient().send({ type: "bot.update", botId: bot.id, patch: { models } });
    if (receipt.ok) feel.commit();
    setError(receipt.ok ? null : receipt.error);
    setBusy(false);
  };
  return (
    <View>
      <NavRow
        icon={<SlidersHorizontal size={18} color={c.ink2} strokeWidth={1.75} />}
        title="Models"
        line={custom ? "Custom" : "Automatic"}
        expanded={open}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 14 }}>
          <T v="meta" color={c.ink2}>
            Changes apply to the next turn in chat and voice. Active work keeps its settings.
          </T>
          {choices.map((field) => (
            <View key={field.key} style={{ gap: 6 }}>
              {field.key === "computer" && (
                <T v="cap" color={c.ink3}>
                  Workers
                </T>
              )}
              <T v="label">{field.label}</T>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {field.options.map(({ value, label }) => {
                  const selected = value === field.value;
                  return (
                    <Pressable
                      key={value}
                      accessibilityLabel={`${field.label}, ${label}`}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected, disabled }}
                      disabled={disabled}
                      onPress={() => save(field.change(value))}
                      style={{
                        backgroundColor: selected ? c.ink : c.field,
                        borderRadius: 16,
                        minHeight: 44,
                        paddingHorizontal: 12,
                        justifyContent: "center",
                        opacity: disabled ? 0.6 : 1,
                      }}
                    >
                      <T v="meta" color={selected ? c.field : c.ink}>
                        {label}
                      </T>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
          <T v="meta" color={c.ink2}>
            Auto uses availability and usage. {projectNote}
          </T>
          {error && (
            <T v="meta" color={c.need}>
              {error}
            </T>
          )}
          {custom && <Button title="Reset to defaults" onPress={() => save({})} />}
        </View>
      )}
    </View>
  );
}
