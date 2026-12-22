import { Image, type ImageProps, StyleSheet, View } from "react-native";
import { afterPaint } from "../../lib/paint";
import type { LiveFrame } from "./useBrowserStream";
import { usePictures } from "./usePictures";

export function LivePage({ frame, resizeMode }: { frame: LiveFrame; resizeMode: ImageProps["resizeMode"] }) {
  const { shown, onDrawn } = usePictures(frame);
  return (
    <View style={{ width: "100%", height: "100%" }}>
      {shown.map((picture) => (
        <Image
          key={picture.number}
          source={{ uri: picture.src }}
          onError={picture.failed}
          onLoad={() => {
            onDrawn(picture);
            afterPaint(picture.drawn);
          }}
          style={StyleSheet.absoluteFill}
          resizeMode={resizeMode}
          fadeDuration={0}
        />
      ))}
    </View>
  );
}
