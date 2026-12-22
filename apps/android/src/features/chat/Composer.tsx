import { quoteOf, type Talk } from "@chitti/core/chat.logic";
import type { Attachment } from "@chitti/core/protocol";
import { skillQuery } from "@chitti/core/skillMenu.logic";
import { launchImageLibraryAsync } from "expo-image-picker";
import { ArrowUp, Plus, Square, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { fetchChitti, getClient } from "../../lib/store";
import { MSG_FONTS, TYPE, useBubbles, useTheme } from "../../lib/theme";
import { GlassSheen, LiquidFill, useGlassPress } from "../../ui/Glass";
import { Fab, T, useFloat } from "../../ui/kit";
import { SoapFace } from "../../ui/soap/SoapFilm";
import { SkillMenu, useSkillOptions } from "./SkillMenu";
import { attachmentUpload } from "./upload.logic";

const drafts = new Map<string, string>();

type Pending = Attachment & { uri: string };
const pendingDrafts = new Map<string, Pending[]>();

export function setDraft(botId: string, text: string) {
  drafts.set(botId, text);
}

export function Composer({
  botId,
  name,
  working,
  onHeight,
  replying,
  onCancelReply,
}: {
  botId: string;
  name: string;
  working: boolean;
  onHeight: (height: number) => void;
  replying: Talk | null;
  onCancelReply: () => void;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const squish = useGlassPress();
  const bubbles = useBubbles();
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
    getClient().send({
      type: "chat.send",
      botId,
      text: value,
      ...(pending.length ? { attachments: pending.map(({ path }) => ({ path })) } : {}),
      ...(replying ? { replyTo: replying.id } : {}),
    });
    onCancelReply();
  };
  const showSend = text.trim().length > 0 || pending.length > 0;
  return (
    <KeyboardStickyView
      offset={{ closed: 0, opened: insets.bottom }}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
      pointerEvents="box-none"
    >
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
                  backgroundColor: c.field,
                },
                float,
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
        <View style={{ paddingBottom: 2 }}>
          <Fab label="Attach images" size={40} flat={!bubbles} onPress={attach}>
            <Plus size={20} color={c.ink2} strokeWidth={2} />
          </Fab>
        </View>
        <View
          style={[
            {
              flex: 1,
              minHeight: 44,
              borderRadius: 22,
              overflow: "hidden",
              flexDirection: "row",
              alignItems: "flex-end",
              paddingLeft: 16,
              paddingRight: 4,
              paddingVertical: 3,
            },
            bubbles ? float : { borderWidth: 1, borderColor: c.line2, backgroundColor: c.bg },
          ]}
        >
          {bubbles ? <LiquidFill radius={22} dense /> : null}
          <TextInput
            ref={input}
            value={text}
            onChangeText={update}
            placeholder={`Message ${name}`}
            placeholderTextColor={c.ink3}
            multiline
            accessibilityLabel={`Message ${name}`}
            style={[
              TYPE.msg,
              {
                fontFamily: MSG_FONTS.regular,
                flex: 1,
                color: c.ink,
                maxHeight: 140,
                paddingVertical: 8,
              },
            ]}
          />
          {showSend ? (
            <Pressable
              onPress={send}
              onPressIn={squish.onPressIn}
              onPressOut={squish.onPressOut}
              accessibilityLabel="Send"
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
                    backgroundColor: c.ink,
                  },
                  squish.style,
                ]}
              >
                <ArrowUp size={17} color={c.onInk} strokeWidth={2.5} />
                <GlassSheen radius={14} press={squish.press} solid />
              </Animated.View>
            </Pressable>
          ) : working ? (
            <Pressable
              onPress={() => {
                feel.stop();
                getClient().send({ type: "turn.stop", botId });
              }}
              accessibilityLabel={`Stop ${name}`}
              hitSlop={8}
              style={{
                width: 32,
                height: 32,
                marginBottom: 3,
                borderRadius: 16,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.bubble,
              }}
            >
              {bubbles ? <SoapFace radius={16} look="quiet" /> : null}
              <Square size={12} color={c.ink2} fill={c.ink2} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </KeyboardStickyView>
  );
}
