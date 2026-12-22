import {
  type FileKind,
  fileName,
  fileType,
  fileUrl,
  formatBytes,
  thumbnailed,
  thumbUrl,
} from "@chitti/core/files.logic";
import type { Tokens } from "@chitti/core/tokens.gen";
import {
  AudioLines,
  Check,
  Download,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FileX,
  type LucideIcon,
  Play,
  Presentation,
  Type,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { T } from "../../ui/kit";
import { openFile, useFileActions, useFileInfo } from "./files";

export const KIND_ICON: Record<FileKind, LucideIcon> = {
  page: FileText,
  image: FileImage,
  video: FileVideo,
  audio: AudioLines,
  pdf: FileText,
  slides: Presentation,
  doc: FileText,
  sheet: FileSpreadsheet,
  text: FileText,
  font: Type,
  archive: FileArchive,
};

export function kindColor(kind: FileKind, c: Tokens): string {
  if (kind === "slides") return c.orange;
  if (kind === "doc") return c.blue;
  if (kind === "sheet") return c.green;
  if (kind === "pdf") return c.pink;
  if (kind === "audio") return c.purple;
  return c.ink3;
}

const WIDTH = 260;

export function FileCards({ botId, paths, mine = false }: { botId: string; paths: string[]; mine?: boolean }) {
  if (!paths.length) return null;
  return (
    <View style={{ alignItems: mine ? "flex-end" : "flex-start", gap: 4, marginTop: mine ? 0 : 4 }}>
      {paths.map((path) => (
        <FileCard key={path} botId={botId} path={path} />
      ))}
    </View>
  );
}

function FileCard({ botId, path }: { botId: string; path: string }) {
  const { c } = useTheme();
  const type = fileType(path);
  const state = useFileInfo(botId, path);
  const { busy, note, save } = useFileActions(botId, path);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [thumbShape, setThumbShape] = useState(0);
  const name = fileName(path);
  const size = state.status === "ready" ? formatBytes(state.info.size) : "";
  if (!type || state.status === "missing")
    return (
      <View
        style={{
          width: WIDTH,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          padding: 10,
          borderRadius: 18,
          backgroundColor: c.bubble,
          opacity: 0.7,
        }}
      >
        <Badge icon={FileX} color={c.ink3} />
        <View style={{ flex: 1 }}>
          <T v="cap" lines={2}>
            {name}
          </T>
          <T v="meta" color={c.ink3}>
            Not in the folder anymore
          </T>
        </View>
      </View>
    );
  const open = () => openFile(botId, path);
  if (type.kind === "image" || type.kind === "video")
    return (
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={type.kind === "video" ? `Play ${name}` : name}
        style={({ pressed }) => ({ borderRadius: 18, overflow: "hidden", opacity: pressed ? 0.85 : 1 })}
      >
        <ChittiImage
          path={type.kind === "image" && !type.convert ? fileUrl(botId, path) : thumbUrl(botId, path)}
          resizeMode="cover"
          style={{ width: 240, height: type.kind === "video" ? 135 : 180, backgroundColor: c.bubble }}
        />
        {type.kind === "video" ? (
          <>
            <View
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: 0,
                right: 0,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "rgba(0,0,0,0.5)",
                }}
              >
                <Play size={20} color="#fff" fill="#fff" style={{ marginLeft: 2 }} />
              </View>
            </View>
            {size ? (
              <View
                style={{
                  position: "absolute",
                  left: 8,
                  bottom: 8,
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 8,
                  backgroundColor: "rgba(0,0,0,0.5)",
                }}
              >
                <T v="cap" color="#fff">
                  {size}
                </T>
              </View>
            ) : null}
          </>
        ) : null}
      </Pressable>
    );
  const thumbHeight = type.kind === "slides" ? (WIDTH * 9) / 16 : WIDTH / 1.6;
  const showThumb = thumbnailed(type) && !thumbFailed;
  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${type.label}${size ? `, ${size}` : ""}`}
      style={({ pressed }) => ({
        width: WIDTH,
        borderRadius: 18,
        overflow: "hidden",
        backgroundColor: c.bubble,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      {showThumb ? (
        <View
          style={{
            height: thumbHeight,
            overflow: "hidden",
            borderWidth: 1,
            borderColor: c.line,
            borderTopLeftRadius: 18,
            borderTopRightRadius: 18,
            backgroundColor: c.sunken,
          }}
        >
          <ChittiImage
            path={thumbUrl(botId, path)}
            resizeMode="cover"
            onLoad={(e) => setThumbShape(e.nativeEvent.source.height / e.nativeEvent.source.width)}
            onError={() => setThumbFailed(true)}
            style={{ width: WIDTH, height: Math.max(thumbHeight, WIDTH * thumbShape) }}
          />
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 10, paddingRight: 4 }}>
        <Badge icon={KIND_ICON[type.kind]} color={kindColor(type.kind, c)} />
        <View style={{ flex: 1 }}>
          <T v="cap" lines={2}>
            {name}
          </T>
          <T v="meta" color={c.ink3}>
            {note?.text ?? (size ? `${type.label} · ${size}` : type.label)}
          </T>
        </View>
        <Pressable
          onPress={save}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Download ${name}`}
          hitSlop={6}
          style={({ pressed }) => ({
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? c.hover : "transparent",
          })}
        >
          {note?.ok ? (
            <Check size={18} color={c.ink2} strokeWidth={2} />
          ) : (
            <Download size={18} color={busy ? c.ink3 : c.ink2} strokeWidth={1.75} />
          )}
        </Pressable>
      </View>
    </Pressable>
  );
}

export function Badge({ icon: Icon, color, size = 34 }: { icon: LucideIcon; color: string; size?: number }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.bubble2,
        borderWidth: 1,
        borderColor: c.line,
      }}
    >
      <Icon size={size * 0.5} color={color} strokeWidth={1.75} />
    </View>
  );
}
