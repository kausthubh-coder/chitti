import { botName } from "@chitti/core/bots.logic";
import type { Bot } from "@chitti/core/protocol";
import type { Look } from "@chitti/core/readyBots.logic";
import { useState } from "react";
import { View } from "react-native";
import { useSave } from "../../lib/useSave";
import { BlobFace } from "../../ui/Avatar";
import { Problem } from "../../ui/rows";
import { ModalSheet } from "../../ui/Sheet";
import { LookPicker } from "./LookPicker";
import { NameField } from "./NameField";

export function BotEdit({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const saved: Look = { color: bot.color, blob: bot.blob, accessory: bot.accessory ?? null };
  const [look, setLook] = useState(saved);
  const [name, setName] = useState(botName(bot));
  const { off, problem, setProblem, save } = useSave();
  const typed = name.trim();
  const renamed = typed !== botName(bot);
  const changed =
    renamed || look.color !== saved.color || look.blob !== saved.blob || look.accessory !== saved.accessory;
  const submit = async () => {
    const patch = { ...look, ...(renamed ? { name: typed } : {}) };
    if (await save({ type: "bot.update", botId: bot.id, patch })) onClose();
  };
  return (
    <ModalSheet
      title="Face and name"
      action={{ label: "Save", ready: changed && !off, run: submit }}
      onClose={onClose}
    >
      <View style={{ alignItems: "center", paddingTop: 26, paddingBottom: 4 }}>
        <BlobFace {...look} face={changed ? "hello" : "resting"} size={150} playful />
        <NameField
          value={name}
          placeholder={bot.id}
          maxLength={40}
          onChangeText={(text) => {
            setName(text);
            setProblem(null);
          }}
        />
        <Problem>{problem}</Problem>
      </View>
      <LookPicker look={look} onPick={setLook} />
    </ModalSheet>
  );
}
