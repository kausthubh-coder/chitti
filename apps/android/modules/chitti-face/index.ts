import { requireNativeView } from "expo";
import type { Ref } from "react";
import type { StyleProp, ViewStyle } from "react-native";

export type ChittiFaceView = { aim: (values: number[], jump: boolean) => Promise<void> };

export const ChittiFace = requireNativeView<{
  ref?: Ref<ChittiFaceView>;
  first: number[];
  springs: number[];
  shape: string;
  color: number;
  small: boolean;
  follows: "eyes" | "brow" | "head" | "body";
  marks: { d: string; fill?: number; stroke?: number; width?: number; opacity?: number }[];
  onSeen?: (event: { nativeEvent: { seen: boolean } }) => void;
  pointerEvents?: "none";
  style?: StyleProp<ViewStyle>;
}>("ChittiFace");
