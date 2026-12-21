import type { Bot, ScreenAccess } from "@chitti/core/protocol";
import { screenAccessOf, screenControls } from "@chitti/core/screenAccess.logic";
import { ClipboardCheck, Download, Earth, FolderOpen, Globe, Monitor } from "lucide-react-native";
import { Fragment, type ReactNode, useState } from "react";
import { View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { GlassSegments } from "../../ui/GlassSegments";
import { Divider, Section, T } from "../../ui/kit";

const icons = {
  browser: Globe,
  mac: Monitor,
  downloads: Download,
  forms: ClipboardCheck,
  internet: Earth,
  folders: FolderOpen,
};

export function ProfileCard({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return <View style={{ borderRadius: 18, backgroundColor: c.select, overflow: "hidden" }}>{children}</View>;
}

export function RowIcon({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        width: 32,
        height: 32,
        borderRadius: 10,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.field,
        borderWidth: 1,
        borderColor: c.line,
      }}
    >
      {children}
    </View>
  );
}

export function ScreenAccessRows({ access, onPick }: { access: ScreenAccess; onPick: (next: ScreenAccess) => void }) {
  const { c } = useTheme();
  return screenControls(access).map((control, i) => {
    const Icon = icons[control.key];
    return (
      <Fragment key={control.key}>
        {i ? <Divider /> : null}
        <View style={{ paddingVertical: 12, paddingHorizontal: 14, gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <RowIcon>
              <Icon size={16} color={c.ink2} />
            </RowIcon>
            <View style={{ flex: 1 }}>
              <T v="label" style={{ fontSize: 15 }}>
                {control.label}
              </T>
              <T v="meta" color={c.ink3}>
                {control.detail}
              </T>
            </View>
          </View>
          <GlassSegments
            value={control.value}
            onPick={(value) => {
              if (value !== control.value) onPick(control.pick(value));
            }}
            segments={control.options.map((option) => ({
              value: option.value,
              label: option.label,
              a11y: `${control.label}: ${option.label}`,
            }))}
          />
        </View>
      </Fragment>
    );
  });
}

export function BotScreenAccess({ bot }: { bot: Bot }) {
  const { c } = useTheme();
  const { status } = useChitti();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = status === "online";
  const save = async (screenAccess: ScreenAccess) => {
    if (busy || !online) return;
    setBusy(true);
    try {
      const receipt = await getClient().send({ type: "bot.update", botId: bot.id, patch: { screenAccess } });
      if (receipt.ok) feel.commit();
      setError(receipt.ok ? null : receipt.error);
    } catch {
      setError("Couldn't confirm the change. Check it again in a moment.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="On the Mac">
      <ProfileCard>
        <ScreenAccessRows access={screenAccessOf(bot)} onPick={save} />
      </ProfileCard>
      {!online || error ? (
        <T v="meta" color={error ? c.need : c.ink2}>
          {error ?? "Reconnect to change what it can use."}
        </T>
      ) : null}
    </Section>
  );
}
