import { fileName } from "@chitti/core/files.logic";
import { FIT, fitSize, type Point, panBy, type Size, toggleZoom, type Zoom, zoomAt } from "@chitti/core/screen.logic";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useRef, useState } from "react";
import { ActivityIndicator, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { ThemeChoiceContext } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { T } from "../../ui/kit";
import { CloseButton, FileButtons, FileNote } from "./FileButtons";
import { useFileActions } from "./files";

const DARK = { choice: "dark" as const, setChoice: () => {} };
const CLOSE_DISTANCE = 110;
const CLOSE_VELOCITY = 900;
const FILL = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const;

export function PhotoViewer({ bot, path, src }: { bot: string; path: string; src: string }) {
  const insets = useSafeAreaInsets();
  const box = useWindowDimensions();
  const actions = useFileActions(bot, path);
  const [photo, setPhoto] = useState<Size>({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const fit = fitSize(photo, box);
  const zoom = useRef<Zoom>(FIT);
  const pinched = useRef<{ zoom: Zoom; focal: Point } | null>(null);
  const lastPan = useRef<Point>({ x: 0, y: 0 });
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const drop = useSharedValue(0);
  const apply = (next: Zoom, duration = 0) => {
    zoom.current = next;
    scale.value = duration ? withTiming(next.scale, { duration }) : next.scale;
    x.value = duration ? withTiming(next.x, { duration }) : next.x;
    y.value = duration ? withTiming(next.y, { duration }) : next.y;
  };
  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onStart((e) => {
      pinched.current = { zoom: zoom.current, focal: { x: e.focalX, y: e.focalY } };
      drop.value = withTiming(0);
    })
    .onUpdate((e) => {
      const from = pinched.current;
      if (!from) return;
      const scaled = zoomAt(from.zoom, from.zoom.scale * e.scale, from.focal, photo, box);
      apply(panBy(scaled, e.focalX - from.focal.x, e.focalY - from.focal.y, photo, box));
    })
    .onFinalize(() => {
      pinched.current = null;
    });
  const pan = Gesture.Pan()
    .runOnJS(true)
    .maxPointers(1)
    .minDistance(8)
    .onStart(() => {
      lastPan.current = { x: 0, y: 0 };
    })
    .onUpdate((e) => {
      if (pinched.current) return;
      if (zoom.current.scale === 1) {
        drop.value = Math.max(0, e.translationY);
        return;
      }
      apply(panBy(zoom.current, e.translationX - lastPan.current.x, e.translationY - lastPan.current.y, photo, box));
      lastPan.current = { x: e.translationX, y: e.translationY };
    })
    .onEnd((e) => {
      if (zoom.current.scale > 1) return;
      const down = e.translationY > CLOSE_DISTANCE || (e.translationY > 0 && e.velocityY > CLOSE_VELOCITY);
      if (!down) {
        drop.value = withTiming(0, { duration: 180 });
        return;
      }
      drop.value = withTiming(box.height, { duration: 220 });
      router.back();
    });
  const doubleTap = Gesture.Tap()
    .runOnJS(true)
    .numberOfTaps(2)
    .onEnd((e, success) => {
      if (!success) return;
      feel.toggle();
      apply(toggleZoom(zoom.current, { x: e.x, y: e.y }, photo, box), 220);
    });
  const ground = useAnimatedStyle(() => ({ opacity: interpolate(drop.value, [0, 320], [1, 0], "clamp") }));
  const chrome = useAnimatedStyle(() => ({ opacity: interpolate(drop.value, [0, 60], [1, 0], "clamp") }));
  const placed = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value + drop.value }, { scale: scale.value }],
  }));
  return (
    <ThemeChoiceContext.Provider value={DARK}>
      <StatusBar style="light" />
      <Animated.View style={[FILL, { backgroundColor: "#000" }, ground]} />
      <GestureDetector gesture={Gesture.Exclusive(Gesture.Simultaneous(pinch, pan), doubleTap)}>
        <View
          collapsable={false}
          style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          accessibilityLabel={`${fileName(path)}. Double-tap to zoom, swipe down to close.`}
        >
          {failed ? (
            <T color="#fff">This photo couldn't be opened.</T>
          ) : (
            <>
              {fit.width ? null : <ActivityIndicator color="#fff" style={{ position: "absolute" }} />}
              <Animated.View style={[fit.width ? fit : { width: box.width, height: box.height, opacity: 0 }, placed]}>
                <ChittiImage
                  path={src}
                  resizeMode="contain"
                  resizeMethod="scale"
                  onLoad={(e) => setPhoto({ width: e.nativeEvent.source.width, height: e.nativeEvent.source.height })}
                  onError={() => setFailed(true)}
                  style={{ flex: 1 }}
                />
              </Animated.View>
            </>
          )}
        </View>
      </GestureDetector>
      <Animated.View
        pointerEvents="box-none"
        style={[
          {
            position: "absolute",
            top: insets.top + 8,
            left: 12,
            right: 12,
            flexDirection: "row",
            justifyContent: "space-between",
          },
          chrome,
        ]}
      >
        <CloseButton />
        <FileButtons actions={actions} save="Save" />
      </Animated.View>
      <FileNote note={actions.note} top={insets.top + 12} />
    </ThemeChoiceContext.Provider>
  );
}
