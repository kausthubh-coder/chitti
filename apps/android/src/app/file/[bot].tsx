import { nameOf } from "@chitti/core/bots.logic";
import { fileName, fileType, fileUrl, formatBytes, previewable, previewUrl, thumbUrl } from "@chitti/core/files.logic";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { FileButtons, FileNote } from "../../features/files/FileButtons";
import { Badge, KIND_ICON, kindColor } from "../../features/files/FileCards";
import { type FileState, fileLink, useFileActions, useFileInfo } from "../../features/files/files";
import { PhotoViewer } from "../../features/files/PhotoViewer";
import { fetchChitti, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { Button, T } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { Sheet } from "../../ui/Sheet";

const SHOWN = 60_000;
const UNREADABLE = "Chitti couldn't open this file. Try downloading it.";

export default function FileScreen() {
  const { bot, path } = useLocalSearchParams<{ bot: string; path: string }>();
  const type = fileType(path);
  const info = useFileInfo(bot, path);
  if (type?.kind === "image" && type.mime !== "image/svg+xml" && info.status !== "missing")
    return <PhotoViewer bot={bot} path={path} src={type.convert ? previewUrl(bot, path) : fileUrl(bot, path)} />;
  return <FileSheet bot={bot} path={path} info={info} />;
}

function FileSheet({ bot, path, info }: { bot: string; path: string; info: FileState }) {
  const { state } = useChitti();
  const insets = useSafeAreaInsets();
  const actions = useFileActions(bot, path);
  const type = fileType(path);
  const page = type?.kind === "page";
  const meta = [
    type && !page ? type.label : null,
    info.status === "ready" && !page ? formatBytes(info.info.size) : null,
    `${nameOf(state, bot)}'s ${page ? "page" : "file"}`,
  ];
  const missing = !type || info.status === "missing";
  return (
    <Sheet
      title={fileName(path)}
      file={{
        meta: meta.filter(Boolean).join(" · "),
        tools: page || missing ? null : <FileButtons actions={actions} save="Download" />,
      }}
    >
      <View style={{ flex: 1 }}>
        <Body bot={bot} path={path} missing={missing} bottom={insets.bottom} />
        <FileNote note={actions.note} top={8} />
      </View>
    </Sheet>
  );
}

function Body({ bot, path, missing, bottom }: { bot: string; path: string; missing: boolean; bottom: number }) {
  const type = fileType(path);
  if (!type || missing) return <Solo path={path} note="This file isn't in the folder anymore." />;
  if (type.kind === "pdf") return <FirstPage bot={bot} path={path} />;
  if (type.kind === "text") return <Words bot={bot} path={path} bottom={bottom} />;
  const view = previewable(type) ? "preview" : "file";
  return <Web bot={bot} path={path} view={view} dark={type.kind === "video"} bottom={bottom} />;
}

function Words({ bot, path, bottom }: { bot: string; path: string; bottom: number }) {
  const { c } = useTheme();
  const markdown = fileType(path)?.label === "Markdown";
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetchChitti(fileUrl(bot, path))
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((body) => live && setText(body))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [bot, path]);
  if (failed) return <Solo path={path} note={UNREADABLE} />;
  if (text === null) return <ActivityIndicator color={c.ink3} style={{ flex: 1 }} />;
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: bottom + 24 }}>
      {markdown ? (
        <Markdown text={text} color={c.ink} botId={bot} />
      ) : (
        <Text selectable style={{ fontFamily: "monospace", fontSize: 13, lineHeight: 19, color: c.ink }}>
          {text.slice(0, SHOWN)}
        </Text>
      )}
      {text.length > SHOWN && !markdown ? (
        <T v="meta" color={c.ink3} style={{ marginTop: 12 }}>
          This is the start of a long file. Download it to read the rest.
        </T>
      ) : null}
    </ScrollView>
  );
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
  if (failed) return <Solo path={path} note={UNREADABLE} />;
  const background = dark ? "#0e0e0e" : view === "preview" ? c.sunken : "#fff";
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
              {fileType(path)?.kind === "archive" ? "Reading the archive…" : "Making a preview…"}
            </T>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function FirstPage({ bot, path }: { bot: string; path: string }) {
  const { c } = useTheme();
  const [shape, setShape] = useState(0.77);
  const [opening, setOpening] = useState(false);
  const open = () => {
    setOpening(true);
    void fileLink(bot, path, "file")
      .then((link) => Linking.openURL(link))
      .catch(() => {})
      .finally(() => setOpening(false));
  };
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 20 }}>
      <ChittiImage
        path={thumbUrl(bot, path)}
        resizeMode="contain"
        accessibilityLabel="First page"
        onLoad={(e) => setShape(e.nativeEvent.source.width / e.nativeEvent.source.height)}
        style={{
          width: 280,
          maxHeight: "80%",
          aspectRatio: shape,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: c.line,
          backgroundColor: c.sunken,
        }}
      />
      <Button primary title={opening ? "Opening…" : "Open the PDF"} disabled={opening} onPress={open} />
    </View>
  );
}

function Solo({ path, note }: { path: string; note: string }) {
  const { c } = useTheme();
  const type = fileType(path);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 }}>
      <Badge icon={KIND_ICON[type?.kind ?? "text"]} color={type ? kindColor(type.kind, c) : c.ink3} size={64} />
      <T v="meta" color={c.ink3} style={{ textAlign: "center" }}>
        {note}
      </T>
    </View>
  );
}
