import { quoteOf, type Talk } from "@chitti/core/chat.logic";
import type { Attachment, PagePart } from "@chitti/core/protocol";
import { skillQuery } from "@chitti/core/skillMenu.logic";
import { launchImageLibraryAsync } from "expo-image-picker";
import { useFocusEffect } from "expo-router";
import { ArrowUp, AudioLines, LayoutPanelTop, Plus, X } from "lucide-react-native";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { fetchChitti } from "../../lib/store";
import { FONTS, TYPE, useTheme } from "../../lib/theme";
import { EdgeFade } from "../../ui/EdgeFade";
import { Fab, T, useFloat, usePill, usePress } from "../../ui/kit";
import { sendMessage } from "./outbox";
import { SkillMenu, useSkillOptions } from "./SkillMenu";
import { attachmentUpload } from "./upload.logic";

const drafts = new Map<string, string>();

type Pending = Attachment & { uri: string };
const pendingDrafts = new Map<string, Pending[]>();

export function setDraft(botId: string, text: string) {
  drafts.set(botId, text);
}

const toWrite = new Set<string>();

export function startWriting(botId: string, text: string) {
  setDraft(botId, text);
  toWrite.add(botId);
}

export function Composer({
  botId,
  name,
  onHeight,
  replying,
  onCancelReply,
  onCall,
  part,
  onCancelPart,
  above,
  hidden = false,
}: {
  botId: string;
  name: string;
  onHeight: (height: number) => void;
  replying: Talk | null;
  onCancelReply: () => void;
  onCall: (() => void) | null;
  part?: PagePart | null;
  onCancelPart?: () => void;
  above?: ReactNode;
  hidden?: boolean;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const pill = usePill();
  const squish = usePress();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(() => drafts.get(botId) ?? "");
  const [pending, setPending] = useState<Pending[]>(() => pendingDrafts.get(botId) ?? []);
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<TextInput>(null);
  const skillPrefix = skillQuery(text);
  const skills = useSkillOptions(botId, skillPrefix);
  useEffect(() => {
    if (replying) input.current?.focus();
  }, [replying]);
  useFocusEffect(
    useCallback(() => {
      if (!toWrite.delete(botId)) return;
      setText(drafts.get(botId) ?? "");
      input.current?.focus();
    }, [botId]),
  );
  const update = (v: string) => {
    setText(v);
    drafts.set(botId, v);
  };
  const keep = (next: Pending[]) => {
    setPending(next);
    pendingDrafts.set(botId, next);
  };
  const attach = async () => {
    const picked = await launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true });
    if (picked.canceled) return;
    setNote(picked.assets.length === 1 ? "Uploading…" : `Uploading ${picked.assets.length} images…`);
    const added: Pending[] = [];
    for (const asset of picked.assets) {
      const name = asset.fileName ?? `photo-${Date.now()}.${asset.mimeType === "image/png" ? "png" : "jpg"}`;
      const saved = await fetch(asset.uri)
        .then((r) => r.blob())
        .then((body) => {
          const upload = attachmentUpload(botId, name, body);
          return fetchChitti(upload.path, upload.init);
        })
        .then((r) => (r.ok ? (r.json() as Promise<{ path: string }>) : null))
        .catch(() => null);
      if (!saved) {
        setNote(`Couldn't upload ${name}.`);
        keep([...(pendingDrafts.get(botId) ?? []), ...added]);
        return;
      }
      added.push({ path: saved.path, uri: asset.uri });
    }
    setNote(null);
    keep([...(pendingDrafts.get(botId) ?? []), ...added]);
  };
  const send = () => {
    const value = text.trim();
    if (!value && !pending.length) return;
    update("");
    keep([]);
    feel.commit();
    sendMessage({
      botId,
      text: value,
      paths: pending.map(({ path }) => path),
      replyTo: replying ? quoteOf(replying) : null,
      ...(part ? { part } : {}),
    });
    onCancelReply();
    onCancelPart?.();
  };
  const canSend = text.trim().length > 0 || pending.length > 0;
  const act = canSend ? send : onCall;
  const ActIcon = canSend ? ArrowUp : AudioLines;
  return (
    <KeyboardStickyView
      offset={{ closed: 0, opened: insets.bottom }}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, opacity: hidden ? 0 : 1 }}
      pointerEvents={hidden ? "none" : "box-none"}
    >
      <EdgeFade edge="bottom" />
      <View
        pointerEvents="box-none"
        onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "flex-end",
          gap: 10,
          paddingHorizontal: 12,
          paddingTop: 10,
          paddingBottom: insets.bottom + 12,
        }}
      >
        {above}
        {skills.length ? (
          <SkillMenu
            options={skills}
            query={skillPrefix ?? ""}
            onPick={(skill) => {
              update(`/${skill} `);
              input.current?.focus();
            }}
          />
        ) : null}
        {replying ? (
          <View style={{ width: "100%", paddingLeft: 50 }}>
            <View
              style={[
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingLeft: 14,
                  paddingRight: 6,
                  paddingVertical: 6,
                  borderRadius: 18,
                  borderLeftWidth: 3,
                  borderLeftColor: c.ink3,
                },
                pill,
              ]}
            >
              <View style={{ flex: 1 }}>
                <T v="cap" color={c.ink2}>
                  Replying to {replying.kind === "user" ? "yourself" : name}
                </T>
                <T v="meta" color={c.ink3} lines={1}>
                  {quoteOf(replying).text}
                </T>
              </View>
              <Pressable
                onPress={onCancelReply}
                accessibilityRole="button"
                accessibilityLabel="Cancel reply"
                hitSlop={6}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: c.bubble,
                }}
              >
                <X size={16} color={c.ink3} strokeWidth={2} />
              </Pressable>
            </View>
          </View>
        ) : null}
        {part ? (
          <View style={{ width: "100%", paddingLeft: 54 }}>
            <View
              style={[
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingLeft: 14,
                  paddingRight: 6,
                  paddingVertical: 6,
                  borderRadius: 22,
                },
                pill,
              ]}
            >
              <LayoutPanelTop size={16} color={c.ink3} strokeWidth={1.75} />
              <T v="cap" color={c.ink2} lines={1} style={{ flex: 1 }}>
                {part.name}
              </T>
              <Pressable
                onPress={onCancelPart}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${part.name}`}
                hitSlop={6}
                style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" }}
              >
                <X size={16} color={c.ink3} strokeWidth={2} />
              </Pressable>
            </View>
          </View>
        ) : null}
        {note ? (
          <View style={{ width: "100%", paddingLeft: 50 }}>
            <T v="meta" color={c.ink3}>
              {note}
            </T>
          </View>
        ) : null}
        {pending.length ? (
          <ScrollView
            horizontal
            accessibilityLabel="Attachments"
            style={{ width: "100%" }}
            contentContainerStyle={{ gap: 8, paddingLeft: 50 }}
          >
            {pending.map((a) => (
              <View key={a.path} style={[{ width: 64, height: 64, borderRadius: 14, overflow: "hidden" }, float]}>
                <Image source={{ uri: a.uri }} style={{ width: 64, height: 64 }} accessibilityLabel={a.path} />
                <Pressable
                  onPress={() => keep(pending.filter((p) => p.path !== a.path))}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${a.path.split("/").at(-1)}`}
                  hitSlop={10}
                  style={{
                    position: "absolute",
                    top: 4,
                    right: 4,
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "rgba(0,0,0,0.55)",
                  }}
                >
                  <X size={14} color="#fff" strokeWidth={2} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <Fab label="Attach images" onPress={attach}>
          <Plus size={20} color={c.ink} strokeWidth={2} />
        </Fab>
        <View
          style={[
            {
              flex: 1,
              minHeight: 44,
              borderRadius: 22,
              overflow: "hidden",
              flexDirection: "row",
              alignItems: "flex-end",
              paddingLeft: 17,
              paddingRight: 5,
              paddingVertical: 4,
            },
            pill,
          ]}
        >
          <TextInput
            ref={input}
            value={text}
            onChangeText={update}
            editable={!hidden}
            placeholder={`Message ${name}`}
            placeholderTextColor={c.ink3}
            cursorColor={c.ink}
            selectionHandleColor={c.ink}
            multiline
            accessibilityLabel={`Message ${name}`}
            style={[
              TYPE.msg,
              {
                fontFamily: FONTS.regular,
                flex: 1,
                color: c.ink,
                maxHeight: 140,
                paddingVertical: 8,
              },
            ]}
          />
          {act ? (
            <Pressable
              onPress={act}
              onPressIn={squish.onPressIn}
              onPressOut={squish.onPressOut}
              accessibilityRole="button"
              accessibilityLabel={canSend ? "Send" : `Call ${name}`}
              hitSlop={10}
              style={{ marginRight: 2, marginBottom: 5 }}
            >
              <Animated.View
                style={[
                  {
                    width: 36,
                    height: 28,
                    borderRadius: 14,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: c.me,
                  },
                  squish.style,
                ]}
              >
                <ActIcon size={17} color={c.onMe} strokeWidth={2.5} />
              </Animated.View>
            </Pressable>
          ) : null}
        </View>
      </View>
    </KeyboardStickyView>
  );
}
