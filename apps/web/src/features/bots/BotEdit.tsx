import { botName } from "@chitti/core/bots.logic";
import type { Bot } from "@chitti/core/protocol";
import type { Look } from "@chitti/core/readyBots.logic";
import { useState } from "react";
import { useSave } from "../../lib/useSave";
import { BlobFace } from "../../ui/Avatar";
import { Problem, Sheet } from "../../ui/kit";
import { LookPicker } from "./LookPicker";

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
    const done =
      !changed ||
      (await save({ type: "bot.update", botId: bot.id, patch: { ...look, ...(renamed ? { name: typed } : {}) } }));
    if (done) onClose();
  };
  return (
    <Sheet
      title="Face and name"
      action={{ label: "Save", ready: changed && !off }}
      onClose={onClose}
      onSubmit={submit}
    >
      <div className="bighead">
        <BlobFace {...look} face={changed ? "hello" : "resting"} size={150} playful />
        <input
          className="namein"
          aria-label="Name"
          value={name}
          placeholder={bot.id}
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setName(event.target.value);
            setProblem(null);
          }}
        />
        <Problem>{problem}</Problem>
      </div>
      <LookPicker look={look} onPick={setLook} />
    </Sheet>
  );
}
