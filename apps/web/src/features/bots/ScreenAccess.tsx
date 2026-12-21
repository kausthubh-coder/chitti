import type { Bot, ScreenAccess } from "@chitti/core/protocol";
import { screenAccessOf, screenControls } from "@chitti/core/screenAccess.logic";
import { SegmentedControl } from "bubli";
import { ClipboardCheck, Download, Earth, FolderOpen, Globe, Monitor } from "lucide-react";
import { useState } from "react";
import { client, useChitti } from "../../lib/store";

const icons = {
  browser: Globe,
  mac: Monitor,
  downloads: Download,
  forms: ClipboardCheck,
  internet: Earth,
  folders: FolderOpen,
};

export function ScreenAccessRows({ access, onPick }: { access: ScreenAccess; onPick: (next: ScreenAccess) => void }) {
  return (
    <>
      {screenControls(access).map((control) => {
        const Icon = icons[control.key];
        return (
          <div className="prrow screen-row" key={control.key}>
            <div className="pr">
              <span className="ic">
                <Icon className="i" aria-hidden />
              </span>
              <span className="grow">
                <b>{control.label}</b>
                <span>{control.detail}</span>
              </span>
            </div>
            <SegmentedControl
              aria-label={control.label}
              value={control.value}
              items={control.options.map((option) => ({ key: option.value, label: option.label }))}
              onValueChange={(value) => {
                if (value !== control.value) onPick(control.pick(value));
              }}
            />
          </div>
        );
      })}
    </>
  );
}

export function BotScreenAccess({ bot }: { bot: Bot }) {
  const { status } = useChitti();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = status === "online";
  const save = async (screenAccess: ScreenAccess) => {
    if (busy || !online) return;
    setBusy(true);
    const receipt = await client.send({ type: "bot.update", botId: bot.id, patch: { screenAccess } });
    setBusy(false);
    setError(receipt.ok ? null : receipt.error);
  };
  return (
    <section className="sec" aria-label="On the Mac">
      <h3>On the Mac</h3>
      <div className="panel">
        <ScreenAccessRows access={screenAccessOf(bot)} onPick={save} />
      </div>
      {!online ? <p className="meta">Reconnect to change what it can use.</p> : null}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
