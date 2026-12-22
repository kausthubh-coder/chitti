import type { LivePageState } from "@chitti/core/protocol";
import { Ellipsis, Globe, GlobeLock, RefreshCw, Share2, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, Share } from "react-native";
import Animated, { FadeIn, useReducedMotion, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchChitti, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { useSave } from "../../lib/useSave";
import { Alert } from "../../ui/Alert";
import { Round, useFloat } from "../../ui/kit";
import { MenuItem } from "../../ui/MenuItem";

async function askToShare(pageId: string): Promise<string | null> {
  try {
    const response = await fetchChitti(`/api/pages/${pageId}/share`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: "{}",
    });
    const { error } = (await response.json()) as { error?: string };
    return error ?? null;
  } catch {
    return "Couldn't reach your Mac. Try again.";
  }
}

export function PageMenu({ page, onGone, onAsked }: { page: LivePageState; onGone: () => void; onAsked: () => void }) {
  const { c } = useTheme();
  const float = useFloat();
  const still = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { state } = useChitti();
  const { off, busy, problem, setProblem, save } = useSave();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [unshared, setUnshared] = useState<string | null>(null);
  const { share } = page;
  const askForShare = async () => {
    setOpen(false);
    setSharing(true);
    const error = await askToShare(page.id);
    setSharing(false);
    if (error) setUnshared(error);
    else onAsked();
  };
  const routine = page.routineId ? state.routines[page.routineId] : undefined;
  return (
    <>
      <Round
        label={sharing ? "Making the copy to share" : "Page options"}
        disabled={sharing}
        onPress={() => setOpen(true)}
      >
        {sharing ? (
          <ActivityIndicator size="small" color={c.ink3} />
        ) : (
          <Ellipsis size={20} color={c.ink} strokeWidth={1.75} />
        )}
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
            {share ? (
              <MenuItem
                label="Send public link"
                icon={Share2}
                onPress={() => {
                  setOpen(false);
                  Share.share({ message: share.url }).catch(() => {});
                }}
              />
            ) : null}
            <MenuItem
              label={share ? "Share a new copy" : "Share publicly"}
              icon={Globe}
              disabled={off}
              onPress={() => void askForShare()}
            />
            {share ? (
              <MenuItem
                label="Stop sharing"
                icon={GlobeLock}
                disabled={off}
                onPress={() => {
                  setOpen(false);
                  void save({ type: "page.unshare", pageId: page.id });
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
      {unshared ? (
        <Alert
          title="This page wasn't shared"
          act="Try again"
          onClose={() => setUnshared(null)}
          onAct={() => {
            setUnshared(null);
            void askForShare();
          }}
        >
          {unshared}
        </Alert>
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
          {`${routine ? "It stops updating too. " : ""}${share ? "Its public link stops working. " : ""}The files stay in the bot's folder, so you can ask for it again.`}
        </Alert>
      ) : null}
    </>
  );
}
