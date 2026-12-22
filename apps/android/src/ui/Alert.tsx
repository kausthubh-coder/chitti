import type { ReactNode } from "react";
import { Modal, Pressable, View } from "react-native";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";
import { FONTS, useTheme } from "../lib/theme";
import { T } from "./kit";
import { Big, Help } from "./rows";

export function Alert({
  art,
  title,
  act,
  danger = false,
  busy = false,
  problem,
  onAct,
  onClose,
  children,
}: {
  art?: ReactNode;
  title: string;
  act: string;
  danger?: boolean;
  busy?: boolean;
  problem?: string | null;
  onAct: () => void;
  onClose: () => void;
  children: string;
}) {
  const { c, dark } = useTheme();
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View
        entering={FadeIn.duration(180)}
        style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: c.scrim }}
      >
        <Pressable
          style={{ position: "absolute", inset: 0 }}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        />
        <Animated.View
          entering={ZoomIn.duration(180).withInitialValues({ transform: [{ scale: 0.96 }] })}
          accessibilityViewIsModal
          style={{
            width: "100%",
            maxWidth: 360,
            alignItems: "center",
            paddingTop: 24,
            paddingHorizontal: 20,
            paddingBottom: 18,
            borderRadius: 30,
            backgroundColor: dark ? c.field : c.bg,
          }}
        >
          {art}
          <T
            style={{
              marginTop: 14,
              marginBottom: 6,
              fontFamily: FONTS.bold,
              fontSize: 20,
              lineHeight: 26,
              textAlign: "center",
            }}
          >
            {title}
          </T>
          <T color={c.ink2} style={{ marginBottom: 18, fontSize: 15, lineHeight: 21, textAlign: "center" }}>
            {children}
          </T>
          {problem ? (
            <View accessibilityLiveRegion="assertive" style={{ marginTop: -18, marginBottom: 16 }}>
              <Help bad>{problem}</Help>
            </View>
          ) : null}
          <View style={{ flexDirection: "row", gap: 10, alignSelf: "stretch" }}>
            <View style={{ flex: 1 }}>
              <Big low look="quiet" title="Cancel" onPress={onClose} />
            </View>
            <View style={{ flex: 1 }}>
              <Big low look={danger ? "danger" : "main"} title={act} busy={busy} onPress={onAct} />
            </View>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
