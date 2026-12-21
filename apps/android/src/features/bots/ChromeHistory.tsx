import { BrowserHistory } from "@chitti/core/protocol";
import { History } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useApiResult } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { NavRow, T } from "../../ui/kit";

async function loadHistory(request: (path: string) => Promise<Response>, path: string) {
  const response = await request(path);
  if (response.status === 403) return "private" as const;
  if (!response.ok) throw new Error("Chrome history unavailable");
  return BrowserHistory.parse(await response.json());
}

function HistoryList({ botId }: { botId: string }) {
  const { c } = useTheme();
  const { data: history, failed } = useApiResult(`/api/browsers/${botId}/diagnostics`, 0, loadHistory);
  const line = (text: string) => (
    <T v="meta" color={c.ink2}>
      {text}
    </T>
  );
  if (failed) return line("Couldn’t load Chrome history. Reopen to retry.");
  if (!history) return line("Checking Chrome history…");
  if (history === "private") return line("Open Chitti over Tailscale or on the Mac to see Chrome recovery history.");
  if (!history.length) return line("No Chrome recovery attempts recorded.");
  return (
    <>
      {line(history[0]?.guidance ?? "")}
      {history.map((step, i) => (
        <View key={`${step.at}-${i}`}>
          <T v="cap">
            {step.phase} · {step.outcome.replaceAll("-", " ")}
          </T>
          <T v="meta" color={c.ink3}>
            {new Date(step.at).toLocaleString()} · {step.durationMs} ms
          </T>
        </View>
      ))}
    </>
  );
}

export function ChromeHistory({ botId }: { botId: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <NavRow
        icon={<History size={18} color={c.ink2} strokeWidth={1.75} />}
        title="Chrome recovery history"
        line="What Chitti tried when Chrome stopped answering"
        expanded={open}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <View style={{ gap: 8, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 14 }}>
          <HistoryList botId={botId} />
        </View>
      ) : null}
    </View>
  );
}
