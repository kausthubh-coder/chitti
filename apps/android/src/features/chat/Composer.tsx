import { botName } from "@chitti/core/bots.logic";
import { quoteOf, type Talk } from "@chitti/core/chat.logic";
import { fileName, fileType, pictureUrl, thumbnailed } from "@chitti/core/files.logic";
import type { Bot, PagePart } from "@chitti/core/protocol";
import { skillQuery } from "@chitti/core/skillMenu.logic";
import { getDocumentAsync } from "expo-document-picker";
import { launchImageLibraryAsync } from "expo-image-picker";
import { useFocusEffect } from "expo-router";
import { ArrowUp, AudioLines, LayoutPanelTop, Mic, Plus, X } from "lucide-react-native";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { FONTS, TYPE, useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { EdgeFade } from "../../ui/EdgeFade";
import { Fab, T, useFloat, usePill, usePress } from "../../ui/kit";
import { Badge, KIND_ICON, kindColor } from "../files/FileCards";
import { voiceNotes } from "../voiceNote/voiceNotePlayer";
import { AttachMenu } from "./AttachMenu";
import { drafts, useDraft } from "./drafts";
import type { DraftOwner } from "./drafts.logic";
import { sendMessage } from "./outbox";
import { SkillMenu, useSkillOptions } from "./SkillMenu";
import { uploads, useUpload } from "./uploads";
import type { PickedFile } from "./uploads.logic";
import { VoiceRecorder } from "./VoiceRecorder";

const toWrite = new Set<string>();

export function startWriting(bot: DraftOwner, text: string) {
  drafts.write(bot, { text });
  toWrite.add(bot.id);
}

function AttachedPicture({ botId, path }: { botId: string; path: string }) {
  const { c } = useTheme();
  const type = fileType(path);
  if (type && (type.kind === "image" || thumbnailed(type)))
    return <ChittiImage path={pictureUrl(botId, path)} style={{ width: 64, height: 64 }} accessibilityLabel={path} />;
  const kind = type?.kind ?? "text";
  return (
    <View
      accessibilityLabel={path}
      style={{ width: 64, height: 64, padding: 6, justifyContent: "flex-end", backgroundColor: c.bubble }}
    >
      <Badge icon={KIND_ICON[kind]} color={kindColor(kind, c)} size={26} />
      <T v="meta" color={c.ink2} lines={1}>
        {fileName(path)}
      </T>
    </View>
  );
}

export function Composer({
  bot,
  onHeight,
  replying,
  onCancelReply,
  onCall,
  part,
  onCancelPart,
  above,
  hidden = false,
}: {
  bot: Bot;
  onHeight: (height: number) => void;
  replying: Talk | null;
  onCancelReply: () => void;
  onCall: (() => void) | null;
  part?: PagePart | null;
  onCancelPart?: () => void;
  above?: ReactNode;
  hidden?: boolean;
}) {
  const { id: botId } = bot;
  const name = botName(bot);
  const { c } = useTheme();
  const float = useFloat();
  const pill = usePill();
  const squish = usePress();
  const insets = useSafeAreaInsets();
  const { text, paths } = useDraft(bot);
  const { note, busy: uploading } = useUpload(botId);
  const [boxHeight, setBoxHeight] = useState(44);
  const [picking, setPicking] = useState(false);
  const [recording, setRecording] = useState(false);
  const input = useRef<TextInput>(null);
  const skillPrefix = skillQuery(text);
  const skills = useSkillOptions(botId, skillPrefix);
  useEffect(() => {
    if (replying) input.current?.focus();
  }, [replying]);
  useFocusEffect(
    useCallback(() => {
      if (toWrite.delete(botId)) input.current?.focus();
    }, [botId]),
  );
  const update = (next: string) => drafts.write(bot, { text: next });
  const pickMedia = async () => {
    const picked = await launchImageLibraryAsync({ mediaTypes: ["images", "videos"], allowsMultipleSelection: true });
    if (picked.canceled) return;
    await uploads.attach(
      bot,
      picked.assets.map(({ uri, fileName, type, mimeType }) => ({
        uri,
        name:
          fileName ??
          `${type === "video" ? "video" : "photo"}-${Date.now()}.${mimeType?.split("/")[1] ?? (type === "video" ? "mp4" : "jpg")}`,
      })),
    );
  };
  const pickFiles = async () => {
    const picked = await getDocumentAsync({ multiple: true });
    if (!picked.canceled)
      await uploads.attach(
        bot,
        picked.assets.map(({ uri, name }) => ({ uri, name })),
      );
  };
  const send = () => {
    const value = text.trim();
    if (uploading || (!value && !paths.length)) return;
    feel.commit();
    sendMessage({
      botId,
      text: value,
      paths,
      replyTo: replying ? quoteOf(replying) : null,
      ...(part ? { part } : {}),
    });
    drafts.clear(bot);
    uploads.forgetNote(botId);
    onCancelReply();
    onCancelPart?.();
  };
  const sendVoice = async (file: PickedFile) => {
    const heard = await uploads.voice(botId, file);
    if (!heard) return;
    const { words, ...voiceNote } = heard;
    sendMessage({
      botId,
      text: words,
      paths: [voiceNote.path],
      voiceNote,
      replyTo: replying ? quoteOf(replying) : null,
      ...(part ? { part } : {}),
    });
    setRecording(false);
    onCancelReply();
    onCancelPart?.();
  };
  const canSend = text.trim().length > 0 || paths.length > 0;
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
        {paths.length ? (
          <ScrollView
            horizontal
            accessibilityLabel="Attachments"
            style={{ width: "100%" }}
            contentContainerStyle={{ gap: 8, paddingLeft: 50 }}
          >
            {paths.map((path) => (
              <View key={path} style={[{ width: 64, height: 64, borderRadius: 14, overflow: "hidden" }, float]}>
                <AttachedPicture botId={botId} path={path} />
                <Pressable
                  onPress={() => drafts.write(bot, { paths: paths.filter((other) => other !== path) })}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${path.split("/").at(-1)}`}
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
        {recording ? null : (
          <Fab
            label="Attach photos and files"
            onPress={() => {
              if (uploading) return;
              Keyboard.dismiss();
              setPicking(true);
            }}
          >
            <Plus size={20} color={uploading ? c.ink3 : c.ink} strokeWidth={2} />
          </Fab>
        )}
        {picking ? (
          <AttachMenu
            above={boxHeight}
            onClose={() => setPicking(false)}
            onMedia={() => void pickMedia()}
            onFiles={() => void pickFiles()}
          />
        ) : null}
        {recording ? (
          <VoiceRecorder
            busy={uploading}
            onSend={(file) => void sendVoice(file)}
            onClose={() => {
              setRecording(false);
              uploads.forgetNote(botId);
            }}
            onFail={(why) => {
              setRecording(false);
              uploads.say(botId, why);
            }}
            onNote={(note) => uploads.say(botId, note)}
          />
        ) : null}
        <View
          onLayout={(e) => setBoxHeight(e.nativeEvent.layout.height)}
          style={[
            {
              display: recording ? "none" : "flex",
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
          {onCall && !canSend ? (
            <Pressable
              onPress={() => {
                Keyboard.dismiss();
                voiceNotes.pause();
                setRecording(true);
              }}
              disabled={uploading}
              accessibilityRole="button"
              accessibilityLabel="Record a voice message"
              hitSlop={{ top: 10, bottom: 10, left: 6, right: 4 }}
              style={{ width: 36, height: 38, alignItems: "center", justifyContent: "center" }}
            >
              <Mic size={20} color={c.ink2} strokeWidth={1.75} />
            </Pressable>
          ) : null}
          {act ? (
            <Pressable
              onPress={act}
              disabled={canSend && uploading}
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
                    opacity: canSend && uploading ? 0.4 : 1,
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
