import { nameOf } from "@chitti/core/bots.logic";
import { fileName, fileType, fileUrl, formatBytes, thumbUrl } from "@chitti/core/files.logic";
import { router, useLocalSearchParams } from "expo-router";
import { Download, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { Badge, KIND_ICON, kindColor } from "../../features/files/FileCards";
import { downloadFile, fileLink, useFileInfo } from "../../features/files/files";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { Button, T } from "../../ui/kit";

export default function FileScreen() {
  const { bot, path } = useLocalSearchParams<{ bot: string; path: string }>();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { state } = useChitti();
  const type = fileType(path);
  const info = useFileInfo(bot, path);
  const page = type?.kind === "page";
  const meta = [
    type && !page ? type.label : null,
    info.status === "ready" && !page ? formatBytes(info.info.size) : null,
    `${nameOf(state, bot)}'s ${page ? "page" : "file"}`,
  ];
  const dark = type?.kind === "video" || type?.kind === "image";
  return (
    <View style={{ flex: 1, backgroundColor: dark ? "#0d0c0b" : c.bg }}>
      <View
        style={{
          paddingTop: insets.top,
          height: 56 + insets.top,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 6,
          backgroundColor: c.bg,
          borderBottomWidth: 1,
          borderBottomColor: c.line,
        }}
      >
        <IconButton label="Close" onPress={() => router.back()}>
          <X size={22} color={c.ink} strokeWidth={1.75} />
        </IconButton>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T v="label" lines={1}>
            {fileName(path)}
          </T>
          <T v="meta" color={c.ink3} lines={1}>
            {meta.filter(Boolean).join(" · ")}
          </T>
        </View>
        {page ? null : (
          <IconButton label="Download" onPress={() => void downloadFile(bot, path).catch(() => {})}>
            <Download size={20} color={c.ink} strokeWidth={1.75} />
          </IconButton>
        )}
      </View>
      <Body bot={bot} path={path} missing={info.status === "missing"} bottom={insets.bottom} />
    </View>
  );
}

function IconButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? c.hover : "transparent",
      })}
    >
      {children}
    </Pressable>
  );
}

function Body({ bot, path, missing, bottom }: { bot: string; path: string; missing: boolean; bottom: number }) {
  const type = fileType(path);
  if (!type || missing) return <Solo bot={bot} path={path} note="This file isn't in the folder anymore." />;
  if (type.kind === "image")
    return (
      <ChittiImage
        path={fileUrl(bot, path)}
        resizeMode="contain"
        accessibilityLabel={fileName(path)}
        style={{ flex: 1, marginBottom: bottom }}
      />
    );
  if (type.kind === "pdf") return <Solo bot={bot} path={path} thumb note="Opens in your phone's PDF viewer." open />;
  if (type.kind === "archive") return <Solo bot={bot} path={path} note="Download it to open it." />;
  const view = type.kind === "slides" || type.kind === "doc" || type.kind === "sheet" ? "preview" : "file";
  return <Web bot={bot} path={path} view={view} dark={type.kind === "video"} bottom={bottom} />;
}

function Web({
  bot,
  path,
  view,
  dark,
  bottom,
}: {
  bot: string;
  path: string;
  view: "file" | "preview";
  dark: boolean;
  bottom: number;
}) {
  const { c } = useTheme();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    fileLink(bot, path, view)
      .then((link) => live && setUrl(link))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [bot, path, view]);
  if (failed) return <Solo bot={bot} path={path} note="Chitti couldn't open this file. Try downloading it." />;
  const background = dark ? "#0d0c0b" : view === "preview" ? c.sunken : "#fff";
  return (
    <View style={{ flex: 1, paddingBottom: bottom, backgroundColor: background }}>
      {url ? (
        <WebView
          source={{ uri: url }}
          style={{ flex: 1, backgroundColor: background }}
          onLoadEnd={() => setLoading(false)}
          onError={() => setFailed(true)}
          allowsFullscreenVideo
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          setSupportMultipleWindows={false}
          javaScriptEnabled
          scalesPageToFit
        />
      ) : null}
      {loading ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
          }}
        >
          <ActivityIndicator color={dark ? "#fff" : c.ink3} />
          {view === "preview" ? (
            <T v="meta" color={c.ink3}>
              Making a preview…
            </T>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Solo({
  bot,
  path,
  note,
  thumb = false,
  open = false,
}: {
  bot: string;
  path: string;
  note: string;
  thumb?: boolean;
  open?: boolean;
}) {
  const { c } = useTheme();
  const type = fileType(path);
  const [opening, setOpening] = useState(false);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 }}>
      {thumb ? (
        <ChittiImage
          path={thumbUrl(bot, path)}
          resizeMode="contain"
          style={{ width: 240, height: 300, borderRadius: 10, backgroundColor: c.sunken }}
        />
      ) : (
        <Badge icon={KIND_ICON[type?.kind ?? "text"]} color={type ? kindColor(type.kind, c) : c.ink3} size={64} />
      )}
      <T v="label" style={{ textAlign: "center" }}>
        {fileName(path)}
      </T>
      <T v="meta" color={c.ink3} style={{ textAlign: "center" }}>
        {note}
      </T>
      {open ? (
        <Button
          primary
          title={opening ? "Opening…" : "Open"}
          disabled={opening}
          onPress={() => {
            setOpening(true);
            void fileLink(bot, path, "file")
              .then((link) => Linking.openURL(link))
              .catch(() => {})
              .finally(() => setOpening(false));
          }}
        />
      ) : (
        <Button title="Download" onPress={() => void downloadFile(bot, path).catch(() => {})} />
      )}
    </View>
  );
}
