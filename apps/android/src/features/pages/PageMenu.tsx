import type { LivePageState } from "@chitti/core/protocol";
import { Ellipsis, RefreshCw, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { Modal, Pressable } from "react-native";
import Animated, { FadeIn, useReducedMotion, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { useSave } from "../../lib/useSave";
import { Alert } from "../../ui/Alert";
import { Round, useFloat } from "../../ui/kit";
import { MenuItem } from "../../ui/MenuItem";

export function PageMenu({ page, onGone }: { page: LivePageState; onGone: () => void }) {
  const { c } = useTheme();
  const float = useFloat();
  const still = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { state } = useChitti();
  const { off, busy, problem, setProblem, save } = useSave();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const routine = page.routineId ? state.routines[page.routineId] : undefined;
  return (
    <>
      <Round label="Page options" onPress={() => setOpen(true)}>
        <Ellipsis size={20} color={c.ink} strokeWidth={1.75} />
      </Round>
      {open ? (
        <Modal
          transparent
          animationType="none"
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={() => setOpen(false)}
        >
          <Pressable style={{ flex: 1 }} onPress={() => setOpen(false)} accessibilityLabel="Close" />
          <Animated.View
            entering={still ? FadeIn.duration(140) : ZoomIn.duration(180)}
            accessibilityViewIsModal
            style={[
              {
                position: "absolute",
                top: insets.top + 60,
                right: 12,
                width: 224,
                padding: 6,
                borderRadius: 20,
                backgroundColor: c.field,
              },
              float,
            ]}
          >
            {routine ? (
              <MenuItem
                label="Update now"
                icon={RefreshCw}
                disabled={off || Boolean(page.updating)}
                onPress={() => {
                  setOpen(false);
                  void save({ type: "routine.run", routineId: routine.id });
                }}
              />
            ) : null}
            <MenuItem
              label="Remove page"
              icon={Trash2}
              onPress={() => {
                setOpen(false);
                setRemoving(true);
              }}
            />
          </Animated.View>
        </Modal>
      ) : null}
      {removing ? (
        <Alert
          title={`Remove “${page.title}”?`}
          act="Remove"
          danger
          busy={busy}
          problem={problem}
          onClose={() => {
            setRemoving(false);
            setProblem(null);
          }}
          onAct={async () => {
            if (await save({ type: "page.remove", pageId: page.id })) onGone();
          }}
        >
          {`${routine ? "It stops updating too. " : ""}The files stay in the bot's folder, so you can ask for it again.`}
        </Alert>
      ) : null}
    </>
  );
}
