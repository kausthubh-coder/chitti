import { useState } from "react";
import { Image, type ImageProps, StyleSheet, View } from "react-native";
import { afterPaint } from "../../lib/paint";
import { firstPicture, onceDrawn, withNewest } from "./livePage.logic";
import type { LiveFrame } from "./useBrowserStream";

export function LivePage({ frame, resizeMode }: { frame: LiveFrame; resizeMode: ImageProps["resizeMode"] }) {
  const [held, setHeld] = useState(() => firstPicture(frame));
  const pictures = withNewest(held, frame);
  if (pictures !== held) setHeld(pictures);
  return (
    <View style={{ width: "100%", height: "100%" }}>
      {[pictures.under, pictures.top].map((picture) =>
        picture ? (
          <Image
            key={picture.number}
            source={{ uri: picture.src }}
            onError={picture.failed}
            onLoad={() => {
              setHeld((now) => onceDrawn(now, picture));
              afterPaint(picture.drawn);
            }}
            style={StyleSheet.absoluteFill}
            resizeMode={resizeMode}
            fadeDuration={0}
          />
        ) : null,
      )}
    </View>
  );
}
