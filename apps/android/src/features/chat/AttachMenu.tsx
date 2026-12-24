import { FileText, Image, Voicemail } from "lucide-react-native";
import { Modal, Pressable } from "react-native";
import Animated, { FadeIn, useReducedMotion, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../lib/theme";
import { useFloat } from "../../ui/kit";
import { MenuItem } from "../../ui/MenuItem";

export function AttachMenu({
  above,
  onClose,
  onMedia,
  onFiles,
  onVoice,
}: {
  above: number;
  onClose: () => void;
  onMedia: () => void;
  onFiles: () => void;
  onVoice: (() => void) | null;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const insets = useSafeAreaInsets();
  const still = useReducedMotion();
  const pick = (open: () => void) => () => {
    onClose();
    open();
  };
  return (
    <Modal transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close" />
      <Animated.View
        entering={still ? FadeIn.duration(140) : ZoomIn.duration(180)}
        accessibilityViewIsModal
        style={[
          {
            position: "absolute",
            left: 12,
            bottom: insets.bottom + 22 + above,
            width: 224,
            padding: 6,
            borderRadius: 20,
            backgroundColor: c.field,
            transformOrigin: "bottom left",
          },
          float,
        ]}
      >
        <MenuItem label="Photos and videos" icon={Image} onPress={pick(onMedia)} />
        <MenuItem label="Files" icon={FileText} onPress={pick(onFiles)} />
        {onVoice ? <MenuItem label="Record your voice" icon={Voicemail} onPress={pick(onVoice)} /> : null}
      </Animated.View>
    </Modal>
  );
}
