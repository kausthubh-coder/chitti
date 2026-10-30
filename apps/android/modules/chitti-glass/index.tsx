import { requireNativeView } from "expo";
import { type RefObject, useEffect, useState } from "react";
import { findNodeHandle, type StyleProp, type View, type ViewStyle } from "react-native";

type NativeProps = {
  blurTargetId: number | null;
  radius: number;
  bezel: number;
  thickness: number;
  ior: number;
  curve: number;
  gain: number;
  zoom: number;
  split: number;
  blur: number;
  saturate: number;
  tint: number;
  edge: "none" | "top" | "bottom";
  edgeSolid: number;
  pointerEvents?: "none";
  style?: StyleProp<ViewStyle>;
};

const NativeGlass = requireNativeView<NativeProps>("ChittiGlass");

export type GlassBackdropProps = Omit<NativeProps, "blurTargetId"> & { target: RefObject<View | null> };

export function GlassBackdrop({ target, ...props }: GlassBackdropProps) {
  const [id, setId] = useState<number | null>(null);
  useEffect(() => {
    setId(target.current ? findNodeHandle(target.current) : null);
  }, [target]);
  return <NativeGlass blurTargetId={id} pointerEvents="none" {...props} />;
}
